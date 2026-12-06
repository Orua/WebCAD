export function showSlopeContinueDialog({getState, openDialog, element, button, emit}) {
  const state = getState();
  const bodies = state.bodies.filter((b) => b.geometryType !== 'mesh' && b.geometryType !== 'rawMesh');
  const dialog = openDialog('半坡续面', '选原半坡、下降方向、邻瓣锚点与保留孔区；分析后可预览并提交真实续面。旧缝消失时回读无匹配。', {returnToSelect: true, wide: true});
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
  const seam = input('seam', '0, 0, 2.65');
  const origin = input('origin', '');
  const direction = input('direction', '0, 1, -0.35');
  const neighbor = input('neighbor', '');
  const length = Object.assign(element('input', {name: 'length', type: 'number', value: '2', min: '0.1', max: '50', step: 'any'}), {});
  const maxDist = Object.assign(element('input', {name: 'maxDist', type: 'number', value: '0.35', min: '0.01', max: '5', step: 'any'}), {});
  const holes = input('holes', '');
  const holeR = Object.assign(element('input', {name: 'holeR', type: 'number', value: '0', min: '0', max: '50', step: 'any'}), {});
  const report = element('pre', {class: 'report', style: 'white-space:pre-wrap;max-height:240px;overflow:auto'});
  let lastAnalysis = null;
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
    const parts = raw.split(/[,\s]+/).map(Number);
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
      ? holes.value.split(';').map((chunk, i) => parseXYZ(chunk, `孔心${i + 1}`))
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
  const run = button('分析', async () => {
    report.textContent = '正在分析…';
    try {
      const input = collect();
      const result = await emit('analyzeSlopeContinue', input);
      lastAnalysis = result;
      if (!result || result.status === 'failed') {
        report.textContent = result?.error?.message || '分析失败';
        return;
      }
      if (result.matched === false) {
        report.textContent = [
          '无匹配接缝（matched:false）',
          result.message || result.reason || '',
          result.nearest ? `最近边 #${result.nearest.edgeId} 距 ${result.nearest.distanceMm.toFixed(4)} mm` : '',
          '裁样边不能冒充原缝。请改锚点或提高匹配上限。',
        ].filter(Boolean).join('\n');
        return;
      }
      const jump = result.normalJumpDeg || {};
      report.textContent = [
        `接缝边 #${result.seam.edgeId}，距锚点 ${result.seam.distanceMm.toFixed(4)} mm`,
        `邻面 faceIds: ${(result.seam.adjacentFaceIds || []).join(', ') || '无'}`,
        `法向跳变 max ${jump.max == null ? '—' : jump.max.toFixed(3)}° · mean ${jump.mean == null ? '—' : jump.mean.toFixed(3)}°`,
        `截面 peaks=${result.section.peakCount} secondPeak=${result.section.hasSecondPeak} monotoneDescent=${result.section.monotoneDescent}`,
        `高度 mm: ${result.section.heightsMm.map((z) => z.toFixed(3)).join(', ')}`,
        `下一步: ${(result.applyHints?.nextTools || []).join(', ')}`,
      ].filter(Boolean).join('\n');
    } catch (error) {
      report.textContent = error?.message || String(error);
    }
  }, 'secondary');

  const preview = button('预览续面', async () => {
    report.textContent = '正在预览续面…';
    try {
      const input = collect();
      const analysis = await emit('analyzeSlopeContinue', input);
      lastAnalysis = analysis;
      if (analysis?.matched === false) {
        report.textContent = analysis.message || '无匹配接缝，拒绝构面';
        return;
      }
      const params = {
        seamAnchorMm: input.seamAnchorMm,
        descentDirectionMm: input.descentDirectionMm,
        sectionLengthMm: input.sectionLengthMm,
        maxAnchorDistanceMm: input.maxAnchorDistanceMm,
        reservedHoleCentersMm: input.reservedHoleCentersMm,
        reservedHoleRadiusMm: input.reservedHoleRadiusMm,
        ...(input.descentOriginMm ? {descentOriginMm: input.descentOriginMm} : {}),
        ...(input.neighborAnchorMm ? {neighborAnchorMm: input.neighborAnchorMm} : {}),
      };
      const result = await emit('preview', {op: 'slopeContinue', params: {...params, _targetRefs: [input.bodyId]}});
      report.textContent = [
        '续面预览已显示（未提交）',
        analysis?.seam ? `接缝边 #${analysis.seam.edgeId}` : '',
        result?.freeformReport || result?.slopeContinueReport
          ? JSON.stringify(result.freeformReport || result.slopeContinueReport, null, 2)
          : '点应用写入工程历史，Esc/取消可恢复。',
      ].filter(Boolean).join('\n');
    } catch (error) {
      report.textContent = error?.message || String(error);
    }
  }, 'secondary');

  const apply = button('应用续面', async () => {
    report.textContent = '正在提交续面…';
    try {
      const input = collect();
      const analysis = await emit('analyzeSlopeContinue', input);
      if (analysis?.matched === false) {
        report.textContent = analysis.message || '无匹配接缝，拒绝提交';
        return;
      }
      const params = {
        seamAnchorMm: input.seamAnchorMm,
        descentDirectionMm: input.descentDirectionMm,
        sectionLengthMm: input.sectionLengthMm,
        maxAnchorDistanceMm: input.maxAnchorDistanceMm,
        reservedHoleCentersMm: input.reservedHoleCentersMm,
        reservedHoleRadiusMm: input.reservedHoleRadiusMm,
        ...(input.descentOriginMm ? {descentOriginMm: input.descentOriginMm} : {}),
        ...(input.neighborAnchorMm ? {neighborAnchorMm: input.neighborAnchorMm} : {}),
      };
      // Prefer committing an existing preview; otherwise add the feature directly.
      const state = getState();
      if (state.preview) {
        await emit('commitPreview', {});
      } else {
        await emit('slopeContinue', {...params, _targetRefs: [input.bodyId]});
      }
      report.textContent = '续面已提交到工程历史，可撤销/冷重开。';
    } catch (error) {
      report.textContent = error?.message || String(error);
    }
  }, 'primary');

  const footer = element('div', {class: 'dialog-footer wide'});
  footer.append(run, preview, apply);
  form.append(footer);
  dialog.append(form);
}
