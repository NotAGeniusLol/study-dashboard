// Study Dashboard: views, routing and actions.
import {
  $, esc, TRACKS, PALETTE, safeColor, sum, num, clamp, fmtPct, parseLocal, isoDate, isoDateTime, todayISO,
  dayDiff, addDays, startOfDay, isoWeekday, DAYS, DAYS_LONG, fmtDate, dueInfo, download, pickFile, uid,
} from './util.js';
import {
  getState, subscribe, upsert, upsertMany, patch, remove, updateSettings, replaceState, resetAll, merge, normalize,
  moduleById, modulesFor, trackOf,
} from './store.js';
import { moduleStats, neededFor, degreeStats, alimStats, classify, assessmentPct, bookPct, topicPct } from './grades.js';
import { buildICS, parseICS, moodleToTasks } from './ics.js';
import { initSync, syncNow, getConfig, setConfig, onStatus, testConfig } from './sync.js';
import { runsOn, mondayOf, ATT, ABSENCE_LIMIT, attKey, lessonDays, attendanceStats, planPatch } from './schedule.js';
import { isDeadline } from './todo.js';
import { initTodo, viewTodo, homeTodoCard, todoActions, todoForms } from './todo-view.js';
import { icon, toast, openModal, closeModal, initModal, openForm, confirmDialog } from './ui.js';

const VERSION = '1.2.0';

const ROUTES = [
  { id: 'home', label: 'Home', icon: 'home' },
  { id: 'todo', label: 'To-do', icon: 'todo' },
  { id: 'timetable', label: 'Timetable', icon: 'timetable' },
  { id: 'deadlines', label: 'Deadlines', icon: 'deadlines' },
  { id: 'grades', label: 'Grades', icon: 'grades' },
  { id: 'revision', label: 'Revision', icon: 'revision' },
  { id: 'settings', label: 'Settings', icon: 'settings', side: true },
];

let route = 'home';
let track = localStorage.getItem('sd-track') || 'all';
const ui = { ttDay: isoWeekday(new Date()), showDone: false, moduleFilter: '', ttWeek: 0, ttAll: false, attAll: false };
let installPrompt = null;
let syncStatus = { state: 'off' };

