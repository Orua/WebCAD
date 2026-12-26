import {defineConfig, mergeConfig} from 'vite';
import application from '../../../vite.config.mjs';
import {hostIntegrations} from './host-integrations.mjs';

export default defineConfig(mergeConfig(application, {
  plugins: hostIntegrations(),
  cacheDir: 'node_modules/.vite-viewport-e',
  server: {host: '127.0.0.1', port: 16768, strictPort: true},
}));
