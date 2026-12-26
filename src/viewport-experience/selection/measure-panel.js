import {createInstantMeasure} from './instant-measure.js';
import './measure-panel.css';

const number = value => Number(value.toFixed(4));
const vector = values => values.map(number).join(' / ');

function describe(result) {
  if (result.status !== 'read') return result.message;
  switch (result.kind) {
    case 'body': return [
      result.dimensions && `尺寸 ${result.dimensions.map(number).join(' × ')} mm`,
      Number.isFinite(result.volume) && `体积 ${number(result.volume)} mm³`,
      result.volumeCheck && (result.volumeCheck.status==='converged'?'周期面已复核':'周期面体积未确认'),
    ].filter(Boolean).join(' · ') || '无可用实体度量';
    case 'circle':
    case 'arc': return [
      `R ${number(result.radius)} mm`,
      result.kind === 'circle' ? `Ø ${number(result.diameter)} mm` : `弧长 ${number(result.length)} mm`,
      result.center && `圆心 XYZ ${vector(result.center)} mm`,
    ].filter(Boolean).join(' · ');
    case 'edge': return `长度 ${number(result.length)} mm`;
    case 'face': return `面积 ${number(result.area)} mm²`;
    case 'pair': return [
      `最短距离 ${number(result.distance)} mm`,
      result.angleDeg !== null && `夹角 ${number(result.angleDeg)}°`,
    ].filter(Boolean).join(' · ');
    case 'points': return `距离 ${number(result.distance)} mm · ΔXYZ ${vector(result.delta)} mm`;
    default: return '';
  }
}

export function mountInstantMeasure(host, dependencies) {
  const output = document.createElement('output');
  output.className = 'viewport-e-instant-measure';
  output.hidden = true;
  output.setAttribute('aria-label', '即时测量');
  output.setAttribute('aria-live', 'polite');
  host.append(output);
  let latest = null;
  const measure = createInstantMeasure({...dependencies, publish(result) {
    latest = result;
    dependencies.onChange?.();
    output.textContent = result ? describe(result) : '';
    output.hidden = !output.textContent;
    output.dataset.source = result?.source ?? '';
  }});
  return {...measure, read: () => structuredClone(latest), dispose() {
    measure.dispose();
    output.remove();
  }};
}
