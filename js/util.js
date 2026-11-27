// Small shared helpers: escaping, ids, dates.

export const $ = (sel, el = document) => el.querySelector(sel);
export const $$ = (sel, el = document) => [...el.querySelectorAll(sel)];

export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]
));

export const uid = () => (crypto.randomUUID
  ? crypto.randomUUID()
  : Date.now().toString(36) + Math.random().toString(36).slice(2, 10));

export const PALETTE = ['#c6ff3d', '#3dd6ff', '#ff5ec4', '#ff9f3d', '#a78bfa', '#ffe14d', '#2ee6c5', '#ff6b6b'];
export const safeColor = (c) => (/^#[0-9a-f]{6}$/i.test(c || '') ? c : '#9aa0b0');

export const TRACKS = {
  uni: { label: 'Uni', long: 'University' },
  alim: { label: 'Alimiyyah', long: 'Alimiyyah' },
};

export const sum = (arr) => arr.reduce((a, b) => a + b, 0);
export const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
export const num = (v) => (v === '' || v === null || v === undefined || Number.isNaN(+v) ? null : +v);
export const fmtPct = (v, dp = 1) => (v == null ? '–' : `${(+v).toFixed(dp)}%`);

// ---- dates (all local time) ----
const pad = (n) => String(n).padStart(2, '0');
export const isoDate = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const isoDateTime = (d) => `${isoDate(d)}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
export const todayISO = () => isoDate(new Date());

export function parseLocal(s) {
  if (!s) return null;
  const [d, t = '00:00'] = String(s).split('T');
  const [y, m, da] = d.split('-').map(Number);
  if (!y || !m || !da) return null;
  const [h, mi] = t.split(':').map(Number);
  return new Date(y, m - 1, da, h || 0, mi || 0);
}

export const startOfDay = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
export const dayDiff = (from, to) => Math.round((startOfDay(to) - startOfDay(from)) / 86400000);
export const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, d.getHours(), d.getMinutes());
export const isoWeekday = (d) => d.getDay() || 7; // Mon=1 … Sun=7

export const DAYS = ['', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
export const DAYS_LONG = ['', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

export const fmtDate = (d, opts = { day: 'numeric', month: 'short' }) =>
  (d ? d.toLocaleDateString('en-GB', opts) : '');
export const fmtTime = (d) => (d ? d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit' }) : '');

/** Human due label + urgency level for a local datetime string. */
export function dueInfo(due, now = new Date()) {
  const d = parseLocal(due);
  if (!d) return { label: 'No date', level: 'none', date: null };
  const days = dayDiff(now, d);
  const time = fmtTime(d);
  const late = d < now;
  let label;
  if (late && days < 0) label = days === -1 ? 'Overdue · yesterday' : `Overdue · ${-days} days`;
  else if (late) label = `Overdue · today ${time}`;
  else if (days === 0) label = `Today ${time}`;
  else if (days === 1) label = `Tomorrow ${time}`;
  else if (days < 7) label = `${d.toLocaleDateString('en-GB', { weekday: 'short' })} ${time}`;
  else label = fmtDate(d, { day: 'numeric', month: 'short', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
  const level = late ? 'late' : days <= 2 ? 'soon' : days <= 7 ? 'week' : 'later';
  return { label, level, date: d, days };
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export function download(filename, text, type = 'text/plain') {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function pickFile(accept) {
  return new Promise((resolve) => {
    const input = Object.assign(document.createElement('input'), { type: 'file', accept });
    input.addEventListener('change', () => {
      const f = input.files?.[0];
      if (!f) return resolve(null);
      f.text().then((text) => resolve({ name: f.name, text }));
    });
    input.click();
  });
}
