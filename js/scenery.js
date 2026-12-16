// Drawing for zone scenery: zone backgrounds, frozen lake, halfpipe, village,
// chairlift, snowpark bunting, groomers. Flat vector style, light from the left.

import { TAU, clamp } from './util.js';
import {
  ZONES, PIPE, pipeFence, pipeWallK, lakeTop, lakeBottom, liftX,
  forestOffset, FOREST_P, streetOffset, VILLAGE_P
} from './zones.js';

export const SHADOW = 'rgba(56, 86, 140, 0.17)';
const LIFT_H = 118;

export function rr(ctx, x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2);
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

export function ellipse(ctx, x, y, rx, ry, rot = 0) {
  ctx.moveTo(x + rx * Math.cos(rot), y + rx * Math.sin(rot));
  ctx.ellipse(x, y, rx, ry, rot, 0, TAU);
}

const rgb = (c) => `rgb(${c[0]}, ${c[1]}, ${c[2]})`;
const zonesInView = [];

// ====================================================================== ground
/** Snow base colour per zone, blended across zone boundaries. */
export function drawZoneBase(ctx, plan, L, T, W, H) {
  const y0 = T - 80, y1 = T + H + 200;
  const zs = plan.range(Math.max(0, y0), y1, zonesInView);
  ctx.fillStyle = rgb(ZONES.open.snow);
  ctx.fillRect(L - 80, y0, W + 160, y1 - y0);
  for (let i = 0; i < zs.length; i++) {
    const z = zs[i];
    const prev = i === 0 ? plan.atY(z.y0 - 1) : zs[i - 1];
    const a = Math.max(y0, z.y0), b = Math.min(y1, z.y1);
    if (b <= a) continue;
    if (prev && prev !== z && prev.key !== z.key && z.y0 + 360 > a) {
      // Blend in over the first ~36 m of the zone.
      const g = ctx.createLinearGradient(0, z.y0 - 120, 0, z.y0 + 360);
      g.addColorStop(0, rgb(prev.def.snow));
      g.addColorStop(1, rgb(z.def.snow));
      ctx.fillStyle = g;
      ctx.fillRect(L - 80, Math.max(y0, z.y0 - 120), W + 160, Math.min(b, z.y0 + 360) - Math.max(y0, z.y0 - 120));
      if (b > z.y0 + 360) {
        ctx.fillStyle = rgb(z.def.snow);
        ctx.fillRect(L - 80, z.y0 + 360, W + 160, b - z.y0 - 360);
      }
    } else {
      ctx.fillStyle = rgb(z.def.snow);
      ctx.fillRect(L - 80, a, W + 160, b - a);
    }
  }
}

/** Zone surfaces drawn on the snow: paths, groomed park, frozen lake, halfpipe. */
export function drawZoneGround(ctx, game, L, T, W, H, t) {
  const plan = game.world.plan;
  const x0 = L - 60, x1 = L + W + 60, y0 = T - 60, y1 = T + H + 160;
  const zs = plan.range(Math.max(0, y0), y1, zonesInView).slice();
  for (const z of zs) {
    if (z.ax == null) continue;
    const a = Math.max(y0, z.y0), b = Math.min(y1, z.y1);
    if (b <= a) continue;
    switch (z.key) {
      case 'forest': drawForestPaths(ctx, z, x0, x1, a, b); break;
      case 'village': drawStreets(ctx, z, x0, x1, a, b); break;
      case 'park': drawParkGround(ctx, z, x0, x1, a, b); break;
      case 'lake': drawLake(ctx, game.world, z, x0, x1, a, b, t); break;
      case 'pipe': drawPipe(ctx, z, x0, x1, a, b, t); break;
      default:
    }
    if (z.lift) drawLiftShadow(ctx, z, a, b, t);
  }
  drawGroomed(ctx, game.ratrakTracks);
}

function drawForestPaths(ctx, z, x0, x1, a, b) {
  // Faint ski tracks along the clear corridors help to read the way through.
  ctx.strokeStyle = 'rgba(150, 175, 200, 0.28)';
  ctx.lineWidth = 2;
  ctx.setLineDash([14, 10]);
  ctx.beginPath();
  const i0 = Math.floor((x0 - 300) / FOREST_P), i1 = Math.ceil((x1 + 300) / FOREST_P);
  for (let i = i0; i <= i1; i++) {
    for (const o of [-7, 7]) {
      let first = true;
      for (let y = a - (a % 30); y <= b + 30; y += 30) {
        const x = i * FOREST_P + forestOffset(z, y) + o;
        if (first) { ctx.moveTo(x, y); first = false; } else ctx.lineTo(x, y);
      }
    }
  }
  ctx.stroke();
  ctx.setLineDash([]);
}

function drawStreets(ctx, z, x0, x1, a, b) {
  const so = streetOffset(z);
  const top = Math.max(a, z.y0 + 160), bot = Math.min(b, z.y1 - 100);
  if (bot <= top) return;
  for (let j = Math.floor((x0 - so) / VILLAGE_P) - 1; j <= Math.ceil((x1 - so) / VILLAGE_P) + 1; j++) {
    const sx = so + j * VILLAGE_P;
    ctx.fillStyle = 'rgba(214, 206, 196, 0.45)';
    ctx.fillRect(sx - 40, top, 80, bot - top);
    ctx.strokeStyle = 'rgba(160, 150, 140, 0.35)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    for (const o of [-14, 12]) {
      ctx.moveTo(sx + o, top);
      ctx.lineTo(sx + o, bot);
    }
    ctx.stroke();
  }
}

