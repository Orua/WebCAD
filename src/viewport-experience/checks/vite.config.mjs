import {defineConfig, mergeConfig} from 'vite';
import application from '../../../vite.config.mjs';
import {precisionIntegration} from './precision-integration.mjs';
import {cameraIntegration} from './camera-integration.mjs';
import {selectionIntegration} from './selection-integration.mjs';

export default defineConfig(mergeConfig(application, {
  plugins: [precisionIntegration(), cameraIntegration(), selectionIntegration()],
  cacheDir: 'node_modules/.vite-viewport-e',
  server: {host: '127.0.0.1', port: 16768, strictPort: true},
}));
