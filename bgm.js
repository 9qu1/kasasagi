// 場面の音楽と効果音（波形から合成。音源ファイルは使わない）
//   cafe: 夜の喫茶店のジャズ / heist: 潜入のビート / danger: 罠・閉じこめ / reveal: 真相 / warm: 帰ってきた朝
let ctx = null, master = null, musicBus = null, verb = null;
let cur = null;          // { mood, stop() }
let duck = 1, enabled = true, wanted = null;

function buildGraph(c) {
  const m = c.createGain();
  m.gain.value = 0.9;
  m.connect(c.destination);
  const bus = c.createGain();
  bus.gain.value = 0.16;
  // 部屋の響き（ノイズを減衰させたインパルス）
  const v = c.createConvolver();
  const len = c.sampleRate * 2.4, buf = c.createBuffer(2, len, c.sampleRate);
  for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2.6); }
  v.buffer = buf;
  const wet = c.createGain(); wet.gain.value = 0.35;
  bus.connect(m);
  bus.connect(v); v.connect(wet); wet.connect(m);
  return { m, bus, v };
}
function ensure() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();
  ({ m: master, bus: musicBus, v: verb } = buildGraph(ctx));
  return ctx;
}
export function unlock() { const c = ensure(); if (c && c.state === "suspended") c.resume(); if (wanted && !cur) play(wanted); }

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);
function tone(t, midi, dur, { type = "sine", vol = 0.2, attack = 0.01, release = 0.3, detune = 0, out = musicBus, filter = 0 } = {}) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.type = type; o.frequency.value = mtof(midi); o.detune.value = detune;
  g.gain.setValueAtTime(0, t);
  g.gain.linearRampToValueAtTime(vol, t + attack);
  g.gain.setTargetAtTime(0, t + dur, release / 3);
  let node = o;
  if (filter) { const f = ctx.createBiquadFilter(); f.type = "lowpass"; f.frequency.value = filter; o.connect(f); node = f; }
  node.connect(g); g.connect(out);
  o.start(t); o.stop(t + dur + release + 0.1);
}
function noise(t, dur, { vol = 0.05, hp = 6000, out = musicBus } = {}) {
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur)), b = ctx.createBuffer(1, len, ctx.sampleRate), d = b.getChannelData(0);
  for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const s = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
  s.buffer = b; f.type = "highpass"; f.frequency.value = hp; g.gain.value = vol;
  s.connect(f); f.connect(g); g.connect(out); s.start(t);
}
function kick(t, vol = 0.5) {
  const o = ctx.createOscillator(), g = ctx.createGain();
  o.frequency.setValueAtTime(110, t); o.frequency.exponentialRampToValueAtTime(40, t + 0.18);
  g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.35);
  o.connect(g); g.connect(musicBus); o.start(t); o.stop(t + 0.4);
}
// エレピ（2つの正弦波を少しずらし、ゆっくり揺らす）
function ep(t, midi, dur, vol = 0.07) {
  tone(t, midi, dur, { vol, attack: 0.005, release: 1.2 });
  tone(t, midi + 12, dur * 0.5, { vol: vol * 0.25, attack: 0.003, release: 0.6, detune: 4 });
}