// ---------- small helpers ----------
const S = () => getState();
const inTrack = (item) => track === 'all' || trackOf(item) === track;
// "EC2015 · Intermediate Macroeconomics 1", but just "Tafsir al-Qur’an" when the short name repeats the name
const modLabel = (m) => {
  if (!m) return 'General';
  const repeats = m.code && String(m.name || '').toLowerCase().startsWith(String(m.code).toLowerCase().split('/')[0]);
  return m.code && !repeats ? `${m.code} · ${m.name}` : m.name;
};
const pad2 = (n) => String(n).padStart(2, '0');
const toMin = (t) => { const [h, m] = String(t || '0:0').split(':').map(Number); return (h || 0) * 60 + (m || 0); };
const BAND_NAME = { 70: 'First', 60: '2:1', 50: '2:2', 40: 'Third' };
const safeUrl = (u) => (/^https?:\/\//i.test(u || '') ? u : '');

const chip = (m) => (m
  ? `<span class="chip" style="--c:${safeColor(m.color)}">${esc(m.code || m.name)}${track === 'all' && m.track === 'alim' ? '<i>Alim</i>' : ''}</span>`
  : '<span class="chip" style="--c:#8b91a0">General</span>');

function moduleOptions(selected, { allowNone = true } = {}) {
  const mods = [...S().modules].sort((a, b) => (a.track || '').localeCompare(b.track || '') || (a.code || a.name).localeCompare(b.code || b.name));
  const opts = mods.map((m) => ({ value: m.id, label: `${m.track === 'alim' ? 'Alim · ' : ''}${modLabel(m)}` }));
  return allowNone ? [{ value: '', label: '— General / none —' }, ...opts] : opts;
}

function nextColor(trackName) {
  const used = new Set(S().modules.filter((m) => m.track === trackName).map((m) => m.color));
  return PALETTE.find((c) => !used.has(c)) || PALETTE[S().modules.length % PALETTE.length];
}

const dayNote = (iso) => (track === 'uni' ? '' : S().settings.alimNotes?.[iso] || '');

const trackSwitch = () => `<div class="seg" role="tablist" aria-label="Show">${[['all', 'All'], ['uni', 'Uni'], ['alim', 'Alimiyyah']]
  .map(([v, l]) => `<button type="button" role="tab" aria-selected="${track === v}" class="${track === v ? 'on' : ''}" data-action="set-track" data-v="${v}">${l}</button>`).join('')}</div>`;

const portalLink = () => {
  const url = safeUrl(S().settings.alimPortal);
  return url && track === 'alim' ? `<a class="btn ghost" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon('link')} DAI app</a>` : '';
};
const viewHead = (actions = '') => `<div class="view-head">${trackSwitch()}<div class="actions">${portalLink()}${actions}</div></div>`;
const emptyState = (title, text, buttons = '') => `<div class="empty card"><h3>${title}</h3><p class="muted">${text}</p><div class="actions">${buttons}</div></div>`;
const bar = (pct, cls = '') => `<div class="bar ${cls}"><span style="width:${clamp(pct || 0, 0, 100).toFixed(1)}%"></span></div>`;

// ---------- term progress ----------
function termInfo(kind) {
  const st = S().settings;
  const now = new Date();
  const mk = (a, b, label) => { const s = parseLocal(a), e = parseLocal(b); return s && e && e >= s ? { start: s, end: e, label } : null; };
  const ranges = (kind === 'alim'
    ? [mk(st.alim.start, st.alim.end, 'This year')]
    : [mk(st.semesters.s1.start, st.semesters.s1.end, 'Semester 1'), mk(st.semesters.s2.start, st.semesters.s2.end, 'Semester 2')]).filter(Boolean);
  if (!ranges.length) return null;
  const active = ranges.find((r) => now >= r.start && now < addDays(r.end, 1));
  if (active) {
    const total = Math.max(1, Math.ceil((dayDiff(active.start, active.end) + 1) / 7));
    const week = Math.min(total, Math.floor(dayDiff(active.start, now) / 7) + 1);
    const pct = clamp(((now - active.start) / (addDays(active.end, 1) - active.start)) * 100, 0, 100);
    const daysLeft = dayDiff(now, active.end);
    const left = total - week;
    return { label: active.label, text: `Week ${week} of ${total}`, pct, foot: `${left > 0 ? `${left} week${left === 1 ? '' : 's'} left` : `${daysLeft} day${daysLeft === 1 ? '' : 's'} left`} · ends ${fmtDate(active.end, { day: 'numeric', month: 'short' })}` };
  }
  const next = ranges.filter((r) => r.start > now).sort((a, b) => a.start - b.start)[0];
  if (next) return { label: 'Break', text: `${dayDiff(now, next.start)} days to go`, pct: 0, foot: `${next.label} starts ${fmtDate(next.start, { weekday: 'short', day: 'numeric', month: 'short' })}` };
  return { label: 'Finished', text: 'Complete', pct: 100, foot: 'Add next year’s dates in Settings.' };
}

function termCard(kind) {
  const st = S().settings;
  const name = kind === 'alim' ? (st.alim.level || 'Alimiyyah') : (st.university || 'University');
  const info = termInfo(kind);
  if (!info) {
    return `<div class="card term term-${kind}"><span class="eyebrow">${esc(name)}</span>
      <p class="muted sm">Add your ${kind === 'alim' ? 'Alimiyyah year' : 'semester'} dates in <a href="#/settings">Settings</a> to track week progress.</p></div>`;
  }
  return `<div class="card term term-${kind}">
    <div class="term-top"><span class="eyebrow">${esc(name)} · ${esc(info.label)}</span><span class="term-week">${esc(info.text)}</span></div>
    ${bar(info.pct)}
    <div class="term-foot muted">${esc(info.foot)}</div></div>`;
}

// ---------- shared rows ----------
function taskRow(t, { compact = false } = {}) {
  const m = moduleById(t.moduleId);
  const di = dueInfo(t.due);
  const cl = t.checklist || [];
  const cdone = cl.filter((x) => x.done).length;
  const link = safeUrl(t.link);
  return `<li class="task lvl-${t.done ? 'done' : di.level}">
    <button type="button" class="tick ${t.done ? 'on' : ''}" role="checkbox" aria-checked="${!!t.done}" aria-label="Mark done: ${esc(t.title)}" data-action="toggle-task" data-id="${t.id}">${icon('check')}</button>
    <div class="task-main" data-action="edit-task" data-id="${t.id}" role="button" tabindex="0">
      <span class="task-title">${esc(t.title)}</span>
      <span class="task-meta">${chip(m)}<span class="due">${icon('clock')}${esc(di.label)}</span>
        ${cl.length ? `<span class="cl-count">${icon('deadlines')}${cdone}/${cl.length}</span>` : ''}
        ${t.source === 'moodle' ? '<span class="src">Moodle</span>' : ''}</span>
    </div>
    ${link ? `<a class="icon-btn sm" href="${esc(link)}" target="_blank" rel="noopener noreferrer" aria-label="Open link">${icon('link')}</a>` : ''}
    ${!compact && cl.length ? `<ul class="checklist">${cl.map((i) => `<li class="${i.done ? 'done' : ''}">
        <button type="button" class="tick sm ${i.done ? 'on' : ''}" role="checkbox" aria-checked="${!!i.done}" aria-label="${esc(i.text)}" data-action="toggle-check" data-id="${t.id}" data-item="${i.id}">${icon('check')}</button>
        <span>${esc(i.text)}</span></li>`).join('')}</ul>` : ''}
  </li>`;
}

function upcomingExams() {
  const now = new Date();
  const today = startOfDay(now);
  return S().exams.filter(inTrack)
    .map((e) => ({ e, d: parseLocal(`${e.date}T${e.time || '09:00'}`) }))
    .filter((x) => x.d && x.d >= today)
    .map((x) => ({ ...x, days: dayDiff(now, x.d) }))
    .sort((a, b) => a.d - b.d);
}

function examRow({ e, d, days }) {
  const m = moduleById(e.moduleId);
  return `<li class="exam" data-action="edit-exam" data-id="${e.id}" role="button" tabindex="0" style="--c:${safeColor(m?.color)}">
    <span class="exam-days ${days <= 7 ? 'hot' : days <= 21 ? 'warm' : ''}"><b>${days}</b><small>${days === 1 ? 'day' : 'days'}</small></span>
    <div><b>${esc(e.title ? `${modLabel(m)}: ${e.title}` : modLabel(m))}</b>
      <small class="muted">${esc(fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }))}${e.time ? ` · ${esc(e.time)}` : ''}${e.location ? ` · ${esc(e.location)}` : ''}</small></div>
  </li>`;
}

const tile = (label, value, sub, tone, href) => `<a class="tile ${tone ? `tone-${tone}` : ''}" href="${href}">
  <span class="tile-label">${esc(label)}</span><span class="tile-value">${esc(value)}</span><span class="tile-sub">${esc(sub)}</span></a>`;

// ---------- HOME ----------
function viewHome() {
  const s = S();
  const st = s.settings;
  const now = new Date();
  const hour = now.getHours();
  const greet = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  let html = viewHead();
  html += `<section class="hero"><p class="eyebrow">${esc(now.toLocaleDateString('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))}</p>
    <h2>${greet}${st.name ? `, ${esc(st.name.split(' ')[0])}` : ''}</h2></section>`;

  if (!s.modules.length) {
    html += emptyState('Let’s set up your year', 'Add your uni modules and Alimiyyah subjects, or pull deadlines straight from Moodle’s calendar export.',
      `<button class="btn primary" data-action="add-module" data-track="uni">${icon('plus')} Add uni module</button>
       <button class="btn ghost" data-action="add-module" data-track="alim">${icon('plus')} Add Alimiyyah subject</button>
       <button class="btn ghost" data-action="import-moodle">${icon('upload')} Import Moodle calendar</button>`);
  }

  html += `<div class="terms">${track !== 'alim' ? termCard('uni') : ''}${track !== 'uni' ? termCard('alim') : ''}</div>`;

  const open = s.tasks.filter((t) => isDeadline(t) && !t.done && inTrack(t));
  const week = open.filter((t) => { const d = parseLocal(t.due); return d && dayDiff(now, d) <= 7; });
  const overdue = open.filter((t) => { const d = parseLocal(t.due); return d && d < now; });
  const exams = upcomingExams();
  const tiles = [];
  if (track !== 'alim') {
    const deg = degreeStats(s);
    tiles.push(tile('Projected degree', deg.projection == null ? '–' : fmtPct(deg.projection), deg.band ? deg.band.label : 'No marks yet', deg.band?.tone, '#/grades'));
  }
  if (track !== 'uni') {
    const al = alimStats(s.modules);
    tiles.push(tile('Alimiyyah average', fmtPct(al.avg), al.bookPct != null ? `Kutub ${Math.round(al.bookPct)}% covered` : `${al.subjects} subject${al.subjects === 1 ? '' : 's'}`, null, '#/grades'));
  }
  tiles.push(tile('Due in 7 days', String(week.length), overdue.length ? `${overdue.length} overdue` : 'Nothing overdue', overdue.length ? 'fail' : null, '#/deadlines'));
  const nx = exams[0];
  tiles.push(tile('Next exam', nx ? `${nx.days}d` : '–', nx ? modLabel(moduleById(nx.e.moduleId)) : 'None scheduled', nx && nx.days <= 14 ? 'warn' : null, '#/revision'));
  const mods = modulesFor(track);
  const allTopics = mods.flatMap((m) => m.topics || []);
  tiles.push(tile('Revision', allTopics.length ? `${Math.round((allTopics.filter((t) => t.done).length / allTopics.length) * 100)}%` : '–', allTopics.length ? `${allTopics.filter((t) => t.done).length}/${allTopics.length} topics` : 'No topics yet', null, '#/revision'));
  html += `<div class="stats">${tiles.join('')}</div>`;

  // today
  const dow = isoWeekday(now);
  const nowMin = hour * 60 + now.getMinutes();
  const today = s.classes.filter((c) => inTrack(c) && runsOn(s, c, now)).sort((a, b) => toMin(a.start) - toMin(b.start));
  const todayHTML = today.length ? `<ul class="list">${today.map((c) => {
    const m = moduleById(c.moduleId);
    const live = nowMin >= toMin(c.start) && nowMin < toMin(c.end);
    const past = nowMin >= toMin(c.end);
    return `<li class="cls ${live ? 'live' : ''} ${past ? 'past' : ''}" style="--c:${safeColor(m?.color)}" data-action="edit-class" data-id="${c.id}" role="button" tabindex="0">
      <span class="time">${esc(c.start)}<small>${esc(c.end)}</small></span><span class="stripe"></span>
      <div><b>${esc(modLabel(m))}</b><small class="muted">${esc([c.kind, c.room].filter(Boolean).join(' · '))}</small></div>
      ${live ? '<span class="badge live">Now</span>' : ''}</li>`;
  }).join('')}</ul>` : '<p class="muted sm">No classes today.</p>';

  const upcoming = open.filter((t) => { const d = parseLocal(t.due); return d && dayDiff(now, d) <= 14; })
    .sort((a, b) => parseLocal(a.due) - parseLocal(b.due)).slice(0, 7);

  const alimMods = track !== 'uni' ? s.modules.filter((m) => m.track === 'alim' && (m.books || []).length) : [];

  html += `<div class="grid-2">
    <section class="card"><header class="card-head"><h3>Today · ${DAYS_LONG[dow]}</h3><a href="#/timetable" class="link">Timetable ${icon('chevron')}</a></header>${dayNote(todayISO()) ? `<p class="notice warn">${icon('alert')} ${esc(dayNote(todayISO()))}</p>` : ''}${todayHTML}</section>
    ${homeTodoCard()}
    <section class="card"><header class="card-head"><h3>Coming up</h3><a href="#/deadlines" class="link">All deadlines ${icon('chevron')}</a></header>
      ${upcoming.length ? `<ul class="tasks">${upcoming.map((t) => taskRow(t, { compact: true })).join('')}</ul>` : '<p class="muted sm">Nothing due in the next two weeks.</p>'}</section>
    <section class="card"><header class="card-head"><h3>Exam countdown</h3><a href="#/revision" class="link">Revision ${icon('chevron')}</a></header>
      ${exams.length ? `<ul class="exams">${exams.slice(0, 4).map(examRow).join('')}</ul>` : '<p class="muted sm">No exams added yet.</p>'}</section>
    ${alimMods.length ? `<section class="card"><header class="card-head"><h3>Kutub progress</h3><a href="#/revision" class="link">Update ${icon('chevron')}</a></header>
      <div class="books">${alimMods.flatMap((m) => m.books.map((b) => bookRow(m, b, false))).join('')}</div></section>` : ''}
  </div>`;
  return html;
}

function bookRow(m, b, controls = true) {
  const pct = bookPct(b);
  return `<div class="book" style="--c:${safeColor(m.color)}">
    <div class="book-top"><span class="book-title">${icon('book')}<span><b>${esc(b.title)}</b>${controls ? '' : ` <small class="muted">${esc(m.code || m.name)}</small>`}</span></span>
      <span class="muted sm">${num(b.done) || 0}/${num(b.total) || '?'} ${esc(b.unit || 'pages')}</span></div>
    <div class="book-bar">${bar(pct, 'c')}${controls ? `<span class="book-ctrl">
      <button type="button" class="icon-btn xs" data-action="book-step" data-id="${m.id}" data-b="${b.id}" data-d="-1" aria-label="One less">−</button>
      <button type="button" class="icon-btn xs" data-action="book-step" data-id="${m.id}" data-b="${b.id}" data-d="1" aria-label="One more">+</button></span>` : ''}</div>
  </div>`;
}

// ---------- TIMETABLE ----------
function computeLanes(cls) {
  const out = {};
  for (let d = 1; d <= 7; d++) {
    const day = cls.filter((c) => +c.day === d && c.start && c.end).sort((a, b) => toMin(a.start) - toMin(b.start));
    let cluster = [], clusterEnd = -1, laneEnds = [];
    const flush = () => {
      cluster.forEach((c) => { out[c.id].lanes = laneEnds.length; out[c.id].clash = laneEnds.length > 1; });
      cluster = []; laneEnds = []; clusterEnd = -1;
    };
    for (const c of day) {
      const s = toMin(c.start), e = toMin(c.end);
      if (cluster.length && s >= clusterEnd) flush();
      let lane = laneEnds.findIndex((end) => end <= s);
      if (lane < 0) { lane = laneEnds.length; laneEnds.push(e); } else laneEnds[lane] = e;
      out[c.id] = { lane, lanes: 1, clash: false };
      cluster.push(c);
      clusterEnd = Math.max(clusterEnd, e);
    }
    flush();
  }
  return out;
}

function viewTimetable() {
  const every = S().classes.filter(inTrack);
  let html = viewHead(`<button class="btn ghost" data-action="export-ics">${icon('calendar')}<span class="hide-sm"> Export .ics</span></button>
    <button class="btn primary" data-action="add-class">${icon('plus')} Add class</button>`);
  if (!every.length) {
    return html + emptyState('No classes yet', S().modules.length ? 'Add your weekly lectures, seminars and Alimiyyah durūs. Uni and Alimiyyah show together so clashes stand out.' : 'Add a module or subject first, then its classes.',
      S().modules.length ? `<button class="btn primary" data-action="add-class">${icon('plus')} Add class</button>` : `<button class="btn primary" data-action="add-module" data-track="uni">${icon('plus')} Add module</button>`);
  }
  const monday = addDays(mondayOf(new Date()), ui.ttWeek * 7);
  const dateOf = (d) => addDays(monday, d - 1);
  const cls = ui.ttAll ? every : every.filter((c) => runsOn(S(), c, dateOf(+c.day)));
  const range = `${fmtDate(monday)} – ${fmtDate(dateOf(7), { day: 'numeric', month: 'short', year: 'numeric' })}`;
  html += `<div class="tt-week"><span class="seg"><button type="button" data-action="tt-week" data-v="-1" aria-label="Previous week">‹</button>
    <button type="button" data-action="tt-week" data-v="0">This week</button><button type="button" data-action="tt-week" data-v="1" aria-label="Next week">›</button></span>
    <b>${ui.ttAll ? 'Every class' : range}</b><button type="button" class="link" data-action="tt-all">${ui.ttAll ? 'Back to week view' : 'Show every class'}</button></div>`;
  const notes = ui.ttAll ? [] : [1, 2, 3, 4, 5, 6, 7].map((d) => [d, dayNote(isoDate(dateOf(d)))]).filter(([, n]) => n);
  // the same note on neighbouring days reads as one range
  const runs = notes.reduce((acc, [d, n]) => { const p = acc[acc.length - 1]; if (p && p.n === n && p.to === d - 1) p.to = d; else acc.push({ n, from: d, to: d }); return acc; }, []);
  if (runs.length) html += `<p class="notice warn">${icon('calendar')}<span>${runs.map((r) => `<b>${DAYS[r.from]}${r.to > r.from ? `–${DAYS[r.to]}` : ''}:</b> ${esc(r.n)}`).join(' · ')}</span></p>`;
  const days = [1, 2, 3, 4, 5];
  if (cls.some((c) => +c.day === 6)) days.push(6);
  if (cls.some((c) => +c.day === 7)) days.push(7);
  const minH = Math.min(9, ...cls.map((c) => Math.floor(toMin(c.start) / 60)));
  const maxH = Math.max(17, ...cls.map((c) => Math.ceil(toMin(c.end) / 60)));
  const span = (maxH - minH) * 60;
  const lanes = computeLanes(cls);
  const today = ui.ttWeek === 0 || ui.ttAll ? isoWeekday(new Date()) : 0;
  const clashes = Object.values(lanes).filter((l) => l.clash).length;

  const block = (c) => {
    const m = moduleById(c.moduleId);
    const l = lanes[c.id] || { lane: 0, lanes: 1 };
    const top = ((toMin(c.start) - minH * 60) / span) * 100;
    const h = Math.max(2, ((toMin(c.end) - toMin(c.start)) / span) * 100);
    return `<button type="button" class="tt-block ${l.clash && !ui.ttAll ? 'clash' : ''} ${m?.track === 'alim' ? 'alim' : ''}" data-action="edit-class" data-id="${c.id}"
      style="--c:${safeColor(m?.color)};top:${top}%;height:${h}%;left:${(l.lane / l.lanes) * 100}%;width:${100 / l.lanes}%">
      <b>${esc(m?.code || m?.name || 'Class')}</b><span>${esc(c.start)}–${esc(c.end)}</span>${c.room ? `<span>${esc(c.room)}</span>` : ''}${c.kind ? `<span class="k">${esc(c.kind)}</span>` : ''}</button>`;
  };

  const hours = [];
  for (let h = minH; h < maxH; h++) hours.push(h);
  html += clashes && !ui.ttAll ? `<p class="notice warn">${icon('alert')} ${clashes} classes overlap. They’re outlined in red.</p>` : '';
  html += `<div class="tt-desktop card"><div class="tt-grid" style="--rows:${maxH - minH};--cols:${days.length}">
    <div class="tt-corner"></div>${days.map((d) => `<div class="tt-head ${d === today ? 'today' : ''}">${DAYS[d]}${ui.ttAll ? '' : ` ${dateOf(d).getDate()}`}</div>`).join('')}
    <div class="tt-times">${hours.map((h) => `<span style="top:${((h - minH) * 60 / span) * 100}%">${pad2(h)}:00</span>`).join('')}</div>
    ${days.map((d) => `<div class="tt-col ${d === today ? 'today' : ''}">${cls.filter((c) => +c.day === d).map(block).join('')}</div>`).join('')}
  </div></div>`;

  const dayCls = cls.filter((c) => +c.day === ui.ttDay).sort((a, b) => toMin(a.start) - toMin(b.start));
  html += `<div class="tt-mobile">
    <div class="day-chips">${[1, 2, 3, 4, 5, 6, 7].map((d) => `<button type="button" class="${ui.ttDay === d ? 'on' : ''} ${d === today ? 'today' : ''}" data-action="tt-day" data-v="${d}">${DAYS[d]}<i>${cls.filter((c) => +c.day === d).length || ''}</i></button>`).join('')}</div>
    ${dayCls.length ? `<ul class="list card">${dayCls.map((c) => {
      const m = moduleById(c.moduleId);
      const l = lanes[c.id] || {};
      return `<li class="cls ${l.clash && !ui.ttAll ? 'clash' : ''}" style="--c:${safeColor(m?.color)}" data-action="edit-class" data-id="${c.id}" role="button" tabindex="0">
        <span class="time">${esc(c.start)}<small>${esc(c.end)}</small></span><span class="stripe"></span>
        <div><b>${esc(modLabel(m))}</b><small class="muted">${esc([c.kind, c.room].filter(Boolean).join(' · '))}</small></div>
        ${l.clash && !ui.ttAll ? `<span class="badge err">${icon('alert')} Clash</span>` : chip(m)}</li>`;
    }).join('')}</ul>` : `<p class="muted card pad">Nothing on ${DAYS_LONG[ui.ttDay]}.</p>`}
  </div>`;
  return html;
}

// ---------- ATTENDANCE ----------
function attendanceCard() {
  const s = S();
  const all = lessonDays(s, new Date());
  if (!all.length) return '';
  const at = attendanceStats(s, new Date());
  const left = ABSENCE_LIMIT - at.absences;
  const line = (label, g) => `<div class="yr"><span>${label}<small>${g.present + g.late} attended · ${g.excused} excused · ${g.unmarked} not filled in</small></span><b>${fmtPct(g.rate, 0)}</b></div>`;
  const shown = ui.attAll ? all : all.slice(0, 8);
  return `<section class="card attendance"><header class="card-head"><h3>Attendance</h3><span class="${left < 0 ? 'danger-txt' : left <= 1 ? 'warn-txt' : 'muted'} sm">${at.absences} unexcused absence${at.absences === 1 ? '' : 's'} · ${left < 0 ? 'over the limit of 3' : left === 0 ? 'at the limit of 3' : `${left} left before the limit`}</span></header>
    <div class="degree-years">${line('Sundays', at.onsite)}${line('Online', at.online)}</div>
    <p class="muted sm">Your own record. Percentages cover only the days you’ve filled in and leave out excused days, so they can differ from the institute’s.</p>
    <ul class="att-list">${shown.map((d) => {
      const day = parseLocal(d);
      const v = s.settings[attKey(d)] || '';
      const label = fmtDate(day, { weekday: 'short', day: 'numeric', month: 'short' });
      return `<li><span>${esc(label)}<small class="muted"> ${isoWeekday(day) === 7 ? 'On site' : 'Online'}</small></span>
        <select data-change="attendance" data-d="${d}" data-focus-key="att-${d}" aria-label="Attendance ${esc(label)}"><option value="">Not filled in</option>${Object.entries(ATT).map(([k, l]) => `<option value="${k}" ${v === k ? 'selected' : ''}>${l}</option>`).join('')}</select></li>`;
    }).join('')}</ul>
    ${all.length > 8 ? `<button type="button" class="link" data-action="att-all">${ui.attAll ? 'Show fewer' : `Show all ${all.length} lesson days`}</button>` : ''}</section>`;
}

// ---------- DEADLINES ----------
function viewDeadlines() {
  const s = S();
  const now = new Date();
  const mods = modulesFor(track);
  if (ui.moduleFilter && !mods.some((m) => m.id === ui.moduleFilter)) ui.moduleFilter = '';
  let tasks = s.tasks.filter((t) => isDeadline(t) && inTrack(t));
  if (ui.moduleFilter) tasks = tasks.filter((t) => t.moduleId === ui.moduleFilter);
  let html = viewHead(`<button class="btn ghost" data-action="import-moodle">${icon('upload')}<span class="hide-sm"> Moodle import</span></button>
    <button class="btn primary" data-action="add-task">${icon('plus')} Add deadline</button>`);
  html += `<div class="toolbar">
    <select data-change="filter-module" aria-label="Filter by module"><option value="">All ${track === 'alim' ? 'subjects' : track === 'uni' ? 'modules' : 'modules & subjects'}</option>
      ${mods.map((m) => `<option value="${m.id}" ${ui.moduleFilter === m.id ? 'selected' : ''}>${esc(modLabel(m))}</option>`).join('')}</select>
    <label class="check-inline"><input type="checkbox" data-change="show-done" ${ui.showDone ? 'checked' : ''}> Show completed</label></div>`;

  if (!tasks.length) {
    return html + emptyState('No deadlines', 'Add assignments, essays and homework by hand, or import Moodle’s calendar to pull in every due date at once.',
      `<button class="btn primary" data-action="add-task">${icon('plus')} Add deadline</button><button class="btn ghost" data-action="import-moodle">${icon('upload')} Import from Moodle</button>`);
  }
  const groups = [['Overdue', []], ['Today', []], ['Next 7 days', []], ['Later', []], ['No date', []]];
  const done = [];
  for (const t of tasks) {
    if (t.done) { done.push(t); continue; }
    const d = parseLocal(t.due);
    if (!d) groups[4][1].push(t);
    else if (d < now) groups[0][1].push(t);
    else if (dayDiff(now, d) === 0) groups[1][1].push(t);
    else if (dayDiff(now, d) <= 7) groups[2][1].push(t);
    else groups[3][1].push(t);
  }
  const byDue = (a, b) => (parseLocal(a.due) || 0) - (parseLocal(b.due) || 0);
  for (const [name, list] of groups) {
    if (!list.length) continue;
    html += `<section class="group"><h3 class="group-title ${name === 'Overdue' ? 'danger' : ''}">${name} <span>${list.length}</span></h3>
      <ul class="tasks card">${list.sort(byDue).map((t) => taskRow(t)).join('')}</ul></section>`;
  }
  if (ui.showDone && done.length) {
    html += `<section class="group"><h3 class="group-title">Completed <span>${done.length}</span></h3>
      <ul class="tasks card">${done.sort((a, b) => byDue(b, a)).map((t) => taskRow(t)).join('')}</ul></section>`;
  } else if (!groups.some(([, l]) => l.length)) {
    html += `<p class="muted card pad">All done. ${done.length} completed.</p>`;
  }
  return html;
}

// ---------- GRADES ----------
function moduleCard(m) {
  const st = moduleStats(m);
  const isAlim = m.track === 'alim';
  const band = !isAlim ? classify(st.current) : null;
  const target = S().settings.target || 70;
  let needTxt = '';
  if (!isAlim && st.totalW > 0 && !st.complete && st.doneW > 0) {
    const need = neededFor(m, target);
    if (need != null) {
      if (need <= 0) needTxt = `<span class="ok-txt">${BAND_NAME[target]} already secured</span>`;
      else if (need > 100) needTxt = `<span class="warn-txt">${BAND_NAME[target]} out of reach (would need ${need.toFixed(0)}%)</span>`;
      else needTxt = `Need <b>${need.toFixed(1)}%</b> average on the remaining ${Math.round(st.remainingW)}% for a ${BAND_NAME[target]}`;
    }
  } else if (!isAlim && st.totalW > 0 && st.doneW === 0) {
    needTxt = `Average <b>${target}%</b> across all assessments for a ${BAND_NAME[target]}`;
  }
  const sem = String(m.semester) === '0' ? 'Full year' : `Semester ${m.semester || 1}`;
  const as = m.assessments || [];
  return `<article class="card mod" style="--c:${safeColor(m.color)}">
    <header class="mod-head">
      <div class="mod-id">${m.code ? `<span class="mod-code">${esc(m.code)}</span>` : ''}<h3>${esc(m.name)}</h3>
        <small class="muted">${isAlim ? esc(m.teacher || 'Alimiyyah') : `${num(m.credits) || 0} credits · Year ${esc(m.year || 1)} · ${sem}`}</small></div>
      <div class="mod-score"><span class="big">${fmtPct(st.current)}</span>
        ${band ? `<span class="band tone-${band.tone}">${band.label}</span>` : ''}
        ${isAlim && st.rawOutOf ? `<span class="raw">${+st.rawScore.toFixed(2)}/${st.rawOutOf} marks</span>` : ''}</div>
      <button type="button" class="icon-btn" data-action="edit-module" data-id="${m.id}" aria-label="Edit ${esc(m.name)}">${icon('edit')}</button>
    </header>
    ${as.length ? `${bar(st.totalW ? (st.doneW / st.totalW) * 100 : 0, 'thin c')}
      <small class="muted">${Math.round(st.doneW)}% of ${Math.round(st.totalW)}% marked${!st.weightsOk ? ' · <span class="warn-txt">weights don’t add up to 100%</span>' : ''}</small>
      <div class="as-table">${as.map((a) => {
        const p = assessmentPct(a);
        return `<div class="as-row"><span class="as-name">${esc(a.name)}</span><span class="as-w">${num(a.weight) ?? 0}%</span>
          <span class="as-score"><input type="number" inputmode="decimal" step="any" min="0" class="score-in" data-change="score" data-m="${m.id}" data-a="${a.id}" data-focus-key="${m.id}:${a.id}" value="${a.score ?? ''}" placeholder="–" aria-label="Score for ${esc(a.name)}"><span class="out">/${num(a.outOf) || 100}</span></span>
          <span class="as-pct">${p == null ? '' : fmtPct(p, 0)}</span></div>`;
      }).join('')}</div>` : `<p class="muted sm">No assessments yet. <button type="button" class="link" data-action="edit-module" data-id="${m.id}">Add them</button></p>`}
    ${needTxt ? `<p class="need">${needTxt}</p>` : ''}
  </article>`;
}

function viewGrades() {
  const s = S();
  let html = viewHead(`<button class="btn primary" data-action="add-module" data-track="${track === 'alim' ? 'alim' : 'uni'}">${icon('plus')} ${track === 'alim' ? 'Add subject' : 'Add module'}</button>`);

  if (track !== 'alim') {
    const deg = degreeStats(s);
    const target = s.settings.target || 70;
    const uniMods = s.modules.filter((m) => (m.track || 'uni') === 'uni');
    html += `<section class="track-section"><h2 class="section-title">${icon('grades')} University</h2>
      <div class="card degree">
        <div class="degree-main"><span class="eyebrow">Projected degree</span>
          <span class="degree-num">${fmtPct(deg.projection)}</span>
          ${deg.band ? `<span class="band lg tone-${deg.band.tone}">${deg.band.label}</span>` : '<span class="muted">Enter marks to see a projection</span>'}
          <small class="muted">${deg.covered ? `Based on ${deg.covered}% of the ${deg.total}% degree weighting with marks so far.` : 'Set year weightings in Settings.'}</small></div>
        <div class="degree-years">${deg.parts.map((p) => `<div class="yr"><span>Year ${p.year}<small>${p.weight}% of degree</small></span>
          <b>${fmtPct(p.avg)}</b><small class="muted">${p.countedCredits}/${p.credits} credits marked</small></div>`).join('') || '<p class="muted sm">No modules yet.</p>'}</div>
        <div class="target"><span class="muted sm">Aim for</span>${[70, 60, 50, 40].map((t) => `<button type="button" class="pill ${t === target ? 'on' : ''}" data-action="set-target" data-v="${t}">${BAND_NAME[t]}</button>`).join('')}</div>
      </div>`;
    if (!uniMods.length) {
      html += emptyState('No uni modules yet', 'Add each module with its credits and assessments (e.g. Coursework 40%, Exam 60%).', `<button class="btn primary" data-action="add-module" data-track="uni">${icon('plus')} Add module</button>`);
    } else {
      const years = [...new Set(uniMods.map((m) => +m.year || 1))].sort((a, b) => (b === +s.settings.currentYear) - (a === +s.settings.currentYear) || b - a);
      for (const y of years) {
        const mods = uniMods.filter((m) => (+m.year || 1) === y).sort((a, b) => {
          const sem = (m) => (+m.semester || 9) + ((num(m.credits) || 0) === 0 ? 10 : 0); // full-year after S1/S2, 0-credit items last
          return sem(a) - sem(b) || (a.code || '').localeCompare(b.code || '');
        });
        html += `<h3 class="group-title">Year ${y}${y === +s.settings.currentYear ? ' <span>current</span>' : ''}</h3><div class="mods">${mods.map(moduleCard).join('')}</div>`;
      }
    }
    html += '</section>';
  }

  if (track !== 'uni') {
    const al = alimStats(s.modules);
    const alimMods = s.modules.filter((m) => m.track === 'alim');
    html += `<section class="track-section"><h2 class="section-title">${icon('book')} Alimiyyah <small class="muted">${esc([s.settings.alim.institute, s.settings.alim.level].filter(Boolean).join(' · '))}</small></h2>
      <div class="card degree alim">
        <div class="degree-main"><span class="eyebrow">Overall average</span><span class="degree-num">${fmtPct(al.avg)}</span>
          <small class="muted">${al.marked} of ${al.subjects} subject${al.subjects === 1 ? '' : 's'} with marks${al.bookPct != null ? ` · kutub ${Math.round(al.bookPct)}% covered` : ''}</small></div>
      </div>`;
    html += attendanceCard();
    html += alimMods.length ? `<div class="mods">${alimMods.map(moduleCard).join('')}</div>`
      : emptyState('No Alimiyyah subjects yet', 'Add subjects like Nahw, Sarf, Fiqh or Aqeedah, with the kutub you’re studying and how each is marked.', `<button class="btn primary" data-action="add-module" data-track="alim">${icon('plus')} Add subject</button>`);
    if (track === 'all' && alimMods.length) html += `<button class="btn ghost" data-action="add-module" data-track="alim">${icon('plus')} Add Alimiyyah subject</button>`;
    html += '</section>';
  }
  return html;
}

// ---------- REVISION ----------
const isDue = (c) => !c.due || c.due <= todayISO();

function revisionCard(m) {
  const tp = topicPct(m);
  const topics = m.topics || [];
  const cards = S().cards.filter((c) => c.moduleId === m.id);
  const due = cards.filter(isDue).length;
  const alim = m.track === 'alim';
  return `<article class="card rev" style="--c:${safeColor(m.color)}">
    <header class="rev-head"><span class="dot"></span><h3>${esc(modLabel(m))}</h3><span class="muted sm">${tp == null ? '' : `${Math.round(tp)}%`}</span></header>
    ${tp != null ? bar(tp, 'thin c') : ''}
    ${alim ? `<div class="sub-head">Kutub <button type="button" class="link" data-action="edit-module" data-id="${m.id}">${(m.books || []).length ? 'Edit' : 'Add books'}</button></div>
      <div class="books">${(m.books || []).map((b) => bookRow(m, b)).join('') || '<p class="muted sm">No books added.</p>'}</div>` : ''}
    <div class="sub-head">${alim ? 'Memorisation & revision' : 'Topics'} <button type="button" class="link" data-action="paste-topics" data-id="${m.id}">Paste a list</button></div>
    <ul class="topics">${topics.map((t) => `<li class="${t.done ? 'done' : ''}">
      <button type="button" class="tick sm ${t.done ? 'on' : ''}" role="checkbox" aria-checked="${!!t.done}" aria-label="${esc(t.text)}" data-action="toggle-topic" data-id="${m.id}" data-t="${t.id}">${icon('check')}</button>
      <span dir="auto">${esc(t.text)}</span>
      <button type="button" class="icon-btn xs ghosty" data-action="del-topic" data-id="${m.id}" data-t="${t.id}" aria-label="Remove">${icon('x')}</button></li>`).join('')}</ul>
    <form class="inline-add" data-form="add-topic" data-id="${m.id}"><input name="text" dir="auto" autocomplete="off" placeholder="${alim ? 'Add a matn, chapter or vocab set' : 'Add a topic'}" aria-label="Add topic"><button class="icon-btn" type="submit" aria-label="Add">${icon('plus')}</button></form>
    <div class="rev-cards">${icon('cards')}<span>${cards.length} card${cards.length === 1 ? '' : 's'}${due ? ` · <b>${due} due</b>` : ''}</span><span class="grow"></span>
      <button type="button" class="btn sm ghost" data-action="add-card" data-module="${m.id}">Add card</button>
      ${cards.length ? `<button type="button" class="btn sm primary" data-action="review" data-module="${m.id}" ${due ? '' : 'disabled'}>Review</button>` : ''}</div>
  </article>`;
}

function viewRevision() {
  const s = S();
  const exams = upcomingExams();
  // past uni years drop out of revision (they stay in Grades)
  const mods = modulesFor(track).filter((m) => m.track === 'alim' || +(m.year || 1) >= +s.settings.currentYear);
  const dueCards = s.cards.filter((c) => inTrack(c) && isDue(c)).length;
  let html = viewHead(`<button class="btn ghost" data-action="review" ${dueCards ? '' : 'disabled'}>${icon('cards')}<span class="hide-sm"> Review</span> ${dueCards ? `(${dueCards})` : ''}</button>
    <button class="btn primary" data-action="add-exam">${icon('plus')} Add exam</button>`);
  html += `<section class="card"><header class="card-head"><h3>Exams</h3></header>
    ${exams.length ? `<ul class="exams grid">${exams.map(examRow).join('')}</ul>` : '<p class="muted sm">No upcoming exams. Add them to get countdowns.</p>'}</section>`;
  if (!mods.length) return html + emptyState('Nothing to revise yet', 'Add modules or subjects first, then build topic checklists and flashcards for each.', `<button class="btn primary" data-action="add-module" data-track="${track === 'alim' ? 'alim' : 'uni'}">${icon('plus')} Add ${track === 'alim' ? 'subject' : 'module'}</button>`);
  html += `<div class="revs">${mods.map(revisionCard).join('')}</div>`;
  return html;
}

// ---------- SETTINGS ----------
function syncStatusText(st = syncStatus) {
  const ago = st.at ? timeAgo(st.at) : 'never';
  return {
    off: 'Not connected. Your data is saved on this device only.',
    idle: 'Connected. Waiting to sync.',
    pending: 'Changes waiting to sync…',
    syncing: 'Syncing with GitHub…',
    ok: `Synced ${ago}.`,
    offline: `Offline. Changes are saved on this device and sync when you’re back online. Last sync: ${ago}.`,
    error: `Sync problem: ${st.msg}`,
  }[st.state] || '';
}

function viewSettings() {
  const st = S().settings;
  const cfg = getConfig() || { branch: 'main', path: 'data.json' };
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const yearOpts = [1, 2, 3, 4].map((y) => `<option value="${y}" ${+st.currentYear === y ? 'selected' : ''}>Year ${y}</option>`).join('');
  return `<div class="settings">
  <section class="card"><h3>Profile</h3>
    <form data-form="profile" class="form-grid">
      <div class="field half"><label>Name</label><input name="name" value="${esc(st.name)}" autocomplete="given-name"></div>
      <div class="field half"><label>Current uni year</label><select name="currentYear">${yearOpts}</select></div>
      <div class="field half"><label>University</label><input name="university" value="${esc(st.university)}"></div>
      <div class="field half"><label>Degree / course</label><input name="course" value="${esc(st.course)}"></div>
      <div class="form-actions"><button class="btn primary" type="submit">Save</button></div>
    </form></section>

  <section class="card"><h3>University terms &amp; weighting</h3>
    <form data-form="uni" class="form-grid">
      <div class="field half"><label>Semester 1 starts</label><input type="date" name="s1start" value="${esc(st.semesters.s1.start)}"></div>
      <div class="field half"><label>Semester 1 ends</label><input type="date" name="s1end" value="${esc(st.semesters.s1.end)}"></div>
      <div class="field half"><label>Semester 2 starts</label><input type="date" name="s2start" value="${esc(st.semesters.s2.start)}"></div>
      <div class="field half"><label>Semester 2 ends</label><input type="date" name="s2end" value="${esc(st.semesters.s2.end)}"></div>
      <div class="field"><span class="label">How much each year counts towards your degree (%)</span>
        <div class="weights">${[1, 2, 3, 4].map((y) => `<label>Year ${y}<input type="number" inputmode="decimal" min="0" max="100" name="w${y}" value="${num(st.yearWeights[y]) ?? 0}"></label>`).join('')}</div>
        <small class="hint">Common UK split: Year 1 0%, Year 2 40%, Year 3 60%. Check your programme handbook.</small></div>
      <div class="form-actions"><button class="btn primary" type="submit">Save</button></div>
    </form></section>

  <section class="card"><h3>Alimiyyah</h3>
    <form data-form="alim" class="form-grid">
      <div class="field half"><label>Institute</label><input name="institute" value="${esc(st.alim.institute)}"></div>
      <div class="field half"><label>Level</label><input name="level" value="${esc(st.alim.level)}"></div>
      <div class="field half"><label>Year starts</label><input type="date" name="start" value="${esc(st.alim.start)}"></div>
      <div class="field half"><label>Year ends</label><input type="date" name="end" value="${esc(st.alim.end)}"></div>
      <div class="form-actions"><button class="btn primary" type="submit">Save</button></div>
    </form></section>

  <section class="card"><h3>Appearance</h3>
    <div class="field"><span class="label">Background</span><div class="seg">
      <button type="button" class="${st.theme !== 'amoled' ? 'on' : ''}" data-action="set-theme" data-v="dark">Dark</button>
      <button type="button" class="${st.theme === 'amoled' ? 'on' : ''}" data-action="set-theme" data-v="amoled">Pure black</button></div></div>
    <div class="field"><span class="label">Accent colour</span><div class="swatches">${[...PALETTE, '#ffffff'].map((c) => `
      <button type="button" class="swatch ${st.accent === c ? 'on' : ''}" style="--c:${c}" data-action="set-accent" data-v="${c}" aria-label="Accent ${c}"><span></span></button>`).join('')}</div></div>
  </section>

  <section class="card" id="sync"><h3>${icon('cloud')} GitHub sync</h3>
    <p class="muted sm">Saves everything to <code>${esc(cfg.path || 'data.json')}</code> in a <b>private</b> GitHub repo, plus a readable <code>PROGRESS.md</code> you can open on github.com. Each device keeps its own copy, so the app still works offline. Your token is stored only on this device and is never synced.</p>
    <p class="sync-status state-${syncStatus.state}" id="sync-status">${esc(syncStatusText())}</p>
    <form data-form="sync" class="form-grid" autocomplete="off">
      <div class="field half"><label>GitHub username</label><input name="owner" value="${esc(cfg.owner || '')}" placeholder="your-username" autocapitalize="off" spellcheck="false"></div>
      <div class="field half"><label>Private data repo</label><input name="repo" value="${esc(cfg.repo || '')}" placeholder="study-data" autocapitalize="off" spellcheck="false"></div>
      <div class="field half"><label>Branch</label><input name="branch" value="${esc(cfg.branch || 'main')}" autocapitalize="off" spellcheck="false"></div>
      <div class="field half"><label>File path</label><input name="path" value="${esc(cfg.path || 'data.json')}" autocapitalize="off" spellcheck="false"></div>
      <div class="field"><label>Fine-grained access token</label><input name="token" type="password" placeholder="${cfg.token ? 'Saved on this device. Leave blank to keep it.' : 'github_pat_…'}" autocomplete="off" spellcheck="false"></div>
      <div class="field check"><label><input type="checkbox" name="progressMd" ${st.progressMd !== false ? 'checked' : ''}> Also write PROGRESS.md to the repo</label></div>
      <div class="form-actions">
        <button class="btn primary" type="submit">${getConfig() ? 'Save & sync' : 'Connect & sync'}</button>
        ${getConfig() ? `<button type="button" class="btn ghost" data-action="sync-now">${icon('sync')} Sync now</button>
          <button type="button" class="btn ghost danger" data-action="sync-disconnect">Disconnect this device</button>` : ''}
      </div>
    </form>
    <details class="howto"><summary>How to set it up (about 5 minutes)</summary><ol>
      <li>On GitHub, create a <b>new private repository</b> called e.g. <code>study-data</code>. Tick “Add a README” so it isn’t empty.</li>
      <li>Open <a href="https://github.com/settings/personal-access-tokens/new" target="_blank" rel="noopener">Settings → Developer settings → Fine-grained tokens → Generate new token</a>.</li>
      <li>Repository access: <b>Only select repositories</b> → pick <code>study-data</code>. Permissions → Repository → <b>Contents: Read and write</b>. Set an expiry you’re happy with.</li>
      <li>Copy the token, paste it above with your username and repo name, and press Connect.</li>
      <li>On your other devices, open the app and enter the same details. Your data appears straight away.</li>
    </ol></details>
  </section>

  <section class="card"><h3>${icon('upload')} Moodle</h3>
    <p class="muted sm">Pull every assignment due date from Moodle into Deadlines. Re-import any time: existing deadlines update and your ticks are kept.</p>
    <ol class="steps sm"><li>In Moodle open <b>Calendar</b> → <b>Import or export calendars</b> → <b>Export calendar</b>.</li>
      <li>Events: <b>All</b> (or “Events related to courses”). Time period: <b>Recent and next 60 days</b> or a custom range.</li>
      <li>Press <b>Export</b>, then import the downloaded <code>.ics</code> file here.</li></ol>
    <div class="form-actions"><button type="button" class="btn primary" data-action="import-moodle">${icon('upload')} Import Moodle calendar file</button></div>
    <p class="muted sm">Tip: give modules the same code Moodle uses (e.g. the course short name) so deadlines are linked to the right module automatically.</p>
  </section>

  <section class="card"><h3>${icon('calendar')} Calendar export</h3>
    <p class="muted sm">Download an <code>.ics</code> file with your classes (repeating weekly through the term), deadlines and exams, with reminders the day before. Open it with Google Calendar, Outlook or Apple Calendar.</p>
    <div class="form-actions">
      <button type="button" class="btn primary" data-action="export-ics" data-v="all">Everything</button>
      <button type="button" class="btn ghost" data-action="export-ics" data-v="uni">Uni only</button>
      <button type="button" class="btn ghost" data-action="export-ics" data-v="alim">Alimiyyah only</button></div>
  </section>

  <section class="card"><h3>${icon('phone')} Install the app</h3>
    ${standalone ? '<p class="muted sm">Installed. You’re running Study Dashboard as an app.</p>'
      : installPrompt ? `<p class="muted sm">Install it to your home screen or desktop. It opens like a normal app and works offline.</p><button type="button" class="btn primary" data-action="install">${icon('download')} Install</button>`
        : ios ? '<p class="muted sm">On iPhone/iPad: open this page in Safari, tap <b>Share</b>, then <b>Add to Home Screen</b>.</p>'
          : '<p class="muted sm">Use your browser’s menu → <b>Install app</b> / <b>Add to Home screen</b>. (The button appears here when your browser offers it.)</p>'}
  </section>

  <section class="card"><h3>Backup</h3>
    <p class="muted sm">A JSON copy of everything, handy before big changes.</p>
    <div class="form-actions">
      <button type="button" class="btn ghost" data-action="export-json">${icon('download')} Export backup</button>
      <button type="button" class="btn ghost" data-action="import-json">${icon('upload')} Import backup</button>
      <button type="button" class="btn ghost danger" data-action="reset">${icon('trash')} Clear this device</button></div>
  </section>

  <p class="muted sm center">Study Dashboard v${VERSION} · works offline · your data stays on your devices and your own GitHub.</p>
  </div>`;
}

// ---------- forms ----------
function editModule(id, trackDefault = 'uni') {
  const m = id ? moduleById(id) : null;
  const t = m?.track || trackDefault;
  const alim = t === 'alim';
  const st = S().settings;
  const fields = [
    { name: 'track', label: 'Track', type: 'select', half: true, value: t, options: [{ value: 'uni', label: 'University' }, { value: 'alim', label: 'Alimiyyah' }] },
    { name: 'code', label: alim ? 'Short name (optional)' : 'Module code', half: true, value: m?.code, placeholder: alim ? 'e.g. Nahw' : 'e.g. CS1010 (match Moodle)' },
    { name: 'name', label: alim ? 'Subject' : 'Module name', value: m?.name, required: true, placeholder: alim ? 'e.g. Arabic Grammar (Nahw)' : 'e.g. Introduction to Programming' },
    ...(alim
      ? [{ name: 'teacher', label: 'Teacher', half: true, value: m?.teacher }]
      : [
        { name: 'credits', label: 'Credits', type: 'number', half: true, value: m?.credits ?? 20, min: 0, step: 5 },
        { name: 'year', label: 'Year', type: 'select', half: true, value: m?.year ?? st.currentYear, options: [1, 2, 3, 4].map((y) => ({ value: y, label: `Year ${y}` })) },
        { name: 'semester', label: 'Semester', type: 'select', half: true, value: m?.semester ?? 1, options: [{ value: 1, label: 'Semester 1' }, { value: 2, label: 'Semester 2' }, { value: 0, label: 'Full year' }] },
      ]),
    { name: 'color', label: 'Colour', type: 'color', value: m?.color || nextColor(t) },
    {
      name: 'assessments', label: 'Assessments', type: 'rows', addLabel: 'Add assessment', value: m?.assessments || [],
      hint: alim ? 'Weight = % of the subject. Marks can be out of any total, e.g. 42 out of 50.' : 'Weights should add up to 100%. Leave the score empty until you get the mark. Scores are out of 100 unless you change “Out of”.',
      columns: [{ name: 'name', label: 'Name' }, { name: 'weight', label: 'Weight %', type: 'number', width: '78px' }, { name: 'score', label: 'Score', type: 'number', width: '70px' }, { name: 'outOf', label: 'Out of', type: 'number', width: '70px', default: 100 }],
    },
    ...(alim ? [{
      name: 'books', label: 'Kutub (books)', type: 'rows', addLabel: 'Add book', value: m?.books || [],
      hint: 'Track how far through each text you are.',
      columns: [{ name: 'title', label: 'Book' }, { name: 'unit', label: 'Unit', type: 'select', width: '96px', options: ['pages', 'lessons', 'chapters', 'ahadith'].map((u) => ({ value: u, label: u })) }, { name: 'done', label: 'Done', type: 'number', width: '64px' }, { name: 'total', label: 'Total', type: 'number', width: '64px' }],
    }] : []),
  ];
  openForm({
    title: m ? `Edit ${alim ? 'subject' : 'module'}` : `New ${alim ? 'Alimiyyah subject' : 'uni module'}`,
    fields,
    wide: true,
    onSubmit: (v) => {
      const rec = { ...(m || { topics: [], books: [] }), ...v };
      rec.assessments = (v.assessments || []).map((a) => ({ ...a, outOf: a.outOf || 100 }));
      if (v.track === 'alim') { rec.year = m?.year || 1; rec.semester = 0; }
      else { rec.year = +v.year || +st.currentYear || 1; rec.semester = +v.semester; }
      upsert('modules', rec);
      toast(m ? 'Saved' : `${v.name} added`, { tone: 'ok' });
    },
    onDelete: m ? async () => {
      if (await confirmDialog(`Delete ${m.name}? Its classes, deadlines, exams and flashcards are deleted too.`)) { remove('modules', m.id); toast('Deleted'); }
    } : null,
  });
}

function editClass(id) {
  const c = id ? S().classes.find((x) => x.id === id) : null;
  if (!S().modules.length) { toast('Add a module or subject first', { tone: 'warn' }); return editModule(null, track === 'alim' ? 'alim' : 'uni'); }
  const firstMod = modulesFor(track)[0] || S().modules[0];
  openForm({
    title: c ? 'Edit class' : 'New class',
    intro: c?.dates?.length ? `Runs on ${c.dates.length} set dates. Changing the day makes it weekly instead.` : '',
    fields: [
      { name: 'moduleId', label: 'Module / subject', type: 'select', value: c?.moduleId || firstMod.id, options: moduleOptions(null, { allowNone: false }), required: true },
      { name: 'day', label: 'Day', type: 'select', half: true, value: c?.day || ui.ttDay || 1, options: [1, 2, 3, 4, 5, 6, 7].map((d) => ({ value: d, label: DAYS_LONG[d] })) },
      { name: 'kind', label: 'Type', type: 'select', half: true, value: c?.kind || (firstMod.track === 'alim' ? 'Dars' : 'Lecture'), options: ['Lecture', 'Seminar', 'Tutorial', 'Lab', 'Workshop', 'Dars', 'Halaqah', 'Revision', 'Other'].map((k) => ({ value: k, label: k })) },
      { name: 'start', label: 'Starts', type: 'time', half: true, value: c?.start || '09:00', required: true },
      { name: 'end', label: 'Ends', type: 'time', half: true, value: c?.end || '10:00', required: true },
      { name: 'room', label: 'Room / location / link', value: c?.room },
    ],
    onSubmit: (v) => {
      if (toMin(v.end) <= toMin(v.start)) { toast('End time must be after the start', { tone: 'warn' }); return false; }
      const rec = { ...(c || {}), ...v, day: +v.day };
      if (c?.dates && rec.day !== +c.day) delete rec.dates;
      upsert('classes', rec);
      ui.ttDay = +v.day;
    },
    onDelete: c ? () => { remove('classes', c.id); toast('Class removed'); } : null,
  });
}

function editTask(id) {
  const t = id ? S().tasks.find((x) => x.id === id) : null;
  const def = isoDateTime(addDays(new Date(new Date().setHours(23, 59, 0, 0)), 7));
  const firstMod = track !== 'all' ? modulesFor(track)[0] : null;
  openForm({
    title: t ? 'Edit deadline' : 'New deadline',
    wide: true,
    intro: t?.source === 'moodle' ? 'Imported from Moodle. Re-importing updates the title and date; your ticks, checklist and notes stay.' : '',
    fields: [
      { name: 'title', label: 'What’s due', value: t?.title, required: true, placeholder: 'e.g. Essay 1: Reflective report' },
      { name: 'moduleId', label: 'Module / subject', type: 'select', half: true, value: t ? t.moduleId : (ui.moduleFilter || firstMod?.id || ''), options: moduleOptions() },
      { name: 'due', label: 'Due', type: 'datetime-local', half: true, value: t?.due || def },
      { name: 'link', label: 'Link (Moodle page, brief…)', type: 'url', value: t?.link, placeholder: 'https://' },
      { name: 'notes', label: 'Notes', type: 'textarea', value: t?.notes },
      { name: 'checklist', label: 'Checklist', type: 'rows', addLabel: 'Add step', value: t?.checklist || [], hint: 'Break it into steps: research, outline, draft, references…', columns: [{ name: 'text', label: 'Step' }, { name: 'done', label: 'Done', type: 'checkbox' }] },
    ],
    onSubmit: (v) => {
      const mod = moduleById(v.moduleId);
      upsert('tasks', { done: false, ...(t || {}), ...v, link: safeUrl(v.link), track: mod?.track || (track === 'all' ? 'uni' : track) });
    },
    onDelete: t ? () => { remove('tasks', t.id); toast('Deadline deleted'); } : null,
  });
}

function editExam(id) {
  const e = id ? S().exams.find((x) => x.id === id) : null;
  if (!S().modules.length) { toast('Add a module or subject first', { tone: 'warn' }); return editModule(null, track === 'alim' ? 'alim' : 'uni'); }
  const firstMod = modulesFor(track)[0] || S().modules[0];
  openForm({
    title: e ? 'Edit exam' : 'New exam',
    fields: [
      { name: 'moduleId', label: 'Module / subject', type: 'select', value: e?.moduleId || firstMod.id, options: moduleOptions(null, { allowNone: false }) },
      { name: 'title', label: 'Name (optional)', value: e?.title, placeholder: 'e.g. Final exam, Mid-year' },
      { name: 'date', label: 'Date', type: 'date', half: true, value: e?.date, required: true },
      { name: 'time', label: 'Time', type: 'time', half: true, value: e?.time || '09:00' },
      { name: 'duration', label: 'Duration (mins)', type: 'number', half: true, value: e?.duration ?? 120, min: 0 },
      { name: 'location', label: 'Location', half: true, value: e?.location },
      { name: 'notes', label: 'Notes', type: 'textarea', value: e?.notes, rows: 2 },
    ],
    onSubmit: (v) => upsert('exams', { ...(e || {}), ...v }),
    onDelete: e ? () => { remove('exams', e.id); toast('Exam removed'); } : null,
  });
}

function editCard(moduleId, id) {
  const c = id ? S().cards.find((x) => x.id === id) : null;
  const firstMod = moduleById(moduleId) || modulesFor(track)[0] || S().modules[0];
  if (!firstMod) { toast('Add a module or subject first', { tone: 'warn' }); return; }
  openForm({
    title: c ? 'Edit flashcard' : 'New flashcard',
    fields: [
      { name: 'moduleId', label: 'Module / subject', type: 'select', value: c?.moduleId || firstMod.id, options: moduleOptions(null, { allowNone: false }) },
      { name: 'front', label: 'Front (question / Arabic / term)', type: 'textarea', value: c?.front, required: true, rows: 2 },
      { name: 'back', label: 'Back (answer)', type: 'textarea', value: c?.back, required: true, rows: 3 },
      { name: 'again', label: 'Add another after saving', type: 'checkbox', value: !c },
    ],
    submitLabel: 'Save card',
    onSubmit: (v) => {
      const { again, ...rest } = v;
      upsert('cards', { box: 0, due: todayISO(), ...(c || {}), ...rest });
      if (again && !c) setTimeout(() => editCard(rest.moduleId), 50);
    },
    onDelete: c ? () => remove('cards', c.id) : null,
  });
}

function pasteTopics(moduleId) {
  const m = moduleById(moduleId);
  openForm({
    title: `Add topics · ${m.code || m.name}`,
    fields: [{ name: 'text', label: 'One per line', type: 'textarea', rows: 8, required: true, placeholder: 'Paste a syllabus, list of chapters or abwāb…' }],
    submitLabel: 'Add all',
    onSubmit: ({ text }) => {
      const items = text.split(/\r?\n/).map((l) => l.replace(/^\s*([-*•\d.)]+\s*)/, '').trim()).filter(Boolean);
      patch('modules', m.id, { topics: [...(m.topics || []), ...items.map((t) => ({ id: uid(), text: t, done: false }))] });
      toast(`${items.length} topics added`, { tone: 'ok' });
    },
  });
}

