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

export function renderWorkbenchFields(addField, form, fields, values) {
  const rendered = [];
  for (const field of fields || []) {
    if (field.type === 'group') {
      const box = form.ownerDocument.createElement('fieldset');
      box.innerHTML = `<legend>${field.label || ''}</legend>`;
      form.append(box);
      renderWorkbenchFields(addField, box, field.fields || [], values);
      continue;
    }
    if (field.type === 'list') continue; // list editor handled by host panel
    const spec = fieldToLegacySpec(field);
    if (!spec) continue;
    const value = values?.[field.key];
    rendered.push(addField(form, spec, value));
  }
  return rendered;
}
