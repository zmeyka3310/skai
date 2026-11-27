import { defineNitroConfig } from 'nitropack/config';

export default defineNitroConfig({
  srcDir: 'server',
  // Bun runs this adapter without the Bun preset's eager request-body buffering.
  preset: 'node-server',
  errorHandler: '~/error',
  compatibilityDate: '2026-11-27',
  typescript: { strict: true },
});
