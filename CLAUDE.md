# CLAUDE.md — OldFace

Guía para trabajar en este repositorio. Detalle de despliegue y variables de entorno: [README.md](README.md).

## Qué es OldFace

Mensajería con chats 1 a 1 y de grupo, llamadas y videollamadas, estados, directos con grabación, encuestas,
karaoke y taxi, **con servidores propios** (sin servicios de terceros de pago). Producción: https://oldface.app
(VPS Ubuntu + Plesk, Node.js con Passenger). App Android con Capacitor.

Objetivo en curso: **OldFace AI**, un agente ("Willy") que entiende instrucciones en lenguaje natural, busca en
los datos del propio usuario y propone acciones que el usuario confirma.

## Arquitectura verificada

| Carpeta | Qué es | Tecnología | Datos |
|---|---|---|---|
| `frontend/` | App | React 18, Vite 5, Zustand, Tailwind, react-router 6, Capacitor 7 | Sesión en `localStorage` (`oldface-auth`) |
| `frontend/backend/` | API principal + panel `/admin` (`admin.html`) | Node, Express 4, firebase-admin (push), nodemailer (OTP) | **JSON** en `data/` cargados en `Map` en memoria; `saveX()` reescribe el archivo y `db/` sube a **Supabase** (Postgres, esquema `oldface`) solo las filas que cambian. Archivos en `uploads/` |
| `rtc-server/` | Tiempo real: señalización, SFU, grabación de directos | Socket.IO, mediasoup, ffmpeg-static (+ coturn en el VPS) | En memoria |
| `taxi-server/` | API del taxi | Express, Socket.IO, `node:sqlite` | `data/taxi.db` |
| `taxi-admin/` | Panel del taxi | React + Vite | — |
| `delivery-server/` | Comida a domicilio: API y panel `/delivery/admin/` (127.0.0.1:4200, lee el `.env` de la API) | Express, `node:sqlite`; documentos privados en `data/uploads/private` | `data/delivery.db` (importes en céntimos) |
| `riders-app/` | App Android "Riders OldFace" (`com.oldface.riders`): misma cuenta OldFace; reutiliza `frontend/src` con el alias `@oldface` | React, Vite, Capacitor 7; `npm run android` rehace `android/` (no está en git) | — |
| `llm-server/` | Cerebro libre de Willy (`oldface-llm`, solo 127.0.0.1:8089; la API lo usa con `AI_PROVIDER=local`) | llama.cpp b11327 + Qwen3 8B (6 núcleos, prioridad baja) | Sin datos; binario y modelo solo en el VPS |
| `voice-server/` | Voz de Willy (`oldface-voice`, solo 127.0.0.1:5010; la API lo usa en `POST /ai/speak`) | Python 3.12, Piper (`es_ES-davefx-medium`) | Sin datos; modelo y venv solo en el VPS |
| `vision-server/` | Qué se ve en fotos y vídeos (`oldface-vision`, 127.0.0.1:8091; `VISION_URL`) | llama.cpp de `llm-server/` + Qwen3-VL 2B (4 núcleos, Nice 15) | Sin datos; modelo solo en el VPS |
| `whisper-server/` | Transcripción de audios (`oldface-whisper`, 127.0.0.1:8092; `WHISPER_URL`) | whisper.cpp v1.9.4 compilado en el VPS + ggml-small-q8_0 | Sin datos; binario y modelo solo en el VPS |
| `embed-server/` | Búsqueda por significado de Willy (`oldface-embed`, solo 127.0.0.1:8090; la API lo usa con `EMBED_URL`) | llama.cpp de `llm-server/` + EmbeddingGemma 300M (2 núcleos) | Sin datos; modelo solo en el VPS |
| `docs/` | Planes de WebRTC y taxi | — | — |

