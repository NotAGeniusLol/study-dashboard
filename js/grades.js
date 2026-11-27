// Grade maths. Uni: UK % with classification and year weights. Alimiyyah: plain % and raw marks.
import { sum, num } from './util.js';

export const UK_BANDS = [
  { min: 70, label: 'First', tone: 'first' },
  { min: 60, label: '2:1', tone: 'upper' },
  { min: 50, label: '2:2', tone: 'lower' },
  { min: 40, label: 'Third', tone: 'third' },
  { min: 0, label: 'Fail', tone: 'fail' },
];

export const classify = (p) => (p == null ? null : UK_BANDS.find((b) => p >= b.min));

/** Percentage for one assessment (score out of outOf, default 100). */
export function assessmentPct(a) {
  const score = num(a.score);
  if (score == null) return null;
  const outOf = num(a.outOf) || 100;
  return (score / outOf) * 100;
}

export function moduleStats(m) {
  const as = m.assessments || [];
  const totalW = sum(as.map((a) => num(a.weight) || 0));
  let doneW = 0, earned = 0, rawScore = 0, rawOutOf = 0;
  for (const a of as) {
    const p = assessmentPct(a);
    if (p == null) continue;
    const w = num(a.weight) || 0;
    doneW += w;
    earned += w * p;
    rawScore += num(a.score);
    rawOutOf += num(a.outOf) || 100;
  }
  const current = doneW > 0 ? earned / doneW : null;
  return {
    totalW,
    doneW,
    remainingW: Math.max(0, totalW - doneW),
    earned,
    current,
    complete: totalW > 0 && doneW >= totalW - 1e-9,
    weightsOk: as.length === 0 || Math.abs(totalW - 100) < 0.01,
    rawScore,
    rawOutOf,
  };
}

/** Average % needed across the remaining assessments to finish on `target`. */
export function neededFor(m, target) {
  const s = moduleStats(m);
  if (s.remainingW <= 0 || s.totalW <= 0) return null;
  return (target * s.totalW - s.earned) / s.remainingW;
}

export function yearStats(modules, year) {
  const mods = modules.filter((m) => (m.track || 'uni') === 'uni' && +m.year === +year);
  let acc = 0, counted = 0;
  for (const m of mods) {
    const c = num(m.credits) || 0;
    const s = moduleStats(m);
    if (s.current != null && c > 0) { acc += s.current * c; counted += c; }
  }
  return {
    year: +year,
    avg: counted ? acc / counted : null,
    credits: sum(mods.map((m) => num(m.credits) || 0)),
    countedCredits: counted,
    modules: mods.length,
  };
}

export function degreeStats(state) {
  const w = state.settings.yearWeights || {};
  let acc = 0, covered = 0, total = 0;
  const parts = [];
  for (const y of [1, 2, 3, 4]) {
    const wt = num(w[y]) || 0;
    const ys = yearStats(state.modules, y);
    if (ys.modules === 0 && !wt) continue;
    parts.push({ ...ys, weight: wt });
    total += wt;
    if (wt && ys.avg != null) { acc += ys.avg * wt; covered += wt; }
  }
  const projection = covered ? acc / covered : null;
  return { projection, covered, total, parts, band: classify(projection) };
}

export function alimStats(modules) {
  const mods = modules.filter((m) => m.track === 'alim');
  const withMarks = mods.map((m) => moduleStats(m).current).filter((v) => v != null);
  const avg = withMarks.length ? sum(withMarks) / withMarks.length : null;
  let pagesDone = 0, pagesTotal = 0;
  for (const m of mods) for (const b of m.books || []) {
    const t = num(b.total) || 0;
    pagesTotal += t;
    pagesDone += Math.min(num(b.done) || 0, t);
  }
  return { avg, subjects: mods.length, marked: withMarks.length, bookPct: pagesTotal ? (pagesDone / pagesTotal) * 100 : null };
}

export function bookPct(b) {
  const t = num(b.total) || 0;
  return t ? Math.min(100, ((num(b.done) || 0) / t) * 100) : 0;
}

export function topicPct(m) {
  const t = m.topics || [];
  return t.length ? (t.filter((x) => x.done).length / t.length) * 100 : null;
}
