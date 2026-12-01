// When classes actually run, attendance, and "study-patch" imports. Pure functions: no DOM, no storage.
import { parseLocal, isoDate, startOfDay, addDays, isoWeekday } from './util.js';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[\w-]{1,64}$/;

export function termRange(state, m) {
  const st = state.settings;
  if (m?.track === 'alim') return [parseLocal(st.alim.start), parseLocal(st.alim.end)];
  const { s1, s2 } = st.semesters;
  if (String(m?.semester) === '1') return [parseLocal(s1.start), parseLocal(s1.end)];
  if (String(m?.semester) === '2') return [parseLocal(s2.start), parseLocal(s2.end)];
  return [parseLocal(s1.start), parseLocal(s2.end || s1.end)];
}

/** A class with a `dates` list runs only on those dates; otherwise weekly within its term (inclusive). */
export function runsOn(state, c, day) {
  if (Array.isArray(c.dates) && c.dates.length) return c.dates.includes(isoDate(day));
  if (+c.day !== isoWeekday(day)) return false;
  const [a, b] = termRange(state, state.modules.find((m) => m.id === c.moduleId));
  const d = startOfDay(day);
  return !(a && d < startOfDay(a)) && !(b && d > startOfDay(b));
}

export const mondayOf = (d) => addDays(startOfDay(d), 1 - isoWeekday(d));

// ---- attendance: one settings field per lesson day ("att:2026-11-29"), so days merge independently between devices ----
export const ATT = { present: 'Present', late: 'Late', excused: 'Excused', absent: 'Absent (unexcused)' };
export const ABSENCE_LIMIT = 3; // more than this may mean failing or removal
export const attKey = (date) => `att:${date}`;

export function lessonDays(state, today) {
  const alim = new Set(state.modules.filter((m) => m.track === 'alim').map((m) => m.id));
  const last = isoDate(today);
  const days = new Set();
  for (const c of state.classes) if (alim.has(c.moduleId)) for (const d of c.dates || []) if (d <= last) days.add(d);
  return [...days].sort().reverse();
}

export function attendanceStats(state, today) {
  const group = () => ({ present: 0, late: 0, excused: 0, absent: 0, unmarked: 0 });
  const out = { onsite: group(), online: group() };
  for (const d of lessonDays(state, today)) {
    const g = isoWeekday(parseLocal(d)) === 7 ? out.onsite : out.online;
    const v = state.settings[attKey(d)];
    g[ATT[v] ? v : 'unmarked']++;
  }
  for (const g of Object.values(out)) {
    const counted = g.present + g.late + g.absent; // excused days don't count either way
    g.rate = counted ? ((g.present + g.late) / counted) * 100 : null;
  }
  out.absences = out.onsite.absent + out.online.absent;
  return out;
}

// ---- study-patch: updates existing items by name, and creates missing ones under fixed ids ----
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const low = (s) => String(s || '').toLowerCase();

export function planPatch(state, p) {
  if (p?.kind !== 'study-patch') throw new Error('Not a study-patch file');
  const modules = [], classes = [], tasks = [], settings = {}, summary = [], ids = {};

  for (const m of p.modules || []) {
    if (!ID.test(m.id)) throw new Error('Bad module id in file');
    const cur = state.modules.find((x) => x.id === m.id)
      || state.modules.find((x) => x.track === m.track && m.match.some((n) => low(n) === low(x.code) || low(n) === low(x.name)));
    ids[m.key] = cur?.id || m.id;
    const next = cur ? { ...cur, ...(m.set || {}) } : { assessments: [], topics: [], books: [], ...m.create, ...(m.set || {}), id: m.id, track: m.track };
    if (cur && same(cur, next)) continue;
    modules.push(next);
    if (!cur) summary.push(`Add subject: ${next.name}`);
    else if (cur.name !== next.name) summary.push(`Rename ${cur.name} to ${next.name}`);
    else summary.push(`Update ${next.name}${cur.teacher !== next.teacher ? ` (teacher: ${next.teacher})` : ''}`);
  }

  const taken = new Set();
  for (const c of p.classes || []) {
    if (!ID.test(c.id) || !(c.set?.dates || []).every((d) => DATE.test(d))) throw new Error('Bad class in file');
    if (!ids[c.module]) throw new Error(`Unknown subject in file: ${c.module}`);
    const slot = (x) => +x.day === +c.set.day && x.start === c.set.start && !taken.has(x.id);
    let cur = state.classes.find((x) => x.id === c.id);
    // the subject's own class first, then the old class it replaces (never one created by a patch)
    for (const key of cur ? [] : [c.module, ...(c.replaces || [])]) {
      cur = state.classes.find((x) => slot(x) && x.moduleId === ids[key] && !x.id.startsWith('patch-'));
      if (cur) break;
    }
    if (cur) taken.add(cur.id);
    const next = { ...(cur || { id: c.id }), ...c.set, moduleId: ids[c.module] };
    if (cur && same(cur, next)) continue;
    classes.push(next);
    summary.push(`${cur ? 'Update' : 'Add'} class: ${c.label} (${c.set.dates.length} dates)`);
  }

  for (const [k, v] of Object.entries(p.settings || {})) {
    if (!['alimNotes', 'alimPortal'].includes(k) || same(state.settings[k], v)) continue;
    settings[k] = v;
    summary.push(k === 'alimNotes' ? 'Add break, exam and event dates' : 'Add the portal shortcut');
  }
  // to-dos are only ever added: ones already here, or deleted since, are left alone
  const counts = new Map();
  for (const t of p.todos || []) {
    if (!ID.test(t.id) || (t.parentId && !ID.test(t.parentId)) || (t.date && !DATE.test(t.date))) throw new Error('Bad to-do in file');
    if (state.tasks.some((x) => x.id === t.id) || state.tombstones?.[t.id]) continue;
    const { module, ...rest } = t;
    const m = module && state.modules.find((x) => low(x.code) === low(module) || low(x.name) === low(module));
    tasks.push({ notes: '', time: '', remind: '', priority: 4, done: false, parentId: '', track: 'uni', ...rest, kind: 'todo', moduleId: m?.id || '' });
    const where = m ? m.code || m.name : { alim: 'Alimiyyah', career: 'Career', life: 'Life' }[t.track] || 'University';
    counts.set(where, (counts.get(where) || 0) + 1);
  }
  for (const [where, n] of counts) summary.push(`Add ${n} to-do${n === 1 ? '' : 's'}: ${where}`);
  return { modules, classes, tasks, settings, summary };
}