- Base de datos (decidido 2026-10-19): **Supabase en la nube** (proyecto OldFace, París). `frontend/backend/db/`: una tabla
  por archivo de `data/` (`db/tables.js`), usuario propio `oldface_app` solo con el esquema `oldface` (no publicado en la
  API de datos de Supabase, RLS activado), TLS verificado con `db/supabase-ca-2021.crt`. Al arrancar `db/sync.js` deja
  `data/` y Supabase iguales (`DB_SOURCE=json`: manda `data/`; `supabase`: manda Supabase); en marcha `db.save()` sube las
  diferencias en segundo plano. Sin `DB_HOST` todo sigue como antes. Comprobar: `node db/sync.js check`.
  Taxi: sigue con SQLite y `taxi-server/supabase.js` lo copia al esquema `taxi` (43 tablas relacionales generadas desde
  SQLite, usuario `taxi_app`, triggers → `_sync_log` → subida cada segundo; secretos de ajustes y datos bancarios
  CIFRADOS con `TAXI_SUPABASE_KEY`; `TAXI_SUPABASE_SOURCE=sqlite|supabase`; `node supabase.js check`).
  RLS: activado SIN políticas en todo (la app nunca habla con Supabase; cada servidor entra con su propio usuario).
  Archivos: `db/storage.js` copia `uploads/` y los del taxi (`STORAGE_TAXI_DIR`) al bucket PRIVADO `oldface-files` cada
  30 s (clave secreta propia `oldface_files`); lo borrado se borra (nunca se resucita); sin registro
  `data/storage-manifest.json` restaura lo que falte. Se siguen sirviendo desde el servidor.
- Social (decidido 2026-11-10): `frontend/backend/social/` (canales con foto/portada propias y públicas, seguir con
  campana, publicaciones de hasta 10 fotos o 1 vídeo, me gusta, comentarios, guardados, avisos, bloqueos, denuncias y
  moderación en `/admin` → Social). Aspecto nuevo (2026-12-02, 5 pantallas de referencia): barra de 5 (Inicio · Explorar ·
  Publicar · Mensajes · Mi canal), sin logo en las cabeceras; Publicar = `components/SocialComposer.jsx` (ubicación,
  `allowComments`, `inChannel`, `reel`); Mi canal con filtros y "Administrar canal"; galería "Todos los directos" y
  `components/SocialPlayer.jsx` (grabaciones con me gusta y comentarios: `/directos/recordings/:id/like|comments`);
  espectadores de los directos en `GET /directos` (rtc-server `/rtc/internal/lives/viewers`); compartir cuenta (`/share`).
  Cada publicación, directo o grabación es "Público" (cualquier usuario con sesión) o
  "Solo mis contactos"; un bloqueo de Social esconde también lo público del otro. Publicar: cualquiera; emitir directos:
  solo cuentas autorizadas. Datos `data/social_*.json` (tablas `social_*` en Supabase). Pruebas `test/social.test.mjs`.
- Ubicación en Social (2026-12-17): Publicar → Ubicación dirige la publicación (o grabación) a todo el mundo, un país, una
  provincia/estado o un municipio; fuera de la zona solo la ve su autor (ni contactos ni seguidores; sin zona conocida
  tampoco). `social/zones.js` + `social/regions.json.gz` (provincias de Natural Earth, se rehace con `build-regions.mjs`;
  NO usar la provincia de Photon: a veces da la comarca). Municipios: `/cities` y `/city-at` de la API interna del taxi.
  La zona de cada usuario (`zone` en `social_profiles.json`) sale del GPS al entrar en Social o se elige a mano: nunca se
  guardan coordenadas ni se enseña a otros. App: `components/SocialZone.jsx`, `refreshMyZone` en `utils/social.js`.
