// To-do list page, forms and reminders.
import { esc, safeColor, uid, isoDate, todayISO, parseLocal, dayDiff, fmtDate, download } from './util.js';
import { getState as S, upsert, upsertMany, remove, moduleById, modulesFor, trackOf } from './store.js';
import { icon, toast, openModal, closeModal, openForm, confirmDialog } from './ui.js';
import { AREAS, hasTypes, TYPES, REMIND, DAY_TIME, todosOf, childrenOf, byDate, when, remindAt, pendingReminders, dueReminders, alertKey, remindersICS, parseQuick } from './todo.js';

let ctx; // { track(), render(), chip(m), modLabel(m), viewHead(html) }
const ui = { mode: 'today', type: '', list: '', area: '', open: new Set(), folds: {}, quick: '' };
const GENERAL = { uni: 'University general', alim: 'Alimiyyah general', career: 'Career', life: 'Life' };
const PRIORITY = { 1: 'P1 · Urgent', 2: 'P2 · High', 3: 'P3 · Medium', 4: 'P4 · Normal' };
const find = (id) => S().tasks.find((t) => t.id === id);

// the list a to-do belongs to: "m:<module id>" or "t:<track>"
const listOf = (t) => (moduleById(t.moduleId) ? `m:${t.moduleId}` : `t:${GENERAL[t.track] ? t.track : 'life'}`);
const listName = (key) => (key.startsWith('m:') ? ctx.modLabel(moduleById(key.slice(2))) : GENERAL[key.slice(2)]);
const listFields = (key) => (key.startsWith('m:')
  ? { moduleId: key.slice(2), track: moduleById(key.slice(2))?.track || 'uni' } : { moduleId: '', track: key.slice(2) });
const shortName = (t) => { const m = moduleById(t.moduleId); return m ? m.code || m.name : ''; };
const fullTitle = (t) => { const p = t.parentId && find(t.parentId); return p ? `${p.title}: ${t.title}` : t.title; };

const areaOf = (t) => (moduleById(t.moduleId) ? trackOf(t) : listOf(t).slice(2));

function listOptions(tk = ui.area || 'all') {
  const year = +S().settings.currentYear;
  const general = Object.keys(GENERAL).filter((k) => tk === 'all' || k === tk);
  const mods = modulesFor('all').filter((m) => tk === 'all' || (m.track || 'uni') === tk).filter((m) => m.track === 'alim' || +(m.year || 1) >= year)
    .sort((a, b) => (b.track || '').localeCompare(a.track || '') || (a.code || a.name).localeCompare(b.code || b.name));
  return [...general.map((k) => `t:${k}`), ...mods.map((m) => `m:${m.id}`)]
    .sort((a, b) => areaIndex(a) - areaIndex(b)).map((value) => ({ value, label: listName(value) }));
}
const areaIndex = (key) => Object.keys(AREAS).indexOf(keyArea(key));
const defaultList = () => ui.list || `t:${ui.area || 'life'}`;
const keyArea = (key) => (key.startsWith('m:') ? moduleById(key.slice(2))?.track || 'uni' : key.slice(2));
const inArea = (area) => todosOf(S()).filter((t) => !area || areaOf(t) === area);
const visible = () => inArea(ui.area);
const filtered = () => visible().filter((t) => (!ui.type || (hasTypes(areaOf(t)) && (t.type || 'Task') === ui.type)) && (!ui.list || listOf(t) === ui.list));

