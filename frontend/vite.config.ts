import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig({
    server: {
      host: '0.0.0.0',
      port: 3000,
      //allowedHosts: ['your-hetzner-domain.com'],
      proxy: {
        '/api': 'http://localhost:8080',
        '/chat': {
          target: 'ws://localhost:8080',
          ws: true,
          secure: false
        }
      }
    }
  });