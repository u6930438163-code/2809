import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig} from 'vite';

export default defineConfig(() => {
  return {
    define: {
      'import.meta.env.VITE_MITEK_SHA': JSON.stringify(process.env.WORKERS_CI_COMMIT_SHA ?? ''),
    },
    plugins: [
      react(),
      tailwindcss(),
      // Copies src/assets into dist/ so root-relative URLs like
      // "/src/assets/images/..." (e.g. generate_image output) still resolve
      // in production builds. Do not remove.
      {
        name: 'copy-unbundled-src-assets',
        apply: 'build',
        closeBundle(error?: Error): void {
          if (error) {
            return;
          }
          const distDir = path.resolve(import.meta.dirname, 'dist');
          const srcAssets = path.resolve(import.meta.dirname, 'src/assets');
          const distAssets = path.resolve(distDir, 'src/assets');
          if (fs.existsSync(distDir) && fs.existsSync(srcAssets)) {
            fs.cpSync(srcAssets, distAssets, {recursive: true, force: true});
          }
        },
      },
    ],
    resolve: {
      dedupe: ['three'],
      alias: {
        '@': path.resolve(import.meta.dirname, '.'),
      },
    },
    build: {
      target: 'es2020',
      modulePreload: false,
    },
    optimizeDeps: {
      include: [
        'react',
        'react/jsx-runtime',
        'react/jsx-dev-runtime',
        'react-dom',
        'react-dom/client',
        'lucide-react',
        'three',
        'three/addons/controls/OrbitControls.js',
        'three/addons/environments/RoomEnvironment.js',
        '@google/genai',
        'recharts',
        'react-markdown',
        'remark-gfm',
        '@novnc/novnc',
      ],
    },
    server: {
      allowedHosts: [
        'localhost',
        '127.0.0.1',
        '::1',
        '.run.app',
        '.usercontent.goog',
        '.googleusercontent.com',
        'aistudio.google.com',
        ...((process.env.ALLOWED_HOSTS ?? '')
          .split(',')
          .map((host) => host.trim())
          .filter(Boolean)),
      ],
      // HMR and Vite WebSocket stay disabled unless ENABLE_HMR=true
      // to prevent background/iframe disconnects, file writes, or dep scans from triggering sudden page reloads.
      hmr: process.env.ENABLE_HMR === 'true',
      ws: process.env.ENABLE_HMR === 'true' ? undefined : (false as const),
      watch:
        process.env.ENABLE_HMR === 'true'
          ? {
              ignored: [
                '**/data/**',
                '**/.git/**',
                '**/node_modules/**',
              ],
            }
          : null,
    },
  };
});
