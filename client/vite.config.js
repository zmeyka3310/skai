import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';

// Один самодостаточный IIFE-файл: Vue, Lottie и маскот внутри.
// Хост-странице нужен только <script defer src=".../inject.js">.
export default defineConfig({
  plugins: [vue()],
  define: { 'process.env.NODE_ENV': '"production"' },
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
