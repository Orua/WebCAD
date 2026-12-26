import {precisionIntegration} from './precision-integration.mjs';
import {cameraIntegration} from './camera-integration.mjs';
import {selectionIntegration} from './selection-integration.mjs';
import {measureIntegration} from './measure-integration.mjs';
import {commandsIntegration} from './commands-integration.mjs';
import {renderModesIntegration} from './render-modes-integration.mjs';
import {multiViewIntegration} from './multi-view-integration.mjs';
import {performanceIntegration} from './performance-integration.mjs';
import {spatialLineIntegration} from './spatial-line-integration.mjs';
import {transparencyIntegration} from './transparency-integration.mjs';

export const hostFiles = [
  'src/main.js',
  'src/ui.js',
  'src/viewport.js',
  'src/viewport/rectangle-selection.js',
  'src/ui/profiles/profile-editor-ui.js',
  'src/ui/profiles/profile-canvas-ui.js',
];

export function hostIntegrations() {
  return [
    precisionIntegration(), cameraIntegration(), selectionIntegration(), measureIntegration(),
    commandsIntegration(), renderModesIntegration(), multiViewIntegration(), performanceIntegration(), spatialLineIntegration(), transparencyIntegration(),
  ];
}
