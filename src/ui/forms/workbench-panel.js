import {renderWorkbenchFields} from '../../workbench/fields.js';
import {createWorkbenchLibrary} from './workbench-definition-library.js';

export function showWorkbenchPanel({openDialog, element, button, addField}) {
  const dialog = openDialog('脚本工作台', '修改参数可在画布预览。点击应用后写入工程历史。', {returnToSelect: true});
  const api = window.webcad.api;
  const root = element('div', {class: 'workbench-panel stack'});
  const status = element('pre', {class: 'report', role: 'status', style: 'white-space:pre-wrap;max-height:120px;overflow:auto'});
  const form = element('form', {class: 'stack workbench-param-form'});
  const sourceBox = element('textarea', {class: 'workbench-source', rows: '8', spellcheck: 'false', placeholder: 'defineWorkbench({...})'});
  const instances = element('select', {'aria-label': '工作台实例'});
  form.addEventListener('submit', event => event.preventDefault());
  let workbenchId;
  let draftHash;
  let parameterHash;
  let runId;
  let fields;
  let controls;
  let timer;
  let task;
  let scheduled;
  let generation = 0;
  let closed = false;

  const setStatus = text => { status.textContent = text; };
  const call = async (action, input = {}) => {
    const result = await api.workbench[action]({context: api.createRequestContext(), ...input});
    if (result.status === 'failed') throw Object.assign(new Error(result.error.message), result.error);
    return result;
  };
  const write = (action, input) => call(action, {...input, idempotencyKey: crypto.randomUUID()});

  function render(spec, values) {
    fields = spec;
    controls = renderWorkbenchFields(addField, form, fields, values, {element, button, onChange: queuePreview});
  }

  async function reload() {
    if (!workbenchId) {
      sourceBox.value = '';
      draftHash = null;
      render([], {});
      setStatus('粘贴源码，或通过页面 API 创建工作台。');
      return;
    }
    const read = await call('read', {workbenchId});
    draftHash = read.draftSourceHash;
    sourceBox.value = read.source || '';
    render(read.fields || [], read.parameters || {});
    setStatus(`${read.title} · 已应用输出 ${read.outputs?.length || 0}`);
  }

  async function loadInstances(selected) {
    const {items} = await call('list');
    instances.replaceChildren(new Option('新建工作台', ''), ...items.map(item => new Option(item.title, item.workbenchId)));
    workbenchId = selected ?? items[0]?.workbenchId;
    instances.value = workbenchId || '';
    await reload();
    library.selectionChanged();
  }

  function invalidate() {
    clearTimeout(timer);
    scheduled = null;
    runId = null;
    return ++generation;
  }

  function queuePreview(values, delay = 280) {
    const at = invalidate();
    timer = setTimeout(() => {
      scheduled = {at, values};
      void drain();
    }, delay);
  }

  async function drain() {
    if (task || closed || !workbenchId) return;
    while (scheduled && !closed) {
      const {at, values} = scheduled;
      const id = workbenchId;
      scheduled = null;
      task = (async () => {
        const changed = await write('setParameters', {workbenchId: id, parameters: values});
        if (at !== generation) return;
        if (JSON.stringify(changed.fields) !== JSON.stringify(fields)) render(changed.fields, changed.parameters);
        setStatus('正在计算预览…');
        const preview = await write('preview', {workbenchId: id});
        if (at !== generation) return;
        runId = preview.runId;
        parameterHash = preview.parameterHash;
        setStatus([`已预览 ${preview.outputs.length} 个输出`, ...preview.outputs.map(item =>
          `${item.key} · Zmax ${item.bounds?.max[2]?.toFixed(3) ?? '—'} mm`)].join('\n'));
      })();
      try { await task; }
      catch (error) { if (at === generation) setStatus(`预览失败。${error.message}`); }
      finally { task = null; }
    }
  }

  async function cancel() {
    invalidate();
    if (workbenchId) await call('cancel', {workbenchId});
  }

  instances.addEventListener('change', async () => {
    const selected = instances.value;
    try {
      await cancel();
      await task?.catch(() => {});
      workbenchId = selected;
      await reload();
      library.selectionChanged();
    } catch (error) { setStatus(error.message); }
  });
  dialog._onClose = () => {
    closed = true;
    void cancel().catch(() => {});
  };

  const saveSource = button('写入源码', async () => {
    const source = sourceBox.value;
    if (!source.trim()) { setStatus('请粘贴 defineWorkbench 源码。'); return; }
    try {
      await cancel();
      await task?.catch(() => {});
      const written = await write('putScript', {source, expectedSourceHash: draftHash || '', ...(workbenchId ? {workbenchId} : {})});
      await loadInstances(written.workbenchId);
      queuePreview(controls.getValues(), 0);
    } catch (error) { setStatus(`写入失败。${error.message}`); }
  }, 'secondary');
  const preview = button('预览', () => { if (controls && workbenchId) queuePreview(controls.getValues(), 0); }, 'secondary');
  const discard = button('取消预览', async () => {
    try { await cancel(); setStatus('已取消预览。'); }
    catch (error) { setStatus(error.message); }
  }, 'secondary');
  const apply = button('应用', async () => {
    if (!runId || task) { setStatus('请先完成当前参数预览。'); return; }
    const id = runId;
    runId = null;
    try {
      const receipt = await write('apply', {workbenchId, runId: id, expectedSourceHash: draftHash, expectedParameterHash: parameterHash});
      setStatus(`已应用 ${receipt.createdFeatureIds.length} 个输出，重建 ${receipt.rebuiltBodyIds.length} 个当前实体。`);
    } catch (error) { setStatus(`应用失败。${error.message}`); }
  }, 'primary');

  const sourceLabel = element('label', {class: 'field'});
  sourceLabel.append(element('span', {}, '源码'), sourceBox);
  const footer = element('div', {class: 'dialog-footer wide'});
  footer.append(saveSource, preview, discard, apply);
  const library=createWorkbenchLibrary({element,button,call,write,loadInstances,currentInstance:()=>workbenchId,setStatus});
  root.append(instances, sourceLabel, form, status, footer,library.root);
  dialog.append(root);
  void loadInstances().catch(error => setStatus(error.message));
}
