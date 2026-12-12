import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import legacy from '@vitejs/plugin-legacy';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,
      manifest: {
        name: 'Cinelar TV',
        short_name: 'Cinelar',
        description: 'Catálogo e reprodução do Cinelar para Smart TV',
        display: 'standalone',
        orientation: 'landscape',
        background_color: '#0B0B0A',
        theme_color: '#0B0B0A'
      },
      workbox: {
        navigateFallback: 'index.html',
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: ({ request }) => request.mode === 'navigate',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'cinelar-tv-pages',
              networkTimeoutSeconds: 3,
              expiration: { maxEntries: 4, maxAgeSeconds: 24 * 60 * 60 }
            }
          },
          {
            urlPattern: /\.(?:js|css|woff2?|png|jpe?g|webp|svg)$/i,
            handler: 'CacheFirst',
            options: {
              cacheName: 'cinelar-tv-assets',
              expiration: { maxEntries: 100, maxAgeSeconds: 30 * 24 * 60 * 60 }
            }
          }
        ]
      }
    }),
    legacy({ targets: ['chrome >= 57'] })
  ],
  base: './', // Essencial para rodar como arquivo local ou empacotado no Tizen (.wgt)
  server: {
    port: 3000,
    host: true
  },
  build: {
    target: ['chrome69', 'safari12'],
    outDir: 'dist',
    assetsDir: 'assets',
    sourcemap: false,
    minify: 'terser',
    terserOptions: {
      compress: {
        drop_console: false,
        drop_debugger: true
      }
    },
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
            return 'react-vendor';
          }
          if (id.includes('node_modules/framer-motion')) {
            return 'motion';
          }
        }
      }
    }
  }
});
