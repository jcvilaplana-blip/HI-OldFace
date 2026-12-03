/**
 * rtcCall — llamada de audio/vídeo con el servidor RTC propio (mediasoup SFU).
 * Se usa en CallPage / VideoCallPage, directos y karaoke. Sirve para 1:1 y grupo.
 *
 *   const call = new RtcCall({ roomId, video, onPeerStream, onPeerLeft, onPeerMedia });
 *   await call.join();          // cámara/micro + entrar en la sala
 *   call.setMic(false); call.setCamera(false);
 *   call.leave();
 *
 * Eventos (callbacks):
 *   onPeerStream(userId, stream, { name })   → llega o se amplía el stream de un participante
 *   onPeerLeft(userId)                       → un participante salió
 *   onPeerMedia(userId, { kind, paused })    → micro/cámara de un participante pausado o reanudado
 */
import { Device } from 'mediasoup-client';
import { rtcRequest, onRtc } from './rtcClient';

export class RtcCall {
  /**
   * @param publish  false = solo ver/escuchar (espectador de un directo). Se puede emitir después con publish().
   */
  constructor({ roomId, video = false, publish = true, onPeerStream, onPeerLeft, onPeerMedia, onPeerJoined }) {
    this.roomId = roomId;
    this.video = video;
    this.willPublish = publish;
    this.facingMode = 'user';
    this.iceServers = [];
    this.cb = { onPeerStream, onPeerLeft, onPeerMedia, onPeerJoined };
    this.device = null;
    this.sendTransport = null;
    this.recvTransport = null;
    this.localStream = null;
    this.producers = {};            // kind → producer
    this.peers = new Map();         // userId → { name, stream }
    this.consumerOwner = new Map(); // producerId → { userId, consumer }
    this.unsubs = [];
    this.closed = false;
  }

