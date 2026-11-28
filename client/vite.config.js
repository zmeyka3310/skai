import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// Один самодостаточный IIFE-файл: Vue, Lottie и маскот внутри.
// Хост-странице нужен только <script defer src=".../inject.js">.
export default defineConfig({
  plugins: [vue()],
  // Демо-движок с заготовленными ответами попадает в бандл только по флагу SKAI_DEMO=1
  // (локальный стенд). Прод-сборка — только живой API.
  define: {
    'process.env.NODE_ENV': '"production"',
    __SKAI_DEMO__: JSON.stringify(process.env.SKAI_DEMO === '1'),
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    cssCodeSplit: false,
    minify: 'esbuild',
    lib: {
      entry: 'src/inject.js',
      formats: ['iife'],
      name: 'SkaiChatWidget',
      fileName: () => 'inject.js',
    },
  },
});
