// Slope zones (biomes): seeded zone order, names, palettes and shared geometry
// (forest corridors, halfpipe, lake shore, chairlift lines).

import { mulberry32, hash3, clamp } from './util.js';

export const CELL = 512;
/** World units per metre. */
export const UPM = 10;

export const ZONES = {
  open:    { key: 'open', name: 'Відкритий схил', sub: 'Простір для швидкості', snow: [237, 243, 250], rows: [6, 8] },
  forest:  { key: 'forest', name: 'Ліс', sub: 'Тримайся просік між соснами', snow: [224, 235, 236], rows: [6, 8] },
  park:    { key: 'park', name: 'Сноупарк', sub: 'Трампліни, рейки й бокси — твори!', snow: [243, 246, 253], rows: [7, 8] },
  pipe:    { key: 'pipe', name: 'Хафпайп', sub: '◀ ▶ — розгойдуйся від стінки до стінки', snow: [236, 242, 250], rows: [9, 9] },
  lake:    { key: 'lake', name: 'Крижане озеро', sub: 'Слизько! Гальма майже не тримають', snow: [229, 238, 247], rows: [5, 7] },
  village: { key: 'village', name: 'Село', sub: 'Сніговиків можна збивати', snow: [241, 240, 243], rows: [6, 8] }
};
const BAG = ['forest', 'park', 'pipe', 'lake', 'village', 'open'];

// ---- halfpipe geometry (lateral offsets from the pipe axis, world units) ----
export const PIPE = {
  F: 62,        // half width of the flat bottom
  RW: 92,       // width of each curved wall
  LIP: 154,     // coping (lip) offset = F + RW
  FENCE: 192,   // side fences, outside the deck
  MOUTH: 660,   // funnel half width at its top
  RAMP: 280,    // length over which the walls grow / shrink at the ends
  FUNNEL_TOP: 70,
  FUNNEL_LEN: 720,
  EXIT: 430
};

/** Seeded, endless list of zones. Zone boundaries are aligned to cell rows. */
export class ZonePlan {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.rnd = mulberry32(hash3(this.seed, 77, 13));
    this.list = [];
    this.bag = [];
    this.last = 0;
    this.push('open', 8);
  }

  push(key, rows) {
    const prev = this.list[this.list.length - 1];
    const r0 = prev ? prev.r1 : 0;
    const idx = this.list.length;
    const z = {
      key, def: ZONES[key], idx, r0, r1: r0 + rows, y0: r0 * CELL, y1: (r0 + rows) * CELL,
      ax: null, seed: hash3(this.seed, idx, 991), lift: null, pipe: null
    };
    const rnd = this.rnd;
    if ((key === 'open' || key === 'park') && idx > 0 && rnd() < 0.7) {
      const side = rnd() < 0.5 ? -1 : 1;
      const park = key === 'park';
      z.lift = {
        off: side * (park ? 410 + rnd() * 50 : 120 + rnd() * 130), k: (rnd() - 0.5) * (park ? 0.05 : 0.3), step: 420,
        y0: z.y0 + CELL * 0.9, y1: z.y1 - CELL * 0.4
      };
    }
    if (key === 'pipe') {
      z.pipe = {
        fy0: z.y0 + PIPE.FUNNEL_TOP,
        y0: z.y0 + PIPE.FUNNEL_TOP + PIPE.FUNNEL_LEN,
        y1: z.y1 - PIPE.EXIT
      };
    }
    this.list.push(z);
    return z;
  }

  nextKey() {
    const rnd = this.rnd;
    if (!this.bag.length) {
      this.bag = BAG.slice();
      for (let i = this.bag.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [this.bag[i], this.bag[j]] = [this.bag[j], this.bag[i]];
      }
    }
    let k = this.bag.pop();
    const prev = this.list[this.list.length - 1].key;
    if (k === prev && this.bag.length) {
      const j = Math.floor(rnd() * this.bag.length);
      [k, this.bag[j]] = [this.bag[j], k];
    }
    return k;
  }

  /** Zone containing cell row `row` (null above the start line). */
  at(row) {
    if (row < 0) return null;
    while (this.list[this.list.length - 1].r1 <= row) {
      const k = this.nextKey();
      const [a, b] = ZONES[k].rows;
      this.push(k, a + Math.floor(this.rnd() * (b - a + 1)));
    }
    let i = clamp(this.last, 0, this.list.length - 1);
    while (i > 0 && this.list[i].r0 > row) i--;
    while (this.list[i].r1 <= row) i++;
    this.last = i;
    return this.list[i];
  }

  atY(y) { return this.at(Math.floor(y / CELL)); }

  /** First zone of `key` starting at or after row `row`. */
  find(key, row) {
    let z = this.at(Math.max(0, row));
    for (let n = 0; n < 200; n++) {
      if (z.key === key && z.r0 >= row) return z;
      z = this.at(z.r1);
    }
    return null;
  }

  /** Zones overlapping [y0, y1]. */
  range(y0, y1, out = []) {
    out.length = 0;
    let z = this.atY(Math.max(0, y0));
    while (z && z.y0 <= y1) {
      out.push(z);
      z = this.at(z.r1);
    }
    return out;
  }
}