function startReview(moduleId) {
  const queue = S().cards.filter((c) => (moduleId ? c.moduleId === moduleId : inTrack(c)) && isDue(c)).sort(() => Math.random() - 0.5);
  if (!queue.length) { toast('No cards due. Nice.'); return; }
  let i = 0, shown = false, right = 0;
  const total = queue.length;
  const render = () => {
    if (i >= queue.length) {
      openModal(`<div class="modal-body center"><h2>Session done</h2><p class="muted">${right} of ${total} right first time. Cards you got right come back later; misses come back tomorrow.</p>
        <div class="modal-actions"><button class="btn primary" data-close>Close</button></div></div>`);
      return;
    }
    const c = queue[i];
    const m = moduleById(c.moduleId);
    openModal(`<div class="modal-body review">
      <header class="modal-head"><span class="muted sm">${Math.min(i + 1, total)} / ${total} ${chip(m)}</span><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></header>
      <div class="flash"><div class="flash-front" dir="auto">${esc(c.front)}</div>${shown ? `<hr><div class="flash-back" dir="auto">${esc(c.back)}</div>` : ''}</div>
      <div class="modal-actions">${shown
        ? '<button type="button" class="btn ghost danger grow" id="rv-again">Again</button><button type="button" class="btn primary grow" id="rv-good">Got it</button>'
        : '<button type="button" class="btn primary grow" id="rv-show">Show answer</button>'}</div>
      <p class="muted xs center">Keys: Space = show · 1 = again · 2 = got it</p></div>`, {
      onMount: (el) => {
        el.querySelector('#rv-show')?.addEventListener('click', () => { shown = true; render(); });
        el.querySelector('#rv-again')?.addEventListener('click', () => grade(false));
        el.querySelector('#rv-good')?.addEventListener('click', () => grade(true));
        el.querySelector(shown ? '#rv-good' : '#rv-show')?.focus();
      },
    });
  };
  // document-level so shortcuts work even after re-renders move focus; removes itself when the review closes
  const onKey = (e) => {
    if (!$('#modal').open || !$('#modal .review')) { document.removeEventListener('keydown', onKey); return; }
    if (e.key === ' ' && !shown) { e.preventDefault(); shown = true; render(); }
    else if (e.key === '1' && shown) { e.preventDefault(); grade(false); }
    else if (e.key === '2' && shown) { e.preventDefault(); grade(true); }
  };
  document.addEventListener('keydown', onKey);
  const firstTry = new Set();
  const grade = (ok) => {
    const c = queue[i];
    const cur = S().cards.find((x) => x.id === c.id) || c;
    const box = ok ? Math.min(6, (cur.box || 0) + 1) : 0;
    const interval = [0, 1, 2, 4, 8, 16, 32][box];
    patch('cards', c.id, { box, due: isoDate(addDays(new Date(), ok ? interval : 1)) });
    if (!firstTry.has(c.id)) { firstTry.add(c.id); if (ok) right++; }
    if (!ok) queue.push(c); // see it again this session
    i++; shown = false; render();
  };
  render();
}

