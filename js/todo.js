// To-do list logic. Pure functions: no DOM, no storage.
// To-dos live in the `tasks` collection with kind 'todo', so older app versions keep and sync them.
import { parseLocal, isoDate, addDays, startOfDay, dayDiff, isoWeekday, fmtDate } from './util.js';
import { icsLocal, icsUTC, escText, fold } from './ics.js';

export const TYPES = ['Task', 'Lecture', 'Tutorial', 'Reading', 'Homework', 'Memorise', 'Revision'];
export const REMIND = { '': 'No reminder', 0: 'At the time', 10: '10 minutes before', 60: '1 hour before', 1440: '1 day before' };
// the top-level split; uni and alim are divided further by module / subject
export const AREAS = { uni: 'University', alim: 'Alimiyyah', career: 'Career', life: 'Life' };
export const hasTypes = (area) => area === 'uni' || area === 'alim'; // Career and Life stay simple
export const DAY_TIME = '09:00'; // when a to-do with a date but no time counts for reminders

export const isTodo = (t) => t.kind === 'todo';
export const isDeadline = (t) => !isTodo(t);
export const todosOf = (state) => state.tasks.filter(isTodo);
export const childrenOf = (state, id) => state.tasks.filter((t) => isTodo(t) && t.parentId === id);

const prio = (t) => +t.priority || 4;
export const byDate = (a, b) => (a.date || '9999').localeCompare(b.date || '9999') || (a.time || '99').localeCompare(b.time || '99')
  || prio(a) - prio(b) || (a.order || 0) - (b.order || 0) || String(a.title).localeCompare(String(b.title), undefined, { numeric: true });

export function when(t, now = new Date()) {
  const d = parseLocal(t.date);
  if (!d) return { label: '', level: 'none' };
  const days = dayDiff(now, d);
  const at = t.time ? ` ${t.time}` : '';
  const late = days < 0 || (days === 0 && !!t.time && parseLocal(`${t.date}T${t.time}`) < now);
  const long = fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
  const label = days === 0 ? `Today${at}` : days === 1 ? `Tomorrow${at}` : days === -1 ? `Yesterday${at}` : `${long}${at}`;
  return { label, level: late ? 'late' : days === 0 ? 'soon' : days <= 7 ? 'week' : 'later', days };
}

// ---- reminders ----
export function remindAt(t) {
  if (!t.date || t.remind === '' || t.remind == null) return null;
  const d = parseLocal(`${t.date}T${t.time || DAY_TIME}`);
  return d && new Date(d.getTime() - +t.remind * 60000);
}

export const pendingReminders = (list, now = new Date()) => list.filter((t) => !t.done && remindAt(t) > now);

export const alertKey = (t) => `${t.id}@${+remindAt(t)}`;

/** Reminders that came up in the last day and haven't been shown on this device. */
export function dueReminders(list, seen, now = new Date()) {
  return list.filter((t) => {
    const at = t.done ? null : remindAt(t);
    return at && at <= now && now - at < 86400000 && !seen[alertKey(t)];
  });
}

export function remindersICS(list, nameOf = () => '') {
  const L = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Study Dashboard//EN', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const t of list) {
    const start = parseLocal(`${t.date}T${t.time || DAY_TIME}`);
    const where = nameOf(t);
    // a stable UID and a rising SEQUENCE let calendars update an event instead of copying it
    L.push('BEGIN:VEVENT', `UID:todo-${t.id}@study-dashboard`, `DTSTAMP:${icsUTC(new Date())}`, `SEQUENCE:${Math.floor((t.updatedAt || 0) / 1000) % 2000000000}`,
      `DTSTART:${icsLocal(start)}`, `DTEND:${icsLocal(new Date(start.getTime() + 15 * 60000))}`, `SUMMARY:${escText(t.title + (where ? ` (${where})` : ''))}`);
    if (t.notes) L.push(`DESCRIPTION:${escText(t.notes)}`);
    L.push('BEGIN:VALARM', `TRIGGER:${+t.remind ? `-PT${+t.remind}M` : 'PT0S'}`, 'ACTION:DISPLAY', `DESCRIPTION:${escText(t.title)}`, 'END:VALARM', 'END:VEVENT');
  }
  L.push('END:VCALENDAR');
  return L.map(fold).join('\r\n') + '\r\n';
}