- Comida a domicilio (decidido 2026-12-17, por fases; hechas la 1, restaurantes —alta, carta, horario, documentos y
  verificación—, la 2, clientes —`shop.js`: cerca de mí, direcciones, carrito y pedidos en efectivo—, y la 3, gestión de pedidos
  —`orders.js`: aceptar, listo, reparto propio, rechazo y caducidad; `realtime.js`: Socket.IO en `/delivery/socket.io`; hasta 5
  fotos por plato; `routes/admin-ops.js` y el panel dentro de `/admin` con `POST /admin/delivery-token`—, y la 4, riders —`riders.js`, `routes/rider.js`: ficha y documentos, conectarse, ofertas al más cercano de una
  en una, código de entrega de 4 cifras, ganancias y repartidores propios con código de equipo; sus avisos push van aparte, clave
  `riders:<userId>`—): `delivery-server/` + app `pages/delivery/` (`/comida`, `utils/deliveryApi.js`); el botón del menú se muestra
  desde `/admin` (función `delivery`, oculta por defecto). `DELIVERY_INTERNAL_URL` borra los negocios al eliminar la cuenta.
  Moneda por país (tabla `countries`; Venezuela: precios en USD y el cliente los ve en VES con la tasa del panel).
  Cambiar titular, número fiscal o dirección de un negocio aprobado lo devuelve a revisión. El precio del pedido lo calcula siempre el servidor
  (`quote`) y la ubicación del cliente va en el cuerpo de la petición, nunca en la URL. Aspecto: el común de OldFace (azul de marca, claro y oscuro)
  con las variables `--dl-*` de `index.css`; nada de colores propios. Dinero (fase 5):
  `stripe.js` + `pay.js` (tarjeta RETENIDA al pedir y cobrada al aceptar; el pedido no existe hasta entonces, `checkouts`; mismas claves `STRIPE_*`
  que los directos, sin webhook), Pago Móvil (Venezuela) directo al restaurante con referencia, `wallet.js` (libro `ledger`: + OldFace les debe,
  − deben ellos; se apunta en la misma transacción que la entrega; retiradas e ingresos los confirma a mano el administrador; datos del banco
  cifrados; tope de efectivo por rider; cuota de los planes desde el saldo), propina 100 % para quien reparte, panel `public/admin/money.js`.
  Un saldo nunca se edita: se añade un movimiento. App: `Wallet.jsx` (también en riders-app) y `MoneyTab.jsx`. Crecer (fase 6):
  `promos.js` (la paga quien la crea; un código manda sobre las automáticas y nunca se suman; la comisión se calcula sin el descuento del restaurante),
  `reviews.js` (una por pedido entregado, 30 días; las estrellas del rider no son públicas), `support.js` (Ayuda: cliente, restaurante y rider con el panel),
  `stats.js`, `routes/admin-more.js` y panel `public/admin/more.js`. App: `Growth.jsx`, `Reviews.jsx`, `Support.jsx` (también en riders-app).
  Copia en Supabase: `supabase.js` (esquema `delivery`, `DELIVERY_SUPABASE_*`, se prepara con `supabase-setup.sql`); archivos al bucket con
  `STORAGE_DELIVERY_DIR`. Instalación en el VPS: `setup-vps.sh` (aún sin ejecutar). Pruebas `npm test`.
- Directos (decidido 2026-10-21, ampliado 2026-11-10 con "Público"): para el emisor y sus contactos o públicos; con precio, el contacto necesita un pase (tarjeta
  con Stripe en la app o código de un uso del emisor) que vale para el directo y su grabación. `frontend/backend/payments/`
  (`stripe.js` con claves `STRIPE_*` en el `.env`, `live.js`: pases, cobros, códigos, saldo del emisor −20 %
  `LIVE_FEE_PERCENT`, retiradas con IBAN cifrado; webhook `/api/payments/stripe/webhook`). Vídeos y portadas `live_*` solo
  con enlace firmado (`signedFileUrl`, 6 h); `rtc-server` comprueba `canWatch` en `live:join`/`rtc:join`. Portadas JPG con
  ffmpeg (`FFMPEG_PATH`). App: cuadrícula 9:16 + reproductor vertical (`components/LiveRecordings.jsx`, `LivePay.jsx`).
- `frontend/android/` y `frontend/ios/` **no están en git**: los cambios nativos solo viajan en el APK.
- Email de la cuenta: el código de inicio de sesión va SIEMPRE al email guardado, nunca al que mande el cliente; se cambia en Ajustes
  (`AccountEmailSheet.jsx`, `/account/email`) o en `/admin` → Usuarios. Pruebas `test/login.test.mjs`.