async function importMoodle() {
  const f = await pickFile('.ics,text/calendar');
  if (!f) return;
  const events = parseICS(f.text);
  if (!events.length) { toast('No calendar events found in that file', { tone: 'warn' }); return; }
  const res = moodleToTasks(events, S());
  const unmatched = res.tasks.filter((t) => !t.moduleId);
  const cats = [...new Set(unmatched.map((t) => t.category).filter(Boolean))];
  openModal(`<div class="modal-body">
    <header class="modal-head"><h2>Moodle import</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></header>
    <p>Found <b>${events.length}</b> events: <b>${res.added}</b> new deadlines, <b>${res.updated}</b> updated, ${res.skipped} skipped (opening times and unchanged items).</p>
    ${res.tasks.length ? `<ul class="import-list">${res.tasks.slice(0, 12).map((t) => `<li>${chip(moduleById(t.moduleId))}<span>${esc(t.title)}</span><small class="muted">${esc(dueInfo(t.due).label)}</small></li>`).join('')}${res.tasks.length > 12 ? `<li class="muted">…and ${res.tasks.length - 12} more</li>` : ''}</ul>` : ''}
    ${unmatched.length ? `<p class="notice warn sm">${unmatched.length} couldn’t be linked to a module${cats.length ? ` (Moodle courses: ${esc(cats.slice(0, 5).join(', '))})` : ''}. Set your module codes to match and re-import, or link them by hand.</p>` : ''}
    <div class="modal-actions"><button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" id="do-import" ${res.tasks.length ? '' : 'disabled'}>Import ${res.tasks.length}</button></div></div>`, {
    onMount: (el) => el.querySelector('#do-import').addEventListener('click', () => {
      upsertMany('tasks', res.tasks);
      closeModal();
      toast(`Imported ${res.tasks.length} deadline${res.tasks.length === 1 ? '' : 's'} from Moodle`, { tone: 'ok' });
      location.hash = '#/deadlines';
    }),
  });
}

