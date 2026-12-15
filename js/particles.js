// Fixed-size ring-buffer particle pool (no allocations while playing).

export const P_SNOW = 0;    // snow spray puff, falls back to the ground
export const P_SPARK = 1;   // twinkle (ice, pickups)
export const P_CLOUD = 2;   // big avalanche puff
export const P_GOLD = 3;    // warm pickup sparkle

export class Particles {
  constructor(max = 320) {
    this.max = max;
    this.items = [];
    for (let i = 0; i < max; i++) {
      this.items.push({ alive: false, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: 1, kind: 0 });
    }
    this.next = 0;
    this.count = 0;
  }

  add(x, y, z, vx, vy, vz, life, size, kind = P_SNOW) {
    const p = this.items[this.next];
    this.next = (this.next + 1) % this.max;
    p.alive = true;
    p.x = x; p.y = y; p.z = z;
    p.vx = vx; p.vy = vy; p.vz = vz;
    p.life = life; p.max = life; p.size = size; p.kind = kind;
  }

  update(dt) {
    let n = 0;
    for (const p of this.items) {
      if (!p.alive) continue;
      p.life -= dt;
      if (p.life <= 0) { p.alive = false; continue; }
      n++;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.kind === P_SNOW) {
        p.vz -= 520 * dt;
        p.z += p.vz * dt;
        if (p.z < 0) { p.z = 0; p.vz = 0; }
        const k = Math.exp(-2.2 * dt);
        p.vx *= k; p.vy *= k;
      } else if (p.kind === P_CLOUD) {
        p.z += p.vz * dt;
        p.vz -= 220 * dt;
        if (p.z < 0) { p.z = 0; p.vz = 0; }
        p.size += 14 * dt;
      } else {
        p.z += p.vz * dt;
        const k = Math.exp(-3 * dt);
        p.vx *= k; p.vy *= k; p.vz *= k;
      }
    }
    this.count = n;
  }

  clear() {
    for (const p of this.items) p.alive = false;
    this.count = 0;
  }
}
