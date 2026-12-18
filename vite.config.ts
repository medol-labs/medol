import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import path from 'node:path';
import { defineConfig } from 'vite';

export default defineConfig({
  define: process.env.MEDOL_PROJECT_ROOT
    ? {
        'import.meta.env.VITE_WORKSPACE_API_BASE_URL': JSON.stringify('/api/modeling'),
        'import.meta.env.MEDOL_PROJECT_MODE': 'true'
      }
    : {},
  plugins: [tanstackStart(), react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    }
  },
  server: {
    port: 5172,
    allowedHosts: ['host.docker.internal'],
    watch: {
      ignored: ['**/data/**']
    }
  }
});