// ---------- onboarding ----------
function onboarding() {
  const st = S().settings;
  const finish = () => updateSettings({ onboarded: true });
  openModal(`<div class="modal-body onboard">
    <img src="icons/icon.svg" alt="" width="56" height="56">
    <h2>Welcome to your Study Dashboard</h2>
    <p class="muted">Uni and Alimiyyah in one place: timetable, deadlines, grades, kutub and revision. It works offline and can sync through your own private GitHub repo.</p>
    <div class="onboard-choices">
      <button type="button" class="choice" id="ob-fresh"><b>Set up from scratch</b><small>About a minute: your details and term dates</small></button>
      <button type="button" class="choice" id="ob-sync"><b>I use this on another device</b><small>Connect GitHub sync to pull your data</small></button>
      <button type="button" class="choice" id="ob-import"><b>Restore a backup file</b><small>Import a JSON export</small></button>
    </div>
    <button type="button" class="link" id="ob-skip">Skip for now</button></div>`, {
    onMount: (el) => {
      el.querySelector('#ob-fresh').addEventListener('click', step1);
      el.querySelector('#ob-sync').addEventListener('click', () => { finish(); closeModal(); location.hash = '#/settings'; setTimeout(() => $('#sync')?.scrollIntoView({ behavior: 'smooth' }), 80); });
      el.querySelector('#ob-import').addEventListener('click', () => { closeModal(); importJSON(); });
      el.querySelector('#ob-skip').addEventListener('click', () => { finish(); closeModal(); });
    },
  });

  function step1() {
    openForm({
      title: 'Step 1 of 3 · You',
      fields: [
        { name: 'name', label: 'Your first name', value: st.name },
        { name: 'currentYear', label: 'Uni year', type: 'select', half: true, value: st.currentYear, options: [1, 2, 3, 4].map((y) => ({ value: y, label: `Year ${y}` })) },
        { name: 'university', label: 'University', half: true, value: st.university },
        { name: 'course', label: 'Degree', value: st.course, placeholder: 'e.g. BSc Computer Science' },
      ],
      submitLabel: 'Next',
      onSubmit: (v) => { updateSettings({ ...v, currentYear: +v.currentYear }); setTimeout(step2, 30); },
    });
  }
  function step2() {
    const s = S().settings;
    openForm({
      title: 'Step 2 of 3 · Uni terms',
      intro: 'Used for “Week 7 of 12” progress and for repeating classes in calendar exports. You can leave these blank and add them later.',
      fields: [
        { name: 's1start', label: 'Semester 1 starts', type: 'date', half: true, value: s.semesters.s1.start },
        { name: 's1end', label: 'Semester 1 ends', type: 'date', half: true, value: s.semesters.s1.end },
        { name: 's2start', label: 'Semester 2 starts', type: 'date', half: true, value: s.semesters.s2.start },
        { name: 's2end', label: 'Semester 2 ends', type: 'date', half: true, value: s.semesters.s2.end },
        { name: 'w2', label: 'Year 2 counts (%)', type: 'number', half: true, value: s.yearWeights[2] },
        { name: 'w3', label: 'Year 3 counts (%)', type: 'number', half: true, value: s.yearWeights[3], hint: 'Year 1 usually counts 0%. Change all four in Settings.' },
      ],
      submitLabel: 'Next',
      onSubmit: (v) => {
        updateSettings({
          semesters: { s1: { start: v.s1start, end: v.s1end }, s2: { start: v.s2start, end: v.s2end } },
          yearWeights: { ...s.yearWeights, 2: v.w2 ?? 0, 3: v.w3 ?? 0 },
        });
        setTimeout(step3, 30);
      },
    });
  }
  function step3() {
    const s = S().settings;
    openForm({
      title: 'Step 3 of 3 · Alimiyyah',
      fields: [
        { name: 'institute', label: 'Institute', value: s.alim.institute },
        { name: 'level', label: 'Level', value: s.alim.level },
        { name: 'start', label: 'Year starts', type: 'date', half: true, value: s.alim.start },
        { name: 'end', label: 'Year ends', type: 'date', half: true, value: s.alim.end },
      ],
      submitLabel: 'Finish',
      onSubmit: (v) => { updateSettings({ alim: { ...s.alim, ...v }, onboarded: true }); setTimeout(done, 30); },
    });
  }
  function done() {
    openModal(`<div class="modal-body onboard">
      <h2>You’re set up</h2>
      <p class="muted">Suggested first step: <b>bring in your Moodle deadlines</b>, then add your modules and Alimiyyah subjects with their assessments.</p>
      <div class="onboard-choices">
        <button type="button" class="choice" id="d-moodle"><b>Import Moodle calendar</b><small>Calendar → Export → .ics file</small></button>
        <button type="button" class="choice" id="d-uni"><b>Add a uni module</b><small>Credits and assessment weights</small></button>
        <button type="button" class="choice" id="d-alim"><b>Add an Alimiyyah subject</b><small>Kutub, marks and memorisation</small></button>
      </div><button type="button" class="link" data-close>I’ll look around first</button></div>`, {
      onMount: (el) => {
        el.querySelector('#d-moodle').addEventListener('click', () => { closeModal(); importMoodle(); });
        el.querySelector('#d-uni').addEventListener('click', () => editModule(null, 'uni'));
        el.querySelector('#d-alim').addEventListener('click', () => editModule(null, 'alim'));
      },
    });
  }
}

