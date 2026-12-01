// UI primitives: icons, toasts, modal dialog and a small form builder.
import { $, $$, esc, uid, safeColor, PALETTE } from './util.js';

const P = {
  home: '<path d="M3 11l9-8 9 8v9a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
  timetable: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4"/>',
  deadlines: '<path d="M9 11l3 3 8-8"/><path d="M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/>',
  grades: '<path d="M4 20V10M10 20V4M16 20v-7M2 20h20"/>',
  revision: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20V3H6.5A2.5 2.5 0 0 0 4 5.5z"/><path d="M4 19.5A2.5 2.5 0 0 0 6.5 22H20v-5"/>',
  settings: '<path d="M4 6h9M17 6h3M4 12h3M11 12h9M4 18h11M19 18h1"/><circle cx="15" cy="6" r="2"/><circle cx="9" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  x: '<path d="M6 6l12 12M18 6L6 18"/>',
  edit: '<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="M14 6l4 4"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>',
  download: '<path d="M12 3v12M7 10l5 5 5-5M4 21h16"/>',
  upload: '<path d="M12 21V9M7 14l5-5 5 5M4 3h16"/>',
  sync: '<path d="M20 11a8 8 0 1 0-2.3 5.7"/><path d="M20 4v7h-7"/>',
  cloud: '<path d="M7 18a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 10a4 4 0 0 1 0 8z"/>',
  offline: '<path d="M7 18a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 10a4 4 0 0 1 0 8z"/><path d="M3 3l18 18"/>',
  todo: '<path d="M11 6h10M11 12h10M11 18h10M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17"/>',
  bell: '<path d="M6 9a6 6 0 0 1 12 0c0 6 2 7 2 7H4s2-1 2-7M10 20a2 2 0 0 0 4 0"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  alert: '<path d="M12 3l10 18H2z"/><path d="M12 10v5M12 18v.5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  pin: '<path d="M12 21s-7-6.2-7-12a7 7 0 0 1 14 0c0 5.8-7 12-7 12z"/><circle cx="12" cy="9" r="2.5"/>',
  book: '<path d="M2 5h7a3 3 0 0 1 3 3v13a2 2 0 0 0-2-2H2zM22 5h-7a3 3 0 0 0-3 3v13a2 2 0 0 1 2-2h8z"/>',
  cards: '<rect x="3" y="6" width="14" height="14" rx="2"/><path d="M7 3h12a2 2 0 0 1 2 2v12"/>',
  link: '<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
  chevron: '<path d="M9 6l6 6-6 6"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M3 10h18M8 3v4M16 3v4M8 14h2M14 14h2M8 17h2"/>',
  phone: '<rect x="6" y="2" width="12" height="20" rx="3"/><path d="M11 18h2"/>',
};