// ---- quick add: "Read chapter 4 tomorrow 5pm p1 #EC2015 @reading" ----
const DAY_WORDS = [/^mon(day)?$/i, /^tue(s|sday)?$/i, /^wed(nesday)?$/i, /^thu(r|rs|rsday)?$/i, /^fri(day)?$/i, /^sat(urday)?$/i, /^sun(day)?$/i];
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const squash = (s) => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

export function parseQuick(text, modules, now = new Date()) {
  const out = { title: '', date: '', time: '', priority: 4, type: '', moduleId: '', track: '' };
  let s = ` ${text.trim()} `;
  const take = (re, fn) => {
    const m = s.match(re);
    if (m && fn(m) !== false) s = s.replace(m[0], ' ');
  };
  const set = (d) => { out.date = isoDate(d); };

  take(/\sp([1-4])(?=\s)/i, (m) => { out.priority = +m[1]; });
  take(/\s#(\S+)/, (m) => {
    const q = squash(m[1]);
    const area = Object.keys(AREAS).find((k) => q === k || q === squash(AREAS[k]));
    if (area) { out.track = area; return true; }
    const hit = q && (modules.find((x) => squash(x.code) === q) || modules.find((x) => squash(x.name).startsWith(q)));
    if (!hit) return false;
    out.moduleId = hit.id;
    return true;
  });
  take(/\s@(\w+)/, (m) => {
    const hit = TYPES.find((t) => t.toLowerCase().startsWith(m[1].toLowerCase()));
    if (!hit) return false;
    out.type = hit;
    return true;
  });
  take(/\s(?:at\s+)?(\d{1,2})(?::([0-5]\d))?\s?(am|pm)(?=\s)/i, (m) => {
    if (+m[1] < 1 || +m[1] > 12) return false;
    out.time = `${String((+m[1] % 12) + (/pm/i.test(m[3]) ? 12 : 0)).padStart(2, '0')}:${m[2] || '00'}`;
    return true;
  });
  if (!out.time) take(/\s(?:at\s+)?([01]?\d|2[0-3]):([0-5]\d)(?=\s)/i, (m) => { out.time = `${m[1].padStart(2, '0')}:${m[2]}`; });
  take(/\s(?:on\s+)?(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*(?=\s)/i, (m) => {
    const month = MONTHS.indexOf(m[2].toLowerCase());
    let d = new Date(now.getFullYear(), month, +m[1]);
    if (d.getMonth() !== month || d.getDate() !== +m[1]) return false;
    if (d < startOfDay(now)) d = new Date(now.getFullYear() + 1, month, +m[1]);
    set(d);
    return true;
  });
  if (!out.date) take(/\s(today|tomorrow|tmrw?)(?=\s)/i, (m) => set(addDays(now, /^today$/i.test(m[1]) ? 0 : 1)));
  if (!out.date) {
    // the last day name wins; "sat", "sun" and "wed" are also words, so they must end the text or follow "on"
    const words = s.trim().split(/\s+/);
    for (let i = words.length - 1; i > 0; i--) {
      const day = DAY_WORDS.findIndex((re) => re.test(words[i])) + 1;
      const on = /^on$/i.test(words[i - 1]);
      if (!day || (/^(sat|sun|wed)$/i.test(words[i]) && i < words.length - 1 && !on)) continue;
      set(addDays(now, ((day - isoWeekday(now) + 6) % 7) + 1));
      words.splice(on ? i - 1 : i, on ? 2 : 1);
      s = words.join(' ');
      break;
    }
  }
  if (out.time && !out.date) set(parseLocal(`${isoDate(now)}T${out.time}`) > now ? now : addDays(now, 1));
  out.title = s.trim().replace(/\s+/g, ' ');
  return out.title ? out : { title: text.trim(), date: '', time: '', priority: 4, type: '', moduleId: '', track: '' };
}
