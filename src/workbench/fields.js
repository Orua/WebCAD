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

function fieldValue(record, field) {
  return (field.path || [field.key]).reduce((value, key) => value?.[key], record);
}

function setFieldValue(record, field, value) {
  const path = field.path || [field.key];
  // Field paths come from editable scripts. Only ordinary own data paths are supported.
  if (!Array.isArray(path) || !path.length || path.some(key =>
    typeof key !== 'string' || ['__proto__', 'constructor', 'prototype'].includes(key))) return;
  const parent = path.slice(0, -1).reduce((value, key) => value[key] ??= {}, record);
  parent[path.at(-1)] = value;
}

function inputValue(field, input) {
  if (field.type === 'boolean') return !!input.checked;
  if (field.type === 'integer' || field.type === 'number' || !field.type) {
    return input.value === '' ? undefined : Number(input.value);
  }
  return input.value;
}

function defaultListItem(field, items) {
  const item = clone(field.nextItem || {});
  const itemKey = field.itemKey || 'id';
  const used = new Set(items.map(value => String(value[itemKey])));
  const useNumeric = field.itemIdType === 'integer' || items.some(row => typeof row[itemKey] === 'number');
  let next = 1;
  const newId = () => useNumeric ? next : field.itemPrefix ? `${field.itemPrefix}${next}` : `P${String(next).padStart(2, '0')}`;
  while (used.has(String(newId()))) next++;
  if (item[itemKey] == null || used.has(String(item[itemKey]))) setFieldValue(item, {key: itemKey}, newId());
  for (const child of field.fields || []) {
    if (fieldValue(item, child) !== undefined || child.default === undefined) continue;
    setFieldValue(item, child, clone(child.default));
  }
  return item;
}

/**
 * Render workbench fields into a form. List fields get add/remove controls.
 * onChange(values) fires after any edit so the host can setParameters + preview.
 */
export function renderWorkbenchFields(addField, form, fields, values, {element, button, onChange, bodies = []} = {}) {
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

  function emit() { onChange?.(clone(state)); }

  function addInput(parent, field, value) {
    if (field.type !== 'body') return addField(parent, fieldToLegacySpec(field), value);
    const selected = value ?? field.default ?? '';
    const wrap = el('label', {class: 'form-field', 'data-field': field.key});
    const input = el('select', {name: field.key});
    input.append(el('option', {value: ''}, '选择工程来源'));
    if (selected && !bodies.some(body => body.id === selected)) {
      input.append(el('option', {value: selected}, '已绑定的历史来源'));
    }
    for (const body of bodies) input.append(el('option', {value: body.id}, body.name || body.id));
    input.value = selected;
    wrap.append(el('span', {}, field.label || field.key), input);
    parent.append(wrap);
    return input;
  }

  const renderedFields = fields.filter(field => field && typeof field === 'object');
  for (const field of renderedFields.filter(field => field.type === 'list' && Array.isArray(field.items))) {
    setFieldValue(state, {key: field.listKey || field.key}, clone(field.items));
  }

  function paint() {
    const legend = form.tagName === 'FIELDSET' ? form.querySelector(':scope > legend') : null;
    form.replaceChildren(...(legend ? [legend] : []));
    for (const field of renderedFields) {
      if (field.type === 'group') {
        const box = el('fieldset', {class: 'workbench-field-group'});
        box.append(el('legend', {}, field.label || ''));
        form.append(box);
        renderWorkbenchFields(addField, box, field.fields || [], state, {element: el, button: btn, bodies, onChange: (next) => {
          Object.assign(state, next);
          emit();
        }});
        continue;
      }
      if (field.type === 'list') {
        const listKey = field.listKey || field.key || 'items';
        if (!Array.isArray(state[listKey])) setFieldValue(state, {key: listKey}, []);
        const wrap = el('div', {class: 'workbench-list-field', 'data-list': listKey});
        wrap.append(el('h4', {}, field.label || listKey));
        const items = state[listKey];
        if (!Array.isArray(items)) continue;
        const updateCount = () => {
          if (field.countKey) setFieldValue(state, {key: field.countKey}, items.length);
        };
        items.forEach((item, index) => {
          const card = el('div', {class: 'workbench-list-item'});
          const title = el('div', {class: 'workbench-list-item-title'}, String(item[field.itemKey || 'id'] || `#${index + 1}`));
          const remove = btn('删除', () => {
            if (items.length <= (field.minItems ?? 0)) return;
            items.splice(index, 1);
            updateCount();
            paint();
            emit();
          }, 'danger');
          remove.disabled = items.length <= (field.minItems ?? 0);
          card.append(title, remove);
          const inner = el('div', {class: 'workbench-list-item-fields'});
          for (const child of field.fields || []) {
            if (!child || child.type === 'group' || child.type === 'list') continue;
            const input = addInput(inner, child, fieldValue(item, child));
            input?.addEventListener('change', () => {
              setFieldValue(item, child, inputValue(child, input));
              emit();
            });
          }
          card.append(inner);
          wrap.append(card);
        });
        const max = field.maxItems ?? 64;
        const add = btn(field.addLabel || '添加条目', () => {
          if (items.length >= max) return;
          items.push(defaultListItem(field, items));
          updateCount();
          paint();
          emit();
        }, 'secondary');
        add.disabled = items.length >= max;
        wrap.append(add);
        form.append(wrap);
        continue;
      }
      const input = addInput(form, field, fieldValue(state, field));
      input?.addEventListener('change', () => {
        setFieldValue(state, field, inputValue(field, input));
        emit();
      });
    }
  }

  paint();
  return {getValues: () => clone(state), refresh: paint};
}
