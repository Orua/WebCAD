import {defineConfig, mergeConfig} from 'vite';
import application from '../../../vite.config.mjs';
import {precisionIntegration} from './precision-integration.mjs';
import {cameraIntegration} from './camera-integration.mjs';
import {selectionIntegration} from './selection-integration.mjs';
import {measureIntegration} from './measure-integration.mjs';
import {commandsIntegration} from './commands-integration.mjs';
import {renderModesIntegration} from './render-modes-integration.mjs';
import {multiViewIntegration} from './multi-view-integration.mjs';
import {performanceIntegration} from './performance-integration.mjs';

export default defineConfig(mergeConfig(application, {
  plugins: [precisionIntegration(), cameraIntegration(), selectionIntegration(), measureIntegration(), commandsIntegration(), renderModesIntegration(), multiViewIntegration(), performanceIntegration()],
  cacheDir: 'node_modules/.vite-viewport-e',
  server: {host: '127.0.0.1', port: 16768, strictPort: true},
}));
