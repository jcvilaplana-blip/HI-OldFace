/**
 * Prepara el proyecto Android de Riders OldFace (android/ no está en git): se puede repetir las veces que haga falta.
 *   npm run android      compila la web, crea o actualiza android/ y lo deja listo para Android Studio
 * El google-services.json se copia tal cual desde la carpeta de Firebase (RIDERS_FIREBASE para otra ruta); nunca va a git.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = path.dirname(fileURLToPath(import.meta.url)), main = path.join(root, 'android/app/src/main'), shared = path.join(root, '../frontend/android/app/src/main/res/raw');
const sh = (c) => execSync(c, { cwd: root, stdio: 'inherit' });
const write = (f, s) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, s); };

if (!fs.existsSync(path.join(root, 'android/app/build.gradle'))) sh('npx cap add android');
else sh('npx cap sync android');

// ── Nombre en Android Studio y del APK (riders-oldface-debug.apk / -release.apk): así no se confunde con el de OldFace ──
const NAME = 'riders-oldface', settings = path.join(root, 'android/settings.gradle'), gradle = path.join(root, 'android/app/build.gradle');
const sg = fs.readFileSync(settings, 'utf8'), bg = fs.readFileSync(gradle, 'utf8');
if (!sg.includes('rootProject.name')) fs.writeFileSync(settings, `rootProject.name = '${NAME}'\n${sg}`);
if (!bg.includes('archivesName')) fs.writeFileSync(gradle, bg.replace(/(apply plugin: 'com.android.application'\r?\n)/, `$1\nbase { archivesName = '${NAME}' }\n`));

// ── Permisos ──
const manifest = path.join(main, 'AndroidManifest.xml');
let xml = fs.readFileSync(manifest, 'utf8');
for (const p of ['ACCESS_COARSE_LOCATION', 'ACCESS_FINE_LOCATION', 'FOREGROUND_SERVICE', 'FOREGROUND_SERVICE_LOCATION', 'POST_NOTIFICATIONS', 'VIBRATE', 'CAMERA'])
  if (!xml.includes(`permission.${p}"`)) xml = xml.replace('</manifest>', `    <uses-permission android:name="android.permission.${p}" />\n</manifest>`);
if (!xml.includes('android.hardware.camera"')) xml = xml.replace('</manifest>', '    <uses-feature android:name="android.hardware.camera" android:required="false" />\n</manifest>');
xml = xml.replace('android:allowBackup="true"', 'android:allowBackup="false"');   // la sesión no sale del móvil
fs.writeFileSync(manifest, xml);

// ── Notificación fija mientras está conectado ──
const strings = path.join(main, 'res/values/strings.xml');
let st = fs.readFileSync(strings, 'utf8');
for (const [k, v] of Object.entries({ channel_name: 'Conectado para repartir', icon: 'drawable/ic_stat_rider', color: '#3D5A80' }))
  if (!st.includes(`geolocation_notification_${k}`)) st = st.replace('</resources>', `    <string name="capacitor_background_geolocation_notification_${k}">${v}</string>\n</resources>`);
fs.writeFileSync(strings, st);
write(path.join(main, 'res/drawable/ic_stat_rider.xml'), `<vector xmlns:android="http://schemas.android.com/apk/res/android" android:width="24dp" android:height="24dp" android:viewportWidth="24" android:viewportHeight="24">
    <path android:fillColor="#FFFFFFFF" android:pathData="M19,7c0,-1.1 -0.9,-2 -2,-2h-3v2h3v2.65L13.52,14H10V9H6c-2.21,0 -4,1.79 -4,4v3h2c0,1.66 1.34,3 3,3s3,-1.34 3,-3h4.48L19,10.35V7zM7,17c-0.55,0 -1,-0.45 -1,-1h2c0,0.55 -0.45,1 -1,1zM5,6h5v2H5zM19,13c-1.66,0 -3,1.34 -3,3s1.34,3 3,3 3,-1.34 3,-3 -1.34,-3 -3,-3zM19,17c-0.55,0 -1,-0.45 -1,-1s0.45,-1 1,-1 1,0.45 1,1 -0.45,1 -1,1z" />
</vector>
`);

// ── Sonidos, canales de aviso, pantalla completa y teclado (igual que en la app de OldFace) ──
for (const f of ['urgent_sound.wav', 'message_sound.wav']) { fs.mkdirSync(path.join(main, 'res/raw'), { recursive: true }); fs.copyFileSync(path.join(shared, f), path.join(main, 'res/raw', f)); }
write(path.join(main, 'java/com/oldface/riders/MainActivity.java'), `package com.oldface.riders;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.media.AudioAttributes;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.BridgeActivity;

/** Generado por setup-android.mjs: los cambios se hacen allí */
public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        channels();
        // Sin esto Android pone su barra de título, con la imagen de arranque detrás. La ventana no se toca antes de super.onCreate
        setTheme(R.style.AppTheme_NoActionBar);
        super.onCreate(savedInstanceState);
        if (getSupportActionBar() != null) getSupportActionBar().hide();
        WindowCompat.setDecorFitsSystemWindows(getWindow(), false);
        getWindow().setStatusBarColor(0);
        getWindow().setNavigationBarColor(0);
        WindowCompat.getInsetsController(getWindow(), getWindow().getDecorView()).setAppearanceLightStatusBars(false);   // la cabecera es azul
        // Pantalla completa: Android no encoge la ventana con el teclado, se acorta la web lo que mide
        ViewCompat.setOnApplyWindowInsetsListener((View) getBridge().getWebView().getParent(), (v, insets) -> {
            v.setPadding(v.getPaddingLeft(), v.getPaddingTop(), v.getPaddingRight(), insets.getInsets(WindowInsetsCompat.Type.ime()).bottom);
            return insets;
        });
    }

    /** Los mismos nombres de canal que usa el servidor de OldFace */
    private void channels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = getSystemService(NotificationManager.class);
        String raw = "android.resource://" + getPackageName() + "/raw/";
        NotificationChannel offers = new NotificationChannel("oldface_urgent", "Pedidos nuevos", NotificationManager.IMPORTANCE_HIGH);
        offers.setDescription("Suena aunque el móvil esté en silencio");
        offers.setSound(Uri.parse(raw + "urgent_sound"), new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ALARM).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        offers.enableVibration(true);
        offers.setVibrationPattern(new long[]{0, 400, 150, 400, 150, 400});
        offers.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(offers);
        NotificationChannel info = new NotificationChannel("oldface_messages", "Avisos", NotificationManager.IMPORTANCE_HIGH);
        info.setSound(Uri.parse(raw + "message_sound"), new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
        info.enableVibration(true);
        nm.createNotificationChannel(info);
    }
}
`);

// ── Icono: el logo de OldFace sobre blanco (como su icono), con el nombre de la app ──
const sharp = (await import('sharp')).default, assets = path.join(root, 'assets');
fs.mkdirSync(assets, { recursive: true });
const logo = async (size, w, dy, text) => sharp({ create: { width: size, height: size, channels: 4, background: '#ffffff' } }).composite([
  { input: await sharp(path.join(root, 'public/logo-oldface.png')).resize({ width: w, height: w, fit: 'contain', background: { r: 0, g: 0, b: 0, alpha: 0 } }).toBuffer(), left: Math.round((size - w) / 2), top: Math.round((size - w) / 2 - dy) },
  { input: Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}"><text x="50%" y="${size / 2 + w / 2 - dy + text * 0.75}" text-anchor="middle" font-family="Arial, Helvetica, sans-serif" font-weight="bold" font-size="${text}" letter-spacing="${text * 0.08}" fill="#3D5A80">RIDERS</text></svg>`), left: 0, top: 0 },
]).png().toBuffer();
fs.writeFileSync(path.join(assets, 'icon-only.png'), await logo(1024, 620, 70, 150));
fs.writeFileSync(path.join(assets, 'icon-foreground.png'), await logo(1024, 430, 60, 105));   // Android recorta los bordes
fs.writeFileSync(path.join(assets, 'icon-background.png'), await sharp({ create: { width: 1024, height: 1024, channels: 4, background: '#ffffff' } }).png().toBuffer());
for (const f of ['splash.png', 'splash-dark.png']) fs.writeFileSync(path.join(assets, f), await logo(2732, 620, 60, 130));
sh('npx capacitor-assets generate --android --assetPath assets');

// ── Firebase (avisos) ──
const fb = process.env.RIDERS_FIREBASE || path.join(root, '../../../firebase/google-services.json');
if (fs.existsSync(fb)) fs.copyFileSync(fb, path.join(root, 'android/app/google-services.json'));
else console.warn('\nFalta google-services.json: la app funciona, pero sin avisos.');
// Dónde está el SDK de Android: lo mismo que usa la app de OldFace
const local = path.join(root, 'android/local.properties'), theirs = path.join(root, '../frontend/android/local.properties');
if (!fs.existsSync(local) && fs.existsSync(theirs)) fs.copyFileSync(theirs, local);
console.log('\nListo. Para abrirlo: npx cap open android');
