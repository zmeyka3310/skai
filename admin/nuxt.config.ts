import tailwindcss from '@tailwindcss/vite'

export default defineNuxtConfig({
  compatibilityDate: '2025-11-01',
  devtools: { enabled: false },
  app: {
    baseURL: '/admin/',
    head: { title: 'SKAI · Центр аналитики', htmlAttrs: { lang: 'ru' }, meta: [{ name: 'robots', content: 'noindex, nofollow' }] },
  },
  css: ['~/assets/dashboard.css'],
  vite: { plugins: [tailwindcss()] },
  nitro: { experimental: { websocket: true } },
  routeRules: { '/**': { headers: { 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Cache-Control': 'no-store' } } },
})
