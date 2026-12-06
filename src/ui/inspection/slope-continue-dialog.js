export function showSlopeContinueDialog({getState, openDialog, element, button, emit}) {
  const state = getState();
  const bodies = state.bodies.filter(b => b.solidCount === 1 && b.geometryType !== 'mesh' && b.geometryType !== 'rawMesh');
  const dialog = openDialog('半坡续面', '选择原接缝和下降方向，在原实体上预览续面。可用孔心保护贯通区域。', {returnToSelect: true, wide: true});
  const form = element('form', {class: 'stack'});
  const body = element('select', {name: 'bodyId'});
  for (const b of bodies) body.append(new Option(b.name || b.id, b.id));
  if (state.selectedIds?.[0] && bodies.some((b) => b.id === state.selectedIds[0])) body.value = state.selectedIds[0];
  const field = (label, control) => {
    const wrap = element('label', {class: 'field'});
    wrap.append(element('span', {}, label), control);
    return wrap;
  };
  const input = (name, value, attrs = {}) => Object.assign(element('input', {name, type: 'text', value, ...attrs}), {});
  const selectedEdge = state.selectedTopology?.type === 'edge' ? state.selectedTopology : null;
  const seam = input('seam', selectedEdge?.bodyId === body.value && selectedEdge.point ? selectedEdge.point.map(v => v.toFixed(6)).join(', ') : '');
  const origin = input('origin', '');
  const direction = input('direction', '0, 1, -0.35');
  const neighbor = input('neighbor', '');
  const length = Object.assign(element('input', {name: 'length', type: 'number', value: '2', min: '0.1', max: '50', step: 'any'}), {});
  const maxDist = Object.assign(element('input', {name: 'maxDist', type: 'number', value: '0.35', min: '0.01', max: '5', step: 'any'}), {});
  const holes = input('holes', '');
  const holeR = Object.assign(element('input', {name: 'holeR', type: 'number', value: '0', min: '0', max: '50', step: 'any'}), {});
  const report = element('pre', {class: 'report', style: 'white-space:pre-wrap;max-height:240px;overflow:auto'});
  let previewInput = null;
  let pending = false;
  dialog.dataset.previewCapable = 'true';
  form.addEventListener('submit', event => event.preventDefault());
  form.append(
    field('原半坡对象', body),
    field('接缝锚点 XYZ mm', seam),
    field('下降起点 XYZ（可空=锚点）', origin),
    field('下降方向 XYZ', direction),
    field('目标邻瓣锚点 XYZ（可空）', neighbor),
    field('截面长度 mm', length),
    field('接缝匹配上限 mm', maxDist),
    field('保留孔心 XYZxN（分号分隔）', holes),
    field('保留孔半径 mm', holeR),
    report,
  );
  const parseXYZ = (text, label, optional = false) => {
    const raw = text.trim();
    if (!raw) {
      if (optional) return null;
      throw new Error(`${label} 必填`);
    }
    const parts = raw.split(/[,，\s]+/).map(Number);
    if (parts.length !== 3 || parts.some((v) => !Number.isFinite(v))) throw new Error(`${label} 须为三个有限数值`);
    return parts;
  };
  const collect = () => {
    if (!body.value) throw new Error('请选择对象');
    const seamAnchorMm = parseXYZ(seam.value, '接缝锚点');
    const descentOriginMm = parseXYZ(origin.value, '下降起点', true);
    const descentDirectionMm = parseXYZ(direction.value, '下降方向');
    const neighborAnchorMm = parseXYZ(neighbor.value, '邻瓣锚点', true);
    const reservedHoleCentersMm = holes.value.trim()
      ? holes.value.split(/[;；]/).map((chunk, i) => parseXYZ(chunk, `孔心${i + 1}`))
      : [];
    return {
      bodyId: body.value,
      seamAnchorMm,
      ...(descentOriginMm ? {descentOriginMm} : {}),
      descentDirectionMm,
      ...(neighborAnchorMm ? {neighborAnchorMm} : {}),
      sectionLengthMm: Number(length.value),
      maxAnchorDistanceMm: Number(maxDist.value),
      reservedHoleCentersMm,
      reservedHoleRadiusMm: Number(holeR.value),
    };
  };
  const format = (n, digits = 3) => Number.isFinite(n) ? n.toFixed(digits) : '—';
  const sectionText = section => section
    ? `截面 ${section.hitCount}/${section.sampleCount} 点 · 上升 ${section.ascentSteps} 段 · 峰 ${section.peakCount} 个`
    : '';
  const action = (label, working, run, variant = 'secondary') => button(label, async () => {
    if (pending) return;
    pending = true;
    report.textContent = working;
    try { await run(); }
    catch (error) { report.textContent = error?.message || String(error); }
    finally { pending = false; }
  }, variant);
  const cancel = async () => {
    if (previewInput && getState().preview) await emit('cancelPreview', {});
    previewInput = null;
  };
  const analyze = action('分析', '正在分析…', async () => {
    const request = collect();
    await cancel();
    const result = await emit('analyzeSlopeContinue', request);
    if (!result) return;
    if (!result.matched) {
      report.textContent = [result.message || '无匹配接缝', result.nearest ?
        `最近边 #${result.nearest.edgeId} 距 ${format(result.nearest.distanceMm, 4)} mm` : ''].filter(Boolean).join('\n');
      return;
    }
    report.textContent = [
      `接缝边 #${result.seam.edgeId} · 距锚点 ${format(result.seam.distanceMm, 4)} mm`,
      `邻面 ${(result.seam.adjacentFaceIds || []).join(', ')}`,
      `法向跳变最大 ${format(result.normalJumpDeg?.max)}° · 平均 ${format(result.normalJumpDeg?.mean)}°`,
      sectionText(result.section),
    ].filter(Boolean).join('\n');
  });

  const preview = action('预览续面', '正在预览续面…', async () => {
    const {bodyId, ...params} = collect();
    await cancel();
    const result = await emit('preview', {op: 'slopeContinue', params: {...params, output: 'solid', _targetRefs: [bodyId]}});
    const evidence = result?.freeformReport;
    if (!evidence?.closed) throw new Error('未生成闭合的续面候选。');
    previewInput = JSON.stringify({bodyId, ...params});
    report.textContent = [
      '已预览一个闭合实体。应用后写入工程历史。',
      sectionText(evidence.section),
      evidence.reservedHoles?.length ? `贯通孔区 ${evidence.reservedHoles.length} 处` : '',
    ].filter(Boolean).join('\n');
  });

  const apply = action('应用续面', '正在提交续面…', async () => {
    if (!getState().preview || previewInput !== JSON.stringify(collect())) throw new Error('请先预览当前设置。');
    await emit('commitPreview', {});
    previewInput = null;
    report.textContent = '续面已提交，可撤销。';
  }, 'primary');

  const footer = element('div', {class: 'dialog-footer wide'});
  footer.append(analyze, preview, action('取消预览', '正在取消…', async () => {
    await cancel();
    report.textContent = '已取消预览。';
  }), apply);
  form.append(footer);
  dialog.append(form);
}