function drawParkGround(ctx, z, x0, x1, a, b) {
  // Freshly groomed corduroy inside the park.
  const top = Math.max(a, z.y0 + 160), bot = Math.min(b, z.y1 - 200);
  if (bot <= top) return;
  const l = Math.max(x0, z.ax - 320), r = Math.min(x1, z.ax + 320);
  if (r <= l) return;
  ctx.fillStyle = 'rgba(255, 255, 255, 0.55)';
  ctx.fillRect(l, top, r - l, bot - top);
  ctx.strokeStyle = 'rgba(170, 190, 220, 0.22)';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = z.ax - 320 + 4; x < z.ax + 320; x += 9) {
    if (x < l || x > r) continue;
    ctx.moveTo(x, top);
    ctx.lineTo(x, bot);
  }
  ctx.stroke();
}

function drawGroomed(ctx, tracks) {
  for (const tr of tracks) {
    const p = tr.pts;
    if (p.length < 2) continue;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(214, 226, 242, 0.9)';
    ctx.lineWidth = tr.w;
    ctx.beginPath();
    ctx.moveTo(p[0].x, p[0].y);
    for (let i = 1; i < p.length; i++) ctx.lineTo(p[i].x, p[i].y);
    ctx.stroke();
    ctx.strokeStyle = 'rgba(160, 182, 214, 0.55)';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    for (let k = -tr.w / 2 + 4; k < tr.w / 2 - 2; k += 5) {
      ctx.moveTo(p[0].x + p[0].nx * k, p[0].y + p[0].ny * k);
      for (let i = 1; i < p.length; i++) ctx.lineTo(p[i].x + p[i].nx * k, p[i].y + p[i].ny * k);
    }
    ctx.stroke();
  }
}

// ---------------------------------------------------------------- lake
function lakePath(ctx, z, xa, xb) {
  const step = 24;
  const s = Math.floor(xa / step) * step;
  ctx.beginPath();
  ctx.moveTo(s, lakeTop(z, s));
  for (let x = s + step; x <= xb + step; x += step) ctx.lineTo(x, lakeTop(z, x));
  for (let x = Math.ceil(xb / step) * step + step; x >= s; x -= step) ctx.lineTo(x, lakeBottom(z, x));
  ctx.closePath();
}