// ---------- rows ----------
// `tree`: on the All tab subtasks sit under their parent; elsewhere each shows its parent's name
function row(t, { tree = false, child = false } = {}) {
  const w = when(t);
  const kids = childrenOf(S(), t.id);
  const left = kids.filter((k) => !k.done).length;
  const list = listOf(t);
  const open = tree && ui.open.has(t.id);
  const at = remindAt(t);
  const id = esc(t.id);
  return `<li class="task todo lvl-${t.done ? 'done' : w.level} ${child ? 'child' : ''}">
    <button type="button" class="tick p${+t.priority || 4} ${t.done ? 'on' : ''}" role="checkbox" aria-checked="${!!t.done}" aria-label="Mark done: ${esc(fullTitle(t))}" data-action="todo-toggle" data-id="${id}">${icon('check')}</button>
    <div class="task-main" data-action="todo-edit" data-id="${id}" role="button" tabindex="0">
      <span class="task-title" dir="auto">${esc(child ? t.title : fullTitle(t))}</span>
      ${t.notes ? `<span class="todo-notes" dir="auto">${esc(t.notes)}</span>` : ''}
      <span class="task-meta">${t.type && hasTypes(areaOf(t)) && t.type !== 'Task' && !child && !String(t.title).startsWith(t.type) ? `<span class="todo-type">${esc(t.type)}</span>` : ''}${child ? '' : list.startsWith('m:') ? ctx.chip(moduleById(t.moduleId)) : tree ? '' : `<span class="chip" style="--c:${safeColor('')}">${esc(listName(list))}</span>`}
        ${w.label ? `<span class="due">${icon('clock')}${esc(w.label)}</span>` : ''}
        ${at && !t.done ? `<span title="${esc(REMIND[t.remind] || '')}">${icon('bell')}<span class="sr">Reminder: ${esc(REMIND[t.remind] || '')}</span></span>` : ''}
        ${kids.length ? `<span class="cl-count">${icon('deadlines')}${kids.length - left}/${kids.length}</span>` : ''}</span>
    </div>
    ${tree && left ? `<button type="button" class="icon-btn sm todo-fold ${open ? 'on' : ''}" aria-expanded="${open}" aria-label="${open ? 'Hide' : 'Show'} subtasks of ${esc(t.title)}" data-action="todo-fold" data-id="${id}">${icon('chevron')}</button>` : ''}
  </li>${open ? kids.filter((k) => !k.done).sort(byDate).map((k) => row(k, { child: true })).join('') : ''}`;
}
// a list that folds away; short ones start open
function foldable(key, title, list, body, { note = '', start = list.length <= 4 } = {}) {
  const open = ui.folds[key] ?? start;
  return `<section class="card todo-list"><button type="button" class="todo-list-head" aria-expanded="${open}" data-action="todo-fold-list" data-k="${esc(key)}" data-open="${open}">
    <span class="todo-fold ${open ? 'on' : ''}">${icon('chevron')}</span><b>${esc(title)}</b><span class="muted sm">${list.length}</span>${note}</button>${open ? body() : ''}</section>`;
}
const rows = (list, opts) => `<ul class="tasks">${list.map((t) => row(t, opts)).join('')}</ul>`;
const sortKeys = (list) => [...new Set(list.map(listOf))].sort((a, b) => areaIndex(a) - areaIndex(b) || (a[0] === b[0] ? listName(a).localeCompare(listName(b)) : a[0] === 't' ? -1 : 1));
const PLURAL = { Memorise: 'Memorisation', Reading: 'Reading', Homework: 'Homework', Revision: 'Revision' };
function byType(list) {
  const types = [...new Set(list.map((t) => t.type || 'Task'))].sort((a, b) => (TYPES.indexOf(a) + 100) % 100 - (TYPES.indexOf(b) + 100) % 100);
  if (types.length < 2) return rows(list, { tree: true });
  return types.map((ty) => `<h4 class="todo-sub">${esc(PLURAL[ty] || `${ty}s`)}</h4>${rows(list.filter((t) => (t.type || 'Task') === ty), { tree: true })}`).join('');
}
const group = (title, list, opts) => (list.length
  ? `<section class="group"><h3 class="group-title">${esc(title)} <span>${list.length}</span></h3><ul class="tasks card">${list.map((t) => row(t, opts)).join('')}</ul></section>` : '');
const nothing = (text) => `<p class="muted card pad">${text}</p>`;

