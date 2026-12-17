import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from 'tailwindcss';
import autoprefixer from 'autoprefixer';
import { readFileSync } from 'node:fs';

// La app comparte código con la de OldFace (../frontend/src: sesión, textos, aspecto, mapa y API).
// Las librerías son siempre las de aquí: con dos copias de React o de Zustand no funcionaría.
const { dependencies } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url)));

export default defineConfig({
  plugins: [react()],
  envDir: '../frontend',          // VITE_BACKEND_URL: la misma que OldFace
  resolve: { dedupe: Object.keys(dependencies), alias: { '@oldface': new URL('../frontend/src', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1').replace(/%20/g, ' ') } },
  css: { postcss: { plugins: [tailwindcss({ content: ['./index.html', './src/**/*.jsx'], darkMode: 'class' }), autoprefixer()] } },
  server: { port: 5175, fs: { allow: ['..'] } },
  build: { chunkSizeWarningLimit: 2000 },
});