  getMedia(video) {
    return navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      video: video ? { facingMode: this.facingMode, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } } : false,
    });
  }

  async produceLocal() {
    for (const track of this.localStream.getTracks()) {
      const opts = track.kind === 'video'
        ? { track, encodings: [{ maxBitrate: 900_000 }], codecOptions: { videoGoogleStartBitrate: 600 } }
        : { track, codecOptions: { opusStereo: false, opusDtx: true, opusFec: true } };
      this.producers[track.kind] = await this.sendTransport.produce(opts);
    }
  }

  async join() {
    // 1. Cámara / micrófono (antes de entrar, para fallar pronto si se deniega el permiso)
    if (this.willPublish) {
      this.localStream = await this.getMedia(this.video);
      if (this.closed) { this.stopLocal(); return; }
    }

    // 2. Eventos de la sala (suscribirse antes de unirse para no perder producers)
    this.unsubs.push(
      onRtc('rtc:newProducer', (p) => { if (p.roomId === this.roomId) this.consume(p.producerId, p.userId, p.name).catch(e => console.warn('[RtcCall] consume:', e.message)); }),
      onRtc('rtc:peerJoined', (p) => {
        if (p.roomId !== this.roomId || !p.peer?.userId) return;
        this.ensurePeer(p.peer.userId, p.peer.name);
        this.cb.onPeerJoined?.(p.peer.userId, { name: p.peer.name });
      }),
      onRtc('rtc:peerLeft', (p) => { if (p.roomId === this.roomId) this.removePeer(p.userId); }),
      onRtc('rtc:consumerClosed', (p) => { if (p.roomId === this.roomId) this.dropConsumer(p.producerId); }),
      onRtc('rtc:consumerPaused', (p) => { if (p.roomId === this.roomId) this.emitMedia(p.producerId, true); }),
      onRtc('rtc:consumerResumed', (p) => { if (p.roomId === this.roomId) this.emitMedia(p.producerId, false); }),
    );

    // 3. Entrar en la sala y preparar transports
    const j = await rtcRequest('rtc:join', { roomId: this.roomId, role: this.willPublish ? 'speaker' : 'viewer' });
    this.iceServers = j.iceServers;
    this.device = new Device();
    await this.device.load({ routerRtpCapabilities: j.routerRtpCapabilities });
    this.recvTransport = await this.createTransport('recv', j.iceServers);

    // 4. Publicar micro (y cámara)
    if (this.willPublish) {
      this.sendTransport = await this.createTransport('send', j.iceServers);
      await this.produceLocal();
    }

    // 5. Recibir a quien ya estaba en la sala
    for (const peer of j.peers) {
      this.ensurePeer(peer.userId, peer.name);
      this.cb.onPeerJoined?.(peer.userId, { name: peer.name });
      for (const pr of peer.producers) await this.consume(pr.id, peer.userId, peer.name);
    }
  }

  async createTransport(direction, iceServers) {
    const t = await rtcRequest('rtc:createTransport', { roomId: this.roomId, direction });
    const params = { id: t.id, iceParameters: t.iceParameters, iceCandidates: t.iceCandidates, dtlsParameters: t.dtlsParameters, iceServers };
    const transport = direction === 'send' ? this.device.createSendTransport(params) : this.device.createRecvTransport(params);
    transport.on('connect', ({ dtlsParameters }, ok, fail) =>
      rtcRequest('rtc:connectTransport', { roomId: this.roomId, transportId: transport.id, dtlsParameters }).then(() => ok(), fail));
    if (direction === 'send') {
      transport.on('produce', ({ kind, rtpParameters, appData }, ok, fail) =>
        rtcRequest('rtc:produce', { roomId: this.roomId, transportId: transport.id, kind, rtpParameters, appData })
          .then(r => ok({ id: r.id }), fail));
    }
    transport.on('connectionstatechange', (s) => console.log(`[RtcCall] ${direction}: ${s}`));
    return transport;
  }

  ensurePeer(userId, name) {
    if (!this.peers.has(userId)) this.peers.set(userId, { name: name || userId, stream: new MediaStream() });
    return this.peers.get(userId);
  }

  async consume(producerId, userId, name) {
    if (this.closed || this.consumerOwner.has(producerId)) return;
    const r = await rtcRequest('rtc:consume', {
      roomId: this.roomId, transportId: this.recvTransport.id, producerId, rtpCapabilities: this.device.rtpCapabilities,
    });
    // streamId por persona: el navegador sincroniza (lip sync) el audio y el vídeo que comparten stream (2026-12-03)
    const consumer = await this.recvTransport.consume({ id: r.id, producerId: r.producerId, kind: r.kind, rtpParameters: r.rtpParameters,
                                                        streamId: `peer-${userId}` });
    this.consumerOwner.set(producerId, { userId, consumer });
    const peer = this.ensurePeer(userId, name);
    // Nuevo MediaStream para que los elementos <video>/<audio> detecten el cambio
    peer.stream = new MediaStream([...peer.stream.getTracks(), consumer.track]);
    await rtcRequest('rtc:resumeConsumer', { roomId: this.roomId, consumerId: consumer.id });
    this.cb.onPeerStream?.(userId, peer.stream, { name: peer.name });
    if (r.producerPaused) this.cb.onPeerMedia?.(userId, { kind: r.kind, paused: true });
  }

  dropConsumer(producerId) {
    const entry = this.consumerOwner.get(producerId);
    if (!entry) return;
    this.consumerOwner.delete(producerId);
    entry.consumer.close();
    const peer = this.peers.get(entry.userId);
    if (peer) {
      peer.stream = new MediaStream(peer.stream.getTracks().filter(t => t !== entry.consumer.track));
      this.cb.onPeerStream?.(entry.userId, peer.stream, { name: peer.name });
    }
  }

  emitMedia(producerId, paused) {
    const entry = this.consumerOwner.get(producerId);
    if (entry) this.cb.onPeerMedia?.(entry.userId, { kind: entry.consumer.kind, paused });
  }

  removePeer(userId) {
    for (const [pid, entry] of this.consumerOwner) {
      if (entry.userId === userId) { entry.consumer.close(); this.consumerOwner.delete(pid); }
    }
    if (this.peers.delete(userId)) this.cb.onPeerLeft?.(userId);
  }

  async setProducerPaused(kind, paused) {
    const p = this.producers[kind];
    if (!p) return;
    if (paused) p.pause(); else p.resume();
    try { await rtcRequest('rtc:setProducerPaused', { roomId: this.roomId, producerId: p.id, paused }); } catch { /* sigue local */ }
  }

  setMic(on)    { return this.setProducerPaused('audio', !on); }
  setCamera(on) { return this.setProducerPaused('video', !on); }

  /**
   * Empezar a emitir más tarde (invitado de un directo, cantante de karaoke). Devuelve el stream local.
   * @param stream  stream ya preparado (p. ej. la mezcla voz + música del karaoke); si no, cámara/micro.
   */
  async publish({ video = true, stream = null } = {}) {
    if (this.producers.audio || this.producers.video) return this.localStream;
    this.localStream = stream || await this.getMedia(video);
    if (!this.sendTransport) this.sendTransport = await this.createTransport('send', this.iceServers);
    await this.produceLocal();
    return this.localStream;
  }

  /** Dejar de emitir (bajar del escenario) sin salir de la sala */
  async unpublish() {
    for (const p of Object.values(this.producers)) {
      try { await rtcRequest('rtc:closeProducer', { roomId: this.roomId, producerId: p.id }); } catch {}
      p.close();
    }
    this.producers = {};
    this.stopLocal();
    this.localStream = null;
  }

  /** Encender la cámara en una llamada que empezó solo con voz. Devuelve el nuevo stream local. */
  async enableVideo() {
    if (this.producers.video) {
      // La pista pudo terminar mientras estaba apagada (app minimizada) → abrir la cámara otra vez
      const cur = this.localStream?.getVideoTracks()[0];
      if (!cur || cur.readyState === 'ended') {
        const t = await this.getVideoTrack();
        await this.producers.video.replaceTrack({ track: t });
        this.localStream = new MediaStream([...(this.localStream?.getAudioTracks() || []), t]);
      }
      await this.setCamera(true);
      return this.localStream;
    }
    if (!this.sendTransport) return this.localStream;
    const track = await this.getVideoTrack();
    this.producers.video = await this.sendTransport.produce({
      track, encodings: [{ maxBitrate: 900_000 }], codecOptions: { videoGoogleStartBitrate: 600 },
    });
    this.localStream = new MediaStream([...(this.localStream?.getAudioTracks() || []), track]);
    return this.localStream;
  }

  /** Cambiar entre cámara frontal y trasera. Devuelve el nuevo stream local. */
  async switchCamera() {
    const producer = this.producers.video;
    if (!producer || this.screen) return this.localStream;   // compartiendo pantalla: no hay cámara que cambiar
    const prev = this.facingMode;
    this.facingMode = prev === 'user' ? 'environment' : 'user';
    // Muchos Android no abren dos cámaras a la vez: soltar la actual antes de pedir la otra
    this.localStream?.getVideoTracks()[0]?.stop();
    let newTrack;
    try {
      newTrack = await this.getVideoTrack();
    } catch (err) {
      this.facingMode = prev;                     // sin cámara trasera → volver a la de antes
      newTrack = await this.getVideoTrack();
      await producer.replaceTrack({ track: newTrack });
      this.localStream = new MediaStream([...(this.localStream?.getAudioTracks() || []), newTrack]);
      throw err;
    }
    await producer.replaceTrack({ track: newTrack });
    this.localStream = new MediaStream([...(this.localStream?.getAudioTracks() || []), newTrack]);
    return this.localStream;
  }

  /**
   * Compartir pantalla: la pista de la pantalla sustituye a la de la cámara en el mismo producer (los demás la
   * ven donde veían la cámara). `onEnded(stream)` avisa si se para desde fuera (barra del navegador, aviso de Android).
   * Devuelve el stream local con la pantalla.
   */
  async startScreenShare(onEnded) {
    if (this.screen) return this.localStream;
    if (!this.sendTransport) throw new Error('no-transport');
    const { startScreenTrack } = await import('./screenShare.js');
    const scr = await startScreenTrack({ onEnded: () => { this.stopScreenShare().finally(() => onEnded?.(this.localStream)); } });
    const cam = this.localStream?.getVideoTracks()[0] || null;
    const vp = this.producers.video;
    this.screen = { ...scr, cameraOff: !vp || vp.paused || !cam || cam.readyState !== 'live' };
    if (vp) {
      await vp.replaceTrack({ track: scr.track });
      if (vp.paused) await this.setCamera(true);   // cámara apagada → se reanuda para enviar la pantalla
    } else {
      this.producers.video = await this.sendTransport.produce({ track: scr.track, encodings: [{ maxBitrate: 1_200_000 }] });
    }
    cam?.stop();   // la cámara se suelta mientras se comparte (se vuelve a abrir al terminar)
    this.localStream = new MediaStream([...(this.localStream?.getAudioTracks() || []), scr.track]);
    return this.localStream;
  }

  /** Dejar de compartir pantalla y volver a la cámara (o sin imagen si estaba apagada). Devuelve el stream local. */
  async stopScreenShare() {
    const scr = this.screen;
    if (!scr) return this.localStream;
    this.screen = null;
    scr.stop();
    const vp = this.producers.video;
    const audio = this.localStream?.getAudioTracks() || [];
    if (!vp || this.closed) { this.localStream = new MediaStream(audio); return this.localStream; }
    try {
      const t = await this.getVideoTrack();
      await vp.replaceTrack({ track: t });
      this.localStream = new MediaStream([...audio, t]);
      if (scr.cameraOff) await this.setCamera(false);   // la cámara estaba apagada → sigue apagada
    } catch {
      this.localStream = new MediaStream(audio);
      try { await this.setCamera(false); } catch { /* sin cámara */ }
    }
    return this.localStream;
  }

  get isScreenSharing() { return !!this.screen; }

  async getVideoTrack() {
    const s = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: this.facingMode, width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: 24 } },
    });
    return s.getVideoTracks()[0];
  }

  /**
   * Al volver de segundo plano: si Android cortó el micro o la cámara (pista terminada o sin
   * imagen), abrirlos otra vez y seguir emitiendo por el mismo producer. Así el otro deja de
   * ver la imagen congelada. Devuelve el stream local (nuevo si algo cambió).
   */
  async recoverMedia() {
    if (this.closed || !this.localStream) return this.localStream;
    const audio = this.localStream.getAudioTracks()[0];
    const ap = this.producers.audio;
    if (ap && (!audio || audio.readyState === 'ended')) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
        });
        const t = s.getAudioTracks()[0];
        await ap.replaceTrack({ track: t });
        this.localStream = new MediaStream([t, ...this.localStream.getVideoTracks()]);
      } catch (e) { console.warn('[RtcCall] recover audio:', e.message); }
    }
    const video = this.localStream.getVideoTracks()[0];
    const vp = this.producers.video;
    // Compartiendo pantalla: la pista de vídeo es la pantalla, no la cámara → no se toca
    if (vp && !this.screen && !vp.paused && (!video || video.readyState === 'ended' || video.muted)) {
      try {
        video?.stop();
        const t = await this.getVideoTrack();
        await vp.replaceTrack({ track: t });
        this.localStream = new MediaStream([...this.localStream.getAudioTracks(), t]);
      } catch (e) { console.warn('[RtcCall] recover video:', e.message); }
    }
    return this.localStream;
  }

  get remoteCount() { return this.peers.size; }

  stopLocal() {
    this.localStream?.getTracks().forEach(t => t.stop());
  }

  leave() {
    if (this.closed) return;
    this.closed = true;
    this.unsubs.forEach(u => u());
    this.unsubs = [];
    rtcRequest('rtc:leave', { roomId: this.roomId }).catch(() => {});
    try { this.sendTransport?.close(); } catch {}
    try { this.recvTransport?.close(); } catch {}
    if (this.screen) { try { this.screen.stop(); } catch {} this.screen = null; }   // al colgar se deja de compartir
    this.stopLocal();
    this.peers.clear();
    this.consumerOwner.clear();
  }
}
