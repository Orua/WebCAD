import {createSeamLocation} from './seam-location.js';

const issueNames = {G0: '间隙超出筛查值', G1: '法向突变', G2: '曲率跳变', unresolved: '测量不完整'};
const displayMetric = (value, unit) => value === null ? '未验证' : value.toPrecision(3) + ' ' + unit;

export function mountSeamLocation(parent, viewport, {setMode, stopSweep, mode}) {
  const location = createSeamLocation({viewport, setMode, stopSweep});
  const root = document.createElement('div');
  root.className = 'viewport-seam-location';
  const readout = document.createElement('output');
  readout.setAttribute('aria-live', 'polite');
  const button = (operation, label) => {
    const element = document.createElement('button');
    element.type = 'button';
    element.textContent = label;
    element.addEventListener('click', () => {
      try {
        location.run(operation);
      } catch (error) {
        readout.textContent = error.message;
      }
    });
    return element;
  };
  const locate = button('locate', '定位最差接缝');
  const back = button('return', '返回产品视图');
  root.append(readout, locate, back);
  root.hidden = true;
  parent.append(root);
  viewport.seamLocation = location;
  let previousAnalysis;
  let previousMode;
  let previousActive = false;

  return {
    beforeFrame() {
      const currentMode = mode();
      const isActive = location.beforeFrame(currentMode);
      const analysis = viewport.surfaceAnalysis?.inspection?.report;
      if (analysis === previousAnalysis && previousMode === currentMode && isActive === previousActive) return;
      const {available, active, location: at} = location.read();
      if (analysis !== previousAnalysis || previousMode !== currentMode || active !== previousActive) {
        const label = at && (issueNames[at.issue] ?? (at.classification === 'designEdge' ? '设计棱' : '最差采样点'));
        readout.textContent = at ? '接缝实测 · 边 ' + at.edgeId + ' · ' + label
          + ' · 间隙 ' + displayMetric(at.positionGapMm, 'mm') + ' · 夹角 ' + displayMetric(at.angleDeg, '°')
          + ' · 曲率差 ' + displayMetric(at.curvatureDeltaPerMm, 'mm⁻¹') + (at.missingSamples ? ' · 缺测 ' + at.missingSamples + ' 点' : '')
          : '当前接缝缺少可定位的实测点';
      }
      root.hidden = !active && analysis?.mode !== 'seams';
      locate.hidden = !available;
      back.hidden = !active;
      previousAnalysis = analysis;
      previousMode = currentMode;
      previousActive = active;
    },
    dispose() {
      location.clear();
      delete viewport.seamLocation;
      root.remove();
    },
  };
}

