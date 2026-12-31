import path from 'node:path';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const apiTarget = process.env.WORKFLOW_APPS_DEV_API_ORIGIN || 'http://127.0.0.1:4173';

export default defineConfig({
  root: __dirname,
  base: '/workflow-apps-ui/',
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5175,
    strictPort: true,
    proxy: {
      '/api/workflow-apps': {
        target: apiTarget,
        changeOrigin: true,
      },
      '/api/health': {
        target: apiTarget,
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: path.resolve(__dirname, 'dist'),
    emptyOutDir: true,
    sourcemap: false,
  },
});