export const icon = (name, cls = '') =>
  `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;

// ---- toasts ----
export function toast(msg, { tone = 'info', action, onAction, ms = 3500 } = {}) {
  const el = document.createElement('div');
  el.className = `toast toast-${tone}`;
  el.innerHTML = `<span>${esc(msg)}</span>${action ? `<button type="button">${esc(action)}</button>` : ''}`;
  if (action) el.querySelector('button').addEventListener('click', () => { onAction?.(); el.remove(); });
  $('#toasts').appendChild(el);
  setTimeout(() => el.classList.add('out'), ms);
  setTimeout(() => el.remove(), ms + 400);
}

// ---- modal ----
const modal = () => $('#modal');

// The native 'close' event is async, so a dialog opened straight after closing another
// could receive the old one's close event. closeModal() handles cleanup synchronously and
// tells the listener to ignore the event it queued; Esc-key closes go through the listener.
let current = null;
let ignoreCloseEvents = 0;

export function openModal(html, { wide = false, onMount, onClose } = {}) {
  const m = modal();
  if (current) { const prev = current; current = null; prev.onClose?.(); }
  m.innerHTML = html;
  m.className = wide ? 'wide' : '';
  current = { onClose };
  if (!m.open) m.showModal();
  onMount?.(m);
  const first = m.querySelector('[autofocus], input:not([type=hidden]), textarea, select');
  if (first && matchMedia('(pointer:fine)').matches) first.focus();
}

export function closeModal() {
  const m = modal();
  if (!m.open) return;
  const c = current;
  current = null;
  ignoreCloseEvents++;
  m.close();
  m.innerHTML = '';
  c?.onClose?.();
}

export function initModal() {
  const m = modal();
  m.addEventListener('close', () => {
    if (ignoreCloseEvents > 0) { ignoreCloseEvents--; return; }
    const c = current; // closed with Esc
    current = null;
    m.innerHTML = '';
    c?.onClose?.();
  });
  m.addEventListener('click', (e) => {
    if (e.target === m) closeModal(); // backdrop
    if (e.target.closest('[data-close]')) closeModal();
  });
}

export function confirmDialog(message, { ok = 'Delete', tone = 'danger' } = {}) {
  return new Promise((resolve) => {
    let answered = false;
    openModal(`
      <div class="modal-body">
        <p class="confirm-msg">${esc(message)}</p>
        <div class="modal-actions">
          <button type="button" class="btn ghost" data-close>Cancel</button>
          <button type="button" class="btn ${tone}" id="confirm-ok">${esc(ok)}</button>
        </div>
      </div>`, {
      onMount: (m) => m.querySelector('#confirm-ok').addEventListener('click', () => { answered = true; closeModal(); resolve(true); }),
      onClose: () => { if (!answered) resolve(false); },
    });
  });
}

// ---- form builder ----
// field: {name,label,type,value,options:[{value,label}],required,placeholder,min,max,step,hint,columns(for rows),half}
function fieldHTML(f) {
  const id = `f-${f.name}`;
  const req = f.required ? 'required' : '';
  const common = `id="${id}" name="${esc(f.name)}" ${req} ${f.placeholder ? `placeholder="${esc(f.placeholder)}"` : ''}`;
  const hint = f.hint ? `<small class="hint">${esc(f.hint)}</small>` : '';
  const wrap = (inner, cls = '') => `<div class="field ${f.half ? 'half' : ''} ${cls}"><label for="${id}">${esc(f.label)}</label>${inner}${hint}</div>`;
  const v = f.value ?? '';
  switch (f.type) {
    case 'textarea':
      return wrap(`<textarea ${common} rows="${f.rows || 3}">${esc(v)}</textarea>`);
    case 'select':
      return wrap(`<select ${common}>${f.options.map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(v) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`);
    case 'checkbox':
      return `<div class="field check ${f.half ? 'half' : ''}"><label><input type="checkbox" name="${esc(f.name)}" ${v ? 'checked' : ''}> ${esc(f.label)}</label>${hint}</div>`;
    case 'color': {
      const cur = safeColor(v || PALETTE[0]);
      return `<div class="field"><span class="label">${esc(f.label)}</span><div class="swatches" role="radiogroup">${PALETTE.map((c) => `
        <label class="swatch" style="--c:${c}"><input type="radio" name="${esc(f.name)}" value="${c}" ${c === cur ? 'checked' : ''}><span></span></label>`).join('')}</div></div>`;
    }
    case 'rows':
      return `<div class="field rows-field"><span class="label">${esc(f.label)}</span>${hint}
        <div class="rows" data-rows="${esc(f.name)}">${(v || []).map((r) => rowHTML(f, r)).join('')}</div>
        <button type="button" class="btn ghost sm" data-add-row="${esc(f.name)}">${icon('plus')} ${esc(f.addLabel || 'Add row')}</button>
        <template data-row-tpl="${esc(f.name)}">${rowHTML(f, {})}</template></div>`;
    case 'html':
      return f.html;
    default:
      return wrap(`<input type="${f.type || 'text'}" ${common} value="${esc(v)}" ${f.min != null ? `min="${f.min}"` : ''} ${f.max != null ? `max="${f.max}"` : ''} ${f.step != null ? `step="${f.step}"` : ''} ${f.type === 'number' ? 'inputmode="decimal"' : ''}>`);
  }
}

function rowHTML(f, r) {
  return `<div class="row-item" data-id="${esc(r.id || '')}">${f.columns.map((c) => {
    const v = r[c.name] ?? c.default ?? '';
    if (c.type === 'checkbox') return `<label class="row-check" title="${esc(c.label)}"><input type="checkbox" data-col="${c.name}" ${v ? 'checked' : ''}></label>`;
    if (c.type === 'select') return `<select data-col="${c.name}" aria-label="${esc(c.label)}">${c.options.map((o) => `<option value="${esc(o.value)}" ${String(o.value) === String(v) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`;
    return `<input data-col="${c.name}" type="${c.type || 'text'}" value="${esc(v)}" placeholder="${esc(c.label)}" aria-label="${esc(c.label)}" ${c.type === 'number' ? 'inputmode="decimal" step="any"' : ''} style="${c.width ? `flex:0 0 ${c.width}` : ''}">`;
  }).join('')}<button type="button" class="icon-btn sm" data-del-row aria-label="Remove">${icon('x')}</button></div>`;
}

function collect(form, fields) {
  const out = {};
  for (const f of fields) {
    if (!f.name || f.type === 'html') continue;
    if (f.type === 'rows') {
      out[f.name] = $$(`[data-rows="${f.name}"] .row-item`, form).map((row) => {
        const obj = { id: row.dataset.id || uid() };
        for (const c of f.columns) {
          const input = row.querySelector(`[data-col="${c.name}"]`);
          if (c.type === 'checkbox') obj[c.name] = input.checked;
          else if (c.type === 'number') obj[c.name] = input.value === '' ? null : +input.value;
          else obj[c.name] = input.value.trim();
        }
        return obj;
      }).filter((r) => String(r[f.columns[0].name] ?? '').trim() !== '');
      continue;
    }
    if (f.type === 'checkbox') { out[f.name] = !!form.elements[f.name]?.checked; continue; }
    if (f.type === 'color') { out[f.name] = form.querySelector(`input[name="${f.name}"]:checked`)?.value || PALETTE[0]; continue; }
    const el = form.elements[f.name];
    const raw = el ? el.value.trim() : '';
    out[f.name] = f.type === 'number' ? (raw === '' ? null : +raw) : raw;
  }
  return out;
}

/** Open a form in the modal. onSubmit(values) may return false to keep it open. */
export function openForm({ title, fields, submitLabel = 'Save', onSubmit, onDelete, wide = false, intro = '' }) {
  openModal(`
    <form class="modal-body" novalidate>
      <header class="modal-head"><h2>${esc(title)}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></header>
      ${intro ? `<p class="muted">${intro}</p>` : ''}
      <div class="form-grid">${fields.map(fieldHTML).join('')}</div>
      <div class="modal-actions">
        ${onDelete ? `<button type="button" class="btn danger ghost" data-delete>${icon('trash')} Delete</button>` : ''}
        <span class="grow"></span>
        <button type="button" class="btn ghost" data-close>Cancel</button>
        <button type="submit" class="btn primary">${esc(submitLabel)}</button>
      </div>
    </form>`, {
    wide,
    onMount: (m) => {
      const form = m.querySelector('form');
      form.addEventListener('click', (e) => {
        const add = e.target.closest('[data-add-row]');
        if (add) {
          const name = add.dataset.addRow;
          const tpl = form.querySelector(`[data-row-tpl="${name}"]`);
          const box = form.querySelector(`[data-rows="${name}"]`);
          box.insertAdjacentHTML('beforeend', tpl.innerHTML);
          box.lastElementChild.querySelector('input')?.focus();
        }
        const del = e.target.closest('[data-del-row]');
        if (del) del.closest('.row-item').remove();
        if (e.target.closest('[data-delete]')) { closeModal(); onDelete(); }
      });
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        const missing = fields.filter((f) => f.required && !String(form.elements[f.name]?.value || '').trim());
        if (missing.length) {
          form.elements[missing[0].name]?.focus();
          toast(`${missing[0].label} is required`, { tone: 'warn' });
          return;
        }
        const keep = onSubmit(collect(form, fields));
        if (keep !== false) closeModal();
      });
    },
  });
}