// ---- forest: parallel winding corridors (one every FOREST_P units across) ----
export const FOREST_P = 520;
export function forestOffset(z, y) {
  const a = (z.seed & 1023) / 163, b = ((z.seed >>> 10) & 1023) / 163;
  return 150 * Math.sin(y / 720 + a) + 70 * Math.sin(y / 330 + b);
}
export function forestHalf(z, y) {
  return 78 + 22 * Math.sin(y / 610 + (z.seed >>> 20) / 50);
}
/** Lateral distance from (x, y) to the nearest corridor centreline. */
export function forestDist(z, x, y) {
  const d = (((x - forestOffset(z, y)) % FOREST_P) + FOREST_P) % FOREST_P;
  return Math.min(d, FOREST_P - d);
}

// ---- village: straight streets every VILLAGE_P units across ----
export const VILLAGE_P = 340;
export const STREET_HALF = 62;
export function streetOffset(z) { return (z.seed % VILLAGE_P); }
export function streetDist(z, x) {
  const d = (((x - streetOffset(z)) % VILLAGE_P) + VILLAGE_P) % VILLAGE_P;
  return Math.min(d, VILLAGE_P - d);
}

// ---- frozen lake: wavy shorelines ----
export function lakeTop(z, x) {
  const p = (z.seed & 255) / 40;
  return z.y0 + 170 + 34 * Math.sin(x / 140 + p) + 16 * Math.sin(x / 47 + p * 2);
}
export function lakeBottom(z, x) {
  const p = ((z.seed >>> 8) & 255) / 40;
  return z.y1 - 170 + 34 * Math.sin(x / 160 + p) + 14 * Math.sin(x / 53 + p * 3);
}

// ---- halfpipe helpers ----
/** Funnel / side-fence half width at y (null where there is no fence). */
export function pipeFence(z, y) {
  const p = z.pipe;
  if (y < p.fy0) return null;
  if (y < p.y0) {
    const t = clamp((y - p.fy0) / (p.y0 - p.fy0), 0, 1);
    const s = t * t * (3 - 2 * t);
    return PIPE.MOUTH + (PIPE.FENCE - PIPE.MOUTH) * s;
  }
  if (y <= p.y1) return PIPE.FENCE;
  return null;
}
/** 0..1 wall height factor (drop-in ramp at the top, run-out at the bottom). */
export function pipeWallK(z, y) {
  const p = z.pipe;
  return clamp((y - p.y0) / PIPE.RAMP, 0, 1) * clamp((p.y1 - y) / PIPE.RAMP, 0, 1);
}

// ---- chairlift ----
export function liftX(z, y) {
  const L = z.lift;
  return (z.ax ?? 0) + L.off + L.k * (y - L.y0);
}
