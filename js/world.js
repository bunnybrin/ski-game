// Endless procedurally generated slope, split into square cells.
// Each cell is generated deterministically from (seed, cx, cy) and the zone
// it belongs to, so it can be culled when far away and regenerated
// identically later.

import { mulberry32, hash3, clamp } from './util.js';
import {
  CELL, UPM, ZonePlan, PIPE, forestDist, forestHalf, forestOffset, FOREST_P,
  streetOffset, STREET_HALF, VILLAGE_P, lakeTop, lakeBottom, pipeFence, liftX
} from './zones.js';

export { CELL, UPM };

export const KICKERS = {
  s: { w: 60, l: 34, pow: 0.86 },
  m: { w: 74, l: 42, pow: 1 },
  l: { w: 94, l: 58, pow: 1.2 }
};

export class World {
  constructor(seed) {
    this.seed = seed >>> 0;
    this.cells = new Map();
    this.taken = new Set(); // ids of collected items (so regenerated cells don't respawn them)
    this.plan = new ZonePlan(this.seed);
    this.anchorFn = () => 0;
  }

  /** Lateral anchor of a zone (park lanes, halfpipe axis, lift line), fixed on first use. */
  anchor(z) {
    if (z.ax == null) z.ax = Math.round(this.anchorFn());
    return z.ax;
  }

  zoneAt(y) { return this.plan.atY(y); }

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
    const c = { cx, cy, x0, y0, x1: x0 + CELL, y1: y0 + CELL, objs: [], ground: [], deco: [], cracks: null, zone: null };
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
    const G = {
      c, rnd, R, id, x0, y0, metres, diff, reserved, safe, free, world: this,
      ok: null,
      spot(rad, tries = 12) {
        for (let i = 0; i < tries; i++) {
          const x = R(x0 + 8, x0 + CELL - 8), y = R(y0 + 8, y0 + CELL - 8);
          if (safe(x, y) && free(x, y, rad) && (!G.ok || G.ok(x, y, rad))) return [x, y];
        }
        return null;
      },
      tree(x, y, s) {
        c.objs.push({ id: id(), type: 'tree', x, y, s, r: 7.5 * s, h: 76 * s, v: Math.floor(rnd() * 3), hard: true });
      },
      inCell(x, y) { return x >= x0 && x < x0 + CELL && y >= y0 && y < y0 + CELL; }
    };

    if (cy < 0) {
      // Uphill scenery above the start line.
      const cnt = 6 + Math.floor(rnd() * 4);
      for (let i = 0; i < cnt; i++) {
        const p = G.spot(14);
        if (p) G.tree(p[0], p[1], R(0.8, 1.35));
      }
      return c;
    }

    const z = this.plan.at(cy);
    c.zone = z;
    this.anchor(z);
    if (z.lift) this.genLift(G, z);
    switch (z.key) {
      case 'forest': this.genForest(G, z); break;
      case 'park': this.genPark(G, z); break;
      case 'pipe': this.genPipe(G, z); break;
      case 'lake': this.genLake(G, z); break;
      case 'village': this.genVillage(G, z); break;
      default: this.genOpen(G, z, 1);
    }

