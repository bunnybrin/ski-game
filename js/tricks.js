// Trick naming and scoring: spins, flips, grabs and rail slides, with a
// variety penalty for repeats and a landing-quality multiplier.

export const GRABS = {
  indy:      { name: 'Інді', pts: 150 },
  mute:      { name: "М'ют", pts: 170 },
  melon:     { name: 'Мелон', pts: 170 },
  nose:      { name: 'Нозґреб', pts: 190 },
  tail:      { name: 'Тейлґреб', pts: 190 },
  stalefish: { name: 'Стейлфіш', pts: 220 }
};
/** Grab chosen by the direction held together with the grab button. */
export const GRAB_BY_DIR = { none: 'indy', left: 'mute', right: 'melon', up: 'nose', down: 'tail' };

export const SLIDES = {
  fifty: { name: '50-50', mult: 1 },
  board: { name: 'Боардслайд', mult: 1.25 },
  nose:  { name: 'Нозслайд', mult: 1.45 },
  tail:  { name: 'Тейлслайд', mult: 1.45 }
};

const SPIN_PTS = [0, 100, 250, 450, 700, 1000, 1400, 1900, 2500, 3200, 4000, 5000];
const FLIP_PTS = [0, 600, 1500, 2700, 4200];
const FLIP_WORD = ['', '', 'Подвійне', 'Потрійне', 'Четверне'];

export function spinPts(halves) { return SPIN_PTS[Math.min(halves, SPIN_PTS.length - 1)]; }

export function flipName(n, back) {
  if (n === 1) return back ? 'Бекфліп' : 'Фронтфліп';
  return `${FLIP_WORD[n] || n + '×'} сальто ${back ? 'назад' : 'вперед'}`;
}

export function spinName(deg, dir, offRail) {
  if (offRail) return `${deg} з рейки`;
  if (!dir) return `${deg}`;
  return `${deg} ${dir < 0 ? 'вліво' : 'вправо'}`;
}

/** Remembers the last few trick parts so repeats score less. */
export class TrickBook {
  constructor() { this.recent = []; this.seen = new Set(); }
  count(key) {
    let n = 0;
    for (const k of this.recent) if (k === key) n++;
    return n;
  }
  factor(key) { return Math.max(0.25, 1 - 0.3 * this.count(key)); }
  add(keys) {
    for (const k of keys) {
      this.recent.push(k);
      this.seen.add(k);
    }
    if (this.recent.length > 12) this.recent.splice(0, this.recent.length - 12);
  }
}

/**
 * Describe the parts of one air.
 * a: { deg, dir, offRail, flips, back, grabs: [{key, dur}] }
 * Returns ordered parts [{key, name, pts, cat}].
 */
export function airParts(a) {
  const parts = [];
  if (a.flips > 0) {
    parts.push({ key: `flip:${a.back ? 'b' : 'f'}${a.flips}`, name: flipName(a.flips, a.back), pts: FLIP_PTS[Math.min(a.flips, 4)], cat: 'flip' });
  }
  if (a.deg >= 180 || (a.offRail && a.deg >= 270)) {
    const halves = Math.round(a.deg / 180);
    const pts = a.offRail ? Math.round(a.deg / 90) * 120 : spinPts(halves);
    parts.push({ key: `spin:${a.deg}${a.offRail ? 'r' : a.dir < 0 ? 'L' : 'R'}`, name: spinName(a.deg, a.dir, a.offRail), pts, cat: 'spin' });
  }
  // merge repeated grabs of the same kind, keep order of first use
  const merged = [];
  for (const g of a.grabs) {
    const m = merged.find((x) => x.key === g.key);
    if (m) m.dur += g.dur;
    else merged.push({ key: g.key, dur: g.dur });
  }
  for (const g of merged) {
    const G = GRABS[g.key];
    parts.push({ key: `grab:${g.key}`, name: G.name, pts: G.pts + Math.round(260 * Math.min(g.dur, 1.6)), cat: 'grab', dur: g.dur });
  }
  return parts;
}

/** Name of a list of parts: "Бекфліп + 360 вліво + Мелон". */
export function partsName(parts) {
  return parts.map((p) => p.name).join(' + ');
}

/**
 * Score parts with variety and landing quality.
 * Returns { pts, name, repeat (bool), fresh (bool), catMult }.
 */
export function scoreParts(parts, book, quality) {
  let pts = 0, repeat = false, fresh = parts.length > 0;
  for (const p of parts) {
    const f = book.factor(p.key);
    if (f < 1) repeat = true;
    if (book.seen.has(p.key)) fresh = false;
    pts += p.pts * f;
  }
  const cats = new Set(parts.map((p) => p.cat)).size;
  const catMult = cats >= 3 ? 1.5 : cats === 2 ? 1.25 : 1;
  const q = quality === 'clean' ? 1.2 : quality === 'sketchy' ? 0.6 : 1;
  return { pts: Math.round(pts * catMult * q), name: partsName(parts), repeat, fresh, catMult };
}