// ---------- page ----------
export function viewTodo() {
  const now = new Date();
  const today = isoDate(now);
  const options = listOptions();
  if (ui.list && !options.some((o) => o.value === ui.list)) ui.list = '';
  const everything = visible();
  const all = filtered();
  const open = all.filter((t) => !t.done);
  const late = open.filter((t) => t.date && t.date < today).sort(byDate);
  const todayList = open.filter((t) => t.date === today).sort(byDate);
  const reminders = pendingReminders(everything);
  const areaTab = (k, label) => `<button type="button" class="${ui.area === k ? 'on' : ''}" aria-pressed="${ui.area === k}" data-action="todo-area" data-v="${k}">${label}</button>`;
  const areas = `<div class="seg todo-areas" aria-label="Area">${areaTab('', 'All')}${Object.entries(AREAS).map(([k, l]) => areaTab(k, k === 'uni' ? 'Uni' : l)).join('')}</div>`;
  let html = `<div class="view-head">${areas}<div class="actions">${reminders.length ? `<button class="btn ghost" data-action="todo-cal-all" aria-label="Add ${reminders.length} reminders to calendar">${icon('bell')}<span class="hide-sm"> Reminders to calendar</span> (${reminders.length})</button>` : ''}
    <button class="btn primary" data-action="todo-add">${icon('plus')} Add to-do</button></div></div>`;
  html += `<form class="inline-add todo-quick" data-form="todo-quick"><input name="text" dir="auto" autocomplete="off" data-focus-key="todo-quick" data-input="todo-quick" value="${esc(ui.quick)}" placeholder="Read chapter 4 tomorrow 5pm p1 #EC2015" aria-label="Quick add a to-do"><button class="icon-btn" type="submit" aria-label="Add">${icon('plus')}</button></form>
    <p class="muted xs todo-hint">Type a title, plus a day, time, p1–p4, #module, #life or @type if you like.</p>`;
  const tab = (id, label, n) => `<button type="button" class="${ui.mode === id ? 'on' : ''}" aria-pressed="${ui.mode === id}" data-action="todo-mode" data-v="${id}">${label}${n ? ` ${n}` : ''}</button>`;
  const types = [...new Set([...TYPES, ...everything.filter((t) => hasTypes(areaOf(t))).map((t) => t.type).filter(Boolean)])];
  html += `<div class="toolbar todo-bar"><div class="seg">${tab('today', 'Today', todayList.length)}${tab('upcoming', 'Upcoming')}${tab('all', 'All')}${tab('done', 'Done')}</div>
    ${ui.area && !hasTypes(ui.area) ? '' : `<select data-change="todo-type" aria-label="Filter by type"><option value="">All types</option>${types.map((t) => `<option ${ui.type === t ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select>`}
    ${ui.area && !hasTypes(ui.area) ? '' : `<select data-change="todo-list" aria-label="Filter by list"><option value="">All lists</option>${options.map((o) => `<option value="${esc(o.value)}" ${ui.list === o.value ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`}</div>`;

  if (!everything.length) return `${html}<div class="empty card"><h3>No to-dos yet</h3><p class="muted">Use the box above for something quick, or Add to-do for a description, reminder and subtasks.</p></div>`;

  if (ui.mode === 'today') {
    html += group('Today', todayList);
    if (late.length) {
      html += `<section class="group"><h3 class="group-title danger">Overdue <span>${late.length}</span><button type="button" class="link" data-action="todo-resched">Reschedule</button></h3>
        ${sortKeys(late).map((k) => { const l = late.filter((t) => listOf(t) === k); return foldable(`late:${k}`, listName(k), l, () => rows(l)); }).join('')}</section>`;
    }
    if (!late.length && !todayList.length) html += nothing('Nothing left for today.');
  } else if (ui.mode === 'upcoming') {
    const next = open.filter((t) => t.date && t.date > today).sort(byDate);
    for (const d of new Set(next.map((t) => t.date))) {
      const day = parseLocal(d);
      const label = fmtDate(day, { weekday: 'long', day: 'numeric', month: 'long', year: day.getFullYear() !== now.getFullYear() ? 'numeric' : undefined });
      html += group(`${dayDiff(now, day) === 1 ? 'Tomorrow · ' : ''}${label}`, next.filter((t) => t.date === d));
    }
    if (!next.length) html += nothing('Nothing dated after today.');
  } else if (ui.mode === 'all') {
    // a subtask sits under its parent unless the filters or a ticked parent hide that parent
    const ids = new Set(open.map((t) => t.id));
    const roots = open.filter((t) => !ids.has(t.parentId));
    for (const [area, name] of Object.entries(AREAS)) {
      const mine = roots.filter((t) => areaOf(t) === area);
      if (!mine.length) continue;
      if (!hasTypes(area)) { html += group(name, mine.sort(byDate), { tree: true }); continue; }
      html += `<section class="group"><h3 class="group-title">${name} <span>${mine.length}</span></h3>${sortKeys(mine).map((k) => {
        const l = mine.filter((t) => listOf(t) === k).sort(byDate);
        const n = open.filter((t) => listOf(t) === k && t.date && t.date < today).length;
        return foldable(`all:${k}`, listName(k), l, () => byType(l), { note: n ? `<span class="danger-txt sm">${n} overdue</span>` : '' });
      }).join('')}</section>`;
    }
    if (!roots.length) html += nothing('Nothing open here.');
  } else {
    html += group('Completed', all.filter((t) => t.done).sort((a, b) => (b.doneAt || 0) - (a.doneAt || 0)).slice(0, 100)) || nothing('Nothing ticked off yet.');
  }
  return html + (ui.mode === 'today' || ui.mode === 'upcoming' ? alertsNote() : '');
}

function alertsNote() {
  const ask = 'Notification' in window && Notification.permission === 'default';
  return `<p class="muted sm todo-alerts">Reminders alert you while the app is open. To be alerted when it’s closed, add them to your phone’s calendar.
    ${ask ? '<button type="button" class="link" data-action="todo-notify">Turn on notifications on this device</button>' : ''}</p>`;
}

export function homeTodoCard() {
  const today = todayISO();
  const list = inArea(ctx.track() === 'all' ? '' : ctx.track()).filter((t) => !t.done && t.date && t.date <= today);
  const now = list.filter((t) => t.date === today).sort(byDate);
  const late = list.length - now.length;
  const more = [now.length > 6 ? `${now.length - 6} more today` : '', late ? `${late} overdue` : ''].filter(Boolean).join(' · ');
  return `<section class="card"><header class="card-head"><h3>To-do today</h3><a href="#/todo" class="link">All to-dos ${icon('chevron')}</a></header>
    ${now.length ? `<ul class="tasks">${now.slice(0, 6).map((t) => row(t)).join('')}</ul>` : '<p class="muted sm">Nothing planned for today.</p>'}
    ${more ? `<p class="sm"><a href="#/todo" class="${late ? 'warn-txt' : ''}">${more}</a></p>` : ''}</section>`;
}

// ---------- editing ----------
function editTodo(id) {
  const t = id ? find(id) : null;
  if (id && !t) return;
  const kids = t ? childrenOf(S(), t.id).sort(byDate) : [];
  const parent = t?.parentId ? find(t.parentId) : null;
  const list = t ? listOf(t) : defaultList();
  const options = listOptions('all');
  if (!options.some((o) => o.value === list)) options.unshift({ value: list, label: listName(list) });
  const types = [...new Set([...TYPES, t?.type].filter(Boolean))];
  const calendar = t && pendingReminders([t]).length;
  openForm({
    title: t ? 'Edit to-do' : 'New to-do',
    wide: true,
    intro: parent ? `Part of “${esc(parent.title)}”.` : '',
    fields: [
      { name: 'title', label: 'To-do', value: t?.title, required: true, placeholder: 'e.g. Read chapter 4' },
      { name: 'notes', label: 'Description', type: 'textarea', value: t?.notes, rows: 2 },
      ...(parent && !hasTypes(areaOf(parent)) ? [] : [{ name: 'type', label: 'Type', type: 'select', half: true, value: t ? t.type || 'Task' : ui.type || 'Task', options: types.map((x) => ({ value: x, label: x })) }]),
      ...(parent ? [] : [{ name: 'list', label: 'List', type: 'select', half: true, value: list, options }]),
      { name: 'date', label: 'Date', type: 'date', half: true, value: t ? t.date : ui.mode === 'today' ? todayISO() : '' },
      { name: 'time', label: 'Time (optional)', type: 'time', half: true, value: t?.time },
      { name: 'priority', label: 'Priority', type: 'select', half: true, value: t?.priority || 4, options: [1, 2, 3, 4].map((value) => ({ value, label: PRIORITY[value] })) },
      { name: 'remind', label: 'Reminder', type: 'select', half: true, value: t?.remind ?? '', options: ['', 0, 10, 60, 1440].map((v) => ({ value: v, label: REMIND[v] })), hint: `Counts from ${DAY_TIME} if no time is set.` },
      ...(calendar ? [{ type: 'html', html: `<div class="field"><button type="button" class="btn ghost" data-action="todo-cal" data-id="${esc(t.id)}">${icon('calendar')} Add saved reminder to calendar</button></div>` }] : []),
      ...(parent ? [] : [{
        name: 'subs', label: 'Subtasks', type: 'rows', addLabel: 'Add subtask', value: kids,
        columns: [{ name: 'title', label: 'Subtask' }, { name: 'date', label: 'Date', type: 'date', width: '138px' }, { name: 'done', label: 'Done', type: 'checkbox' }],
      }]),
    ],
    onSubmit: ({ subs = [], list: chosen, ...v }) => {
      if (v.time && !v.date) v.date = todayISO();
      if (v.remind !== '' && !v.date) { toast('Pick a date for the reminder', { tone: 'warn' }); return false; }
      const base = { done: false, created: Date.now(), parentId: '', ...(t && (find(t.id) || t)), ...v, kind: 'todo', priority: +v.priority, id: t?.id || uid() };
      if (!hasTypes(parent ? areaOf(parent) : keyArea(chosen))) base.type = 'Task';
      if (parent) { upsert('tasks', base); return true; }
      Object.assign(base, listFields(chosen));
      const keep = new Set(subs.map((x) => x.id));
      const changed = subs.map((x, order) => {
        const cur = find(x.id);
        const next = { type: base.type, priority: 4, notes: '', time: '', remind: '', order, ...(cur || {}), ...x, kind: 'todo', parentId: base.id, moduleId: base.moduleId, track: base.track };
        if (!hasTypes(base.track)) next.type = 'Task';
        if (!next.date) { next.time = ''; next.remind = ''; }
        if (!!cur?.done !== !!next.done) next.doneAt = next.done ? Date.now() : null;
        return next;
        // unchanged subtasks aren't rewritten, so a newer edit from another device isn't lost
      }).filter((r) => { const c = find(r.id); return !c || ['title', 'date', 'done', 'moduleId', 'track'].some((k) => (c[k] || '') !== (r[k] || '')); });
      for (const k of kids) if (!keep.has(k.id)) remove('tasks', k.id);
      upsertMany('tasks', [base, ...changed]);
      return true;
    },
    onDelete: t ? async () => {
      if (kids.length && !(await confirmDialog(`Delete “${t.title}” and its ${kids.length} subtask${kids.length === 1 ? '' : 's'}?`))) return;
      for (const k of childrenOf(S(), t.id)) remove('tasks', k.id);
      remove('tasks', t.id);
      toast('To-do deleted');
    } : null,
  });
  // only uni and Alimiyyah lists have types
  const lists = document.querySelector('#f-list');
  const sync = () => document.querySelector('#f-type')?.closest('.field').classList.toggle('gone', !hasTypes(keyArea(lists.value)));
  if (lists) { lists.addEventListener('change', sync); sync(); }
}

function toggle(id) {
  const t = find(id);
  if (!t) return;
  const done = !t.done;
  const set = [t, ...(done ? childrenOf(S(), id).filter((k) => !k.done) : [])];
  // reopening a subtask reopens its parent too
  const parent = !done && t.parentId ? find(t.parentId) : null;
  if (parent?.done) set.push(parent);
  upsertMany('tasks', set.map((x) => ({ ...x, done, doneAt: done ? Date.now() : null })));
  if (!done) return;
  const extra = set.length - 1;
  toast(`Done: ${fullTitle(t)}${extra ? ` and ${extra} subtask${extra > 1 ? 's' : ''}` : ''}`, {
    tone: 'ok', action: 'Undo', ms: 5000,
    onAction: () => upsertMany('tasks', set.map((x) => find(x.id)).filter(Boolean).map((x) => ({ ...x, done: false, doneAt: null }))),
  });
}

function reschedule() {
  const today = todayISO();
  const late = filtered().filter((t) => !t.done && t.date && t.date < today);
  openForm({
    title: `Reschedule ${late.length} overdue`,
    intro: 'Moves every overdue to-do in the current view to one day. You can undo it straight after.',
    fields: [{ name: 'date', label: 'Move to', type: 'date', value: today, required: true }],
    submitLabel: 'Move',
    onSubmit: ({ date }) => {
      upsertMany('tasks', late.map((t) => find(t.id)).filter(Boolean).map((t) => ({ ...t, date })));
      toast(`${late.length} moved`, {
        tone: 'ok', ms: 8000, action: 'Undo',
        onAction: () => upsertMany('tasks', late.filter((t) => find(t.id)).map((t) => ({ ...find(t.id), date: t.date }))),
      });
    },
  });
}

// ---------- reminders ----------
function toCalendar(which) {
  const list = pendingReminders(which).map((t) => ({ ...t, title: fullTitle(t) }));
  if (!list.length) { toast('No upcoming reminder to add', { tone: 'warn' }); return; }
  const ics = remindersICS(list, shortName);
  const name = list.length === 1 ? 'reminder.ics' : 'reminders.ics';
  const save = () => download(name, ics, 'text/calendar');
  const touch = navigator.maxTouchPoints > 0 && /iphone|ipad|android|macintosh/i.test(navigator.userAgent);
  if (!touch) { save(); toast('Open the downloaded file to add it to your calendar', { ms: 6000 }); return; }
  const file = new File([ics], name, { type: 'text/calendar' });
  const canShare = !!navigator.canShare?.({ files: [file] });
  openModal(`<div class="modal-body"><header class="modal-head"><h2>Add to calendar</h2><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></header>
    <p>${list.length === 1 ? esc(list[0].title) : `${list.length} reminders`}</p>
    <div class="onboard-choices"><button type="button" class="choice" id="cal-open"><b>Open calendar file</b><small>Then choose Add to Calendar</small></button>
    ${canShare ? '<button type="button" class="choice" id="cal-share"><b>Share calendar file</b><small>Pick Calendar, or save it to Files and open it there</small></button>' : ''}</div>
    <p class="muted sm">If you later change or tick off this to-do here, change it in your calendar too.</p></div>`, {
    onMount: (el) => {
      el.querySelector('#cal-open').addEventListener('click', save);
      el.querySelector('#cal-share')?.addEventListener('click', () => navigator.share({ files: [file] })
        .then(closeModal, (e) => { if (e.name !== 'AbortError') toast('Sharing didn’t work here. Try Open calendar file.', { tone: 'warn' }); }));
    },
  });
}

const SEEN = 'sd-alerted'; // this device only
const readSeen = () => { try { return JSON.parse(localStorage.getItem(SEEN)) || {}; } catch { return {}; } };

function checkReminders() {
  const seen = readSeen();
  const due = dueReminders(todosOf(S()), seen);
  if (!due.length) return;
  const now = Date.now();
  for (const k of Object.keys(seen)) if (now - seen[k] > 3 * 86400000) delete seen[k];
  for (const t of due) seen[alertKey(t)] = now;
  localStorage.setItem(SEEN, JSON.stringify(seen));
  if (due.length > 3) toast(`${due.length} reminders came up`, { tone: 'warn', ms: 20000, action: 'View', onAction: () => { location.hash = '#/todo'; } });
  else for (const t of due) toast(`Reminder: ${fullTitle(t)} · ${when(t).label}`, { tone: 'warn', ms: 20000, action: 'Open', onAction: () => editTodo(t.id) });
  if ('Notification' in window && Notification.permission === 'granted' && navigator.serviceWorker) {
    navigator.serviceWorker.getRegistration().then((reg) => {
      for (const t of due) reg?.showNotification(fullTitle(t), { body: [shortName(t), when(t).label].filter(Boolean).join(' · '), tag: t.id, icon: 'icons/icon-192.png', data: { url: './#/todo' } });
    }).catch(() => {});
  }
}

// ---------- wiring ----------
export const todoActions = {
  'todo-add': () => editTodo(null),
  'todo-edit': (el) => editTodo(el.dataset.id),
  'todo-toggle': (el) => toggle(el.dataset.id),
  'todo-fold': (el) => { const { id } = el.dataset; if (!ui.open.delete(id)) ui.open.add(id); ctx.render(); },
  'todo-mode': (el) => { ui.mode = el.dataset.v; ctx.render(); },
  'todo-area': (el) => { ui.area = el.dataset.v; ui.list = ''; if (ui.area && !hasTypes(ui.area)) ui.type = ''; ctx.render(); },
  'todo-fold-list': (el) => { ui.folds[el.dataset.k] = el.dataset.open !== 'true'; ctx.render(); },
  'todo-resched': () => reschedule(),
  'todo-cal': (el) => { const t = find(el.dataset.id); if (t) toCalendar([t]); },
  'todo-cal-all': () => toCalendar(visible()),
  'todo-notify': async () => {
    const p = await Notification.requestPermission();
    toast(p === 'granted' ? 'Notifications on while the app is open' : 'Notifications are off for this app', { tone: p === 'granted' ? 'ok' : 'warn' });
    ctx.render();
  },
};

export const todoForms = {
  'todo-quick': (fd) => {
    const text = String(fd.get('text') || '').trim();
    if (!text) return;
    const q = parseQuick(text, modulesFor('all'));
    const list = q.moduleId ? `m:${q.moduleId}` : q.track ? `t:${q.track}` : defaultList();
    ui.quick = '';
    const rec = upsert('tasks', {
      title: q.title, notes: '', type: hasTypes(keyArea(list)) ? q.type || ui.type || 'Task' : 'Task', date: q.date || (ui.mode === 'today' ? todayISO() : ''), time: q.time,
      remind: q.time ? '0' : '', priority: q.priority, kind: 'todo', done: false, created: Date.now(), parentId: '', ...listFields(list),
    });
    toast(`Added to ${listName(list)}${rec.date ? ` · ${when(rec).label}` : ''}${q.time ? ' · reminder set' : ''}`, { tone: 'ok', ms: 5000, action: 'Edit', onAction: () => editTodo(rec.id) });
  },
};

export function initTodo(c) {
  ctx = c;
  // keep half-typed text when a tick or a sync redraws the page
  document.addEventListener('input', (e) => { if (e.target.dataset?.input === 'todo-quick') ui.quick = e.target.value; });
  document.addEventListener('change', (e) => {
    const key = { 'todo-type': 'type', 'todo-list': 'list' }[e.target.dataset?.change];
    if (key) { ui[key] = e.target.value; ctx.render(); }
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') checkReminders(); });
  setInterval(checkReminders, 20000);
  setTimeout(checkReminders, 1500);
}