    // Objects smashed during Єгер-режим stay gone when the cell is regenerated.
    if (this.taken.size) c.objs = c.objs.filter((o) => !this.taken.has(o.id));
    return c;
  }

  // ------------------------------------------------------------ open slope
  /** The original mixed slope. `k` scales the amount of features (0..1). */
  genOpen(G, z, k = 1) {
    const { c, rnd, R, id, x0, y0, metres, diff, reserved, safe, free } = G;
    // Slalom: three alternating flag gates.
    if (k >= 1 && metres > 120 && rnd() < 0.12 + 0.04 * diff) {
      const gx = R(x0 + 150, x0 + CELL - 150);
      const side = rnd() < 0.5 ? -1 : 1;
      if (safe(gx, y0 + 80) && free(gx, y0 + 260, 120) && (!G.ok || G.ok(gx, y0 + 260, 180))) {
        const seq = id();
        for (let i = 0; i < 3; i++) {
          const ox = gx + side * (i % 2 ? 1 : -1) * 55;
          c.objs.push({ id: id(), type: 'gate', x: ox, y: y0 + 90 + i * 165, hw: 54 - diff * 10, col: i % 2, seq, passed: false, missed: false, r: 0 });
        }
        reserved.push([gx - 180, y0 + 20, gx + 180, y0 + CELL - 20]);
      }
    }

    // Rail / box for grinding with a clear run-in above and run-out below.
    if (k >= 1 && metres > 80 && rnd() < 0.16 + 0.1 * diff) {
      const box = rnd() < 0.4;
      const len = Math.round(R(170, 300));
      for (let t = 0; t < 6; t++) {
        const x = R(x0 + 60, x0 + CELL - 60), y = R(y0 + 70, y0 + CELL - len - 90);
        let ok = true;
        for (let d = -60; ok && d <= len + 90; d += 30) ok = safe(x, y + d) && free(x, y + d, 34) && (!G.ok || G.ok(x, y + d, 34));
        if (ok) {
          c.objs.push({ id: id(), type: 'rail', box, x, y, len, hw: box ? 10 : 4.5, h: box ? 9 : 11, r: 20 });
          reserved.push([x - 46, y - 110, x + 46, y + len + 130]);
          break;
        }
      }
    }

    // Kicker (jump ramp) with a clear landing zone below it.
    if (metres > 40 && rnd() < 0.32 * k) {
      const p = G.spot(46);
      if (p) {
        c.objs.push({ id: id(), type: 'kicker', x: p[0], y: p[1], ...KICKERS.m, r: 44 });
        reserved.push([p[0] - 95, p[1] - 80, p[0] + 95, p[1] + 560]);
      }
    }

    this.genPickups(G, 1);

    // Ground layer: ice patches (flat, obstacles may sit on them).
    if (metres > 300 && rnd() < (0.12 + 0.3 * diff) * k) {
      const x = R(x0, x0 + CELL), y = R(y0, y0 + CELL), s = R(0.8, 1.4);
      if (safe(x, y) && (!G.ok || G.ok(x, y, 80))) c.ground.push({ id: id(), type: 'ice', x, y, rx: 82 * s, ry: 30 * s, rot: R(-0.35, 0.35) });
    }

    // Snow drifts (slow you down).
    let drifts = rnd() < (0.4 + 0.2 * diff) * k ? 1 : 0;
    if (rnd() < diff * 0.4 * k) drifts++;
    for (let i = 0; i < drifts; i++) {
      const s = R(0.8, 1.3);
      const p = G.spot(44 * s);
      if (p) c.objs.push({ id: id(), type: 'drift', x: p[0], y: p[1], rx: 44 * s, ry: 14 * s, r: 44 * s, h: 10, s });
    }

    // Pines: some clumps, some loners.
    if (rnd() < (0.35 + 0.2 * diff) * k) {
      const p = G.spot(30);
      if (p) {
        const cnt = 3 + Math.floor(rnd() * (3 + diff * 3));
        for (let i = 0; i < cnt; i++) {
          const x = p[0] + R(-95, 95), y = p[1] + R(-80, 80), s = R(0.75, 1.4);
          if (safe(x, y) && free(x, y, 6 * s) && (!G.ok || G.ok(x, y, 10))) G.tree(x, y, s);
        }
      }
    }
    const trees = Math.round((R(2.2, 4.2) + diff * 5.5) * k);
    for (let i = 0; i < trees; i++) {
      const s = R(0.7, 1.4);
      const p = G.spot(12 * s);
      if (p) G.tree(p[0], p[1], s);
    }
    this.genRocks(G, k);
  }

  genRocks(G, k = 1, stumpBias = 0) {
    const { c, rnd, R, id, diff } = G;
    const rocks = Math.floor((R(0, 1.6) + diff * 2.2) * k);
    for (let i = 0; i < rocks; i++) {
      const s = R(0.7, 1.3);
      const p = G.spot(14 * s);
      if (p) c.objs.push({ id: id(), type: 'rock', x: p[0], y: p[1], s, r: 12 * s, h: 18 * s, v: Math.floor(rnd() * 3), hard: true });
    }
    if (rnd() < (0.35 + 0.25 * diff) * k + stumpBias) {
      const p = G.spot(12);
      if (p) c.objs.push({ id: id(), type: 'stump', x: p[0], y: p[1], s: R(0.85, 1.15), r: 8.5, h: 14, hard: true });
    }
  }

  /** A bottle of Єгер (power-up) and snowflake lines. */
  genPickups(G, k = 1) {
    const { c, rnd, R, id, diff, safe, free } = G;
    if (rnd() < (0.16 + 0.04 * diff) * k) {
      const p = G.spot(18);
      const oid = id();
      if (p && !this.taken.has(oid)) c.objs.push({ id: oid, type: 'item', kind: 'jager', x: p[0], y: p[1], r: 12 });
    }
    if (rnd() < 0.38 * k) {
      const p = G.spot(18);
      if (p) {
        let [x, y] = p;
        const dx = R(-34, 34);
        const cnt = 4 + Math.floor(rnd() * 2);
        for (let i = 0; i < cnt; i++) {
          const oid = id();
          if (safe(x, y) && free(x, y, 6) && (!G.ok || G.ok(x, y, 6)) && !this.taken.has(oid)) {
            c.objs.push({ id: oid, type: 'item', kind: 'flake', x, y, r: 10 });
          }
          x += dx; y += 48;
        }
      }
    }
  }

  // ------------------------------------------------------------ chairlift
  genLift(G, z) {
    const L = z.lift;
    for (let i = 0; ; i++) {
      const y = L.y0 + i * L.step;
      if (y > L.y1) break;
      const x = liftX(z, y);
      if (!G.inCell(x, y)) continue;
      G.c.objs.push({ id: G.id(), type: 'pylon', x, y, r: 8, h: 150, hard: true });
      G.reserved.push([x - 46, y - 60, x + 46, y + 60]);
    }
  }

  // ------------------------------------------------------------ forest
  genForest(G, z) {
    const { c, rnd, R, id, x0, y0, diff } = G;
    const ramp = (y) => clamp((y - z.y0) / 760, 0.15, 1) * clamp((z.y1 - y + 120) / 420, 0.25, 1);
    // Clear corridors: decorate them first (flakes along the line, stumps near the edges).
    const corridorX = (x, y) => {
      const off = forestOffset(z, y);
      return Math.round((x - off) / FOREST_P) * FOREST_P + off;
    };
    for (let k = 0; k < 4; k++) {
      const y = R(y0 + 30, y0 + CELL - 30);
      const xc = corridorX(R(x0, x0 + CELL), y);
      if (xc < x0 || xc >= x0 + CELL) continue;
      const hw = forestHalf(z, y);
      const t = rnd();
      if (t < 0.32) {
        const s = R(0.85, 1.15);
        const side = rnd() < 0.5 ? -1 : 1;
        c.objs.push({ id: id(), type: 'stump', x: xc + side * hw * R(0.45, 0.65), y, s, r: 8.5, h: 14, hard: true });
      } else if (t < 0.5) {
        let yy = y;
        for (let i = 0; i < 5; i++) {
          const oid = id();
          const xx = corridorX(xc, yy);
          if (!this.taken.has(oid) && G.free(xx, yy, 6)) c.objs.push({ id: oid, type: 'item', kind: 'flake', x: xx, y: yy, r: 10 });
          yy += 46;
        }
      } else if (t < 0.6) {
        const oid = id();
        if (!this.taken.has(oid)) c.objs.push({ id: oid, type: 'item', kind: 'jager', x: xc, y, r: 12 });
      } else if (t < 0.72 + diff * 0.15) {
        const s = R(0.7, 1.05);
        c.objs.push({ id: id(), type: 'rock', x: xc + R(-0.6, 0.6) * hw, y, s, r: 12 * s, h: 18 * s, v: Math.floor(rnd() * 3), hard: true });
      } else if (t < 0.86) {
        const s = R(0.8, 1.1);
        c.objs.push({ id: id(), type: 'drift', x: xc + R(-0.3, 0.3) * hw, y, rx: 44 * s, ry: 14 * s, r: 44 * s, h: 10, s });
      }
    }
    // Dense pines everywhere else.
    const step = 44;
    for (let gy = y0 + step / 2; gy < y0 + CELL; gy += step) {
      for (let gx = x0 + step / 2; gx < x0 + CELL; gx += step) {
        const x = gx + R(-15, 15), y = gy + R(-15, 15);
        const s = R(0.75, 1.35);
        const p = rnd();
        if (forestDist(z, x, y) < forestHalf(z, y) + 10 * s) continue;
        if (p > (0.72 + 0.1 * diff) * ramp(y)) continue;
        G.tree(x, y, s);
      }
    }
  }

  // ------------------------------------------------------------ snowpark
  genPark(G, z) {
    const { c, rnd, R, id, x0, y0 } = G;
    const ax = z.ax;
    const LANES = [-175, 0, 175], PHASE = [0, 230, 120], STEP = 440;
    for (let L = 0; L < 3; L++) {
      const lx = ax + LANES[L];
      if (lx < x0 || lx >= x0 + CELL) continue;
      for (let k = 0; ; k++) {
        const y = z.y0 + 340 + PHASE[L] + k * STEP;
        if (y >= z.y1 - 300) break;
        if (y < y0 || y >= y0 + CELL) continue;
        const h = hash3(z.seed, L, k), t = h % 100;
        if (t < 26) {
          const kk = ['s', 'm', 'm'][(h >>> 8) % 3];
          c.objs.push({ id: id(), type: 'kicker', x: lx, y, ...KICKERS[kk], r: 44, size: kk });
        } else if (t < 42) {
          c.objs.push({ id: id(), type: 'kicker', x: lx, y, ...KICKERS.l, r: 52, size: 'l' });
        } else if (t < 64) {
          const len = 200 + ((h >>> 10) % 110);
          c.objs.push({ id: id(), type: 'rail', box: false, x: lx, y, len, hw: 4.5, h: 11, r: 20 });
        } else if (t < 82) {
          const len = 180 + ((h >>> 10) % 120);
          c.objs.push({ id: id(), type: 'rail', box: true, x: lx, y, len, hw: 10, h: 9, r: 20 });
        } else {
          for (let i = 0; i < 4; i++) {
            const oid = id();
            if (!this.taken.has(oid)) c.objs.push({ id: oid, type: 'item', kind: i === 1 && t > 95 ? 'jager' : 'flake', x: lx, y: y + i * 48, r: 10 });
          }
        }
      }
    }
    // Flag lines along both sides of the park.
    for (const side of [-1, 1]) {
      const fx = ax + side * 335;
      if (fx < x0 || fx >= x0 + CELL) continue;
      for (let y = z.y0 + 160; y < z.y1 - 200; y += 128) {
        if (y >= y0 && y < y0 + CELL) c.objs.push({ id: id(), type: 'flags', x: fx, y, len: 128, side, v: Math.floor(y / 128) & 3, r: 6 });
      }
    }
    // Sparse scenery outside the park.
    G.ok = (x, y) => Math.abs(x - ax) > 380;
    const trees = 1 + Math.floor(rnd() * 3);
    for (let i = 0; i < trees; i++) {
      const p = G.spot(14);
      if (p) G.tree(p[0], p[1], R(0.8, 1.35));
    }
    this.genRocks(G, 0.5);
    G.ok = null;
  }

  // ------------------------------------------------------------ halfpipe
  genPipe(G, z) {
    const { c, R, id, rnd } = G;
    const ax = z.ax, p = z.pipe;
    G.ok = (x, y, rad = 0) => {
      const f = pipeFence(z, y);
      if (f != null && Math.abs(x - ax) < f + 70 + rad) return false;
      if (y > p.y1 - 60 && Math.abs(x - ax) < 280 + rad) return false;
      if (y < p.fy0 + 60 && y > z.y0 - 20 && Math.abs(x - ax) < PIPE.MOUTH + 80) return false;
      return true;
    };
    const trees = 3 + Math.floor(rnd() * 4);
    for (let i = 0; i < trees; i++) {
      const pt = G.spot(14);
      if (pt) G.tree(pt[0], pt[1], R(0.8, 1.4));
    }
    this.genRocks(G, 0.5);
    G.ok = null;
    // Flakes down the funnel's axis, and sometimes a bottle.
    for (let i = 0; i < 6; i++) {
      const y = p.fy0 + 180 + i * 50;
      if (!G.inCell(ax, y)) continue;
      const oid = id();
      if (!this.taken.has(oid)) c.objs.push({ id: oid, type: 'item', kind: i === 5 && (z.seed & 1) ? 'jager' : 'flake', x: ax, y, r: 10 });
    }
  }

  // ------------------------------------------------------------ frozen lake
  genLake(G, z) {
    const { c, rnd, R, id, x0, y0, diff } = G;
    const onIce = (x, y, m = 0) => y > lakeTop(z, x) + m && y < lakeBottom(z, x) - m;
    const onIsland = (x, y, m = 0) => {
      for (const g of c.ground) {
        if (g.type !== 'island') continue;
        const dx = (x - g.x) / (g.rx + m), dy = (y - g.y) / (g.ry + m);
        if (dx * dx + dy * dy < 1) return true;
      }
      return false;
    };
    // Snow islands (normal grip).
    for (let i = 0; i < 2; i++) {
      if (rnd() > 0.6) continue;
      const x = R(x0 + 60, x0 + CELL - 60), y = R(y0 + 60, y0 + CELL - 60);
      if (!onIce(x, y, 110)) continue;
      const g = { id: id(), type: 'island', x, y, rx: R(60, 125), ry: R(30, 52), rot: R(-0.25, 0.25) };
      c.ground.push(g);
      if (rnd() < 0.55) G.tree(x + R(-0.4, 0.4) * g.rx, y + R(-0.2, 0.2) * g.ry, R(0.8, 1.2));
    }
    // Cracks in the ice.
    c.cracks = [];
    for (let i = 0; i < 6; i++) {
      let x = R(x0, x0 + CELL), y = R(y0, y0 + CELL);
      if (!onIce(x, y, 30)) continue;
      const pts = [x, y];
      let a = R(0, Math.PI * 2);
      const cnt = 3 + Math.floor(rnd() * 4);
      for (let k = 0; k < cnt; k++) {
        a += R(-0.9, 0.9);
        x += Math.cos(a) * R(18, 46);
        y += Math.sin(a) * R(12, 30);
        pts.push(x, y);
      }
      c.cracks.push(pts);
    }
    // Shore scenery (snow parts of the zone).
    G.ok = (x, y, rad = 0) => !onIce(x, y, -rad - 30);
    const trees = 1 + Math.floor(rnd() * 3);
    for (let i = 0; i < trees; i++) {
      const p = G.spot(14);
      if (p) G.tree(p[0], p[1], R(0.8, 1.3));
    }
    // On the ice: fishing holes, tents and anglers.
    G.ok = (x, y, rad = 0) => onIce(x, y, rad + 20) && !onIsland(x, y, rad + 14);
    const holes = 1 + Math.floor(rnd() * (2 + diff * 2));
    for (let i = 0; i < holes; i++) {
      const p = G.spot(30);
      if (!p) continue;
      c.objs.push({ id: id(), type: 'hole', x: p[0], y: p[1], r: 13, h: 2 });
      if (rnd() < 0.45) {
        const side = rnd() < 0.5 ? -1 : 1;
        c.objs.push({ id: id(), type: 'fisher', x: p[0] + side * 24, y: p[1] - 4, r: 8, h: 26, hard: true, dir: -side, v: Math.floor(rnd() * 3) });
      }
    }
    const tents = Math.floor(R(0.4, 1.8 + diff));
    for (let i = 0; i < tents; i++) {
      const p = G.spot(34);
      if (p) c.objs.push({ id: id(), type: 'tent', x: p[0], y: p[1], r: 17, h: 34, hard: true, v: Math.floor(rnd() * 3) });
    }
    // Kicker on the ice now and then (landing stays slippery!).
    if (rnd() < 0.18) {
      const p = G.spot(46);
      if (p) {
        c.objs.push({ id: id(), type: 'kicker', x: p[0], y: p[1], ...KICKERS.m, r: 44 });
        G.reserved.push([p[0] - 95, p[1] - 80, p[0] + 95, p[1] + 520]);
      }
    }
    G.ok = (x, y) => onIce(x, y, 20) || !onIce(x, y, -20);
    this.genPickups(G, 0.9);
    G.ok = null;
  }

  // ------------------------------------------------------------ village
  genVillage(G, z) {
    const { c, rnd, R, id, x0, y0, diff } = G;
    const so = streetOffset(z);
    const SLOT = 250;
    const slotType = (i, k) => {
      if (k < 0) return 'none';
      const y = z.y0 + 260 + k * SLOT;
      if (y > z.y1 - 220) return 'none';
      const h = hash3(z.seed, i, k) % 100;
      if (h < 56) {
        // A roof you can jump off needs a clear landing below it.
        const ramp = hash3(z.seed, i, k + 7777) % 100 < 36;
        return ramp ? 'ramp' : 'hut';
      }
      if (h < 76) return 'yard';
      if (h < 90) return 'trees';
      return 'none';
    };
    const i0 = Math.floor((x0 - so) / VILLAGE_P) - 1, i1 = Math.floor((x0 + CELL - so) / VILLAGE_P) + 1;
    for (let i = i0; i <= i1; i++) {
      const bl = so + i * VILLAGE_P + STREET_HALF, br = so + (i + 1) * VILLAGE_P - STREET_HALF;
      const bx = (bl + br) / 2, half = (br - bl) / 2;
      for (let k = 0; ; k++) {
        const by = z.y0 + 260 + k * SLOT + ((i & 1) ? SLOT / 2 : 0);
        if (by > z.y1 - 220) break;
        if (!G.inCell(bx, by)) continue;
        let t = slotType(i, k);
        if (slotType(i, k - 1) === 'ramp' && (t === 'hut' || t === 'ramp')) t = 'yard';
        const h = hash3(z.seed, i, k);
        if (t === 'hut' || t === 'ramp') {
          const hw = 34 + (h % 14), hd = 26 + ((h >>> 4) % 6);
          const x = bx + (((h >>> 8) % 100) / 100 - 0.5) * 2 * Math.max(0, half - hw - 8);
          c.objs.push({
            id: id(), type: 'hut', x, y: by, hw, hd, h: 46, eave: 24, ramp: t === 'ramp', r: hw, hard: true,
            v: (h >>> 12) % 3, chim: ((h >>> 14) % 2 ? 1 : -1) * 0.5, smoke: (h % 997) / 100
          });
          if ((h >>> 16) % 2) {
            const side = (h >>> 17) % 2 ? 1 : -1;
            const wx = x + side * (hw + 16);
            if (Math.abs(wx - bx) + 14 < half) c.objs.push({ id: id(), type: 'woodpile', x: wx, y: by + hd - 6, hw: 13, hd: 7, h: 14, r: 12, hard: true });
          }
          // Yard fence below the house, with a gap in the middle.
          if ((h >>> 18) % 3 === 0) {
            const fy = by + hd + 52;
            const seg = (half - 36) / 2;
            if (seg > 18) {
              c.objs.push({ id: id(), type: 'fence', x: bl + seg, y: fy, hw: seg, hd: 3, h: 13, r: 8, hard: true });
              c.objs.push({ id: id(), type: 'fence', x: br - seg, y: fy, hw: seg, hd: 3, h: 13, r: 8, hard: true });
            }
          }
        } else if (t === 'yard') {
          const sx = bx + R(-0.4, 0.4) * half;
          c.objs.push({ id: id(), type: 'snowman', x: sx, y: by, r: 10, h: 30, s: R(0.9, 1.15), v: Math.floor(rnd() * 3) });
          if (rnd() < 0.6) c.objs.push({ id: id(), type: 'woodpile', x: bx + (sx < bx ? 1 : -1) * half * 0.5, y: by + 20, hw: 13, hd: 7, h: 14, r: 12, hard: true });
        } else if (t === 'trees') {
          for (let q = 0; q < 3; q++) {
            const x = bx + R(-0.7, 0.7) * half, y = by + R(-60, 60);
            if (G.free(x, y, 8)) G.tree(x, y, R(0.8, 1.3));
          }
        }
      }
    }
    // Snowmen and pickups in the streets.
    for (let j = Math.floor((x0 - so) / VILLAGE_P); j <= Math.floor((x0 + CELL - so) / VILLAGE_P) + 1; j++) {
      const sx = so + j * VILLAGE_P;
      if (sx < x0 || sx >= x0 + CELL) continue;
      for (let q = 0; q < 2; q++) {
        const y = R(y0 + 20, y0 + CELL - 20);
        if (y < z.y0 + 200 || y > z.y1 - 120) continue;
        const r = rnd();
        if (r < 0.42) c.objs.push({ id: id(), type: 'snowman', x: sx + R(-26, 26), y, r: 10, h: 30, s: R(0.9, 1.15), v: Math.floor(rnd() * 3) });
        else if (r < 0.62) {
          for (let i = 0; i < 4; i++) {
            const oid = id();
            if (!this.taken.has(oid)) c.objs.push({ id: oid, type: 'item', kind: 'flake', x: sx, y: y + i * 46, r: 10 });
          }
        } else if (r < 0.62 + 0.1 + diff * 0.05) {
          const oid = id();
          if (!this.taken.has(oid)) c.objs.push({ id: oid, type: 'item', kind: 'jager', x: sx, y, r: 12 });
        }
      }
    }
    // Entry and exit of the village: open snow.
    if (y0 < z.y0 + 200 || y0 + CELL > z.y1 - 200) {
      G.ok = (x, y) => y < z.y0 + 220 || y > z.y1 - 200;
      this.genOpen(G, z, 0.4);
      G.ok = null;
    }
  }
}
