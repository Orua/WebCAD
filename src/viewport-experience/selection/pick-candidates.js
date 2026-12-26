import {createPickPreview} from './preview-pick.js';
import './pick-candidates.css';

export function nextCandidate(current, step, count) {
  return count ? (current + step + count) % count : -1;
}

export function createCandidateChooser({viewport, readContext, getName, onPick}) {
  const preview = createPickPreview(viewport);
  const canvas = viewport.renderer.domElement;
  let panel;
  let handlers;
  let key;
  let rows = [], choices = [];
  let current = -1;
  const identity = () => {
    const state = readContext();
    return JSON.stringify([state.documentInstanceId, state.revision, state.selection, viewport.selectionMode]);
  };

  function close(focus = false) {
    handlers?.abort();
    handlers = undefined;
    panel?.remove();
    panel = undefined;
    preview.clear();
    rows = [];choices=[];
    current = -1;
    key = undefined;
    if (focus) canvas.focus({preventScroll: true});
  }

  function check() {
    if (panel && identity() !== key) close();
  }

  function open(candidates, pointer = viewport.lastPointerEvent) {
    close();
    key = identity();
    handlers = new AbortController();
    const options = {signal: handlers.signal};
    panel = document.createElement('section');
    panel.className = 'viewport-e-candidate-popup';
    panel.setAttribute('aria-label', '重叠选取');
    const list = document.createElement('div');
    list.setAttribute('role', 'listbox');
    list.setAttribute('aria-label', '遮挡候选');
    const closeButton = document.createElement('button');
    closeButton.type = 'button';
    closeButton.textContent = '关闭';
    closeButton.addEventListener('click', () => close(true), options);
    panel.append(closeButton, list);
    viewport.host.append(panel);

    function hover(index, focus = false) {
      check();
      if (!panel) return;
      current = index;
      rows.forEach((row, i) => {
        row.setAttribute('aria-selected', String(i === index));
        row.tabIndex = i === index ? 0 : -1;
      });
      preview.show(candidates[index]);
      if (focus) rows[index]?.focus({preventScroll: false});
    }

    function apply(index) {
      check();
      if (!panel || !candidates[index]) return;
      const candidate = candidates[index];
      close(true);
      onPick(candidate);
    }

    choices=candidates.map(({id,type,topologyId})=>({
      bodyId:id,name:getName(id)||id,kind:['face','edge'].includes(type)?type:'body',
      ...(['face','edge'].includes(type)?{topologyId}:{})
    }));
    rows = candidates.map((candidate, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('role', 'option');
      const label = getName(candidate.id) || candidate.id;
      const suffix = {edge: '边', face: '面'}[candidate.type];
      button.textContent = suffix ? `${label} · ${suffix} ${candidate.topologyId}` : label;
      button.addEventListener('pointerenter', () => hover(index), options);
      button.addEventListener('click', () => apply(index), options);
      return button;
    });
    list.append(...rows);
    if (!rows.length) list.textContent = '此位置没有可选对象';
    const {left, top, width, height} = viewport.host.getBoundingClientRect();
    const bounds = panel.getBoundingClientRect();
    const x = (pointer?.clientX ?? left + width / 2) - left;
    const y = (pointer?.clientY ?? top + height / 2) - top;
    panel.style.left = `${Math.max(4, Math.min(x + 12, width - bounds.width - 4))}px`;
    panel.style.top = `${Math.max(4, Math.min(y + 12, height - bounds.height - 4))}px`;
    panel.addEventListener('keydown', event => {
      if (!['ArrowUp', 'ArrowDown', 'Tab', 'Enter', 'Escape'].includes(event.key)) return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Escape') return close(true);
      if (event.repeat && event.key === 'Enter') return;
      if (event.key === 'Enter') return apply(current);
      const backwards = event.key === 'ArrowUp' || (event.key === 'Tab' && event.shiftKey);
      if (rows.length) hover(nextCandidate(current, backwards ? -1 : 1, rows.length), true);
    }, options);
    document.addEventListener('pointerdown', event => {
      if (panel && !panel.contains(event.target)) close();
    }, {...options, capture: true});
    if (rows.length) hover(0, true);
    else closeButton.focus({preventScroll: true});
  }

  const read=()=>panel&&key===identity()?{current,choices:structuredClone(choices)}:null;
  return {open, check, close, read, dispose: close};
}