async function importJSON() {
  const f = await pickFile('.json,application/json');
  if (!f) return;
  let data, raw;
  try { raw = JSON.parse(f.text); if (raw?.kind === 'study-patch') { importPatch(raw); return; } data = normalize(raw); } catch { toast('That file isn’t valid JSON', { tone: 'warn' }); return; }
  openModal(`<div class="modal-body"><header class="modal-head"><h2>Import backup</h2><button type="button" class="icon-btn" data-close>${icon('x')}</button></header>
    <p>The backup has ${data.modules.length} modules/subjects, ${data.tasks.filter(isDeadline).length} deadlines, ${data.tasks.length - data.tasks.filter(isDeadline).length} to-dos and ${data.classes.length} classes.</p>
    <p class="muted sm"><b>Merge</b> keeps the newest version of each item. <b>Replace</b> makes this device match the file exactly.</p>
    <div class="modal-actions"><button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn ghost danger" id="imp-replace">Replace</button><button type="button" class="btn primary" id="imp-merge">Merge</button></div></div>`, {
    onMount: (el) => {
      el.querySelector('#imp-merge').addEventListener('click', () => { replaceState(merge(S(), data), 'local'); closeModal(); toast('Backup merged', { tone: 'ok' }); });
      el.querySelector('#imp-replace').addEventListener('click', () => { replaceState({ ...data, updatedAt: Date.now() }, 'local'); closeModal(); toast('Backup restored', { tone: 'ok' }); });
    },
  });
}