const MOODS = {
  cafe: { bpm: 76, bars: [[53, 57, 60, 64], [52, 55, 59, 62], [50, 53, 57, 60], [55, 59, 62, 65]], bass: [41, 40, 38, 43],
    beat(t, bar, beat, spb, m) {
      const ch = m.bars[bar % 4];
      if (beat === 0) ch.forEach((n, i) => ep(t + i * 0.02, n, spb * 3.5));
      if (beat === 2) ch.slice(1).forEach((n, i) => ep(t + spb * 0.66 + i * 0.015, n + 12, spb * 0.8, 0.035));
      tone(t, m.bass[bar % 4] - 12 + [0, 7, 12, 7][beat], spb * 0.9, { type: "triangle", vol: 0.12, release: 0.2, filter: 600 });
      noise(t, 0.18, { vol: 0.02, hp: 5000 }); noise(t + spb * 0.66, 0.1, { vol: 0.012, hp: 7000 });
    } },
  heist: { bpm: 104, bars: [[50, 53, 57], [50, 53, 57], [48, 51, 55], [46, 50, 53]],
    beat(t, bar, beat, spb, m) {
      const ch = m.bars[bar % 4];
      const root = ch[0] - 12;
      tone(t, root, spb * 0.4, { type: "triangle", vol: 0.14, release: 0.1, filter: 500 });
      tone(t + spb / 2, root + (beat % 2 ? 7 : 12), spb * 0.3, { type: "triangle", vol: 0.1, release: 0.08, filter: 500 });
      if (beat === 1 || beat === 3) ch.forEach((n) => tone(t, n + 12, 0.08, { type: "square", vol: 0.018, release: 0.1, filter: 2400 }));
      if (beat === 0 && bar % 2 === 0) tone(t + spb * 1.5, ch[2] + 24, 0.3, { vol: 0.03, release: 0.5 });
      noise(t, 0.05, { vol: 0.03, hp: 8000 }); noise(t + spb / 2, 0.04, { vol: 0.02, hp: 9000 });
      if (beat === 0 || beat === 2) kick(t, 0.25);
    } },
  danger: { bpm: 60, bars: [[38, 39], [38, 44]],
    beat(t, bar, beat, spb, m) {
      if (beat === 0) { const ch = m.bars[bar % 2]; ch.forEach((n) => tone(t, n, spb * 4, { type: "sawtooth", vol: 0.03, attack: 1.2, release: 2, filter: 300 })); }
      if (beat === 0 || beat === 2) { kick(t, 0.35); kick(t + 0.22, 0.2); }
      if (beat === 3 && bar % 2 === 1) tone(t, 74 + (bar % 4 === 1 ? 1 : 0), 0.6, { vol: 0.02, release: 1.5 });
    } },
  reveal: { bpm: 66, bars: [[57, 60, 64, 71], [53, 57, 60, 67], [55, 59, 62, 69], [52, 56, 59, 64]],
    beat(t, bar, beat, spb, m) {
      const ch = m.bars[bar % 4];
      [0, 1, 2, 3, 2, 1].forEach((k, i) => tone(t + i * spb / 6 * 4 / 4, ch[k] + 12, spb * 0.9, { vol: beat % 2 ? 0.03 : 0.045, attack: 0.004, release: 0.9 }));
      if (beat === 0) tone(t, ch[0] - 12, spb * 4, { type: "triangle", vol: 0.09, attack: 0.5, release: 1.5, filter: 400 });
    } },
  warm: { bpm: 68, bars: [[48, 55, 64, 67], [47, 55, 62, 67], [45, 52, 60, 64], [41, 53, 57, 65]],
    beat(t, bar, beat, spb, m) {
      const ch = m.bars[bar % 4];
      ep(t, ch[(beat + 1) % 4] + 12, spb * 1.5, 0.05);
      if (beat === 0) { tone(t, ch[0] - 12, spb * 4, { type: "triangle", vol: 0.1, attack: 0.05, release: 1.5, filter: 500 }); ch.slice(1).forEach((n) => ep(t + 0.03, n, spb * 3.5, 0.04)); }
      if (beat === 2 && bar % 2 === 1) ep(t + spb / 2, ch[3] + 24, spb, 0.03);
    } },
};

function startMood(mood) {
  const m = MOODS[mood];
  if (!m) return null;
  const bus = ctx.createGain();
  bus.gain.value = 0;
  bus.gain.setTargetAtTime(1, ctx.currentTime, 0.8);
  const prev = musicBus;
  let stopped = false, beatNo = 0;
  const spb = 60 / m.bpm;
  let next = ctx.currentTime + 0.1;
  const tick = () => {
    if (stopped) return;
    while (next < ctx.currentTime + 0.6) {
      const bar = Math.floor(beatNo / 4), beat = beatNo % 4;
      try { m.beat(next, bar, beat, spb, m); } catch {}
      next += spb; beatNo++;
    }
  };
  const iv = setInterval(tick, 150);
  tick();
  void prev; void bus;
  return { mood, stop() { stopped = true; clearInterval(iv); } };
}

