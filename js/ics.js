// .ics calendar export (deadlines, exams, weekly classes) and Moodle calendar import.
import { parseLocal, isoDateTime, isoWeekday, addDays } from './util.js';
import { termRange } from './schedule.js';

const pad = (n) => String(n).padStart(2, '0');
export const icsLocal = (d) => `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}T${pad(d.getHours())}${pad(d.getMinutes())}00`;
export const icsUTC = (d) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
export const escText = (s) => String(s || '').replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');

export function fold(line) {
  if (line.length <= 74) return line;
  const parts = [];
  for (let i = 0; i < line.length; i += 73) parts.push((i ? ' ' : '') + line.slice(i, i + 73));
  return parts.join('\r\n');
}

export function buildICS(state, { track = 'all' } = {}) {
  const stamp = icsUTC(new Date());
  const modOf = (id) => state.modules.find((m) => m.id === id);
  const label = (m) => (m ? `${m.code ? `${m.code} ` : ''}${m.name}` : '');
  const inTrack = (m) => track === 'all' || (m?.track || 'uni') === track;
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Study Dashboard//EN', 'CALSCALE:GREGORIAN', 'X-WR-CALNAME:Study Dashboard'];
  let skipped = 0, count = 0;

  const event = (uid, start, end, summary, { location, description, rrule, alarm } = {}) => {
    L.push('BEGIN:VEVENT', `UID:${uid}@study-dashboard`, `DTSTAMP:${stamp}`, `DTSTART:${icsLocal(start)}`, `DTEND:${icsLocal(end)}`, `SUMMARY:${escText(summary)}`);
    if (location) L.push(`LOCATION:${escText(location)}`);
    if (description) L.push(`DESCRIPTION:${escText(description)}`);
    if (rrule) L.push(`RRULE:${rrule}`);
    if (alarm) L.push('BEGIN:VALARM', `TRIGGER:${alarm}`, 'ACTION:DISPLAY', `DESCRIPTION:${escText(summary)}`, 'END:VALARM');
    L.push('END:VEVENT');
    count++;
  };

  for (const t of state.tasks) {
    const m = modOf(t.moduleId);
    if (t.kind === 'todo' || t.done || !inTrack(m)) continue;
    const d = parseLocal(t.due);
    if (!d) continue;
    event(t.id, d, new Date(d.getTime() + 15 * 60000), `Due: ${t.title}${m ? ` (${label(m)})` : ''}`, { description: t.notes, alarm: '-P1D' });
  }

  for (const e of state.exams) {
    const m = modOf(e.moduleId);
    if (!inTrack(m)) continue;
    const d = parseLocal(`${e.date}T${e.time || '09:00'}`);
    if (!d) continue;
    const mins = +e.duration || 120;
    event(e.id, d, new Date(d.getTime() + mins * 60000), `Exam: ${label(m) || e.title || 'Exam'}`, { location: e.location, description: e.notes, alarm: '-P1D' });
  }

  for (const c of state.classes) {
    const m = modOf(c.moduleId);
    if (!inTrack(m)) continue;
    if (Array.isArray(c.dates) && c.dates.length) {
      // set dates: one event each (more widely supported by calendar apps than RDATE)
      for (const d of c.dates) event(`${c.id}-${d}`, parseLocal(`${d}T${c.start}`), parseLocal(`${d}T${c.end}`), `${label(m) || 'Class'}${c.kind ? ` · ${c.kind}` : ''}`, { location: c.room });
      continue;
    }
    const [first, until] = termRange(state, m);
    if (!first || !until || !c.start || !c.end) { skipped++; continue; }
    let day = first;
    while (isoWeekday(day) !== +c.day) day = addDays(day, 1);
    const start = parseLocal(`${toISO(day)}T${c.start}`);
    const end = parseLocal(`${toISO(day)}T${c.end}`);
    if (!start || !end || start > until) { skipped++; continue; }
    const untilStr = `${until.getFullYear()}${pad(until.getMonth() + 1)}${pad(until.getDate())}T235959`;
    event(c.id, start, end, `${label(m) || 'Class'}${c.kind ? ` · ${c.kind}` : ''}`, { location: c.room, rrule: `FREQ=WEEKLY;UNTIL=${untilStr}` });
  }

  L.push('END:VCALENDAR');
  return { text: L.map(fold).join('\r\n') + '\r\n', count, skipped };
}

