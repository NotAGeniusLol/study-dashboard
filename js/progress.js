// Builds PROGRESS.md: a human-readable summary written next to data.json in the sync repo.
import { degreeStats, moduleStats, classify, alimStats, bookPct, topicPct } from './grades.js';
import { parseLocal, dayDiff, fmtDate, fmtPct } from './util.js';

const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
const bar = (pct, width = 10) => {
  if (pct == null) return '–';
  const n = Math.round((pct / 100) * width);
  return `${'▓'.repeat(n)}${'░'.repeat(width - n)} ${Math.round(pct)}%`;
};
const label = (m) => (m ? `${m.code ? `${m.code} ` : ''}${m.name}` : 'General');

export function progressMarkdown(state) {
  const now = new Date();
  const s = state.settings;
  const modOf = (id) => state.modules.find((m) => m.id === id);
  const L = [];
  L.push(`# Study progress${s.name ? ` · ${cell(s.name)}` : ''}`);
  L.push('');
  L.push(`_Updated ${now.toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })} by Study Dashboard. This file is generated; edit data in the app._`);
  L.push('');

  // ---- Uni ----
  const deg = degreeStats(state);
  L.push(`## University${s.university ? ` · ${cell(s.university)}` : ''}`);
  L.push('');
  if (deg.projection != null) {
    L.push(`**Projected degree:** ${fmtPct(deg.projection)} (${deg.band.label}), from ${deg.covered}% of the degree weighting so far.`);
    L.push('');
  }
  for (const part of deg.parts) {
    const mods = state.modules.filter((m) => (m.track || 'uni') === 'uni' && +m.year === part.year);
    if (!mods.length) continue;
    L.push(`### Year ${part.year}${part.weight ? ` · ${part.weight}% of degree` : ''}`);
    L.push('');
    L.push('| Module | Credits | Mark so far | Assessed | Revision |');
    L.push('|---|---:|---:|---:|---|');
    for (const m of mods) {
      const st = moduleStats(m);
      const band = classify(st.current);
      L.push(`| ${cell(label(m))} | ${m.credits || '–'} | ${st.current == null ? '–' : `${fmtPct(st.current)} (${band.label})`} | ${Math.round(st.doneW)}% | ${bar(topicPct(m))} |`);
    }
    L.push('');
    if (part.avg != null) L.push(`Year average: **${fmtPct(part.avg)}** across ${part.countedCredits} of ${part.credits} credits.`);
    L.push('');
  }

  // ---- Alimiyyah ----
  const alimMods = state.modules.filter((m) => m.track === 'alim');
  if (alimMods.length) {
    const al = alimStats(state.modules);
    L.push(`## Alimiyyah${s.alim?.institute ? ` · ${cell(s.alim.institute)}` : ''}${s.alim?.level ? ` · ${cell(s.alim.level)}` : ''}`);
    L.push('');
    if (al.avg != null) L.push(`**Average:** ${fmtPct(al.avg)} across ${al.marked} subject(s).`);
    if (al.bookPct != null) L.push(`**Kutub covered:** ${bar(al.bookPct)}`);
    L.push('');
    L.push('| Subject | Marks | % | Kutub | Memorisation |');
    L.push('|---|---:|---:|---|---|');
    for (const m of alimMods) {
      const st = moduleStats(m);
      const books = (m.books || []).map((b) => `${cell(b.title)} ${Math.round(bookPct(b))}%`).join('<br>') || '–';
      L.push(`| ${cell(label(m))} | ${st.rawOutOf ? `${st.rawScore}/${st.rawOutOf}` : '–'} | ${fmtPct(st.current)} | ${books} | ${bar(topicPct(m))} |`);
    }
    L.push('');
  }

  // ---- Deadlines ----
  const upcoming = state.tasks
    .filter((t) => t.kind !== 'todo' && !t.done && t.due)
    .map((t) => ({ t, d: parseLocal(t.due) }))
    .filter(({ d }) => d && dayDiff(now, d) <= 14)
    .sort((a, b) => a.d - b.d);
  L.push('## Deadlines (next 14 days)');
  L.push('');
  if (!upcoming.length) L.push('Nothing due. ✓');
  for (const { t, d } of upcoming) {
    const late = d < now ? ' **(overdue)**' : '';
    L.push(`- [ ] ${fmtDate(d, { weekday: 'short', day: 'numeric', month: 'short' })}: ${cell(label(modOf(t.moduleId)))} · ${cell(t.title)}${late}`);
  }
  L.push('');

  // ---- Exams ----
  const exams = state.exams
    .map((e) => ({ e, d: parseLocal(`${e.date}T${e.time || '09:00'}`) }))
    .filter(({ d }) => d && d >= now)
    .sort((a, b) => a.d - b.d);
  if (exams.length) {
    L.push('## Exams');
    L.push('');
    for (const { e, d } of exams) L.push(`- ${fmtDate(d, { day: 'numeric', month: 'short', year: 'numeric' })}: ${cell(label(modOf(e.moduleId)))}, in ${dayDiff(now, d)} days`);
    L.push('');
  }

  const done = state.tasks.filter((t) => t.kind !== 'todo' && t.done).length;
  L.push(`---\n${done} deadline(s) completed · ${state.modules.length} module(s)/subject(s) tracked.`);
  return L.join('\n') + '\n';
}
