export function showSlopeContinueDialog({getState, openDialog, element, button, emit}) {
  const state = getState();
  const bodies = state.bodies.filter((b) => b.geometryType !== 'mesh' && b.geometryType !== 'rawMesh');
  const dialog = openDialog('半坡续面分析', '用世界锚点定位接缝，检查法向跳变与下降截面是否出现第二峰；应用请改用曲面桥接或换面。', {returnToSelect: true});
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
  const length = Object.assign(element('input', {name: 'length', type: 'number', value: '2', min: '0.1', max: '50', step: 'any'}), {});
  const holes = input('holes', '');
  const holeR = Object.assign(element('input', {name: 'holeR', type: 'number', value: '0', min: '0', max: '50', step: 'any'}), {});
  const report = element('pre', {class: 'report', style: 'white-space:pre-wrap;max-height:240px;overflow:auto'});
  form.append(
    field('对象', body),
    field('接缝锚点 XYZ mm', seam),
    field('下降起点 XYZ（可空=锚点）', origin),
    field('下降方向 XYZ', direction),
    field('截面长度 mm', length),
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
  const run = button('分析', async () => {
    report.textContent = '正在分析…';
    try {
      if (!body.value) throw new Error('请选择对象');
      const seamAnchorMm = parseXYZ(seam.value, '接缝锚点');
      const descentOriginMm = parseXYZ(origin.value, '下降起点', true);
      const descentDirectionMm = parseXYZ(direction.value, '下降方向');
      const reservedHoleCentersMm = holes.value.trim()
        ? holes.value.split(';').map((chunk, i) => parseXYZ(chunk, `孔心${i + 1}`))
        : [];
      const result = await emit('analyzeSlopeContinue', {
        bodyId: body.value,
        seamAnchorMm,
        ...(descentOriginMm ? {descentOriginMm} : {}),
        descentDirectionMm,
        sectionLengthMm: Number(length.value),
        reservedHoleCentersMm,
        reservedHoleRadiusMm: Number(holeR.value),
      });
      if (!result || result.status === 'failed') {
        report.textContent = result?.error?.message || '分析失败';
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
        result.applyHints?.fallback ? `固定 R 失败回退: ${result.applyHints.fallback}` : '',
      ].filter(Boolean).join('\n');
    } catch (error) {
      report.textContent = error?.message || String(error);
    }
  }, 'primary');
  const footer = element('div', {class: 'dialog-footer wide'});
  footer.append(run);
  form.append(footer);
  dialog.append(form);
}