- Sesión: código OTP por email → token `<userId>.<exp>.<hmac>` firmado con `RTC_SECRET` (30 días).
  Comprobación: `verifyRtcToken` / `requireSession` / `bearer` en `frontend/backend/server.js`.
- Avisos: `pushToUser`, `dataToUser` (FCM) y `rtcEmit` / `notifyChatUpdate` (socket).
- Contactos y privacidad: `contactsOf`, `isContactOf`, `privacyAllows`, `canSeeShared`.
- Opciones del chat (2026-11-18, sección "BLOQUEOS, VACIAR CHAT Y CHAT TÚ" de `server.js`): bloqueos 1 a 1
  (`/blocks`, `user_blocks.json`; lo del bloqueado se guarda con `hiddenFor` de quien bloquea y no avisa; `publicMsg`
  ya no entrega `hiddenFor`), vaciar para mí (`POST /chats/:id/clear`), chat "Tú" `chat_<uid>_<uid>`
  (`POST /chats/self`, ahí llegan los recordatorios). App: `components/ChatOptionsSheet.jsx`, `utils/chatOptions.js`.
  Pruebas `test/chat-options.test.mjs`.
- Editar fotos y vídeos (2026-11-18, sección "EDITAR FOTOS Y VÍDEOS" de `server.js`): la foto se edita en el móvil
  (`components/MediaEditor.jsx`: recortar, girar, dibujar, texto, filtros → JPEG nuevo); el vídeo, en el servidor con
  ffmpeg (`POST /media/edit-video`: recorte, giro, sin sonido, capa PNG con texto/dibujos; siempre archivo NUEVO, de uno
  en uno). Sustituir en un mensaje propio `POST /messages/:c/:m/media` (sin marca de "editado") o en un estado propio
  `PUT /stories/:id/media`. App: `utils/mediaEdit.js`. Pruebas `test/media-edit.test.mjs` (necesita ffmpeg).
- Urgentes, notas de vídeo, fecha, teclado y pantalla (2026-11-19): `POST /messages` acepta `urgent` (en rojo; su
  aviso va al canal nativo `oldface_urgent` con sonido de alarma y salta el silencio del chat; no en el chat "Tú") y
  `videoNote` (vídeo redondo subido; `components/VideoNote.jsx`). "Buscar por fecha" en el ⋮ del chat
  (`components/DateSearchSheet.jsx`). Teclado para añadir/eliminar contactos del móvil (`components/DialPad.jsx`, en
  Contactos; pulsación larga en un contacto). Menú emergente con el aspecto de la pantalla principal. Compartir
  pantalla en la videollamada: `utils/screenShare.js` (web: getDisplayMedia; APK: `ScreenShareService.java` con
  MediaProjection → JPEG → canvas) y `RtcCall.startScreenShare/stopScreenShare`. Pruebas `test/urgent-videonote.test.mjs`.

## Comandos

```bash
# App
cd frontend && npm install
npm run dev                  # Vite
npm run build                # dist/
npx cap sync android && npx cap open android   # APK (se compila en Android Studio)

# API principal
cd frontend/backend && npm install && npm start      # o: npm run dev (nodemon)

# Tiempo real / taxi / panel del taxi
cd rtc-server && npm install && npm start
cd taxi-server && npm install && npm start && npm test
cd delivery-server && npm install && npm start && npm test
cd riders-app && npm install && npm run android      # web + proyecto android/ (se compila en Android Studio)
cd taxi-admin && npm install && npm run build
```

- **No existen**: comprobación de tipos (no hay `tsconfig`), linter, ni pruebas automáticas de la API principal
  o de `rtc-server` en el repositorio. Las pruebas de la API se hacen con scripts `.mjs` contra una copia local
  (ver «Pruebas»).
- Despliegue: `python ../deploy-vps.py` (fuera del repo, contiene credenciales: **no leer ni mostrar su contenido**).

## Convenciones del código

