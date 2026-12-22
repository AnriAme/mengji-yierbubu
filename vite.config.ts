import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    outDir: 'dist/frontend',
    rollupOptions: {
      input: ['index.html', 'dashboard.html', 'weather-detail.html', 'pet-menu.html', 'update.html', 'voice-widgets.html'],
    },
  },
  server: {
    host: '127.0.0.1',
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ['**/src-tauri/**', '**/KuroCat/**', '**/study/**'],
    },
  },
});