const toISO = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// ---------- import ----------

function unfold(text) {
  return text.replace(/\r\n/g, '\n').replace(/\n[ \t]/g, '');
}
const unescText = (s) => s.replace(/\\n/gi, '\n').replace(/\\([,;\\])/g, '$1');

function parseICSDate(value, params) {
  if (/VALUE=DATE(?!-)/i.test(params) || /^\d{8}$/.test(value)) {
    const m = value.match(/^(\d{4})(\d{2})(\d{2})/);
    return m ? `${m[1]}-${m[2]}-${m[3]}T23:59` : null;
  }
  const m = value.match(/^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})?(Z)?$/);
  if (!m) return null;
  if (m[7]) return isoDateTime(new Date(Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5])));
  return `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}`; // floating / TZID: treat as local
}

/** Parse VEVENTs out of an .ics file. */
export function parseICS(text) {
  const events = [];
  let cur = null;
  for (const raw of unfold(text).split('\n')) {
    const line = raw.trimEnd();
    if (line === 'BEGIN:VEVENT') { cur = {}; continue; }
    if (line === 'END:VEVENT') { if (cur) events.push(cur); cur = null; continue; }
    if (!cur) continue;
    const idx = line.indexOf(':');
    if (idx < 0) continue;
    const head = line.slice(0, idx);
    const value = line.slice(idx + 1);
    const [name, ...params] = head.split(';');
    const key = name.toUpperCase();
    if (key === 'DTSTART' || key === 'DTEND') cur[key] = parseICSDate(value, params.join(';'));
    else if (['SUMMARY', 'DESCRIPTION', 'UID', 'CATEGORIES', 'LOCATION', 'URL'].includes(key)) cur[key] = unescText(value);
  }
  return events;
}

const norm = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

export function matchModule(modules, category, summary) {
  const cat = norm(category);
  const sum = norm(summary);
  for (const m of modules) {
    const code = norm(m.code);
    if (code && code.length >= 3 && (cat.includes(code) || (cat && code.includes(cat)) || sum.includes(code))) return m;
  }
  for (const m of modules) {
    const name = norm(m.name);
    if (name && name.length >= 4 && (cat.includes(name) || sum.includes(name))) return m;
  }
  return null;
}

/**
 * Turn Moodle calendar events into deadline tasks.
 * Skips "opens" events; keeps "due"/"closes" and anything else with a date.
 * Existing tasks with the same Moodle UID are updated (done state + checklist kept).
 */
export function moodleToTasks(events, state) {
  const uniMods = state.modules.filter((m) => (m.track || 'uni') === 'uni');
  const byExt = new Map(state.tasks.filter((t) => t.extId).map((t) => [t.extId, t]));
  // tasks added by hand (or seeded) that match a Moodle event by title + due time get linked instead of duplicated
  const unlinked = state.tasks.filter((t) => !t.extId && t.kind !== 'todo');
  const findManual = (title, due) => unlinked.find((t) => t.due === due && norm(t.title) === norm(title));
  const out = [];
  let skipped = 0, added = 0, updated = 0;
  for (const ev of events) {
    const summary = (ev.SUMMARY || '').trim();
    if (!ev.DTSTART || !summary) { skipped++; continue; }
    if (/\bopens?\b/i.test(summary) && !/\b(due|closes?)\b/i.test(summary)) { skipped++; continue; }
    const title = summary.replace(/\s+(is due|should be completed|closes)\.?$/i, '').trim();
    const mod = matchModule(uniMods, ev.CATEGORIES, summary);
    const extId = ev.UID || `${summary}|${ev.DTSTART}`;
    const manual = byExt.has(extId) ? null : findManual(title, ev.DTSTART);
    const existing = byExt.get(extId) || manual;
    const task = {
      ...(existing || { checklist: [], done: false }),
      title,
      due: ev.DTSTART,
      moduleId: existing?.moduleId || mod?.id || '',
      notes: existing?.notes || (ev.DESCRIPTION || '').replace(/<[^>]+>/g, '').trim().slice(0, 600),
      link: ev.URL || existing?.link || '',
      source: 'moodle',
      extId,
      category: ev.CATEGORIES || '',
    };
    if (existing) {
      if (manual || existing.title !== task.title || existing.due !== task.due) { updated++; out.push(task); }
    } else { added++; out.push(task); }
  }
  return { tasks: out, added, updated, skipped };
}