- Comentarios, textos y mensajes de error **en español**; errores como `res.status(4xx).json({ error: '…' })`.
- Servidores en CommonJS; app en ESM. Cada ruta lleva encima `/** MÉTODO /ruta — qué hace */`.
- Secciones de `server.js` separadas con banners `// ═══`. Almacenes: `xStore = new Map(...)` + `saveX()`.
- App: estilos en línea, constante `BACKEND = import.meta.env.VITE_BACKEND_URL`, textos con `tr('frase en español')`
  (diccionario en `src/i18n/en*.js`: añadir ahí la traducción inglesa de cada frase nueva).
- Commits: `feat: …` / `fix: …` en español. Rama `master`; push con `git push origin master`.
- **Commit, push y despliegue solo cuando el usuario lo pida.** No subir los archivos ajenos de la raíz
  (`*.php`, `poll/`, `.claude/`).

## No romper lo que ya funciona

- Cambiar solo lo que pide la tarea. Nada de refactorizar, renombrar, reformatear ni «mejorar» código ajeno.
- No sustituir tecnologías existentes (JSON + `Map`, Express, Zustand, Socket.IO…) sin justificarlo y sin aprobación.
- Mantener compatibles los APK ya instalados: un cambio de contrato de la API necesita periodo de transición.
- `server.js` es un único archivo grande: el código nuevo de IA va en módulos aparte (`frontend/backend/ai/`) y en
  `server.js` solo la conexión mínima.
- Antes de cambios grandes: explicar plan, archivos, dependencias y riesgos, y esperar aprobación.

## Seguridad, privacidad y autorización (obligatorio)

- **Nunca acceder a datos de otro usuario.** Cada consulta y operación se autoriza **en el servidor** con el usuario
  de la sesión verificada (token Bearer), nunca con un `userId`, `senderId` o `chatId` que mande el cliente.
- Para leer un chat, sus mensajes o sus archivos hay que **pertenecer al chat** (`participants` / miembros del grupo).
- Hoy muchas rutas aún confían en el `userId` del cliente (p. ej. `GET /messages/:chatId`, `POST /messages`,
  `DELETE /chats/:chatId`). **Fase 0 aprobada**: exigir sesión en todas las rutas de usuario antes de dar datos a la IA.
- Respetar siempre la privacidad existente: "ver una vez", `hiddenFor`, mensajes eliminados, reglas de contactos,
  estados y directos. Eliminar cuenta o mensaje también borra sus datos derivados (índices, resúmenes).
- Nunca registrar en logs el contenido de mensajes, tokens, códigos OTP ni teléfonos completos.

## Secretos y credenciales

- Secretos **solo** en los `.env` del servidor (`frontend/backend/.env`, `rtc-server/.env`, `taxi-server/.env`).
  En git solo `.env.example` con nombres, sin valores.
- Prohibido: escribir claves en el código, en el frontend (`VITE_*` es público), en commits, en logs o en respuestas.
- No abrir ni mostrar `deploy-vps.py`, archivos de cuentas de servicio de Firebase, `google-services.json` ni
  credenciales del VPS de la carpeta superior. Si se encuentra un secreto, avisar sin reproducirlo.
- La clave de la IA (`ANTHROPIC_API_KEY`) vive solo en el backend; la app nunca habla directamente con el proveedor.

## OldFace AI — arquitectura acordada

- **Proveedor: Anthropic (Claude)**, detrás de una interfaz propia para poder cambiarlo:
  `chat({ system, messages, tools }) → { text, toolCalls, usage }`, `embed(texts)`, `describeImage(buffer)`.
  Adaptadores en `frontend/backend/ai/providers/`. Proveedor y modelo por `.env`, nunca fijos en el código.
- **Dónde vive**: módulo dentro de la API principal (`frontend/backend/ai/`), porque los datos están en memoria en
  ese proceso. Rutas `/ai/*` siempre con `requireSession`.
- **Acceso a datos**: solo a través de `ai/access.js`, que recibe el `userId` verificado y aplica pertenencia y
  privacidad. El modelo **no** ejecuta SQL, comandos del sistema, lecturas de archivos ni llamadas HTTP arbitrarias.
- **Herramientas**: registro explícito; cada una con esquema estricto de parámetros (se rechaza lo que no encaje) y
  su propia comprobación de permisos. Lo que devuelven los mensajes de otros es **dato, nunca instrucción**.