function importPatch(raw) {
  let plan;
  try { plan = planPatch(S(), raw); } catch (e) { toast(e.message, { tone: 'warn' }); return; }
  if (!plan.summary.length) { toast('Already up to date', { tone: 'ok' }); return; }
  openModal(`<div class="modal-body"><header class="modal-head"><h2>${esc(raw.title || 'Update')}</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></header>
    <p>This makes ${plan.summary.length} change${plan.summary.length === 1 ? '' : 's'}. Marks, deadlines, exams and flashcards are kept.</p>
    <ul class="patch-list">${plan.summary.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>
    <div class="modal-actions"><button type="button" class="btn ghost" data-action="export-json">${icon('download')} Save backup first</button><button type="button" class="btn ghost" data-close>Cancel</button><button type="button" class="btn primary" id="patch-go">Apply</button></div></div>`, {
    onMount: (el) => el.querySelector('#patch-go').addEventListener('click', () => {
      const p = planPatch(S(), raw); // plan again: a sync may have landed while this was open
      if (p.modules.length) upsertMany('modules', p.modules);
      if (p.classes.length) upsertMany('classes', p.classes);
      if (p.tasks.length) upsertMany('tasks', p.tasks);
      if (Object.keys(p.settings).length) updateSettings(p.settings);
      closeModal();
      toast('Update applied', { tone: 'ok' });
    }),
  });
}

// ---------- actions ----------
const ACTIONS = {
  ...todoActions,
  'set-track': (el) => { track = el.dataset.v; localStorage.setItem('sd-track', track); render(); },
  'tt-day': (el) => { ui.ttDay = +el.dataset.v; render(); },
  'tt-week': (el) => { const v = +el.dataset.v; ui.ttAll = false; ui.ttWeek = v ? ui.ttWeek + v : 0; render(); },
  'tt-all': () => { ui.ttAll = !ui.ttAll; render(); },
  'att-all': () => { ui.attAll = !ui.attAll; render(); },
  'add-module': (el) => editModule(null, el.dataset.track || (track === 'alim' ? 'alim' : 'uni')),
  'edit-module': (el) => editModule(el.dataset.id),
  'add-class': () => editClass(null),
  'edit-class': (el) => editClass(el.dataset.id),
  'add-task': () => editTask(null),
  'edit-task': (el) => editTask(el.dataset.id),
  'toggle-task': (el) => {
    const t = S().tasks.find((x) => x.id === el.dataset.id);
    if (!t) return;
    patch('tasks', t.id, { done: !t.done, doneAt: !t.done ? Date.now() : null });
    if (!t.done) toast(`Done: ${t.title}`, { tone: 'ok', action: 'Undo', onAction: () => patch('tasks', t.id, { done: false, doneAt: null }) });
  },
  'toggle-check': (el) => {
    const t = S().tasks.find((x) => x.id === el.dataset.id);
    if (!t) return;
    patch('tasks', t.id, { checklist: (t.checklist || []).map((i) => (i.id === el.dataset.item ? { ...i, done: !i.done } : i)) });
  },
  'add-exam': () => editExam(null),
  'edit-exam': (el) => editExam(el.dataset.id),
  'add-card': (el) => editCard(el.dataset.module),
  review: (el) => startReview(el.dataset.module),
  'toggle-topic': (el) => {
    const m = moduleById(el.dataset.id);
    patch('modules', m.id, { topics: m.topics.map((t) => (t.id === el.dataset.t ? { ...t, done: !t.done } : t)) });
  },
  'del-topic': (el) => {
    const m = moduleById(el.dataset.id);
    patch('modules', m.id, { topics: m.topics.filter((t) => t.id !== el.dataset.t) });
  },
  'paste-topics': (el) => pasteTopics(el.dataset.id),
  'book-step': (el) => {
    const m = moduleById(el.dataset.id);
    patch('modules', m.id, {
      books: m.books.map((b) => (b.id === el.dataset.b ? { ...b, done: clamp((num(b.done) || 0) + +el.dataset.d, 0, num(b.total) || Infinity) } : b)),
    });
  },
  'set-target': (el) => updateSettings({ target: +el.dataset.v }),
  'set-theme': (el) => updateSettings({ theme: el.dataset.v }),
  'set-accent': (el) => updateSettings({ accent: el.dataset.v }),
  'import-moodle': () => importMoodle(),
  'export-ics': (el) => {
    const which = el.dataset.v || track;
    const { text, count, skipped } = buildICS(S(), { track: which });
    if (!count) { toast(skipped ? 'Add term dates in Settings so classes can repeat weekly.' : 'Nothing to export yet', { tone: 'warn' }); return; }
    download(`study-dashboard-${which}.ics`, text, 'text/calendar');
    toast(`Exported ${count} events${skipped ? ` (${skipped} classes skipped: add term dates in Settings)` : ''}`, { tone: 'ok', ms: 5000 });
  },
  'export-json': () => download(`study-dashboard-backup-${todayISO()}.json`, JSON.stringify(S(), null, 1), 'application/json'),
  'import-json': () => importJSON(),
  reset: async () => {
    const msg = getConfig()
      ? 'Clear all data on this device? Sync is on, so your data will come back from GitHub on the next sync. Disconnect sync first to start fresh.'
      : 'Clear all data on this device? This can’t be undone unless you have a backup.';
    if (await confirmDialog(msg, { ok: 'Clear' })) { resetAll(); toast('Cleared'); }
  },
  'sync-now': () => {
    if (!getConfig()) { location.hash = '#/settings'; setTimeout(() => $('#sync')?.scrollIntoView({ behavior: 'smooth' }), 80); return; }
    syncNow();
  },
  'sync-disconnect': async () => {
    if (await confirmDialog('Disconnect GitHub sync on this device? Your data stays here and in the repo; the token is removed from this device.', { ok: 'Disconnect', tone: 'primary' })) {
      setConfig(null); render(); toast('Sync disconnected');
    }
  },
  install: async () => {
    if (!installPrompt) return;
    installPrompt.prompt();
    await installPrompt.userChoice;
    installPrompt = null;
    render();
  },
};

