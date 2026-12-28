import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import {RECOVERY_KEYS, recoveryIndexEntry} from '../../src/recovery-discovery.js';
import {assertDocumentCapacity} from '../../src/document-limits.js';
import {recordTimeline, validateTimeline} from '../../src/document-timeline.js';
import {validateMaterialSettings} from '../../src/material-density.js';
import {validateMetalMaterials} from '../../src/metal-presets.js';
import {validateReliefDesigns} from '../../src/relief-design-drafts.js';
import {validateSurfaceAssets} from '../../src/surface-textures.js';
import {createReferenceSystem, validateReferenceSystem, validateResolvedPlacement} from '../../src/work-frame.js';

export function recoveryRuntime({records = new Map(), rebuild, document, instance = 'test-instance'} = {}) {
  const source = readFileSync(process.env.WEBCAD_TEST_MAIN_SOURCE ??
    new URL('../../src/main.js', import.meta.url), 'utf8');
  const section = (opening, closing) => {
    const start = source.indexOf(opening), end = source.indexOf(closing, start);
    assert.ok(start >= 0 && end > start, opening);
    return source.slice(start, end);
  };
  const db = {transaction: (_name, mode) => {
    const tx = {objectStore: () => ({
      put(value, key) {
        assert.equal(mode, 'readwrite');
        records.set(key, structuredClone(value));
        queueMicrotask(() => tx.oncomplete());
      },
      get(key) {
        const request = {result: structuredClone(records.get(key))};
        queueMicrotask(() => request.onsuccess());
        return request;
      },
    })};
    return tx;
  }};
  const context = {
    RECOVERY_KEYS, recoveryIndexEntry, assertDocumentCapacity, validateReliefDesigns,
    validateMaterialSettings, validateMetalMaterials, validateSurfaceAssets,
    createReferenceSystem, validateReferenceSystem, validateResolvedPlacement,
    validateTimedTimeline: validateTimeline, recordTimedTimeline: recordTimeline,
    loadMaterialSettings: () => validateMaterialSettings(),
    clone: structuredClone, Date, crypto, rebuild,
    dbPromise: Promise.resolve(db), documentModel: document, documentInstanceId: instance, revision: 0,
    busy: false, previewNext: null, dirty: false, requestedDocumentHold: null,
    persistenceCheckpoint: 'pending', undoStack: [], redoStack: [], projectFileHandle: null,
    ui: {hasActiveTask: () => false}, pageAPI: {getState: () => ({context: {}})},
    refresh() {}, setStatus() {}, debugJournal: {record() {}}, sessionStorage: {setItem() {}},
  };
  vm.createContext(context);
  vm.runInContext(
    section('function validateDocument(', '// 打开 replaces') +
    section('async function persistRecoverySnapshot(', 'async function loadLatestRecovery(') +
    section('async function recoverUnsavedProject(', 'async function restoreUnsavedProject('),
    context,
  );
  return context;
}