function drawLake(ctx, world, z, x0, x1, a, b, t) {
  ctx.save();
  lakePath(ctx, z, x0, x1);
  // snowy bank around the ice
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 10;
  ctx.stroke();
  ctx.fillStyle = '#b9dcf0';
  ctx.fill();
  ctx.clip();
  // deeper water under the ice
  ctx.fillStyle = 'rgba(120, 180, 222, 0.35)';
  ctx.beginPath();
  for (let k = Math.floor(a / 400) - 1; k <= Math.ceil(b / 400) + 1; k++) {
    for (let i = Math.floor(x0 / 520) - 1; i <= Math.ceil(x1 / 520) + 1; i++) {
      const h = ((k * 73856093) ^ (i * 19349663) ^ z.seed) >>> 0;
      const cx = i * 520 + (h % 300), cy = k * 400 + ((h >>> 9) % 260);
      ellipse(ctx, cx, cy, 120 + (h % 90), 46 + ((h >>> 5) % 30), ((h >>> 3) % 60) / 100 - 0.3);
    }
  }
  ctx.fill();
  // glassy reflections: diagonal light streaks
  ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.beginPath();
  const k0 = Math.floor((x0 - b * 0.55) / 170) - 1, k1 = Math.ceil((x1 - a * 0.55) / 170) + 1;
  for (let k = k0; k <= k1; k++) {
    const c = k * 170 + ((k * 37) % 40);
    const w = 10 + ((k * 13) & 15);
    ctx.moveTo(c + a * 0.55, a);
    ctx.lineTo(c + w + a * 0.55, a);
    ctx.lineTo(c + w + b * 0.55, b);
    ctx.lineTo(c + b * 0.55, b);
    ctx.closePath();
  }
  ctx.fill();
  // cracks
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const cracks = [];
  world.each(x0, a, x1, b, (c) => { if (c.cracks) cracks.push(c.cracks); });
  for (const [style, w, o] of [['rgba(80, 140, 190, 0.45)', 1.6, 0.8], ['rgba(255, 255, 255, 0.85)', 1, -0.4]]) {
    ctx.strokeStyle = style;
    ctx.lineWidth = w;
    ctx.beginPath();
    for (const list of cracks) {
      for (const pts of list) {
        ctx.moveTo(pts[0] + o, pts[1] + o);
        for (let i = 2; i < pts.length; i += 2) ctx.lineTo(pts[i] + o, pts[i + 1] + o);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
  // inner shore line
  ctx.strokeStyle = 'rgba(110, 160, 205, 0.6)';
  ctx.lineWidth = 1.6;
  lakePath(ctx, z, x0, x1);
  ctx.stroke();
  // snow islands
  world.each(x0, a, x1, b, (c) => {
    for (const g of c.ground) {
      if (g.type !== 'island' || g.y + g.ry < a - 20 || g.y - g.ry > b + 20) continue;
      ctx.fillStyle = 'rgba(80, 130, 180, 0.3)';
      ctx.beginPath();
      ellipse(ctx, g.x + 4, g.y + 4, g.rx + 4, g.ry + 3, g.rot);
      ctx.fill();
      ctx.fillStyle = '#f4f8fc';
      ctx.beginPath();
      ellipse(ctx, g.x, g.y, g.rx, g.ry, g.rot);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ellipse(ctx, g.x - g.rx * 0.12, g.y - g.ry * 0.18, g.rx * 0.78, g.ry * 0.62, g.rot);
      ctx.fill();
    }
  });
}

// ---------------------------------------------------------------- halfpipe
function pipeGradients(ctx, z) {
  if (z._grad) return z._grad;
  const ax = z.ax, p = z.pipe, { LIP, RW } = PIPE, F = LIP - RW;
  // Light comes from the left: the left wall faces away (shaded), the right wall faces the sun.
  const left = ctx.createLinearGradient(ax - LIP, 0, ax - F, 0);
  left.addColorStop(0, '#6a87b3');
  left.addColorStop(0.22, '#8aa4c9');
  left.addColorStop(0.65, '#aec2de');
  left.addColorStop(1, '#c3d3e8');
  const right = ctx.createLinearGradient(ax + F, 0, ax + LIP, 0);
  right.addColorStop(0, '#e1eaf5');
  right.addColorStop(0.55, '#f0f5fb');
  right.addColorStop(0.9, '#ffffff');
  right.addColorStop(1, '#ffffff');
  const len = p.y1 - p.y0;
  const flat = ctx.createLinearGradient(0, p.y0, 0, p.y1);
  flat.addColorStop(0, 'rgba(211, 224, 240, 0)');
  flat.addColorStop(PIPE.RAMP / len, 'rgba(211, 224, 240, 1)');
  flat.addColorStop(1 - PIPE.RAMP / len, 'rgba(211, 224, 240, 1)');
  flat.addColorStop(1, 'rgba(211, 224, 240, 0)');
  z._grad = { left, right, flat };
  return z._grad;
}

function drawPipe(ctx, z, x0, x1, a, b, t) {
  const p = z.pipe, ax = z.ax, { LIP, RW, FENCE } = PIPE;
  if (b < p.fy0 - 40 || a > p.y1 + 260) return;
  const g = pipeGradients(ctx, z);
  // Funnel: painted chevrons point the way in.
  const fa = Math.max(a, p.fy0 + 120), fb = Math.min(b, p.y0 - 40);
  if (fb > fa) {
    ctx.strokeStyle = 'rgba(70, 140, 230, 0.35)';
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    for (let y = p.fy0 + 150; y < p.y0 - 40; y += 110) {
      if (y < fa - 40 || y > fb + 40) continue;
      for (const o of [-180, 0, 180]) {
        ctx.moveTo(ax + o - 26, y - 14);
        ctx.lineTo(ax + o, y);
        ctx.lineTo(ax + o + 26, y - 14);
      }
    }
    ctx.stroke();
  }
  const pa = Math.max(a, p.y0), pb = Math.min(b, p.y1);
  if (pb > pa) {
    // decks
    ctx.fillStyle = '#f8fbff';
    ctx.fillRect(ax - FENCE, pa, FENCE - LIP, pb - pa);
    ctx.fillRect(ax + LIP, pa, FENCE - LIP, pb - pa);
    // flat bottom (fades in and out at the ends)
    ctx.fillStyle = g.flat;
    ctx.fillRect(ax - LIP, pa, LIP * 2, pb - pa);
    // walls
    const step = 20;
    const inner = (y) => LIP - RW * pipeWallK(z, y);
    for (const s of [-1, 1]) {
      ctx.fillStyle = s < 0 ? g.left : g.right;
      ctx.beginPath();
      ctx.moveTo(ax + s * LIP, pa);
      for (let y = pa; y < pb; y += step) ctx.lineTo(ax + s * inner(y), y);
      ctx.lineTo(ax + s * inner(pb), pb);
      ctx.lineTo(ax + s * LIP, pb);
      ctx.closePath();
      ctx.fill();
    }
    // curvature contour lines
    ctx.lineWidth = 1;
    for (const [f, style] of [[0, 'rgba(90, 120, 165, 0.35)'], [0.35, 'rgba(90, 120, 170, 0.2)'], [0.7, 'rgba(255, 255, 255, 0.35)']]) {
      ctx.strokeStyle = style;
      ctx.beginPath();
      for (const s of [-1, 1]) {
        let first = true;
        for (let y = pa; y <= pb + step; y += step) {
          const yy = Math.min(y, pb);
          const k = pipeWallK(z, yy);
          if (k < 0.05) { first = true; continue; }
          const x = ax + s * (LIP - RW * k * (1 - f));
          if (first) { ctx.moveTo(x, yy); first = false; } else ctx.lineTo(x, yy);
        }
      }
      ctx.stroke();
    }
    // groomer lines on the flat
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.beginPath();
    for (let o = -42; o <= 42; o += 14) {
      ctx.moveTo(ax + o, Math.max(pa, p.y0 + PIPE.RAMP));
      ctx.lineTo(ax + o, Math.min(pb, p.y1 - PIPE.RAMP));
    }
    ctx.stroke();
    // coping: bright lip with a dark outer edge
    ctx.lineCap = 'butt';
    for (const s of [-1, 1]) {
      ctx.strokeStyle = '#5d7397';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(ax + s * (LIP + 2.6), pa);
      ctx.lineTo(ax + s * (LIP + 2.6), pb);
      ctx.stroke();
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3.2;
      ctx.beginPath();
      ctx.moveTo(ax + s * LIP, pa);
      ctx.lineTo(ax + s * LIP, pb);
      ctx.stroke();
    }
    // the left lip throws a shadow down its wall
    ctx.fillStyle = 'rgba(40, 70, 120, 0.2)';
    ctx.fillRect(ax - LIP + 1.5, pa, 14, pb - pa);
  }
  // fences (funnel + sides)
  const fa2 = Math.max(a - 20, p.fy0), fb2 = Math.min(b + 30, p.y1);
  if (fb2 > fa2) drawNetFence(ctx, z, fa2, fb2);
}

function drawNetFence(ctx, z, a, b) {
  const ax = z.ax, step = 34;
  const ys = [];
  for (let y = Math.ceil(a / step) * step; y <= b; y += step) ys.push(y);
  if (ys.length < 2) return;
  for (const s of [-1, 1]) {
    // shadow
    ctx.strokeStyle = 'rgba(56, 86, 140, 0.16)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ys.forEach((y, i) => {
      const x = ax + s * pipeFence(z, y) + 6;
      if (i) ctx.lineTo(x, y + 3); else ctx.moveTo(x, y + 3);
    });
    ctx.stroke();
    // orange safety net (seen from above it is a thick band along the posts)
    for (const [style, w, dy] of [['#d9581c', 5, -8], ['#ff8a3d', 3.2, -10]]) {
      ctx.strokeStyle = style;
      ctx.lineWidth = w;
      ctx.lineCap = 'butt';
      ctx.beginPath();
      ys.forEach((y, i) => {
        const x = ax + s * pipeFence(z, y);
        if (i) ctx.lineTo(x, y + dy); else ctx.moveTo(x, y + dy);
      });
      ctx.stroke();
    }
    ctx.strokeStyle = '#2b3550';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    for (const y of ys) {
      const x = ax + s * pipeFence(z, y);
      ctx.moveTo(x, y);
      ctx.lineTo(x, y - 18);
    }
    ctx.stroke();
  }
}

/** Things high above the snow: chairlift cables and chairs, the pipe's start arch. */
export function drawOverhead(ctx, game, L, T, W, H, t) {
  const plan = game.world.plan;
  const zs = plan.range(Math.max(0, T - 200), T + H + 260, zonesInView);
  for (const z of zs) {
    if (z.ax == null) continue;
    if (z.lift) drawLift(ctx, z, T - 40, T + H + 200, t);
    if (z.key === 'pipe') {
      const y = z.pipe.y0;
      if (y > T - 20 && y < T + H + 120) drawArch(ctx, z.ax, y, 'ХАФПАЙП');
    }
  }
}

function drawArch(ctx, x, y, text) {
  const w = PIPE.FENCE + 6, h = 74;
  ctx.fillStyle = SHADOW;
  ctx.fillRect(x - w + 20, y + 6, w * 2, 6);
  ctx.strokeStyle = '#2b3550';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(x - w, y); ctx.lineTo(x - w, y - h);
  ctx.moveTo(x + w, y); ctx.lineTo(x + w, y - h);
  ctx.stroke();
  ctx.fillStyle = '#16b3a2';
  ctx.beginPath();
  rr(ctx, x - w - 4, y - h - 20, w * 2 + 8, 24, 5);
  ctx.fill();
  ctx.fillStyle = '#0f8a7d';
  ctx.fillRect(x - w - 4, y - h - 2, w * 2 + 8, 3);
  ctx.font = `900 17px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff';
  ctx.fillText(text, x, y - h - 8);
}

// ---------------------------------------------------------------- chairlift
function liftSpan(z, a, b) {
  const L = z.lift;
  return [Math.max(a, L.y0 - L.step * 0.5), Math.min(b, L.y1 + L.step * 0.5)];
}

function drawLiftShadow(ctx, z, a, b, t) {
  const [ya, yb] = liftSpan(z, a - 60, b);
  if (yb <= ya) return;
  const ox = LIFT_H * 0.35, oy = LIFT_H * 0.12;
  ctx.strokeStyle = 'rgba(56, 86, 140, 0.13)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  for (const s of [-1, 1]) {
    ctx.moveTo(liftX(z, ya) + s * 18 + ox, ya + oy);
    ctx.lineTo(liftX(z, yb) + s * 18 + ox, yb + oy);
  }
  ctx.stroke();
  ctx.fillStyle = 'rgba(56, 86, 140, 0.13)';
  forChairs(z, ya, yb, t, (x, y) => {
    ctx.fillRect(x + ox - 8, y + oy - 3, 16, 7);
  });
}

function forChairs(z, ya, yb, t, fn) {
  const sp = 130, v = 62;
  for (const s of [-1, 1]) {
    const off = ((t * v * -s) % sp + sp) % sp;
    for (let y = Math.floor(ya / sp) * sp + off; y < yb; y += sp) fn(liftX(z, y) + s * 18, y, s);
  }
}

function drawLift(ctx, z, a, b, t) {
  const [ya, yb] = liftSpan(z, a, b);
  if (yb <= ya) return;
  const H = LIFT_H;
  // chairs hang below the cables
  forChairs(z, ya, yb, t, (x, y, s) => {
    const cy = y - H;
    ctx.strokeStyle = '#3a4258';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(x, cy);
    ctx.lineTo(x, cy + 20);
    ctx.stroke();
    ctx.fillStyle = '#2f3a52';
    ctx.beginPath();
    rr(ctx, x - 9, cy + 18, 18, 6, 2);
    ctx.fill();
    ctx.fillStyle = '#e8484a';
    ctx.fillRect(x - 9, cy + 15, 18, 3);
    // a rider or two now and then
    const h = Math.abs(Math.round(y / 130) * 7 + s * 3) % 5;
    if (h < 3) {
      const cols = ['#7b5cff', '#22a06b', '#e2468a', '#2c8fe8', '#ff8a3d'];
      for (let k = 0; k < (h === 0 ? 2 : 1); k++) {
        const px = x - 4 + k * 8;
        ctx.fillStyle = cols[(h + k) % 5];
        ctx.beginPath();
        rr(ctx, px - 3, cy + 10, 6, 9, 2);
        ctx.fill();
        ctx.fillStyle = '#f3c6a0';
        ctx.beginPath();
        ellipse(ctx, px, cy + 8, 2.4, 2.4);
        ctx.fill();
      }
    }
  });
  ctx.strokeStyle = '#2b3550';
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  for (const s of [-1, 1]) {
    ctx.moveTo(liftX(z, ya) + s * 18, ya - H);
    ctx.lineTo(liftX(z, yb) + s * 18, yb - H);
  }
  ctx.stroke();
}

// ====================================================================== objects
export function drawPylon(ctx, o) {
  const { x, y } = o, H = LIFT_H + 4;
  ctx.strokeStyle = 'rgba(56, 86, 140, 0.16)';
  ctx.lineWidth = 7;
  ctx.beginPath();
  ctx.moveTo(x + 3, y + 1);
  ctx.lineTo(x + H * 0.35, y + H * 0.12);
  ctx.stroke();
  ctx.fillStyle = '#c4cfdc';
  ctx.beginPath();
  rr(ctx, x - 9, y - 4, 18, 7, 2);
  ctx.fill();
  ctx.fillStyle = '#596682';
  ctx.beginPath();
  ctx.moveTo(x - 6, y);
  ctx.lineTo(x - 3, y - H);
  ctx.lineTo(x + 3, y - H);
  ctx.lineTo(x + 6, y);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = '#3c475f';
  ctx.fillRect(x + 1, y - H, 3, H);
  ctx.fillStyle = '#ffd23f';
  ctx.fillRect(x - 5.5, y - 16, 11, 5);
  // crossbar + sheaves
  ctx.fillStyle = '#3c475f';
  ctx.fillRect(x - 25, y - H - 3, 50, 5);
  ctx.fillStyle = '#2b3550';
  for (const s of [-1, 1]) {
    ctx.beginPath();
    ellipse(ctx, x + s * 18, y - H + 2, 4, 3);
    ctx.fill();
  }
}

export function drawFlags(ctx, o, t) {
  const { x, y, len } = o;
  const cols = ['#ff6a3d', '#16b3a2', '#ffd23f', '#7b5cff'];
  ctx.strokeStyle = 'rgba(56, 86, 140, 0.16)';
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(x + 3, y + 1); ctx.lineTo(x + 10, y + 4);
  ctx.stroke();
  // rope sags between the posts
  const top = y - 26;
  ctx.strokeStyle = '#3a4560';
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(x, top);
  ctx.quadraticCurveTo(x, top + len / 2 + 6, x, top + len);
  ctx.stroke();
  const n = 9;
  for (let i = 0; i < n; i++) {
    const py = top + 6 + (i * (len - 12)) / (n - 1);
    const sw = Math.sin(t * 4 + py * 0.08) * 1.5;
    ctx.fillStyle = cols[(i + o.v) % 4];
    ctx.beginPath();
    ctx.moveTo(x - 4, py - 3);
    ctx.lineTo(x + 4, py - 3);
    ctx.lineTo(x + sw, py + 7);
    ctx.closePath();
    ctx.fill();
  }
  ctx.strokeStyle = '#2b3550';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x, y);
  ctx.lineTo(x, top - 2);
  ctx.stroke();
  ctx.fillStyle = '#ff8a3d';
  ctx.beginPath();
  ellipse(ctx, x, top - 3, 2.4, 2.4);
  ctx.fill();
}

const HUT_PAL = [
  { wall: '#9a6340', dark: '#7a4b2e', trim: '#5c3420' },
  { wall: '#b5764a', dark: '#8e5734', trim: '#643a22' },
  { wall: '#7f5a43', dark: '#634332', trim: '#46301f' }
];

export function drawHut(ctx, o, t) {
  const { x, y, hw, hd, h, eave } = o;
  const P = HUT_PAL[o.v];
  const top = y - hd, bot = y + hd;
  // shadow to the right
  ctx.fillStyle = SHADOW;
  ctx.beginPath();
  ctx.moveTo(x + hw, top);
  ctx.lineTo(x + hw + 30, top + 10);
  ctx.lineTo(x + hw + 30, bot + 6);
  ctx.lineTo(x - hw + 10, bot + 6);
  ctx.lineTo(x - hw, bot);
  ctx.closePath();
  ctx.fill();
  if (o.ramp) {
    // snow bank up to the eaves: ride up and fly off the roof
    const g = ctx.createLinearGradient(0, top - 72, 0, top - eave);
    g.addColorStop(0, '#e9f0f8');
    g.addColorStop(1, '#ffffff');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.moveTo(x - hw + 4, top - 72);
    ctx.lineTo(x + hw - 4, top - 72);
    ctx.lineTo(x + hw + 2, top - eave);
    ctx.lineTo(x - hw - 2, top - eave);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = '#d3e0ee';
    ctx.beginPath();
    ctx.moveTo(x + hw - 4, top - 72);
    ctx.lineTo(x + hw + 2, top - eave);
    ctx.lineTo(x + hw + 8, top - eave + 6);
    ctx.fill();
    ctx.strokeStyle = 'rgba(140, 170, 210, 0.45)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = -2; i <= 2; i++) {
      ctx.moveTo(x + i * hw * 0.3, top - 68);
      ctx.lineTo(x + i * hw * 0.34, top - eave - 3);
    }
    ctx.stroke();
    for (const s of [-1, 1]) {
      const px = x + s * (hw + 6);
      ctx.strokeStyle = '#2b3550';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(px, top - 70);
      ctx.lineTo(px, top - 94);
      ctx.stroke();
      ctx.fillStyle = '#ff8a3d';
      ctx.beginPath();
      ctx.moveTo(px, top - 94);
      ctx.lineTo(px + s * 9, top - 91);
      ctx.lineTo(px, top - 87);
      ctx.fill();
    }
  }
  // front wall
  ctx.fillStyle = P.wall;
  ctx.fillRect(x - hw, bot - eave, hw * 2, eave);
  ctx.fillStyle = P.dark;
  for (let k = 1; k < 4; k++) ctx.fillRect(x - hw, bot - eave + k * (eave / 4) - 0.6, hw * 2, 1.2);
  ctx.fillRect(x + hw * 0.55, bot - eave, hw * 0.45, eave);
  // door + window with a warm light
  ctx.fillStyle = P.trim;
  ctx.fillRect(x - hw * 0.62, bot - eave + 6, 11, eave - 6);
  const glow = 0.8 + 0.2 * Math.sin(t * 3 + o.x);
  ctx.fillStyle = `rgba(255, 214, 120, ${glow})`;
  ctx.fillRect(x + hw * 0.05, bot - eave + 5, 13, 10);
  ctx.strokeStyle = P.trim;
  ctx.lineWidth = 1.4;
  ctx.strokeRect(x + hw * 0.05, bot - eave + 5, 13, 10);
  ctx.beginPath();
  ctx.moveTo(x + hw * 0.05 + 6.5, bot - eave + 5);
  ctx.lineTo(x + hw * 0.05 + 6.5, bot - eave + 15);
  ctx.stroke();
  // roof: uphill plane (narrow), ridge, downhill plane, all under snow
  const ridgeY = y - h, eaveF = bot - eave, eaveB = top - eave;
  ctx.fillStyle = '#d6e2f0';
  ctx.beginPath();
  ctx.moveTo(x - hw - 5, eaveB);
  ctx.lineTo(x + hw + 5, eaveB);
  ctx.lineTo(x + hw + 5, ridgeY);
  ctx.lineTo(x - hw - 5, ridgeY);
  ctx.closePath();
  ctx.fill();
  const rg = ctx.createLinearGradient(0, ridgeY, 0, eaveF);
  rg.addColorStop(0, '#ffffff');
  rg.addColorStop(1, '#e3ecf6');
  ctx.fillStyle = rg;
  ctx.beginPath();
  ctx.moveTo(x - hw - 5, ridgeY);
  ctx.lineTo(x + hw + 5, ridgeY);
  ctx.lineTo(x + hw + 7, eaveF + 2);
  ctx.quadraticCurveTo(x, eaveF + 6, x - hw - 7, eaveF + 2);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(150, 175, 212, 0.45)';
  ctx.beginPath();
  ctx.moveTo(x + hw * 0.4, ridgeY);
  ctx.lineTo(x + hw + 5, ridgeY);
  ctx.lineTo(x + hw + 7, eaveF + 2);
  ctx.lineTo(x + hw * 0.5, eaveF + 4);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = 'rgba(120, 150, 195, 0.6)';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x - hw - 5, ridgeY);
  ctx.lineTo(x + hw + 5, ridgeY);
  ctx.stroke();
  // icicles
  ctx.fillStyle = '#cfeaff';
  for (let i = -3; i <= 3; i++) {
    const ix = x + i * hw * 0.28, len = 3 + ((i * 7 + o.v) & 3);
    ctx.beginPath();
    ctx.moveTo(ix - 1.5, eaveF + 3);
    ctx.lineTo(ix + 1.5, eaveF + 3);
    ctx.lineTo(ix, eaveF + 3 + len);
    ctx.fill();
  }
  // chimney + smoke
  const cx = x + o.chim * hw, cyb = ridgeY + (eaveF - ridgeY) * 0.35;
  ctx.fillStyle = '#9b4a3a';
  ctx.fillRect(cx - 5, cyb - 16, 10, 16);
  ctx.fillStyle = '#7c3a2e';
  ctx.fillRect(cx + 1.5, cyb - 16, 3.5, 16);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  rr(ctx, cx - 6.5, cyb - 19, 13, 4.5, 2);
  ctx.fill();
  for (let i = 0; i < 4; i++) {
    const k = ((t * 0.45 + o.smoke + i * 0.25) % 1);
    const r = 3 + k * 9;
    ctx.fillStyle = `rgba(205, 214, 228, ${0.62 * (1 - k)})`;
    ctx.beginPath();
    ellipse(ctx, cx + k * 16 + Math.sin(k * 5 + o.smoke) * 3, cyb - 22 - k * 44, r, r);
    ctx.fill();
  }
}

export function drawFence(ctx, o) {
  const { x, y, hw } = o;
  ctx.fillStyle = SHADOW;
  ctx.fillRect(x - hw + 5, y + 1, hw * 2, 4);
  ctx.fillStyle = '#8a5a3a';
  ctx.fillRect(x - hw, y - 11, hw * 2, 2.6);
  ctx.fillRect(x - hw, y - 5.5, hw * 2, 2.6);
  for (let px = x - hw + 2; px <= x + hw - 1; px += 12) {
    ctx.fillStyle = '#6e4529';
    ctx.fillRect(px - 1.6, y - 14, 3.2, 14);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ellipse(ctx, px, y - 14.5, 2.6, 1.6);
    ctx.fill();
  }
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x - hw, y - 12.2, hw * 2, 1.4);
}

export function drawWoodpile(ctx, o) {
  const { x, y, hw } = o;
  ctx.fillStyle = SHADOW;
  ctx.beginPath();
  ellipse(ctx, x + 6, y + 1, hw + 4, 4);
  ctx.fill();
  ctx.fillStyle = '#6a4632';
  ctx.fillRect(x - hw, y - 13, hw * 2, 13);
  for (let row = 0; row < 3; row++) {
    for (let i = 0; i < 4 - (row === 2 ? 1 : 0); i++) {
      const lx = x - hw + 4 + i * ((hw * 2 - 8) / 3) + (row === 2 ? 3.5 : 0), ly = y - 3 - row * 4.2;
      ctx.fillStyle = '#d9a776';
      ctx.beginPath();
      ellipse(ctx, lx, ly, 2.6, 2.1);
      ctx.fill();
      ctx.fillStyle = '#b07a4c';
      ctx.beginPath();
      ellipse(ctx, lx, ly, 1, 0.8);
      ctx.fill();
    }
  }
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  rr(ctx, x - hw - 1, y - 16, hw * 2 + 2, 4, 2);
  ctx.fill();
}

const SCARF = ['#e8484a', '#2c8fe8', '#22a06b'];
export function drawSnowman(ctx, o, t) {
  const { x, y } = o, s = o.s;
  ctx.fillStyle = SHADOW;
  ctx.beginPath();
  ellipse(ctx, x + 8 * s, y + 1, 14 * s, 4.5 * s);
  ctx.fill();
  const ball = (cy, r) => {
    ctx.fillStyle = '#c9d8eb';
    ctx.beginPath();
    ellipse(ctx, x, cy, r, r);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ellipse(ctx, x - r * 0.15, cy - r * 0.12, r * 0.84, r * 0.84);
    ctx.fill();
  };
  ball(y - 8 * s, 9.5 * s);
  ball(y - 21 * s, 7 * s);
  // arms
  ctx.strokeStyle = '#6a4632';
  ctx.lineWidth = 1.4;
  ctx.lineCap = 'round';
  ctx.beginPath();
  const wave = Math.sin(t * 3 + o.x) * 1.5;
  ctx.moveTo(x - 6 * s, y - 22 * s); ctx.lineTo(x - 15 * s, y - 28 * s + wave);
  ctx.moveTo(x + 6 * s, y - 22 * s); ctx.lineTo(x + 15 * s, y - 27 * s - wave);
  ctx.stroke();
  ball(y - 31.5 * s, 5.2 * s);
  // scarf
  ctx.fillStyle = SCARF[o.v % 3];
  ctx.beginPath();
  rr(ctx, x - 5.5 * s, y - 27.6 * s, 11 * s, 2.8 * s, 1.2);
  ctx.fill();
  ctx.fillRect(x + 2 * s, y - 26 * s, 2.6 * s, 6 * s);
  // face
  ctx.fillStyle = '#1b2134';
  ctx.beginPath();
  ellipse(ctx, x - 1.8 * s, y - 32.5 * s, 0.8 * s, 0.8 * s);
  ellipse(ctx, x + 1.8 * s, y - 32.5 * s, 0.8 * s, 0.8 * s);
  ellipse(ctx, x, y - 21 * s, 0.9 * s, 0.9 * s);
  ellipse(ctx, x, y - 17.5 * s, 0.9 * s, 0.9 * s);
  ctx.fill();
  ctx.fillStyle = '#ff8a3d';
  ctx.beginPath();
  ctx.moveTo(x, y - 31.4 * s);
  ctx.lineTo(x + 5.5 * s, y - 30.4 * s);
  ctx.lineTo(x, y - 29.6 * s);
  ctx.fill();
  // bucket hat
  ctx.fillStyle = o.v === 1 ? '#3a4560' : '#7a8698';
  ctx.beginPath();
  ctx.moveTo(x - 4.6 * s, y - 35.6 * s);
  ctx.lineTo(x + 4.6 * s, y - 35.6 * s);
  ctx.lineTo(x + 3.6 * s, y - 41 * s);
  ctx.lineTo(x - 3.6 * s, y - 41 * s);
  ctx.closePath();
  ctx.fill();
}

export function drawHole(ctx, o, t) {
  const { x, y, r } = o;
  ctx.fillStyle = '#e6f4fb';
  ctx.beginPath();
  ellipse(ctx, x, y, r + 5, (r + 5) * 0.62);
  ctx.fill();
  ctx.fillStyle = '#1f4f78';
  ctx.beginPath();
  ellipse(ctx, x, y, r, r * 0.6);
  ctx.fill();
  ctx.fillStyle = '#2f6b9c';
  ctx.beginPath();
  ellipse(ctx, x + 2, y + 1, r * 0.7, r * 0.38);
  ctx.fill();
  const k = (((t * 0.7 + o.x * 0.01) % 1) + 1) % 1;
  ctx.strokeStyle = `rgba(200, 235, 255, ${0.6 * (1 - k)})`;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ellipse(ctx, x, y, r * (0.3 + k * 0.6), r * 0.6 * (0.3 + k * 0.6));
  ctx.stroke();
  // ice chunks around
  ctx.fillStyle = '#ffffff';
  for (let i = 0; i < 4; i++) {
    const a = i * 1.7 + o.x;
    ctx.beginPath();
    ellipse(ctx, x + Math.cos(a) * (r + 7), y + Math.sin(a) * (r + 7) * 0.6, 2.6, 1.6);
    ctx.fill();
  }
}

const TENT_PAL = [['#e8484a', '#b83234'], ['#2c8fe8', '#1d6fc0'], ['#ffb02e', '#d98a12']];
export function drawTent(ctx, o) {
  const { x, y } = o;
  const [c, d] = TENT_PAL[o.v % 3];
  ctx.fillStyle = SHADOW;
  ctx.beginPath();
  ctx.moveTo(x - 18, y);
  ctx.lineTo(x + 18, y);
  ctx.lineTo(x + 40, y + 9);
  ctx.lineTo(x + 6, y + 9);
  ctx.fill();
  // back panel
  ctx.fillStyle = d;
  ctx.beginPath();
  ctx.moveTo(x - 18, y - 12);
  ctx.lineTo(x, y - 36);
  ctx.lineTo(x + 18, y - 12);
  ctx.closePath();
  ctx.fill();
  // front face
  ctx.fillStyle = c;
  ctx.beginPath();
  ctx.moveTo(x - 19, y);
  ctx.lineTo(x, y - 36);
  ctx.lineTo(x + 19, y);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = d;
  ctx.beginPath();
  ctx.moveTo(x + 3, y - 31);
  ctx.lineTo(x + 19, y);
  ctx.lineTo(x + 6, y);
  ctx.closePath();
  ctx.fill();
  // door
  ctx.fillStyle = '#3a2a2a';
  ctx.beginPath();
  ctx.moveTo(x - 6, y);
  ctx.lineTo(x - 1, y - 14);
  ctx.lineTo(x + 3, y);
  ctx.fill();
  // snow on the peak
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.moveTo(x - 6, y - 25);
  ctx.lineTo(x, y - 37);
  ctx.lineTo(x + 6, y - 25);
  ctx.quadraticCurveTo(x, y - 28, x - 6, y - 25);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(x - 21, y - 2, 42, 3);
}

export function drawFisher(ctx, o, t) {
  const { x, y } = o, d = o.dir;
  const cols = ['#2c8fe8', '#22a06b', '#7b5cff'];
  ctx.fillStyle = SHADOW;
  ctx.beginPath();
  ellipse(ctx, x + 5, y + 1, 9, 3);
  ctx.fill();
  // bucket
  ctx.fillStyle = '#8f9bab';
  ctx.fillRect(x - 5, y - 9, 10, 9);
  ctx.fillStyle = '#626c7c';
  ctx.fillRect(x + 1.5, y - 9, 3.5, 9);
  // body
  ctx.fillStyle = cols[o.v % 3];
  ctx.beginPath();
  rr(ctx, x - 6, y - 22, 12, 14, 4);
  ctx.fill();
  ctx.fillStyle = '#f3c6a0';
  ctx.beginPath();
  ellipse(ctx, x, y - 25.5, 4.2, 4.2);
  ctx.fill();
  ctx.fillStyle = '#5a3e2b';
  ctx.beginPath();
  ctx.arc(x, y - 26.5, 4.8, Math.PI, 0);
  ctx.fill();
  ctx.fillRect(x - 5, y - 27, 10, 1.8);
  // rod over the hole
  const bob = Math.sin(t * 2 + o.x) * 1.5;
  ctx.strokeStyle = '#3a2a1a';
  ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(x + d * 4, y - 15);
  ctx.lineTo(x + d * 17, y - 22);
  ctx.stroke();
  ctx.strokeStyle = 'rgba(40, 50, 70, 0.6)';
  ctx.lineWidth = 0.7;
  ctx.beginPath();
  ctx.moveTo(x + d * 17, y - 22);
  ctx.lineTo(x + d * 22, y + 3 + bob);
  ctx.stroke();
}

/** Snow groomer seen from above, rotated to its heading. */
export function drawRatrak(ctx, o, t) {
  const L = 76, W = 60;
  ctx.fillStyle = 'rgba(56, 86, 140, 0.25)';
  ctx.beginPath();
  ellipse(ctx, o.x + 12, o.y + 6, 46, 30, Math.atan2(o.hy, o.hx));
  ctx.fill();
  ctx.save();
  ctx.translate(o.x, o.y - 6);
  ctx.rotate(Math.atan2(-o.hx, o.hy));
  // tiller comb at the back
  ctx.fillStyle = '#9aa6b8';
  ctx.beginPath();
  rr(ctx, -W / 2 + 2, -L / 2 - 14, W - 4, 12, 3);
  ctx.fill();
  ctx.strokeStyle = '#6f7b8f';
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = -W / 2 + 6; i < W / 2 - 4; i += 4) {
    ctx.moveTo(i, -L / 2 - 13);
    ctx.lineTo(i, -L / 2 - 3);
  }
  ctx.stroke();
  // tracks
  const ph = (t * 40) % 6;
  for (const s of [-1, 1]) {
    ctx.fillStyle = '#2a2f3a';
    ctx.beginPath();
    rr(ctx, s * (W / 2 - 8) - 8, -L / 2 + 2, 16, L - 4, 5);
    ctx.fill();
    ctx.strokeStyle = '#555e70';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    for (let k = -L / 2 + 4 + ph; k < L / 2 - 4; k += 6) {
      ctx.moveTo(s * (W / 2 - 8) - 7, k);
      ctx.lineTo(s * (W / 2 - 8) + 7, k);
    }
    ctx.stroke();
  }
  // body + cab
  ctx.fillStyle = '#d63a2a';
  ctx.beginPath();
  rr(ctx, -W / 2 + 12, -L / 2 + 4, W - 24, L - 12, 4);
  ctx.fill();
  ctx.fillStyle = '#b02a1e';
  ctx.fillRect(W / 2 - 22, -L / 2 + 4, 10, L - 12);
  ctx.fillStyle = '#eef3f8';
  ctx.beginPath();
  rr(ctx, -W / 2 + 14, -2, W - 28, 26, 4);
  ctx.fill();
  ctx.fillStyle = '#26406a';
  ctx.beginPath();
  rr(ctx, -W / 2 + 15, 16, W - 30, 7, 2);
  ctx.fill();
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(-W / 2 + 14, -14, W - 28, 3);
  // front blade
  ctx.fillStyle = '#c9ced6';
  ctx.beginPath();
  ctx.moveTo(-W / 2 - 6, L / 2 + 2);
  ctx.quadraticCurveTo(0, L / 2 + 12, W / 2 + 6, L / 2 + 2);
  ctx.lineTo(W / 2 + 4, L / 2 + 8);
  ctx.quadraticCurveTo(0, L / 2 + 18, -W / 2 - 4, L / 2 + 8);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = '#8b96a8';
  ctx.lineWidth = 1.2;
  ctx.stroke();
  // flashing beacon
  const on = Math.sin(t * 12) > 0;
  ctx.fillStyle = on ? 'rgba(255, 170, 40, 0.35)' : 'rgba(255, 170, 40, 0.12)';
  ctx.beginPath();
  ellipse(ctx, 0, 6, on ? 22 : 14, on ? 22 : 14);
  ctx.fill();
  ctx.fillStyle = on ? '#ffb02e' : '#c67a10';
  ctx.beginPath();
  ellipse(ctx, 0, 6, 4.5, 4.5);
  ctx.fill();
  ctx.restore();
}
