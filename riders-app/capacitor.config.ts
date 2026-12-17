import { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.oldface.riders',
  appName: 'Riders OldFace',
  webDir: 'dist',
  server: { androidScheme: 'https' },
  plugins: {
    // Con la app abierta no sale el aviso: suena la alarma de la propia pantalla
    PushNotifications: { presentationOptions: [] }
  },
  android: {
    backgroundColor: '#3D5A80',
    allowMixedContent: false,
    // Sin esto Android corta la ubicación a los 5 minutos con la app en segundo plano
    useLegacyBridge: true
  }
};

export default config;