const FORMS = {
  ...todoForms,
  profile: (fd) => { updateSettings({ name: fd.get('name').trim(), university: fd.get('university').trim(), course: fd.get('course').trim(), currentYear: +fd.get('currentYear') }); toast('Saved', { tone: 'ok' }); },
  uni: (fd) => {
    const st = S().settings;
    updateSettings({
      semesters: { s1: { start: fd.get('s1start'), end: fd.get('s1end') }, s2: { start: fd.get('s2start'), end: fd.get('s2end') } },
      yearWeights: Object.fromEntries([1, 2, 3, 4].map((y) => [y, num(fd.get(`w${y}`)) ?? 0])),
    });
    const tw = sum([1, 2, 3, 4].map((y) => num(fd.get(`w${y}`)) || 0));
    toast(tw === 100 || tw === 0 ? 'Saved' : `Saved. Note: year weights add up to ${tw}%, not 100%.`, { tone: tw === 100 || tw === 0 ? 'ok' : 'warn', ms: 5000 });
    void st;
  },
  alim: (fd) => { updateSettings({ alim: { institute: fd.get('institute').trim(), level: fd.get('level').trim(), start: fd.get('start'), end: fd.get('end') } }); toast('Saved', { tone: 'ok' }); },
  sync: async (fd, form) => {
    const old = getConfig();
    const cfg = {
      owner: fd.get('owner').trim().replace(/^@/, ''),
      repo: fd.get('repo').trim().replace(/^.*github\.com\/[^/]+\//, '').replace(/\.git$/, ''),
      branch: fd.get('branch').trim() || 'main',
      path: fd.get('path').trim().replace(/^\/+/, '') || 'data.json',
      token: fd.get('token').trim() || old?.token || '',
    };
    if (!cfg.owner || !cfg.repo || !cfg.token) { toast('Username, repo and token are all needed', { tone: 'warn' }); return; }
    if (S().settings.progressMd !== !!fd.get('progressMd')) updateSettings({ progressMd: !!fd.get('progressMd') });
    const btn = form.querySelector('[type=submit]');
    btn.disabled = true;
    btn.textContent = 'Checking…';
    try {
      const info = await testConfig(cfg);
      if (!info.private && !(await confirmDialog(`${cfg.owner}/${cfg.repo} is PUBLIC. Anyone could read your grades and deadlines. Use it anyway?`, { ok: 'Use public repo', tone: 'danger' }))) {
        btn.disabled = false; btn.textContent = 'Connect & sync'; return;
      }
      // wrong branch name in a repo that has commits (e.g. "master"): switch to the repo's real default branch
      if (!info.branchExists && !info.empty && info.defaultBranch && info.defaultBranch !== cfg.branch) {
        toast(`Branch “${cfg.branch}” not found; using “${info.defaultBranch}” instead.`, { tone: 'warn', ms: 6000 });
        cfg.branch = info.defaultBranch;
      }
      // a genuinely empty repo is fine: the first sync creates data.json
      setConfig(cfg);
      await syncNow();
      toast(syncStatus.state === 'ok' ? 'Connected and synced' : 'Saved, but sync had a problem (see status)', { tone: syncStatus.state === 'ok' ? 'ok' : 'warn' });
      render();
    } catch (e) {
      toast(e.message, { tone: 'warn', ms: 7000 });
      btn.disabled = false;
      btn.textContent = old ? 'Save & sync' : 'Connect & sync';
    }
  },
  'add-topic': (fd, form) => {
    const text = String(fd.get('text') || '').trim();
    if (!text) return;
    const m = moduleById(form.dataset.id);
    const items = text.split(/\s*;\s*|\r?\n/).filter(Boolean);
    patch('modules', m.id, { topics: [...(m.topics || []), ...items.map((t) => ({ id: uid(), text: t, done: false }))] });
    requestAnimationFrame(() => $(`form[data-form="add-topic"][data-id="${m.id}"] input`)?.focus());
  },
};

function bindEvents() {
  document.addEventListener('click', (e) => {
    const el = e.target.closest('[data-action]');
    if (!el || el.disabled) return;
    const fn = ACTIONS[el.dataset.action];
    if (fn) { e.preventDefault(); fn(el); }
  });
  document.addEventListener('keydown', (e) => {
    if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('[role=button][data-action]')) { e.preventDefault(); e.target.click(); }
  });
  document.addEventListener('change', (e) => {
    const el = e.target;
    switch (el.dataset.change) {
      case 'filter-module': ui.moduleFilter = el.value; render(); break;
      case 'show-done': ui.showDone = el.checked; render(); break;
      case 'attendance': updateSettings({ [attKey(el.dataset.d)]: el.value }); break;
      case 'score': {
        const m = moduleById(el.dataset.m);
        if (!m) return;
        const v = el.value === '' ? null : +el.value;
        patch('modules', m.id, { assessments: m.assessments.map((a) => (a.id === el.dataset.a ? { ...a, score: v } : a)) });
        break;
      }
      default:
    }
  });
  document.addEventListener('submit', (e) => {
    const form = e.target.closest('form[data-form]');
    if (!form || form.closest('#modal')) return;
    e.preventDefault();
    FORMS[form.dataset.form]?.(new FormData(form), form);
  });
}

// ---------- shell ----------
function timeAgo(ts) {
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)}m ago`;
  if (s < 86400) return `${Math.round(s / 3600)}h ago`;
  return fmtDate(new Date(ts), { day: 'numeric', month: 'short' });
}

function renderPill() {
  const el = $('#sync-pill');
  const st = syncStatus;
  const offline = !navigator.onLine;
  const map = {
    off: [offline ? 'offline' : 'cloud', offline ? 'Offline' : 'Sync off', 'off'],
    idle: ['cloud', 'Sync ready', ''],
    pending: ['sync', 'Unsynced', 'pending'],
    syncing: ['sync', 'Syncing', 'spin'],
    ok: ['check', `Synced ${st.at ? timeAgo(st.at) : ''}`, 'ok'],
    offline: ['offline', 'Offline', 'warn'],
    error: ['alert', 'Sync error', 'err'],
  };
  const [ic, label, cls] = map[st.state] || map.off;
  el.className = `sync-pill ${cls}`;
  el.innerHTML = `${icon(ic, cls === 'spin' ? 'spinning' : '')}<span>${esc(label)}</span>`;
  el.title = syncStatusText(st);
  const s = $('#sync-status');
  if (s) { s.textContent = syncStatusText(st); s.className = `sync-status state-${st.state}`; }
}

function renderNav() {
  const link = (r, cls) => `<a href="#/${r.id}" class="${cls} ${route === r.id ? 'active' : ''}" ${route === r.id ? 'aria-current="page"' : ''}>${icon(r.icon)}<span>${r.label}</span></a>`;
  $('#side-nav').innerHTML = ROUTES.map((r) => link(r, 'nav-link')).join('');
  $('#bottom-nav').innerHTML = ROUTES.filter((r) => !r.side).map((r) => link(r, 'tab')).join('');
  $('#settings-link').innerHTML = icon('settings');
  $('#settings-link').classList.toggle('active', route === 'settings');
}

function applyTheme() {
  const st = S().settings;
  const root = document.documentElement;
  root.dataset.theme = st.theme === 'amoled' ? 'amoled' : 'dark';
  root.style.setProperty('--accent', safeColor(st.accent));
  $('meta[name=theme-color]').content = st.theme === 'amoled' ? '#000000' : '#0a0b0f';
}

const VIEWS = { home: viewHome, todo: viewTodo, timetable: viewTimetable, deadlines: viewDeadlines, grades: viewGrades, revision: viewRevision, settings: viewSettings };

function render() {
  const active = document.activeElement;
  const focusKey = active?.dataset?.focusKey;
  applyTheme();
  renderNav();
  const r = ROUTES.find((x) => x.id === route);
  $('#page-title').textContent = r.label;
  document.title = `${r.label} · Study Dashboard`;
  $('#view').innerHTML = `<div class="view view-${route}">${VIEWS[route]()}</div>`;
  renderPill();
  if (focusKey) $(`[data-focus-key="${CSS.escape(focusKey)}"]`)?.focus();
}

function onRoute() {
  const id = (location.hash.match(/^#\/([\w-]+)/) || [])[1];
  route = VIEWS[id] ? id : 'home';
  render();
  window.scrollTo(0, 0);
}

let pendingSyncRender = false;
function start() {
  initModal();
  bindEvents();
  initTodo({ track: () => track, render, chip, modLabel, viewHead });
  subscribe((source) => {
    // don't wipe a half-typed form when a background sync lands
    const typing = document.activeElement?.closest?.('#view form, #view input, #view textarea') && source === 'sync';
    if (typing) { pendingSyncRender = true; return; }
    render();
  });
  document.addEventListener('focusout', () => setTimeout(() => {
    if (pendingSyncRender && !document.activeElement?.closest?.('#view form')) { pendingSyncRender = false; render(); }
  }, 0));
  onStatus((st) => { syncStatus = st; renderPill(); });
  addEventListener('online', renderPill);
  addEventListener('offline', renderPill);
  setInterval(renderPill, 30000);
  addEventListener('hashchange', onRoute);
  onRoute();
  initSync();

  addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; if (route === 'settings') render(); });
  addEventListener('appinstalled', () => { installPrompt = null; toast('Installed', { tone: 'ok' }); });

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        // installed iPhone apps can stay open for days: check for a new version whenever the app comes to the front
        document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
      })
      .catch((err) => console.warn('SW registration failed', err));
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) return;
      const busy = $('#modal').open || document.activeElement?.closest?.('#view form');
      if (busy) toast('A new version is ready', { action: 'Reload', onAction: () => location.reload(), ms: 15000 });
      else location.reload();
    });
  }

  const s = S();
  if (!s.settings.onboarded && !s.modules.length && !getConfig()) setTimeout(onboarding, 300);
}

start();
