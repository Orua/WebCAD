/** Shared parameter field helpers reused by property forms and workbench panels. */
export function fieldToLegacySpec(field) {
  if (!field || typeof field !== 'object') return null;
  if (field.type === 'group') return null;
  if (field.type === 'list') return ['__list__', field.label || field.key, field, 'list'];
  const key = field.key;
  const label = field.label || key;
  const def = field.default ?? field.value ?? '';
  if (field.type === 'boolean') return [key, label, !!def, 'boolean'];
  if (field.type === 'enum') return [key, label, def, field.options || []];
  if (field.type === 'color') return [key, label, def || '#888888', 'color'];
  if (field.type === 'readonly') return [key, label, def, 'readonly'];
  if (field.type === 'integer') return [key, label, def, 'integer', field];
  return [key, label, def, 'number', field];
}

function clone(v) {
  return typeof structuredClone === 'function' ? structuredClone(v) : JSON.parse(JSON.stringify(v));
}

function defaultListItem(field, index) {
  const item = {};
  const itemKey = field.itemKey || 'id';
  item[itemKey] = field.itemPrefix ? `${field.itemPrefix}${index + 1}` : `P${String(index + 1).padStart(2, '0')}`;
  for (const child of field.fields || []) {
    if (!child?.key || child.type === 'group' || child.type === 'list') continue;
    if (child.default !== undefined) item[child.key] = clone(child.default);
    else if (child.type === 'boolean') item[child.key] = false;
    else if (child.type === 'color') item[child.key] = '#888888';
    else if (child.type === 'number' || child.type === 'integer') item[child.key] = child.min ?? 0;
    else item[child.key] = '';
  }
  return item;
}

/**
 * Render workbench fields into a form. List fields get add/remove controls.
 * onChange(values) fires after any edit so the host can setParameters + preview.
 */
export function renderWorkbenchFields(addField, form, fields, values, {element, button, onChange} = {}) {
  const doc = form.ownerDocument;
  const el = element || ((tag, attrs = {}, text) => {
    const node = doc.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === 'class') node.className = v;
      else if (v != null) node.setAttribute(k, v);
    }
    if (text != null) node.textContent = text;
    return node;
  });
  const btn = button || ((label, fn, kind = 'secondary') => {
    const node = el('button', {type: 'button', class: kind === 'primary' ? 'primary' : 'secondary'}, label);
    node.addEventListener('click', (event) => { event.preventDefault(); fn?.(event); });
    return node;
  });
  const state = clone(values || {});
  const rendered = [];

  function emit() { onChange?.(clone(state)); }

  function paint() {
    form.replaceChildren();
    rendered.length = 0;
    for (const field of fields || []) {
      if (field.type === 'group') {
        const box = el('fieldset', {class: 'workbench-field-group'});
        box.append(el('legend', {}, field.label || ''));
        form.append(box);
        renderWorkbenchFields(addField, box, field.fields || [], state, {element: el, button: btn, onChange: (next) => {
          Object.assign(state, next);
          emit();
        }});
        continue;
      }
      if (field.type === 'list') {
        const listKey = field.listKey || field.key || 'items';
        if (!Array.isArray(state[listKey])) state[listKey] = [];
        const wrap = el('div', {class: 'workbench-list-field', 'data-list': listKey});
        wrap.append(el('h4', {}, field.label || listKey));
        const items = state[listKey];
        items.forEach((item, index) => {
          const card = el('div', {class: 'workbench-list-item'});
          const title = el('div', {class: 'workbench-list-item-title'}, String(item[field.itemKey || 'id'] || `#${index + 1}`));
          const remove = btn('删除', () => {
            items.splice(index, 1);
            paint();
            emit();
          }, 'danger');
          card.append(title, remove);
          const inner = el('div', {class: 'workbench-list-item-fields'});
          for (const child of field.fields || []) {
            if (!child || child.type === 'group' || child.type === 'list') continue;
            const spec = fieldToLegacySpec(child);
            if (!spec) continue;
            const input = addField(inner, spec, item[child.key]);
            input?.addEventListener?.('change', () => {
              if (child.type === 'boolean') item[child.key] = !!input.checked;
              else if (child.type === 'integer') item[child.key] = Number.parseInt(input.value, 10);
              else if (child.type === 'number' || !child.type) item[child.key] = Number(input.value);
              else item[child.key] = input.value;
              emit();
            });
            input?.addEventListener?.('input', () => {
              if (child.type === 'boolean') return;
              if (child.type === 'integer') item[child.key] = Number.parseInt(input.value, 10);
              else if (child.type === 'number' || !child.type) item[child.key] = Number(input.value);
              else item[child.key] = input.value;
            });
          }
          card.append(inner);
          wrap.append(card);
        });
        const max = field.maxItems ?? 64;
        const add = btn('添加花瓣', () => {
          if (items.length >= max) return;
          items.push(defaultListItem(field, items.length));
          paint();
          emit();
        }, 'secondary');
        add.disabled = items.length >= max;
        wrap.append(add);
        form.append(wrap);
        continue;
      }
      const spec = fieldToLegacySpec(field);
      if (!spec) continue;
      const input = addField(form, spec, state[field.key]);
      rendered.push(input);
      input?.addEventListener?.('change', () => {
        if (field.type === 'boolean') state[field.key] = !!input.checked;
        else if (field.type === 'integer') state[field.key] = Number.parseInt(input.value, 10);
        else if (field.type === 'number' || !field.type) state[field.key] = Number(input.value);
        else state[field.key] = input.value;
        emit();
      });
    }
  }

  paint();
  return {getValues: () => clone(state), refresh: paint};
}
