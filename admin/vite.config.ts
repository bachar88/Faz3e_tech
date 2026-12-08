import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv, type Plugin, type ProxyOptions } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'

const apiProxy: Record<string, ProxyOptions> = {
  '/api': {
    target: 'http://localhost:8000',
    changeOrigin: false,
    ws: true,
    rewrite: (path) => path.replace(/^\/api/, ''),
  },
}

// Where the console is served from: `/` on its own host, `/admin/` next to the citizen app.
const BASE = process.env.VITE_BASE || '/'

const pwa = VitePWA({
  strategies: 'injectManifest',
  srcDir: 'src/sw',
  filename: 'sw.ts',
  injectRegister: false,
  registerType: 'autoUpdate',
  includeManifestIcons: false,
  manifest: {
    id: BASE,
    name: 'Faz3a Admin',
    short_name: 'Faz3a',
    description: 'Watch Faz3a work: live pins, alert waves, real timings and privacy checks.',
    lang: 'en',
    start_url: BASE,
    scope: BASE,
    display: 'standalone',
    background_color: '#F3F6F5',
    theme_color: '#F3F6F5',
    icons: [
      { src: `${BASE}icons/icon-192.png`, sizes: '192x192', type: 'image/png' },
      { src: `${BASE}icons/icon-512.png`, sizes: '512x512', type: 'image/png' },
      { src: `${BASE}icons/icon-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  },
  injectManifest: {
    globPatterns: ['**/*.{js,mjs,css,html,woff2,png,svg}'],
    globIgnores: [
      'assets/MapCanvas-*',
      'assets/maplibre-gl-worker-*',
      'assets/*-cyrillic-*',
      'assets/*-greek-*',
      'assets/*-vietnamese-*',
    ],
  },
  devOptions: { enabled: true, type: 'module', navigateFallback: 'index.html' },
})

function preconnectApi(apiBase: string | undefined): Plugin {
  return {
    name: 'faz3a:preconnect-api',
    transformIndexHtml: () =>
      apiBase && /^https?:\/\//.test(apiBase)
        ? [{ tag: 'link', attrs: { rel: 'preconnect', href: new URL(apiBase).origin }, injectTo: 'head' }]
        : [],
  }
}

export default defineConfig(({ mode }) => ({
  base: BASE,
  plugins: [react(), tailwindcss(), pwa, preconnectApi(loadEnv(mode, process.cwd(), 'VITE_').VITE_API_BASE)],
  build: {
    chunkSizeWarningLimit: 1200,
  },
  server: {
    port: 5173,
    strictPort: true,
    allowedHosts: ['.trycloudflare.com'],
    proxy: apiProxy,
  },
  preview: {
    port: 4173,
    strictPort: true,
    allowedHosts: ['.trycloudflare.com'],
    proxy: apiProxy,
  },
}))
