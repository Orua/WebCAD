import {renderWorkbenchFields} from '../../workbench/fields.js';

/**
 * Operable script-workbench panel: shared field controls, live preview, apply/cancel.
 */
export function showWorkbenchPanel({getState, openDialog, element, button, addField, emit, closeDialog}) {
  const dialog = openDialog('脚本工作台', '编辑脚本定义的参数；改动立即在画布预览，点应用才写入工程历史。', {returnToSelect: true, wide: true});
  const root = element('div', {class: 'workbench-panel stack'});
  const status = element('pre', {class: 'report', style: 'white-space:pre-wrap;max-height:120px;overflow:auto'});
  const form = element('form', {class: 'stack workbench-param-form'});
  const sourceBox = element('textarea', {class: 'workbench-source', rows: '8', spellcheck: 'false', placeholder: 'defineWorkbench({...})'});
  let workbenchId = null;
  let runId = null;
  let fields = [];
  let fieldCtl = null;
  let debounce = null;
  let busy = false;

  async function ctx() {
    const api = window.webcad.api;
    return api.createRequestContext();
  }

  function setStatus(text) { status.textContent = text || ''; }

  async function loadList() {
    const api = window.webcad.api;
    const list = await api.workbench.list({context: await ctx()});
    const items = list.items || [];
    if (!items.length) {
      setStatus('尚无工作台实例。可通过 API putScript 写入，或粘贴源码后创建。');
      return;
    }
    workbenchId = items[0].workbenchId;
    await reload();
  }

  async function reload() {
    if (!workbenchId) return;
    const api = window.webcad.api;
    const read = await api.workbench.read({context: await ctx(), workbenchId});
    fields = read.fields || [];
    sourceBox.value = read.activeSource || read.source || read.draftSource || '';
    fieldCtl = renderWorkbenchFields(addField, form, fields, read.parameters || {}, {
      element, button,
      onChange: (values) => schedulePreview(values),
    });
    setStatus(`实例 ${workbenchId}\n字段 ${fields.length} · 输出 ${(read.outputs || []).length}\n草稿哈希 ${read.draftSourceHash || read.sourceHash || ''}`);
  }

  function schedulePreview(values) {
    clearTimeout(debounce);
    debounce = setTimeout(() => previewWith(values), 280);
  }

  async function previewWith(values) {
    if (!workbenchId || busy) return;
    const api = window.webcad.api;
    busy = true;
    try {
      await api.workbench.setParameters({
        context: await ctx(),
        workbenchId,
        parameters: values,
        idempotencyKey: crypto.randomUUID(),
      });
      const preview = await api.workbench.preview({
        context: await ctx(),
        workbenchId,
        idempotencyKey: crypto.randomUUID(),
      });
      runId = preview.runId;
      const heights = (preview.outputs || []).map((o) => {
        const z = o.bounds?.max?.[2];
        return `${o.key || o.name}: Zmax=${z == null ? '—' : Number(z).toFixed(3)}`;
      });
      setStatus(`预览 ${preview.runId}\n输出 ${preview.outputs?.length || 0}\n${heights.join('\n')}`);
    } catch (error) {
      setStatus(`预览失败：${error?.message || error}`);
      runId = null;
    } finally {
      busy = false;
    }
  }

  const createBtn = button('用源码创建/更新', async () => {
    const api = window.webcad.api;
    const source = sourceBox.value.trim();
    if (!source) { setStatus('请粘贴 defineWorkbench 源码'); return; }
    try {
      const receipt = await api.workbench.putScript({
        context: await ctx(),
        workbenchId: workbenchId || undefined,
        source,
        expectedSourceHash: '',
        title: '脚本工作台',
        idempotencyKey: crypto.randomUUID(),
      });
      workbenchId = receipt.workbenchId;
      await reload();
      if (fieldCtl) await previewWith(fieldCtl.getValues());
    } catch (error) {
      setStatus(`写入失败：${error?.message || error}`);
    }
  }, 'secondary');

  const previewBtn = button('预览', async () => {
    if (fieldCtl) await previewWith(fieldCtl.getValues());
  }, 'secondary');

  const applyBtn = button('应用', async () => {
    if (!workbenchId || !runId) { setStatus('请先成功预览'); return; }
    const api = window.webcad.api;
    try {
      const read = await api.workbench.read({context: await ctx(), workbenchId});
      const receipt = await api.workbench.apply({
        context: await ctx(),
        workbenchId,
        runId,
        expectedSourceHash: read.draftSourceHash || read.sourceHash,
        expectedParameterHash: read.parameterHash,
        idempotencyKey: crypto.randomUUID(),
      });
      runId = null;
      setStatus(`已应用 · 实体 ${(receipt.createdBodyIds || []).join(', ')}`);
      await reload();
    } catch (error) {
      setStatus(`应用失败：${error?.message || error}`);
    }
  }, 'primary');

  const cancelBtn = button('取消预览', async () => {
    const api = window.webcad.api;
    try {
      if (runId) await api.workbench.cancel({context: await ctx(), runId, workbenchId});
    } catch {}
    runId = null;
    setStatus('已取消预览');
  }, 'secondary');

  const footer = element('div', {class: 'dialog-footer wide'});
  footer.append(createBtn, previewBtn, cancelBtn, applyBtn);
  root.append(
    element('label', {class: 'field'}, '源码'),
    sourceBox,
    element('h3', {}, '参数'),
    form,
    status,
    footer,
  );
  dialog.append(root);
  loadList().catch((error) => setStatus(String(error?.message || error)));
}