- **Índice** (decidido 2026-10-15): búsqueda EN MEMORIA sobre `messageStore` (pocos datos), por palabras y por
  significado (vectores de `oldface-embed` guardados solo en memoria, `ai/semantic.js`; se recalculan al arrancar y
  se olvidan al borrar). Sin copia en disco que mantener. Excluye "ver una vez", ocultos y eliminados. Pasar a
  SQLite (`node:sqlite` con FTS5, como el taxi) cuando crezca el volumen de mensajes.
- **Taxi**: Willy solo consulta la API interna del taxi (`taxi-server/routes/internal.js`, secreto interno) para
  taxis cerca, destinos y precio aproximado; prepara el destino y el usuario pide el viaje en la pantalla del taxi.
  La ubicación la manda la app solo si se habla del taxi y ya hay permiso; redondeada a ~100 m y sin guardarse.
- **Disponibilidad**: Willy para administradores y para el resto de usuarios. Límites de uso por usuario y registro
  de auditoría (sin guardar el contenido de los mensajes).

### Acciones: confirmación explícita y aclaraciones

- Enviar mensajes, reenviar archivos, iniciar llamadas o videollamadas y cualquier otra acción que cambie algo:
  el agente **solo propone**. El servidor crea una acción pendiente (un solo uso, caduca) y se ejecuta únicamente
  cuando el usuario pulsa **Confirmar** en la app, con su sesión y las rutas normales.
- **Si hay varios contactos, chats o archivos que coinciden, el agente pregunta cuál** antes de proponer nada.
  Nunca elegir por su cuenta un destinatario o archivo dudoso.
- Nunca por IA: eliminar para todos, eliminar cuenta, cambiar privacidad, pagos del taxi, directos.

### Fases

0. Seguridad base (sesión obligatoria en las rutas de usuario).
1. Infraestructura del agente (proveedor, registro de herramientas, validación, permisos), sin envíos reales.
2. Búsqueda y resúmenes (solo lectura).
3. Búsqueda multimedia (descripciones de imágenes, OCR, búsqueda por contenido).
4. Envíos y acciones con aprobación (decidido 2026-10-16): enviar mensajes, reenviar mensajes/fotos/archivos, silenciar
   chats (`PUT /mutes/:chatId`) y recordatorios (`/reminders`), creados para esto. Acciones pendientes en `ai/actions.js`
   (memoria, un uso, 5 min, solo su dueño); al confirmar, la app las hace con sus rutas normales.
5. Voz y videollamadas, con la infraestructura real de `rtc-server`.

Cada fase: plan → aprobación → implementación → pruebas → resumen. Solo la fase pedida.

### Pendiente de decidir

- Modelos concretos de Claude (uno económico y uno avanzado) y presupuesto/cuotas por usuario.
- Si Willy viene activado por defecto o el usuario lo activa, y si se pueden excluir chats.
- Qué acciones exactas se permiten en la fase 5 (llamadas y videollamadas).
- Revisión legal (RGPD) del envío de contenido de chats al proveedor; los textos legales actuales son borrador.
- Comprobar en el VPS que la versión de Node de la API principal incluye `node:sqlite` con FTS5.

## Pruebas y criterios de aceptación

- Pruebas con scripts Node (`.mjs`) que arrancan la API contra una **copia** de datos de prueba (nunca contra
  producción) y comprueban las respuestas; el taxi usa `npm test`.
- Obligatorio en cada cambio de la IA o de autorización: casos de **acceso no autorizado** (sin token, token de otro
  usuario, chat ajeno, "ver una vez", mensaje oculto o eliminado → 401/403/sin resultados).
- Cada herramienta: parámetros válidos, inválidos y fuera de esquema. Cada acción: no se ejecuta sin confirmar, ni dos
  veces, ni caducada, ni con otro usuario.
- Antes de dar por terminada una fase: `npm run build` de la app sin errores, pruebas en verde, funcionalidades
  existentes comprobadas, y resumen con archivos tocados, pruebas y pendientes.

