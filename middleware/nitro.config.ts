import { defineNitroConfig } from 'nitropack/config';

export default defineNitroConfig({
  srcDir: 'server',
  preset: 'node-server',
  errorHandler: '~/error',
  compatibilityDate: '2026-11-27',
  typescript: { strict: true },
});
