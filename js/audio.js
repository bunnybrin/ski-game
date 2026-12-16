// Fully synthesised WebAudio sound. Every method is a safe no-op when unavailable.
const MUTE_KEY = 'powderrun.muted';

export function createAudio() {
  let ctx = null;
  let master = null;
  let noiseBuf = null;
  let carve = null;   // { gain, filter }
  let rumble = null;  // { gain, filter }
  let carveTarget = 0, rumbleTarget = 0;
  let muted = false;
  let failed = false;

  try { muted = localStorage.getItem(MUTE_KEY) === '1'; } catch (_) {}

  const MASTER = 0.5;

  function safe(fn) { try { return fn(); } catch (_) { return undefined; } }

  function makeNoise() {
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    return buf;
  }
  function loopNoise(type, freq, q) {
    const src = ctx.createBufferSource();
    src.buffer = noiseBuf; src.loop = true;
    const filter = ctx.createBiquadFilter();
    filter.type = type; filter.frequency.value = freq; filter.Q.value = q;
    const gain = ctx.createGain(); gain.gain.value = 0;
    src.connect(filter); filter.connect(gain); gain.connect(master);
    src.start();
    return { gain, filter };
  }

  function unlock() {
    if (failed) return;
    safe(() => {
      if (!ctx) {
        const AC = window.AudioContext || window.webkitAudioContext;
        if (!AC) { failed = true; return; }
        ctx = new AC();
        master = ctx.createGain();
        master.gain.value = muted ? 0 : MASTER;
        master.connect(ctx.destination);
        noiseBuf = makeNoise();
        carve = loopNoise('bandpass', 900, 0.8);
        rumble = loopNoise('lowpass', 120, 1.2);
      }
      if (ctx.state === 'suspended') { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); }
    });
  }

  function ready() { return ctx && master && ctx.state !== 'closed'; }

  // --- helpers for one-shot sounds ---
  function tone(freq, t0, dur, { type = 'sine', vol = 0.3, slideTo = null, attack = 0.005 } = {}) {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t0);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t0 + dur);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(vol, t0 + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(master);
    o.start(t0); o.stop(t0 + dur + 0.05);
  }
  function burst(t0, dur, { type = 'lowpass', freq = 1000, freqTo = null, vol = 0.3, q = 0.7 } = {}) {
    const s = ctx.createBufferSource();
    s.buffer = noiseBuf;
    const f = ctx.createBiquadFilter();
    f.type = type; f.Q.value = q;
    f.frequency.setValueAtTime(freq, t0);
    if (freqTo) f.frequency.exponentialRampToValueAtTime(freqTo, t0 + dur);
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t0);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    s.connect(f); f.connect(g); g.connect(master);
    s.start(t0, Math.random()); s.stop(t0 + dur + 0.05);
  }

  const SOUNDS = {
    jump(t) { tone(280, t, 0.18, { type: 'triangle', slideTo: 560, vol: 0.25 }); burst(t, 0.12, { type: 'highpass', freq: 2000, vol: 0.08 }); },
    land(t) { tone(130, t, 0.16, { slideTo: 60, vol: 0.4 }); burst(t, 0.14, { freq: 1200, freqTo: 300, vol: 0.2 }); },
    crash(t) {
      burst(t, 0.6, { freq: 2500, freqTo: 150, vol: 0.5 });
      tone(160, t, 0.45, { type: 'sawtooth', slideTo: 40, vol: 0.3 });
    },
    trick(t) { [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(f, t + i * 0.06, 0.16, { type: 'triangle', vol: 0.22 })); },
    gate(t) { tone(880, t, 0.14, { vol: 0.25 }); tone(1318.5, t + 0.07, 0.2, { vol: 0.22 }); },
    pickup(t) { tone(988, t, 0.09, { type: 'square', vol: 0.12 }); tone(1480, t + 0.08, 0.18, { type: 'square', vol: 0.12 }); },
    gameover(t) { [392, 330, 262, 196].forEach((f, i) => tone(f, t + i * 0.2, 0.35, { type: 'triangle', vol: 0.3 })); },
    click(t) { tone(700, t, 0.05, { type: 'square', vol: 0.1 }); },
    grind(t) {
      // short metallic scrape
      burst(t, 0.22, { type: 'bandpass', freq: 3400, freqTo: 2600, vol: 0.16, q: 6 });
      tone(1870, t, 0.16, { type: 'sawtooth', vol: 0.025, slideTo: 1760 });
    },
    boost(t) {
      tone(220, t, 0.45, { type: 'sawtooth', slideTo: 880, vol: 0.14 });
      [440, 554.37, 659.25, 880].forEach((f, i) => tone(f, t + 0.08 + i * 0.05, 0.2, { type: 'triangle', vol: 0.18 }));
      burst(t, 0.4, { type: 'highpass', freq: 800, freqTo: 4000, vol: 0.1 });
    },
    smash(t) {
      burst(t, 0.28, { freq: 1800, freqTo: 200, vol: 0.38 });
      tone(110, t, 0.2, { slideTo: 45, vol: 0.35 });
    },
    warn(t) { tone(620, t, 0.12, { type: 'square', vol: 0.09 }); tone(620, t + 0.18, 0.12, { type: 'square', vol: 0.09 }); },
    roll(t) { burst(t, 0.7, { freq: 300, freqTo: 900, vol: 0.22 }); },
    expire(t) { tone(660, t, 0.18, { type: 'triangle', slideTo: 330, vol: 0.18 }); },
    zone(t) {
      // soft two-note chime when entering a new zone
      [659.25, 987.77].forEach((f, i) => tone(f, t + i * 0.12, 0.5, { type: 'sine', vol: 0.16, attack: 0.02 }));
      tone(1318.5, t + 0.24, 0.6, { type: 'triangle', vol: 0.06, attack: 0.03 });
    },
    flip(t) { burst(t, 0.22, { type: 'bandpass', freq: 600, freqTo: 1800, vol: 0.12, q: 1.2 }); },
    grab(t) { tone(420, t, 0.07, { type: 'triangle', vol: 0.12 }); burst(t, 0.06, { type: 'highpass', freq: 3000, vol: 0.05 }); },
    pipe(t) {
      tone(240, t, 0.25, { type: 'triangle', slideTo: 620, vol: 0.2 });
      burst(t, 0.3, { type: 'bandpass', freq: 900, freqTo: 2600, vol: 0.14, q: 0.9 });
    },
    sketchy(t) { tone(392, t, 0.12, { type: 'triangle', vol: 0.18 }); tone(330, t + 0.09, 0.2, { type: 'triangle', vol: 0.16 }); },
    splash(t) {
      burst(t, 0.5, { type: 'lowpass', freq: 1400, freqTo: 250, vol: 0.4 });
      tone(500, t + 0.02, 0.18, { type: 'sine', slideTo: 180, vol: 0.18 });
    },
    horn(t) {
      // groomer: two-tone horn + diesel start
      tone(233, t, 0.32, { type: 'sawtooth', vol: 0.07, attack: 0.02 });
      tone(294, t, 0.32, { type: 'sawtooth', vol: 0.06, attack: 0.02 });
      tone(233, t + 0.4, 0.4, { type: 'sawtooth', vol: 0.07, attack: 0.02 });
      tone(294, t + 0.4, 0.4, { type: 'sawtooth', vol: 0.06, attack: 0.02 });
    },
    engine(t) {
      for (let i = 0; i < 4; i++) burst(t + i * 0.13, 0.11, { type: 'lowpass', freq: 220, freqTo: 90, vol: 0.16, q: 2 });
    },
    record(t) { [523.25, 659.25, 783.99, 1046.5, 783.99, 1046.5, 1318.5].forEach((f, i) => tone(f, t + i * 0.09, 0.22, { type: 'triangle', vol: 0.25 })); }
  };

  function play(name) {
    if (!ready() || muted) return;
    safe(() => {
      const fn = SOUNDS[name];
      if (!fn) return;
      if (ctx.state === 'suspended') return;
      fn(ctx.currentTime + 0.005);
    });
  }

  function setCarve(v) {
    carveTarget = Math.max(0, Math.min(1, +v || 0));
    if (!ready() || !carve) return;
    safe(() => {
      const t = ctx.currentTime;
      carve.gain.gain.setTargetAtTime(carveTarget * 0.35, t, 0.08);
      carve.filter.frequency.setTargetAtTime(500 + carveTarget * 2200, t, 0.1);
    });
  }
  function setRumble(v) {
    rumbleTarget = Math.max(0, Math.min(1, +v || 0));
    if (!ready() || !rumble) return;
    safe(() => {
      const t = ctx.currentTime;
      rumble.gain.gain.setTargetAtTime(rumbleTarget * 0.9, t, 0.15);
      rumble.filter.frequency.setTargetAtTime(70 + rumbleTarget * 110, t, 0.2);
    });
  }

  function setMuted(m) {
    muted = !!m;
    safe(() => localStorage.setItem(MUTE_KEY, muted ? '1' : '0'));
    if (ready()) safe(() => master.gain.setTargetAtTime(muted ? 0 : MASTER, ctx.currentTime, 0.03));
  }
  function isMuted() { return muted; }

  safe(() => {
    document.addEventListener('visibilitychange', () => {
      if (!ctx) return;
      safe(() => {
        if (document.hidden) { const p = ctx.suspend(); if (p && p.catch) p.catch(() => {}); }
        else { const p = ctx.resume(); if (p && p.catch) p.catch(() => {}); }
      });
    });
    // First user gesture unlocks audio.
    const once = () => {
      unlock();
      if (ctx && ctx.state === 'running') {
        ['pointerdown', 'keydown', 'touchend'].forEach((t) => window.removeEventListener(t, once, true));
      }
    };
    ['pointerdown', 'keydown', 'touchend'].forEach((t) => window.addEventListener(t, once, true));
  });

  return { unlock, play, setCarve, setRumble, setMuted, isMuted };
}
