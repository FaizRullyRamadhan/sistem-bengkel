import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      injectRegister: false, // didaftarkan manual di src/main.jsx
      includeAssets: ['icon.svg'],
      manifest: {
        name: 'Sistem Bengkel',
        short_name: 'Bengkel',
        description: 'Manajemen bengkel mobil: antrian, SPK, estimasi, sparepart',
        lang: 'id',
        theme_color: '#1f2933',
        background_color: '#f4f2ee',
        display: 'standalone',
        start_url: '/',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        navigateFallback: '/index.html',
        runtimeCaching: [
          {
            // Data terakhir dari Supabase tetap bisa dibaca saat offline (hanya baca).
            urlPattern: ({ url, request }) => url.hostname.endsWith('.supabase.co') && url.pathname.startsWith('/rest/') && request.method === 'GET',
            handler: 'NetworkFirst',
            options: { cacheName: 'supabase-data', networkTimeoutSeconds: 6, expiration: { maxEntries: 300, maxAgeSeconds: 60 * 60 * 24 * 3 } },
          },
        ],
      },
    }),
  ],
})
