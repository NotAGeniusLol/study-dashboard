// App state: kept in localStorage, every record carries updatedAt so two devices can merge.
import { uid } from './util.js';

const KEY = 'sd-data-v1';
export const COLLECTIONS = ['modules', 'classes', 'tasks', 'exams', 'cards'];
const CHILDREN = ['classes', 'tasks', 'exams', 'cards']; // linked to a module by moduleId
const TOMBSTONE_TTL = 1000 * 60 * 60 * 24 * 120; // forget deletions after 120 days

export function defaultSettings() {
  return {
    name: '',
    university: '',
    course: '',
    currentYear: 1,
    yearWeights: { 1: 0, 2: 40, 3: 60, 4: 0 },
    semesters: { s1: { start: '', end: '' }, s2: { start: '', end: '' } },
    alim: { institute: 'Dar Al-Iman (Q-Iman)', level: 'Alimiyyah 1', start: '', end: '' },
    theme: 'dark',
    accent: '#c6ff3d',
    target: 70,
    progressMd: true,
    onboarded: false,
    updatedAt: 0,
  };
}

export function blank() {
  return { schema: 1, updatedAt: 0, settings: defaultSettings(), modules: [], classes: [], tasks: [], exams: [], cards: [], tombstones: {} };
}

export function normalize(s) {
  const b = blank();
  if (!s || typeof s !== 'object') return b;
  const d = defaultSettings();
  const settings = { ...d, ...(s.settings || {}) };
  settings.semesters = { s1: { ...d.semesters.s1, ...(settings.semesters?.s1 || {}) }, s2: { ...d.semesters.s2, ...(settings.semesters?.s2 || {}) } };
  settings.alim = { ...d.alim, ...(settings.alim || {}) };
  settings.yearWeights = { ...d.yearWeights, ...(settings.yearWeights || {}) };
  const out = { schema: 1, updatedAt: +s.updatedAt || 0, settings, tombstones: { ...(s.tombstones || {}) } };
  for (const c of COLLECTIONS) out[c] = Array.isArray(s[c]) ? s[c].filter((x) => x && x.id) : [];
  out.modules = out.modules.map((m) => ({ track: 'uni', assessments: [], topics: [], books: [], ...m }));
  return out;
}

function load() {
  try { return normalize(JSON.parse(localStorage.getItem(KEY))); } catch { return blank(); }
}

let state = load();
const listeners = new Set();

export const getState = () => state;
export const subscribe = (fn) => { listeners.add(fn); return () => listeners.delete(fn); };
const emit = (source) => listeners.forEach((fn) => fn(source));
const save = () => localStorage.setItem(KEY, JSON.stringify(state));

function commit() {
  state.updatedAt = Date.now();
  save();
  emit('local');
}

/** Replace the whole state (sync / import). Doesn't count as a local edit. */
export function replaceState(next, source = 'sync') {
  state = normalize(next);
  save();
  emit(source);
}

export function upsert(coll, item) {
  const rec = { ...item, id: item.id || uid(), updatedAt: Date.now() };
  const i = state[coll].findIndex((x) => x.id === rec.id);
  if (i >= 0) state[coll][i] = rec; else state[coll].push(rec);
  commit();
  return rec;
}

/** Apply many upserts with one save/notify (imports). */
export function upsertMany(coll, items) {
  const now = Date.now();
  for (const item of items) {
    const rec = { ...item, id: item.id || uid(), updatedAt: now };
    const i = state[coll].findIndex((x) => x.id === rec.id);
    if (i >= 0) state[coll][i] = rec; else state[coll].push(rec);
  }
  commit();
}

export function patch(coll, id, changes) {
  const cur = state[coll].find((x) => x.id === id);
  if (cur) return upsert(coll, { ...cur, ...changes });
  return null;
}

export function remove(coll, id) {
  const now = Date.now();
  state[coll] = state[coll].filter((x) => x.id !== id);
  state.tombstones[id] = now;
  if (coll === 'modules') {
    for (const c of CHILDREN) {
      for (const x of state[c]) if (x.moduleId === id) state.tombstones[x.id] = now;
      state[c] = state[c].filter((x) => x.moduleId !== id);
    }
  }
  commit();
}

export function updateSettings(changes) {
  const now = Date.now();
  const ts = { ...settingsTimes(state.settings) };
  for (const k of Object.keys(changes)) ts[k] = now; // per-field stamps so devices merge settings one field at a time
  state.settings = { ...state.settings, ...changes, _ts: ts, updatedAt: now };
  commit();
}

const SETTINGS_META = new Set(['updatedAt', '_ts']);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * When each settings field was last set. Older data has no per-field stamps: there, a field still at its
 * default counts as never set (time 0), so a fresh device's untouched defaults can't overwrite real values.
 */
function settingsTimes(s) {
  if (s?._ts) return s._ts;
  const d = defaultSettings();
  const out = {};
  for (const k of Object.keys(s || {})) {
    if (SETTINGS_META.has(k)) continue;
    out[k] = same(s[k], d[k]) ? 0 : (s.updatedAt || 0);
  }
  return out;
}

function mergeSettings(a, b) {
  const ta = settingsTimes(a), tb = settingsTimes(b);
  const out = { ...a }, ts = {};
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
    if (SETTINGS_META.has(k)) continue;
    const x = ta[k] || 0, y = tb[k] || 0;
    if (y > x || (!(k in a) && k in b)) out[k] = b[k];
    ts[k] = Math.max(x, y);
  }
  out._ts = ts;
  out.updatedAt = Math.max(a.updatedAt || 0, b.updatedAt || 0);
  return out;
}

export function resetAll() {
  replaceState(blank(), 'local');
}

/** Merge two copies of the data: newest record wins, deletions win over older edits. */
export function merge(a, b) {
  a = normalize(a);
  b = normalize(b);
  const tomb = { ...a.tombstones };
  for (const [k, v] of Object.entries(b.tombstones)) tomb[k] = Math.max(tomb[k] || 0, v);
  const cutoff = Date.now() - TOMBSTONE_TTL;
  for (const k of Object.keys(tomb)) if (tomb[k] < cutoff) delete tomb[k];

  const out = {
    schema: 1,
    updatedAt: Math.max(a.updatedAt, b.updatedAt),
    settings: mergeSettings(a.settings, b.settings),
    tombstones: tomb,
  };
  for (const c of COLLECTIONS) {
    const map = new Map();
    for (const x of [...a[c], ...b[c]]) {
      const cur = map.get(x.id);
      if (!cur || (x.updatedAt || 0) > (cur.updatedAt || 0)) map.set(x.id, x);
    }
    out[c] = [...map.values()].filter((x) => !(tomb[x.id] && tomb[x.id] >= (x.updatedAt || 0)));
  }
  return out;
}

/** Deterministic form: sorted keys, collections sorted by id. Used for comparing and for tidy git diffs. */
export function canonical(s) {
  const sortKeys = (v) => {
    if (Array.isArray(v)) return v.map(sortKeys);
    if (v && typeof v === 'object') return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys(v[k])]));
    return v;
  };
  const n = normalize(s);
  for (const c of COLLECTIONS) n[c] = [...n[c]].sort((x, y) => (x.id < y.id ? -1 : x.id > y.id ? 1 : 0));
  return sortKeys(n);
}

export const sameData = (a, b) => JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));

// helpers
export const moduleById = (id) => state.modules.find((m) => m.id === id) || null;
export const modulesFor = (track) => state.modules.filter((m) => track === 'all' || (m.track || 'uni') === track);
export const trackOf = (item) => (item.moduleId ? moduleById(item.moduleId)?.track : item.track) || 'uni';