export function play(mood) {
  wanted = mood;
  if (!enabled || !ensure() || ctx.state !== "running") return;
  if (cur && cur.mood === mood) return;
  const old = cur;
  if (old) {
    musicBus.gain.setTargetAtTime(0, ctx.currentTime, 0.4);
    setTimeout(() => { old.stop(); }, 900);
    setTimeout(() => { if (cur && cur.mood === mood) musicBus.gain.setTargetAtTime(0.16 * duck, ctx.currentTime, 0.6); }, 950);
    cur = { mood, stop() {} };
    setTimeout(() => { if (wanted === mood && enabled) { cur = startMood(mood); } }, 950);
  } else {
    musicBus.gain.setTargetAtTime(0.16 * duck, ctx.currentTime, 0.6);
    cur = startMood(mood);
  }
}
export function stop() { if (cur) { cur.stop(); cur = null; } }
export function setEnabled(v) {
  enabled = v;
  if (!v) { if (ctx) musicBus.gain.setTargetAtTime(0, ctx.currentTime, 0.2); setTimeout(() => { if (!enabled) stop(); }, 500); }
  else if (wanted) { stop(); play(wanted); }
}
export function setDuck(on) {
  duck = on ? 0.35 : 1;
  if (ctx && musicBus) musicBus.gain.setTargetAtTime(enabled ? 0.16 * duck : 0, ctx.currentTime, 0.25);
}
// 効果音（音楽を切っていても鳴らす）
export function sfx(kind) {
  if (!ensure() || ctx.state !== "running") return;
  sfxAt(kind, ctx.currentTime + 0.02);
}
function sfxAt(kind, t) {
  const out = master;
  if (kind === "ok") [72, 76, 79, 84].forEach((n, i) => tone(t + i * 0.09, n, 0.25, { vol: 0.12, release: 0.6, out }));
  if (kind === "ng") { tone(t, 45, 0.25, { type: "square", vol: 0.05, release: 0.15, filter: 900, out }); tone(t + 0.12, 44, 0.3, { type: "square", vol: 0.05, release: 0.2, filter: 900, out }); }
  if (kind === "hint") [76, 81].forEach((n, i) => tone(t + i * 0.12, n, 0.2, { vol: 0.08, release: 0.5, out }));
  if (kind === "page") noise(t, 0.08, { vol: 0.04, hp: 3000, out });
  if (kind === "big") { tone(t, 38, 1.5, { type: "sawtooth", vol: 0.08, attack: 0.01, release: 1.2, filter: 400, out }); kick(t, 0.6); }
}

/** 動画づくり用: 音楽（"mood:cafe" など）か効果音（"sfx:ok" など）を音声ファイル（WAV の base64）に書き出す。
 *  音楽は4小節のくり返しを cycles 回ぶん＋響きの残り。返す loopSec ごとに重ねて置けば切れ目なくつながる */
export async function renderOffline(what, { cycles = 4, sr = 48000 } = {}) {
  const [kind, name] = what.split(":");
  let seconds = 3, loopSec = 0;
  if (kind === "mood") { const m = MOODS[name]; loopSec = (60 / m.bpm) * 16 * cycles; seconds = loopSec + 4; }
  const live = { ctx, master, musicBus, verb };
  const off = new OfflineAudioContext(2, Math.ceil(sr * seconds), sr);
  ctx = off;
  ({ m: master, bus: musicBus, v: verb } = buildGraph(off));
  try {
    if (kind === "mood") {
      const m = MOODS[name], spb = 60 / m.bpm;
      for (let b = 0; b < 16 * cycles; b++) m.beat(b * spb, Math.floor(b / 4), b % 4, spb, m);
    } else sfxAt(name, 0.02);
  } finally {
    ({ ctx, master, musicBus, verb } = live);
  }
  const buf = await off.startRendering();
  const L = buf.getChannelData(0), R = buf.getChannelData(1), n = L.length;
  const bytes = new Uint8Array(44 + n * 4), dv = new DataView(bytes.buffer);
  const w = (o, str) => { for (let i = 0; i < str.length; i++) bytes[o + i] = str.charCodeAt(i); };
  w(0, "RIFF"); dv.setUint32(4, 36 + n * 4, true); w(8, "WAVEfmt "); dv.setUint32(16, 16, true); dv.setUint16(20, 1, true); dv.setUint16(22, 2, true);
  dv.setUint32(24, sr, true); dv.setUint32(28, sr * 4, true); dv.setUint16(32, 4, true); dv.setUint16(34, 16, true); w(36, "data"); dv.setUint32(40, n * 4, true);
  for (let i = 0; i < n; i++) { dv.setInt16(44 + i * 4, Math.max(-1, Math.min(1, L[i])) * 32767, true); dv.setInt16(46 + i * 4, Math.max(-1, Math.min(1, R[i])) * 32767, true); }
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return { wav: btoa(bin), loopSec };
}
