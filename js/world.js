// Endless procedurally generated slope, split into square cells.
// Each cell is generated deterministically from (seed, cx, cy) so it can be
// culled when far away and regenerated identically later.

import { mulberry32, hash3, clamp } from './util.js';

export const CELL = 512;
/** World units per metre. */
export const UPM = 10;

export class World {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.cells = new Map();
    this.taken = new Set(); // ids of collected items (so regenerated cells don't respawn them)
  }

  cell(cx, cy) {
    const k = cx + ',' + cy;
    let c = this.cells.get(k);
    if (!c) {
      c = this.generate(cx, cy);
      this.cells.set(k, c);
    }
    return c;
  }

  /** Make sure every cell overlapping the rectangle exists. */
  ensure(x0, y0, x1, y1) {
    const cx0 = Math.floor(x0 / CELL), cx1 = Math.floor(x1 / CELL);
    const cy0 = Math.floor(y0 / CELL), cy1 = Math.floor(y1 / CELL);
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) this.cell(cx, cy);
    }
  }

  /** Drop cells that don't overlap the rectangle. */
  cull(x0, y0, x1, y1) {
    for (const [k, c] of this.cells) {
      if (c.x1 < x0 || c.x0 > x1 || c.y1 < y0 || c.y0 > y1) this.cells.delete(k);
    }
  }

  /** Call fn(cell) for each existing/generated cell overlapping the rectangle. */
  each(x0, y0, x1, y1, fn) {
    const cx0 = Math.floor(x0 / CELL), cx1 = Math.floor(x1 / CELL);
    const cy0 = Math.floor(y0 / CELL), cy1 = Math.floor(y1 / CELL);
    for (let cy = cy0; cy <= cy1; cy++) {
      for (let cx = cx0; cx <= cx1; cx++) fn(this.cell(cx, cy));
    }
  }

  generate(cx, cy) {
    const rnd = mulberry32(hash3(this.seed, cx, cy));
    const R = (a, b) => a + (b - a) * rnd();
    const x0 = cx * CELL, y0 = cy * CELL;
    const c = { cx, cy, x0, y0, x1: x0 + CELL, y1: y0 + CELL, objs: [], ground: [], deco: [] };
    const metres = y0 / UPM;
    const diff = clamp(metres / 4000, 0, 1);
    const reserved = [];
    let n = 0;
    const id = () => cx + ':' + cy + ':' + n++;

    // Decorative snow texture (wind ripples and sparkles); purely visual.
    for (let i = 0; i < 18; i++) {
      c.deco.push({ x: R(x0, x0 + CELL), y: R(y0, y0 + CELL), w: R(10, 30), k: rnd() < 0.7 ? 0 : 1 });
    }

    // Keep the start area clear.
    const safe = (x, y) => !(y > -260 && y < 650 && Math.abs(x) < 230);
    const free = (x, y, rad) => {
      for (const r of reserved) {
        if (x > r[0] - rad && x < r[2] + rad && y > r[1] - rad && y < r[3] + rad) return false;
      }
      for (const o of c.objs) {
        const orad = o.rx || o.r || 20;
        const dx = o.x - x, dy = o.y - y, md = orad + rad + 16;
        if (dx * dx + dy * dy < md * md) return false;
      }
      return true;
    };
    const spot = (rad, tries = 12) => {
      for (let i = 0; i < tries; i++) {
        const x = R(x0 + 8, x0 + CELL - 8), y = R(y0 + 8, y0 + CELL - 8);
        if (safe(x, y) && free(x, y, rad)) return [x, y];
      }
      return null;
    };
    const tree = (x, y, s) => {
      c.objs.push({ id: id(), type: 'tree', x, y, s, r: 7.5 * s, h: 76 * s, v: Math.floor(rnd() * 3), hard: true });
    };

    if (cy < 0) {
      // Uphill scenery above the start line.
      const cnt = 6 + Math.floor(rnd() * 4);
      for (let i = 0; i < cnt; i++) {
        const p = spot(14);
        if (p) tree(p[0], p[1], R(0.8, 1.35));
      }
      return c;
    }

    // --- Special features first so obstacles avoid them ---
    // Slalom: three alternating flag gates.
    if (metres > 120 && rnd() < 0.12 + 0.04 * diff) {
      const gx = R(x0 + 150, x0 + CELL - 150);
      const side = rnd() < 0.5 ? -1 : 1;
      if (safe(gx, y0 + 80)) {
        const seq = id();
        for (let i = 0; i < 3; i++) {
          const ox = gx + side * (i % 2 ? 1 : -1) * 55;
          c.objs.push({ id: id(), type: 'gate', x: ox, y: y0 + 90 + i * 165, hw: 54 - diff * 10, col: i % 2, seq, passed: false, missed: false, r: 0 });
        }
        reserved.push([gx - 180, y0 + 20, gx + 180, y0 + CELL - 20]);
      }
    }

    // Rail / box for grinding: a long narrow feature aligned downhill, with a
    // clear run-in above and run-out below.
    if (metres > 80 && rnd() < 0.16 + 0.1 * diff) {
      const box = rnd() < 0.4;
      const len = Math.round(R(170, 300));
      for (let k = 0; k < 6; k++) {
        const x = R(x0 + 60, x0 + CELL - 60), y = R(y0 + 70, y0 + CELL - len - 90);
        let ok = true;
        for (let d = -60; ok && d <= len + 90; d += 30) ok = safe(x, y + d) && free(x, y + d, 34);
        if (ok) {
          c.objs.push({ id: id(), type: 'rail', box, x, y, len, hw: box ? 10 : 4.5, h: box ? 9 : 11, r: 20 });
          reserved.push([x - 46, y - 110, x + 46, y + len + 130]);
          break;
        }
      }
    }

    // Kicker (jump ramp) with a clear landing zone below it.
    if (metres > 40 && rnd() < 0.32) {
      const p = spot(46);
      if (p) {
        c.objs.push({ id: id(), type: 'kicker', x: p[0], y: p[1], w: 74, l: 42, r: 44 });
        reserved.push([p[0] - 95, p[1] - 80, p[0] + 95, p[1] + 560]);
      }
    }

    // Collectibles: a bottle of Єгер (power-up) and snowflake lines.
    if (rnd() < 0.16 + 0.04 * diff) {
      const p = spot(18);
      const oid = id();
      if (p && !this.taken.has(oid)) c.objs.push({ id: oid, type: 'item', kind: 'jager', x: p[0], y: p[1], r: 12 });
    }
    if (rnd() < 0.38) {
      const p = spot(18);
      if (p) {
        let [x, y] = p;
        const dx = R(-34, 34);
        const cnt = 4 + Math.floor(rnd() * 2);
        for (let i = 0; i < cnt; i++) {
          const oid = id();
          if (safe(x, y) && free(x, y, 6) && !this.taken.has(oid)) {
            c.objs.push({ id: oid, type: 'item', kind: 'flake', x, y, r: 10 });
          }
          x += dx; y += 48;
        }
      }
    }

    // Ground layer: ice patches (flat, obstacles may sit on them).
    if (metres > 300 && rnd() < 0.12 + 0.3 * diff) {
      const x = R(x0, x0 + CELL), y = R(y0, y0 + CELL), s = R(0.8, 1.4);
      if (safe(x, y)) c.ground.push({ id: id(), type: 'ice', x, y, rx: 82 * s, ry: 30 * s, rot: R(-0.35, 0.35) });
    }

    // Snow drifts (slow you down).
    let drifts = rnd() < 0.4 + 0.2 * diff ? 1 : 0;
    if (rnd() < diff * 0.4) drifts++;
    for (let i = 0; i < drifts; i++) {
      const s = R(0.8, 1.3);
      const p = spot(44 * s);
      if (p) c.objs.push({ id: id(), type: 'drift', x: p[0], y: p[1], rx: 44 * s, ry: 14 * s, r: 44 * s, h: 10, s });
    }

    // Pines: some clumps, some loners.
    if (rnd() < 0.35 + 0.2 * diff) {
      const p = spot(30);
      if (p) {
        const k = 3 + Math.floor(rnd() * (3 + diff * 3));
        for (let i = 0; i < k; i++) {
          const x = p[0] + R(-95, 95), y = p[1] + R(-80, 80), s = R(0.75, 1.4);
          if (safe(x, y) && free(x, y, 6 * s)) tree(x, y, s);
        }
      }
    }
    const trees = Math.round(R(2.2, 4.2) + diff * 5.5);
    for (let i = 0; i < trees; i++) {
      const s = R(0.7, 1.4);
      const p = spot(12 * s);
      if (p) tree(p[0], p[1], s);
    }

    // Rocks and stumps (low: can be jumped).
    const rocks = Math.floor(R(0, 1.6) + diff * 2.2);
    for (let i = 0; i < rocks; i++) {
      const s = R(0.7, 1.3);
      const p = spot(14 * s);
      if (p) c.objs.push({ id: id(), type: 'rock', x: p[0], y: p[1], s, r: 12 * s, h: 18 * s, v: Math.floor(rnd() * 3), hard: true });
    }
    if (rnd() < 0.35 + 0.25 * diff) {
      const p = spot(12);
      if (p) c.objs.push({ id: id(), type: 'stump', x: p[0], y: p[1], s: R(0.85, 1.15), r: 8.5, h: 14, hard: true });
    }

    // Objects smashed during Єгер-режим stay gone when the cell is regenerated.
    if (this.taken.size) c.objs = c.objs.filter((o) => !this.taken.has(o.id));
    return c;
  }
}
