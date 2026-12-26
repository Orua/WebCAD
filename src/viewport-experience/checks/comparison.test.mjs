import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createFrameComparison, frameDifferences} from '../comparison/frame-comparison.js';

const camera = {position: [0, 0, 20], target: [0, 0, 0], up: [0, 1, 0], orientation: [0, 0, 0, 1],
  aspect: 1.25, projection: 'orthographic', orthographicHeightMm: 36,
  section: {enabled: false, axis: 'Z', position: 0}};
const doc = {documentId: 'a', documentInstanceId: 'b', revision: 1};
const a = {...doc, camera, width: 1000, height: 800};

test('frame matching accepts another revision and rejects another document, projection or resolution', () => {
  assert.deepEqual(frameDifferences(a, {...a, revision: 3}), []);
  assert.deepEqual(frameDifferences(a, {...a, documentInstanceId: 'c', width: 900,
    camera: {...camera, aspect: 1.125, projection: 'perspective'}}), ['document', 'projection', 'aspect', 'resolution']);
});

function fixture(encode) {
  const state = {...doc};
  const canvas = {width: a.width, height: a.height};
  const viewport = {
    renderer: {domElement: canvas, getContext: () => ({isContextLost: () => false})},
    camera: {isOrthographicCamera: true, aspect: 1.25,
      quaternion: {toArray: () => camera.orientation}, updateMatrixWorld() {}},
    cameraPose: () => camera,
    renderFrame() {},
    displayState: () => ({status: 'rendered', rendered: {...state}}),
  };
  return {
    state, canvas,
    api: createFrameComparison({viewport, getContext: () => state, restoreCamera: async () => {},
      encode: encode ?? (async () => new Blob(['test'], {type: 'image/png'}))}),
  };
}

test('reject changes during encoding; clear revokes both published image URLs', async () => {
  let complete;
  const pending = fixture(() => new Promise(resolve => { complete = resolve; }));
  const task = pending.api.capture('A');
  pending.state.revision++;
  complete(new Blob(['pixels']));
  await assert.rejects(task, {code: 'COMPARE_CAPTURE_STALE'});
  const {api, canvas, state} = fixture();
  const first = await api.capture('A');
  canvas.width--;
  await assert.rejects(api.capture('B'), {code: 'COMPARE_FRAME_MISMATCH', details: ['resolution']});
  canvas.width++;
  state.revision++;
  const second = await api.capture('B');
  assert.equal(second.revision, 2);
  assert.equal(await (await fetch(first.url)).text(), 'test');
  api.clear();
  assert.deepEqual(api.read(), {});
  await assert.rejects(fetch(first.url));
  await assert.rejects(fetch(second.url));
});

test('comparison feedback never returns a URL, a detached instance or an image replaced during readback',async()=>{
  const {state,api}=fixture();
  await api.capture('A');
  state.revision++;
  assert.equal(api.metadata('A').revision,1);
  assert(!('url' in api.metadata('A')));
  const prior=state.documentInstanceId;state.documentInstanceId='different';
  assert.equal(api.metadata('A'),null);
  await assert.rejects(api.readImage({comparisonSlot:'A'}),{code:'EVIDENCE_UNAVAILABLE'});
  state.documentInstanceId=prior;
  const original=globalThis.FileReader;
  try{
    globalThis.FileReader=class{readAsDataURL(){queueMicrotask(()=>{this.result='data:image/png;base64,AA==';this.onload();});}};
    const inflight=api.readImage({comparisonSlot:'A'});
    api.clear();
    await assert.rejects(inflight,{code:'EVIDENCE_SUPERSEDED'});
    assert.equal(api.metadata('A'),null);
  }finally{if(original===undefined)delete globalThis.FileReader;else globalThis.FileReader=original;}
});
