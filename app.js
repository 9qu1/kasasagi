// 喫茶カササギ、最後の大仕事 — 画面
/* global io */
import * as bgm from "./bgm.js?v=55ddd42";

const $ = (s) => document.querySelector(s);
function el(tag, props = {}, kids = []) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k === "class") e.className = v;
    else if (k === "text") e.textContent = v;
    else if (k === "html") e.innerHTML = v;
    else if (k.startsWith("on")) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? "" : v);
  }
  for (const c of [].concat(kids)) if (c != null && c !== false) e.append(c);
  return e;
}

if (typeof io === "undefined") {
  document.body.prepend(el("div", { class: "box center", style: "margin:40px 16px" }, [el("p", { text: "サーバーにつながりませんでした。少し待ってから読み込み直してね" }), el("button", { class: "btn primary", text: "読み込み直す", onclick: () => location.reload() })]));
  throw new Error("socket.io が読み込めませんでした");
}

const MY_BUILD = document.querySelector('meta[name="build"]')?.content || "";
const params = new URLSearchParams(location.search);
const SLOT = (params.get("slot") || "").replace(/[^a-z0-9]/gi, "").slice(0, 8);   // テスト用: 同じブラウザで別の人
const K = (k) => `ks.${k}${SLOT ? "." + SLOT : ""}`;
const store = {
  get() { try { return JSON.parse(localStorage.getItem(K("seat")) || "{}"); } catch { return {}; } },
  set(o) { try { localStorage.setItem(K("seat"), JSON.stringify({ ...store.get(), ...o })); } catch {} },
  clear() { try { localStorage.removeItem(K("seat")); } catch {} },
};
const pref = {
  get(k, d) { try { const v = localStorage.getItem(K("pref." + k)); return v == null ? d : v === "1"; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(K("pref." + k), v ? "1" : "0"); } catch {} },
};
const socket = io({ reconnectionDelay: 500, reconnectionDelayMax: 2000, auth: { build: MY_BUILD } });

let V = null;
if (params.has("rec")) window.__ks = { get V() { return V; } };   // 動画づくり（tools/record）が画面の状態を読む用
let clockOffset = 0;
let superseded = false;
let voiceOn = pref.get("voice", true);
let musicOn = pref.get("music", true);
bgm.setEnabled(musicOn);

// ── 知らせ・二度押し ───────────────────────────────────────────
let toastTimer = null;
function toast(msg, ms = 2600) {
  if (!msg) return;
  const t = $("#toast");
  t.textContent = msg;
  t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (t.hidden = true), ms);
}
/** 1回目で「もう一度タップで…」、2回目で実行（押し間違い防止） */
function armed(btn, armedText, action) {
  let on = false, t = null;
  const reset = () => { if (!on) return; on = false; clearTimeout(t); btn.classList.remove("armed"); btn.textContent = btn.dataset.normal; };
  btn.addEventListener("click", () => {
    if (btn.disabled) return;
    if (!on) { on = true; btn.dataset.normal = btn.textContent; btn.textContent = armedText; btn.classList.add("armed"); t = setTimeout(reset, 3000); }
    else { reset(); action(); }
  });
  return btn;
}

// ── 送信 ──（★名前は emit。send だとボタンの変数名とぶつかる）
function emitAck(ev, payload, { onOk, onFail } = {}) {
  if (!socket.connected) { toast("📡 つながってから、もう一度押してね"); onFail?.(); return false; }
  socket.timeout(6000).emit(ev, payload, (err, res) => {
    if (err) { toast("📡 送れませんでした。もう一度押してね"); resync(true); onFail?.(); return; }
    if (!res?.ok) {
      if (res?.error) toast(res.error);
      if (res?.rejoin) resync();
      onFail?.(res);
      return;
    }
    onOk?.(res);
  });
  return true;
}
const withBtn = (btn, ev, payload, onOk) => { btn.disabled = true; emitAck(ev, payload, { onOk: (r) => { btn.disabled = false; onOk?.(r); }, onFail: () => { btn.disabled = false; } }); };

// ── 部屋に入る・戻る ─────────────────────────────────────────
function enterRoom(res) {
  store.set({ code: res.code, token: res.token, id: res.id });
  if (location.search) history.replaceState(null, "", location.pathname + (SLOT ? `?slot=${SLOT}` : ""));
  homeMsg = "";
  if (V && V.code === res.code) render(); else resync();
}
function goHome(msg) {
  store.clear();
  V = null;
  bgm.stop();
  stopVoice();
  homeMsg = msg || "";
  render();
  if (msg) toast(msg, 4500);
}
function roomGone() {
  let why = "部屋が終わっていました";
  try { if (sessionStorage.getItem("ks.restarted")) { why = "サーバーの更新で部屋が終わりました。作り直してね"; sessionStorage.removeItem("ks.restarted"); } } catch {}
  goHome(why);
}

let lastRecycleAt = 0, lastRxAt = Date.now();
socket.io.on("packet", () => (lastRxAt = Date.now()));
socket.io.on("ping", () => (lastRxAt = Date.now()));
function resync(watch = false) {
  const s = store.get();
  if (!s.token || !s.code || superseded) return;
  if (!socket.connected) { socket.connect(); return; }
  const sentAt = Date.now();
  let acked = false;
  socket.emit("room:rejoin", { code: s.code, token: s.token }, (res) => {
    acked = true;
    if (res?.ok) { store.set({ id: res.id }); return; }
    if (res?.gone) roomGone();
  });
  if (!watch) return;
  setTimeout(() => {
    if (acked || lastRxAt > sentAt) return;
    if (!superseded && store.get().token && socket.connected && document.visibilityState === "visible" && Date.now() - lastRecycleAt > 15000) {
      lastRecycleAt = Date.now();
      socket.disconnect().connect();
    }
  }, 5000);
}
socket.on("connect", () => { netUp(); resync(); });
document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") resync(true); });
window.addEventListener("focus", () => resync(true));
window.addEventListener("online", () => resync(true));
setInterval(() => { if (document.visibilityState === "visible") resync(); }, 12000);

socket.on("state", (st) => {
  lastRxAt = Date.now();
  netUp();
  clockOffset = st.now - Date.now();
  if (V && V.phase === "lobby" && st.phase !== "lobby") window.kazoe?.("play"); // 遊ばれた回数
  V = st;
  render();
});
socket.on("kicked", () => goHome("ホストが部屋から外しました"));
socket.on("hello", ({ build } = {}) => {
  if (!build || !MY_BUILD || MY_BUILD === "__BUILD__" || build === MY_BUILD) return;
  try { if (sessionStorage.getItem("ks.reloadedFor") === build) return; sessionStorage.setItem("ks.reloadedFor", build); } catch { return; }
  location.reload();
});
socket.on("server:restart", () => {
  try { sessionStorage.setItem("ks.restarted", "1"); } catch {}
  toast("サーバーを更新しています（部屋は作り直しになります）", 6000);
});

let netDownAt = 0, netShown = false, netTimer = null;
function netDown() {
  if (!store.get().token || superseded || netDownAt) return;
  netDownAt = Date.now();
  netTimer = setTimeout(() => { if (!netDownAt || superseded) return; netShown = true; $("#netBar").hidden = false; }, 1500);
}
function netUp() {
  clearTimeout(netTimer);
  const was = netShown;
  netDownAt = 0; netShown = false;
  $("#netBar").hidden = true;
  if (was) toast("つながりました！");
}
socket.on("disconnect", (reason) => {
  if (reason === "io server disconnect" && store.get().token) { superseded = true; netUp(); $("#takeover").hidden = false; return; }
  netDown();
});
socket.on("connect_error", () => netDown());
$("#btnRetake").addEventListener("click", () => { superseded = false; $("#takeover").hidden = true; if (socket.connected) resync(); else socket.connect(); });
$("#btnTakeoverHome").addEventListener("click", () => { superseded = false; $("#takeover").hidden = true; goHome(); if (!socket.connected) socket.connect(); });
if (params.has("netbar")) $("#netBar").hidden = false;

// ── 音 ─────────────────────────────────────────────────────
const voice = new Audio();
voice.preload = "auto";
let unlocked = false;
function unlockAudio() {
  if (unlocked) return;
  unlocked = true;
  bgm.unlock();
  // iOS: 最初のタップの中で一度鳴らしておくと、あとから自動で再生できる
  try { voice.src = "data:audio/mp3;base64,SUQzBAAAAAAAI1RTU0UAAAAPAAADTGF2ZjU4Ljc2LjEwMAAAAAAAAAAAAAAA//tQxAADB8AhSmxhIIEVCSiJrDCQBTcu3UrAIwUdkRgQbFAZC1CQEwTJ9mjRvBA4UOLD8nKVOWfh+UlK3z/177OXrfOdKl7pyn3Xf//WreyTRUoAWgBgkOAGbZHBgG1OF6zM82DWbZaUmMBptgQhGjsyYqc9ae9XFz280948NMBWInljyzsNRFLPWdnZGWrddDsjK1unuSrVN9jJsK8KuQtQCtMBjCEtImISdNKJOopIpBFpNSMbIHCSRpRR5iakjTiyzLhchUUBwCgyKiweBv/7UsQbg8isVNoMPMjAAAA0gAAABEVFGmgqK////9bP/6XCykxBTUUzLjEwMKqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqqq"; voice.play().catch(() => {}); } catch {}
}
document.addEventListener("pointerdown", unlockAudio, { once: false });
let voiceUrlNow = "";
function playVoice(url) {
  stopVoice();
  if (!url || !voiceOn) return;
  voiceUrlNow = url;
  voice.src = url;
  voice.currentTime = 0;
  voice.play().then(() => bgm.setDuck(true)).catch(() => {});
}
function stopVoice() { try { voice.pause(); } catch {} voiceUrlNow = ""; bgm.setDuck(false); }
voice.addEventListener("ended", () => bgm.setDuck(false));
voice.addEventListener("pause", () => bgm.setDuck(false));

// ── 画像（まだ無い絵は、雰囲気の絵文字で代わりに） ─────────────────
const IMG_EMOJI = { key: "🌙", cafe: "☕", master: "👴", mansion: "🏰", doorman: "🎩", hall: "🥂", study: "🗄️", photo: "📷", kurosaki: "🍷", cellar: "🍾", reveal: "✨", ending: "🌅" };
function pic(key, big) {
  const box = el("div", { class: "pic" });
  if (key) {
    box.append(el("div", { class: "ph", text: IMG_EMOJI[key] || "" }));
    const im = el("img", { src: `img/${key}.webp`, alt: "" });
    im.addEventListener("error", () => im.remove());
    box.append(im);
  }
  if (big) box.append(el("div", { class: "big", text: big }));
  return box;
}

// ── 描画 ───────────────────────────────────────────────────
let homeMsg = "";
let builtKey = "";       // 画面の作り直しの鍵（同じ場面のまま state が届いたときは部分だけ直す）
let ui = {};             // 作った画面の部品

function render() {
  const app = $("#app");
  const s = store.get();
  if (!V || !s.token) {
    if (builtKey !== "home") { app.replaceChildren(home()); builtKey = "home"; }
    return;
  }
  if (V.phase === "lobby") {
    stopVoice();
    bgm.play("cafe");
    const key = `lobby`;
    if (builtKey !== key) { app.replaceChildren(); ui = {}; builtKey = key; buildLobby(app); }
    updateLobby();
    return;
  }
  const st = V.step;
  if (!st) return;
  bgm.play(st.bgm || "cafe");
  const key = `game:${V.gameNo}:${st.id}:${st.seq}`;
  if (builtKey !== key) {
    stopVoice();
    app.replaceChildren();
    ui = {};
    builtKey = key;
    app.append(header());
    if (st.type === "scene") buildScene(app, st);
    else if (st.type === "puzzle" || st.type === "choice") buildPuzzle(app, st);
    else if (st.type === "vote") buildVote(app, st);
    else if (st.type === "final") buildFinal(app, st);
    window.scrollTo(0, 0);
  }
  updateHeader();
  if (st.type === "scene") updateScene(st);
  else if (st.type === "puzzle" || st.type === "choice") updatePuzzle(st);
  else if (st.type === "vote") updateVote(st);
}

// ── トップ ──
function home() {
  const code = (params.get("r") || "").replace(/[^0-9]/g, "").slice(0, 4);
  const frag = el("div");
  frag.append(el("div", { class: "hero" }, [el("img", { src: "img/key.webp", alt: "", onerror: (e) => e.target.remove() })]));
  frag.append(el("div", { class: "title-block" }, [
    el("div", { class: "sub", text: "協力謎解き ・ 約60分 ・ 4〜5人" }),
    el("h1", { html: "喫茶カササギ、<br>最後の大仕事" }),
    el("p", { text: "伝説の詐欺師集団に、5年ぶりの招集がかかった。" }),
  ]));
  if (homeMsg) frag.append(el("div", { class: "invite", text: homeMsg }));
  const name = el("input", { maxlength: "10", placeholder: "あなたの名前", value: localStorage.getItem(K("name")) || "" });
  const codeIn = el("input", { inputmode: "numeric", maxlength: "4", placeholder: "部屋の番号（4けた）", value: code });
  const saveName = () => { try { localStorage.setItem(K("name"), name.value.trim()); } catch {} };
  const create = el("button", { class: "btn primary wide", text: "部屋をつくる" });
  create.addEventListener("click", () => { unlockAudio(); saveName(); withBtn(create, "room:create", { name: name.value }, enterRoom); });
  const join = el("button", { class: "btn primary", text: "入る" });
  join.addEventListener("click", () => { unlockAudio(); saveName(); withBtn(join, "room:join", { name: name.value, code: codeIn.value }, enterRoom); });
  if (code) frag.append(el("div", { class: "invite", text: `部屋 ${code} に招待されています。名前を入れて「入る」を押してね。` }));
  frag.append(el("div", { class: "box stack" }, [
    el("h3", { text: "あなたの名前" }), name,
  ]));
  frag.append(el("div", { class: "box stack" }, code ? [
    el("h3", { text: "部屋に入る" }), el("div", { class: "row" }, [el("div", { class: "grow" }, codeIn), join]),
  ] : [
    el("h3", { text: "はじめる人（ホスト）" }), create,
    el("h3", { text: "誘われた人" }), el("div", { class: "row" }, [el("div", { class: "grow" }, codeIn), join]),
  ]));
  frag.append(el("p", { class: "muted small center", text: "Discord などで通話をつなぎながら、それぞれのスマホかPCで遊びます。声と音楽が出ます。" }));
  return frag;
}

// ── ロビー ──
function buildLobby(app) {
  app.append(el("div", { class: "title-block", style: "margin:24px 0 8px" }, [el("div", { class: "sub", text: "喫茶カササギ、最後の大仕事" }), el("h1", { text: "集合" })]));
  // 招待リンクはこのページの場所から（本番は https://9qu1.com/kasasagi/・手元は /）
  const url = `${location.origin}${location.pathname.replace(/[^/]*$/, "")}?r=${V.code}`;
  const share = el("button", { class: "btn wide", text: "🔗 招待リンクをコピー" });
  share.addEventListener("click", async () => {
    try { await navigator.clipboard.writeText(url); toast("コピーしました"); } catch { prompt("このリンクを送ってね", url); }
  });
  app.append(el("div", { class: "box stack center" }, [el("div", { class: "muted small", text: "部屋の番号" }), el("div", { class: "code-big", text: V.code }), share]));
  ui.players = el("div", { class: "players" });
  app.append(el("div", { class: "box" }, [el("h3", { text: "集まった仲間" }), ui.players, el("p", { class: "muted small", text: "4〜5人がおすすめ（3人でも遊べます）" })]));
  ui.roles = el("div", { class: "roles" });
  app.append(el("div", { class: "box" }, [el("h3", { text: "あなたの役を選ぶ" }), el("p", { class: "muted small", text: "選ばなかった人には、残りの役が自動で決まります。役ごとに、見える手がかりが変わります。" }), ui.roles]));
  ui.kMode = el("input", { type: "checkbox" });
  ui.kMode.addEventListener("change", () => emitAck("room:settings", { kMode: ui.kMode.checked }, { onFail: () => updateLobby() }));
  ui.hostBox = el("div", { class: "box stack" }, [
    el("h3", { text: "ホストの設定" }),
    el("label", { class: "toggle" }, [ui.kMode, el("span", { text: "仕掛け人「K」あり（おすすめ）" })]),
    el("p", { class: "muted small", text: "Kありだと、誰か1人にだけ秘密の役目が届きます（3人以上のとき）。" }),
  ]);
  app.append(ui.hostBox);
  const test = el("button", { class: "btn wide", text: "🔊 音のテスト" });
  test.addEventListener("click", () => { unlockAudio(); bgm.sfx("ok"); playVoice(V.testVoice); });
  ui.start = el("button", { class: "btn primary wide", text: "▶ 仕事を始める" });
  armed(ui.start, "もう一度押すと始まります", () => withBtn(ui.start, "game:start", {}));
  ui.wait = el("p", { class: "muted center" });
  app.append(el("div", { class: "box stack" }, [soundRow(), ui.start, ui.wait]));
  const leave = el("button", { class: "btn ghost small", text: "部屋を出る" });
  leave.addEventListener("click", () => { if (socket.connected) socket.emit("room:leave", {}); goHome(); });
  app.append(el("div", { class: "center" }, leave));
}
function soundRow() {
  const v = el("label", { class: "toggle" }, [el("input", { type: "checkbox", checked: voiceOn, onchange: (e) => { voiceOn = e.target.checked; pref.set("voice", voiceOn); if (!voiceOn) stopVoice(); updateHeader(); } }), el("span", { text: "声を出す" })]);
  const m = el("label", { class: "toggle" }, [el("input", { type: "checkbox", checked: musicOn, onchange: (e) => { musicOn = e.target.checked; pref.set("music", musicOn); bgm.setEnabled(musicOn); unlockAudio(); updateHeader(); } }), el("span", { text: "音楽を流す" })]);
  return el("div", { class: "row", style: "gap:20px;justify-content:center" }, [v, m]);
}
function updateLobby() {
  const me = V.me;
  ui.players.replaceChildren(...V.players.map((p) => {
    const r = V.roles.find((x) => x.id === p.role);
    return el("span", { class: `chip${p.connected ? "" : " off"}${p.id === me.id ? " me" : ""}` }, [el("span", { class: "dot" }), `${p.isHost ? "👑 " : ""}${p.name}${r ? ` ${r.icon}` : ""}`]);
  }));
  ui.roles.replaceChildren(...V.roles.map((r) => {
    const holder = V.players.find((p) => p.role === r.id);
    const mine = holder && holder.id === me.id;
    const b = el("button", { class: `role-card${mine ? " mine" : holder ? " taken" : ""}` }, [
      el("span", { class: "ic", text: r.icon }),
      el("span", {}, [el("b", { text: r.name }), el("span", { class: "muted small", text: `　${r.title}` }), el("div", { class: "small", style: "color:var(--ink2);margin-top:2px", text: r.skill })]),
      el("span", { class: "who", text: holder ? (mine ? "あなた" : holder.name) : "" }),
    ]);
    b.addEventListener("click", () => emitAck("room:role", { role: r.id }));
    return b;
  }));
  ui.kMode.checked = !!V.settings.kMode;
  ui.kMode.disabled = !me.isHost;
  ui.hostBox.hidden = !me.isHost;
  ui.start.hidden = !me.isHost;
  ui.wait.textContent = me.isHost ? "" : "ホストが始めるのを待っています…";
}

// ── 上の帯 ──
function header() {
  const h = el("div", { class: "hdr" });
  ui.hdrTitle = el("div", { class: "ch" });
  ui.clock = el("span", { class: "clock" });
  ui.vBtn = el("button", { class: "icon-btn", title: "声", text: "🗣️", onclick: () => { voiceOn = !voiceOn; pref.set("voice", voiceOn); if (!voiceOn) stopVoice(); updateHeader(); } });
  ui.mBtn = el("button", { class: "icon-btn", title: "音楽", text: "🎵", onclick: () => { musicOn = !musicOn; pref.set("music", musicOn); bgm.setEnabled(musicOn); unlockAudio(); updateHeader(); } });
  ui.mem = el("div", { class: "mem" });
  ui.prog = el("i");
  const logBtn = el("button", { class: "icon-btn", title: "これまでの記録", text: "📜", onclick: openLog });
  h.append(el("div", { class: "top" }, [ui.hdrTitle, ui.clock, logBtn, ui.vBtn, ui.mBtn]), ui.mem, el("div", { class: "progress" }, ui.prog));
  return h;
}
function updateHeader() {
  if (!ui.hdrTitle || !V || !V.step) return;
  ui.hdrTitle.replaceChildren(el("small", { text: V.step.chapter }), V.step.title);
  ui.vBtn.classList.toggle("off", !voiceOn);
  ui.mBtn.classList.toggle("off", !musicOn);
  ui.mem.replaceChildren(...V.players.map((p) => {
    const r = V.roles.find((x) => x.id === p.role);
    return el("span", { class: `chip${p.connected ? "" : " off"}${p.id === V.me.id ? " me" : ""}` }, [el("span", { class: "dot" }), `${r ? r.icon : ""}${p.name}${p.isHost ? "👑" : ""}`]);
  }));
  if (V.progress) ui.prog.style.width = `${Math.round(((V.progress.index + 1) / V.progress.total) * 100)}%`;
  tickClock();
}
function fmt(ms) { const s = Math.max(0, Math.floor(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; }
function tickClock() { if (ui.clock && V && V.startedAt) ui.clock.textContent = "⏱ " + fmt(Date.now() + clockOffset - V.startedAt); }
setInterval(tickClock, 1000);

// ── 読み物 ──
function slideKey(st) { return K(`slide.${V.code}.${V.gameNo}.${st.id}`); }
function getSlide(st) { try { return Math.min(st.slides.length - 1, Number(sessionStorage.getItem(slideKey(st)) || 0)); } catch { return 0; } }
function setSlide(st, i) { try { sessionStorage.setItem(slideKey(st), String(i)); } catch {} }
function buildScene(app, st) {
  ui.sceneBox = el("div", { class: "scene" });
  ui.idx = getSlide(st);
  ui.back = el("button", { class: "btn", text: "◀" });
  ui.count = el("span", { class: "count" });
  ui.next = el("button", { class: "btn primary grow" });
  ui.waitLine = el("div", { class: "waitline" });
  ui.force = el("button", { class: "btn ghost small", text: "（ホスト）全員そろったことにして進む" });
  armed(ui.force, "もう一度押すと進みます", () => withBtn(ui.force, "game:force", { seq: st.seq }));
  ui.back.addEventListener("click", () => { if (ui.idx > 0) { ui.idx--; showSlide(st, true); } });
  ui.next.addEventListener("click", () => {
    unlockAudio();
    if (ui.idx < st.slides.length - 1) { ui.idx++; showSlide(st, true); return; }
    const amReady = V.step.ready.includes(V.me.id);
    withBtn(ui.next, "game:ready", { seq: st.seq, off: amReady });
  });
  app.append(ui.sceneBox, el("div", { class: "nav", style: "margin-top:12px" }, [ui.back, ui.count, ui.next]), el("div", { style: "margin-top:10px" }, ui.waitLine), el("div", { class: "center", style: "margin-top:6px" }, ui.force));
  showSlide(st, false);
}
function showSlide(st, user) {
  const sl = st.slides[ui.idx];
  setSlide(st, ui.idx);
  if (user) bgm.sfx("page");
  ui.sceneBox.replaceChildren(...slideView(sl));
  ui.sceneBox.querySelector(".say")?.addEventListener("click", () => ui.next.click());
  if (sl.big && user) bgm.sfx("big");
  playVoice(sl.voice);
  updateScene(V.step);
  if (user) window.scrollTo({ top: 0, behavior: "smooth" });
}
function slideView(sl) {
  const cls = { kuro: "kuro", door: "door", youth: "youth", k: "k" }[sl.s] || "";
  switch (sl.kind) {
    case "rules": return [el("div", { class: "rules" }, [el("h2", { text: "あそびかた" }), el("ol", {}, sl.lines.map((t) => el("li", { text: t })))])];
    case "role": return [el("div", { class: "role-reveal" }, [
      el("div", { class: "muted small", text: `${sl.name}さん、あなたの役は——` }),
      el("div", { class: "ic", text: sl.role.icon }), el("h2", { text: sl.role.name }),
      el("div", { class: "ttl", text: `${sl.role.kana}／${sl.role.title}` }),
      el("div", { class: "skill", text: sl.role.skill }),
      el("div", { class: "story" }, [...sl.role.story.map((t) => el("p", { text: t })), el("p", { class: "muted", text: "初めて店の扉を開けたとき、マスターは何か一言だけ言って笑った。その言葉が、泣きたくなるほど温かかったのを覚えている。" })]),
      el("p", { class: "small", style: "color:var(--amber2);margin:12px 0 0", text: "この役のことは、仲間に話してもOK。" }),
    ])];
    case "ksecret": return [el("div", { class: "secret" }, [...sl.lines.map((t) => el("p", { text: t })), el("p", { class: "small", style: "color:#ff9c8a", text: "この画面は、あなたにしか見えていません。" })])];
    case "kletter": return [pic("cafe"), el("div", { class: "kmsg" }, [el("div", { class: "from" }, [el("span", { class: "av", text: "K" }), "差出人：K"]), el("p", { text: sl.t })])];
    case "mletter": return [el("div", { class: "paper" }, [el("div", { class: "to", text: `${sl.name}（${sl.roleName}）へ` }), ...sl.lines.map((t) => el("div", { text: t })), el("div", { class: "sign", text: "——笠崎源一郎" })]), el("p", { class: "muted small center", text: "この手紙は、あなたにだけ届いています。" })];
    case "kname": return [pic("master"), el("div", { class: "kname" }, [el("div", { class: "muted", text: "Kの正体は" }), el("div", { class: "n", text: `${sl.name}さん` }), el("div", { class: "muted", text: sl.roleName })])];
    case "kwords": return [el("div", { class: "box" }, [el("h3", { text: `${sl.name}さんが会話にまぜていた「指令の言葉」` }), el("table", { class: "vtable" }, sl.rows.map((r) => el("tr", {}, [el("td", { text: r.chapter }), el("td", { class: "kw", text: `「${r.word}」` }), el("td", { class: r.said ? "hit" : "muted", text: r.said ? "言えた" : "言えなかった" })]))), el("p", { class: "muted small", style: "margin:10px 0 0", text: "誰かが言っていたの、覚えてる？" })])];
    case "votes": return [el("div", { class: "box" }, [el("h3", { text: "みんなの投票" }), el("table", { class: "vtable" }, sl.rows.map((r) => el("tr", {}, [el("td", { text: `${r.name}${r.isK ? "（K）" : ""}` }), el("td", { text: "→" }), el("td", { class: r.hit ? "hit" : "", text: r.target + (r.hit ? " ✓" : "") })]))), el("div", { class: "verdict", text: sl.verdict })])];
    default: return [pic(sl.img, sl.big), el("div", { class: "say" }, [sl.name ? el("span", { class: `who ${cls}`, text: sl.name }) : null, el("p", { text: sl.t })])];
  }
}
function updateScene(st) {
  if (!ui.next) return;
  const last = ui.idx >= st.slides.length - 1;
  const amReady = st.ready.includes(V.me.id);
  ui.back.disabled = ui.idx === 0;
  ui.count.textContent = `${ui.idx + 1} / ${st.slides.length}`;
  ui.next.textContent = last ? (amReady ? "✓ 準備OK（取り消す）" : "準備OK") : "次へ ▶";
  ui.next.classList.toggle("primary", !(last && amReady));
  const total = V.players.filter((p) => p.connected).length;
  const readyN = st.ready.filter((id) => V.players.some((p) => p.id === id && p.connected)).length;
  ui.waitLine.textContent = last || amReady ? (st.waiting.length ? `準備OK ${readyN}/${total}　まだ読んでいる人：${st.waiting.join("、")}` : "全員そろいました。次へ進みます…") : `準備OK ${readyN}/${total}`;
  ui.force.hidden = !(V.me.isHost && (last || amReady) && st.waiting.length);
}

// ── 謎 ──
function buildPuzzle(app, st) {
  const im = el("img", { src: `img/${st.img}.webp`, alt: "" });
  im.addEventListener("error", () => im.remove());
  app.append(el("div", { class: "qbanner" }, [im, el("div", { class: "cap" }, [el("small", { text: st.chapter }), el("h2", { text: st.title })])]));
  app.append(el("div", { class: "question", text: st.question }), el("p", { class: "lead", text: st.lead }));
  if (st.common) app.append(el("div", { class: "common" }, [el("b", { text: st.common.title }), el("ul", {}, st.common.list.map((t) => el("li", { text: t })))]));
  app.append(el("div", { class: "sec-title", text: "あなたの手がかり（あなたにしか見えていない）" }));
  for (const c of st.cards) app.append(clueCard(c));
  if (!st.cards.length) app.append(el("p", { class: "muted", text: "この謎では、あなたの手がかりはありません。仲間の話を聞いて、まとめ役になろう。" }));
  // K の極秘指令
  ui.kp = el("div");
  app.append(ui.kp);
  // ヒント
  app.append(el("div", { class: "sec-title", text: "ヒント（全員に見える）" }));
  ui.hints = el("div", { class: "hints" });
  ui.hintBtn = el("button", { class: "btn wide" });
  armed(ui.hintBtn, "もう一度押すとヒントを開きます", () => withBtn(ui.hintBtn, "game:hint", { seq: st.seq }));
  ui.giveup = el("button", { class: "btn ghost danger wide", text: "答えを見て先へ進む" });
  armed(ui.giveup, "本当に答えを見る？（もう一度）", () => withBtn(ui.giveup, "game:surrender", { seq: st.seq }));
  app.append(ui.hints, ui.hintBtn, el("div", { style: "margin-top:8px" }, ui.giveup));
  // 回答の記録
  app.append(el("div", { class: "sec-title", text: "みんなの回答" }));
  ui.feed = el("div", { class: "feed" });
  app.append(ui.feed);
  if (st.kMode) app.append(memoBox());
  // 回答欄（下に固定）
  const bar = el("div", { class: "answer" });
  if (st.type === "puzzle") {
    ui.input = el("input", { placeholder: st.kind === "digits" ? "数字で答える" : "ひらがなで答える", inputmode: st.kind === "digits" ? "numeric" : "text", autocomplete: "off", maxlength: "20" });
    ui.submit = el("button", { class: "btn primary", text: "答える" });
    const go = () => {
      const text = ui.input.value.trim();
      if (!text) return toast("答えを入れてね");
      unlockAudio();
      withBtn(ui.submit, "game:answer", { seq: st.seq, text }, (r) => { if (!r.correct) { bgm.sfx("ng"); ui.input.select(); } });
    };
    ui.submit.addEventListener("click", go);
    ui.input.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.isComposing) go(); });
    bar.append(el("div", { class: "row" }, [el("div", { class: "grow" }, ui.input), ui.submit]));
  } else {
    bar.append(el("div", { class: "muted small", style: "margin-bottom:6px", text: "みんなで相談して、決まったら誰か1人が選ぶ（2回押すと決定）" }));
    const box = el("div", { class: "options" });
    for (const o of st.options) {
      const b = el("button", { class: "btn", text: o.label });
      armed(b, "これで決定？", () => { unlockAudio(); withBtn(b, "game:choose", { seq: st.seq, option: o.id }, (r) => { if (!r.correct) bgm.sfx("ng"); }); });
      box.append(b);
    }
    bar.append(box);
  }
  app.append(bar);
  ui.solvedShown = false;
  ui.feedN = -1;
}
function clueCard(c) {
  const card = el("div", { class: "clue" });
  card.append(el("div", { class: "ct" }, [el("span", { text: c.title }), el("small", { text: `${c.role.icon} ${c.role.name}${c.borrowed ? "（今日いない仲間の分）" : ""}` })]));
  for (const b of c.blocks) {
    if (b.p) card.append(el("p", { text: b.p }));
    if (b.quote) card.append(el("div", { class: "quote", text: `「${b.quote}」` }));
    if (b.list) card.append(el("ul", {}, b.list.map((t) => el("li", { text: t }))));
    if (b.img) { const im = el("img", { src: `img/${b.img}.webp`, alt: "" }); im.addEventListener("error", () => im.remove()); card.append(im); }
    if (b.word) card.append(el("div", { class: "memword", text: `「${b.word}」` }));
    if (b.grid) {
      const t = el("table", { class: `grid${b.marks ? " marks" : ""}` });
      t.append(el("tr", {}, [el("th"), ...b.grid[0].map((_, i) => el("th", { text: `${i + 1}列` }))]));
      b.grid.forEach((row, ri) => t.append(el("tr", {}, [el("th", { text: `${b.rows[ri]}行` }), ...row.map((x) => el("td", { text: x }))])));
      card.append(t);
    }
    if (b.bottle) {
      const x = b.bottle;
      card.append(el("div", { class: "bottle" }, [el("span", { class: "b", text: "🍷" }), el("div", {}, [el("div", { class: "nm", text: x.name }), el("div", { class: "small", text: `ヴィンテージ：${x.year}` }), el("div", { class: `mk ${x.mark ? "y" : "n"}`, text: x.mark ? "✔ 白いチョークの印あり" : "印なし" })]), el("div", { class: "tag" }, [el("div", { class: "small", text: "首の札" }), el("b", { text: x.tag })])]));
    }
  }
  return card;
}
function updatePuzzle(st) {
  if (!ui.feed) return;
  // 回答の記録（新しい順）
  if (ui.feedN !== st.attempts.length || ui.feedLast !== st.attempts.at(-1)?.at) {
    const grew = ui.feedN >= 0 && st.attempts.length > ui.feedN;
    ui.feedN = st.attempts.length;
    ui.feedLast = st.attempts.at(-1)?.at;
    ui.feed.replaceChildren(...st.attempts.slice().reverse().map((a) => {
      if (a.hint) return el("div", { class: "it hint", text: `💡 ${a.name}さんがヒント${a.hint}を開いた` });
      return el("div", { class: `it ${a.ok ? "ok" : "ng"}` }, [el("span", { class: "mark", text: a.ok ? "⭕ " : "✕ " }), `${a.name}：`, el("span", { class: "ans", text: `「${a.text}」` }), a.msg ? el("div", { class: "msg", text: `${a.msg.name ? a.msg.name + "「" : ""}${a.msg.t}${a.msg.name ? "」" : ""}` }) : null]);
    }));
    if (!st.attempts.length) ui.feed.append(el("p", { class: "muted small", text: "まだ誰も答えていません。" }));
    const lastA = st.attempts.at(-1);
    if (grew && lastA && lastA.hint) bgm.sfx("hint");
    else if (grew && lastA && !lastA.ok && lastA.name !== V.me.name) bgm.sfx("ng");
  }
  ui.hints.replaceChildren(...st.hints.map((h, i) => el("div", { class: "h" }, [el("b", { text: `ヒント${i + 1}` }), h])));
  const left = st.hintsTotal - st.hints.length;
  ui.hintBtn.textContent = left > 0 ? `💡 ヒントを見る（あと${left}つ）` : "ヒントはこれで全部";
  ui.hintBtn.disabled = left <= 0 || st.solved;
  ui.giveup.hidden = left > 0 || st.solved;
  // K の極秘指令（この章の「指令の言葉」と、ボタンで果たす指令）
  const kparts = [];
  if (st.kword) {
    const wb = el("button", { class: "btn danger", text: st.kword.said ? "✓ 言えた" : "言えた", disabled: st.kword.said });
    if (!st.kword.said) wb.addEventListener("click", () => withBtn(wb, "game:ksaid", {}, () => toast("言葉をまぜた。誰か気づいたかな……")));
    kparts.push(el("div", { class: "kpanel" }, [
      el("b", { text: `🗣️ 指令の言葉（${st.kword.no}つ目）` }),
      el("div", { class: "kword", text: `「${st.kword.word}」` }),
      el("p", { text: "この章のうちに、通話の会話の中で自然に言え。ほかの人にも言わせられたら、さらにごまかせる。" }),
      wb,
      el("div", { class: "small muted", style: "margin-top:6px", text: "この指令は、あなたにしか見えていません。言えたかどうかは自分で押してね。" }),
    ]));
  }
  if (st.k) {
    const kb = el("button", { class: "btn danger", text: st.k.isDone ? "✓ 完了" : st.k.button, disabled: st.k.isDone });
    if (!st.k.isDone) kb.addEventListener("click", () => withBtn(kb, "game:k", { flag: st.k.flag }, () => toast("指令を果たした。気づかれていない……はず。")));
    kparts.push(el("div", { class: "kpanel" }, [el("b", { text: `🤫 ${st.k.title}` }), el("p", { text: st.k.isDone ? st.k.done : st.k.text }), kb, el("div", { class: "small muted", style: "margin-top:6px", text: "この指令は、あなたにしか見えていません。" })]));
  }
  const kkey = JSON.stringify([st.kword, st.k?.isDone]);
  if (ui.kkey !== kkey) { ui.kkey = kkey; ui.kp.replaceChildren(...kparts); }
  // 正解
  if (st.solved && !ui.solvedShown) {
    ui.solvedShown = true;
    if (ui.input) ui.input.disabled = true;
    if (ui.submit) ui.submit.disabled = true;
    bgm.sfx(st.surrender ? "hint" : "ok");
    document.activeElement?.blur?.();
    $("#app").append(el("div", { class: "solved" }, el("div", { class: "in" }, [
      el("div", { class: "big", text: st.surrender ? "答え" : "正解！" }),
      el("div", { class: "ans", text: st.reveal }),
      el("div", { class: "by", text: st.surrender ? "答えを見て先へ進みます" : `${st.solvedBy}さんが解いた！` }),
    ])));
  }
}

// ── あやしいメモ（自分の端末にだけ残る。ゲームごとに別） ──
function memoBox() {
  const key = K(`memo.${V.code}.${V.gameNo}`);
  let val = "";
  try { val = localStorage.getItem(key) || ""; } catch {}
  const ta = el("textarea", { class: "memo", rows: "3", placeholder: "例）ミナトが急に「観覧車」って言った" });
  ta.value = val;
  ta.addEventListener("input", () => { try { localStorage.setItem(key, ta.value); } catch {} });
  return el("div", { class: "memo-box" }, [
    el("div", { class: "sec-title", text: "🕵️ あやしいメモ（自分にしか見えない）" }),
    el("p", { class: "small muted", style: "margin:0 0 6px", text: "この中の誰か1人が K。章ごとの「指令の言葉」を、こっそり会話にまぜています。気になった言葉と、言った人をメモしよう。" }),
    ta,
  ]);
}

// ── K 当て ──
function buildVote(app, st) {
  app.append(pic("master", "Kは、この中にいる。"));
  app.append(el("div", { class: "question", text: st.question }), el("p", { class: "lead", text: st.lead }));
  if (st.kWords?.length) app.append(el("div", { class: "common", style: "margin-bottom:12px" }, [el("b", { text: "K が会話にまぜていた「指令の言葉」" }), el("div", { class: "kwords" }, st.kWords.map((w, i) => el("span", { text: `${i + 1}. ${w}` })))]));
  app.append(memoBox());
  app.append(el("div", { class: "sec-title", text: "K だと思う人に投票" }));
  ui.cands = el("div", { class: "cands" });
  ui.vstat = el("p", { class: "waitline" });
  ui.vforce = el("button", { class: "btn ghost small", text: "（ホスト）ここで締め切る" });
  armed(ui.vforce, "もう一度押すと締め切ります", () => withBtn(ui.vforce, "game:force", { seq: st.seq }));
  app.append(ui.cands, ui.vstat, el("div", { class: "center" }, ui.vforce));
}
function updateVote(st) {
  if (!ui.cands) return;
  ui.cands.replaceChildren(...st.candidates.map((c) => {
    const b = el("button", { class: `btn${st.myVote === c.id ? " sel" : ""}`, text: `${st.myVote === c.id ? "✓ " : ""}${c.name}${c.id === V.me.id ? "（自分）" : ""}` });
    b.addEventListener("click", () => withBtn(b, "game:vote", { seq: st.seq, target: c.id }));
    return b;
  }));
  ui.vstat.textContent = `投票 ${st.voted}/${st.total}${st.waiting.length ? `　まだの人：${st.waiting.join("、")}` : ""}${st.myVote ? "　（投票は変えられます）" : ""}`;
  ui.vforce.hidden = !V.me.isHost || !st.waiting.length;
}

// ── おしまい ──
function buildFinal(app, st) {
  app.append(pic("ending", "大仕事、成功。"));
  app.append(el("div", { class: "title-block", style: "margin:16px 0" }, [el("div", { class: "sub", text: "MISSION COMPLETE" }), el("h1", { text: "喫茶カササギ、最後の大仕事" })]));
  app.append(el("div", { class: "stats" }, [
    el("div", { class: "stat" }, [el("b", { text: fmt(st.clearMs) }), el("span", { text: "クリアまでの時間" })]),
    el("div", { class: "stat" }, [el("b", { text: String(st.wrong) }), el("span", { text: "まちがえた回数" })]),
    el("div", { class: "stat" }, [el("b", { text: String(st.hints) }), el("span", { text: "使ったヒント" })]),
    el("div", { class: "stat" }, [el("b", { text: st.k ? (st.k.caught ? "見破った" : "Kの勝ち") : "—" }), el("span", { text: st.k ? `K＝${st.k.name}さん` : "Kなし" })]),
  ]));
  app.append(el("div", { class: "box" }, [el("h3", { text: "謎を解いた回数" }), el("table", { class: "vtable" }, st.correct.map((c) => el("tr", {}, [el("td", { text: `${c.name}（${c.role}）` }), el("td", { text: `${c.n}回${st.mvp.includes(c.name) ? " 👑" : ""}` })])))]));
  app.append(el("p", { class: "center", style: "font-family:var(--serif);line-height:1.9", text: "遊んでくれて、ありがとう。上出来、上出来。" }));
  if (V.me.isHost) {
    const again = el("button", { class: "btn wide", text: "ロビーに戻る" });
    armed(again, "もう一度押すとロビーへ", () => withBtn(again, "game:lobby", {}));
    app.append(again);
  }
  app.append(el("p", { class: "credits", text: st.credits.join(" ／ ") }));
}

// ── 記録 ──
function openLog() {
  const body = $("#logBody");
  body.replaceChildren(el("p", { class: "muted", text: "読み込み中…" }));
  $("#logSheet").hidden = false;
  emitAck("game:log", {}, {
    onOk: (res) => {
      body.replaceChildren();
      for (const e of res.entries) {
        body.append(el("h3", { text: `${e.chapter}　${e.title}${e.question ? "（謎）" : ""}` }));
        if (e.slides) for (const s of e.slides) body.append(el("div", { class: "ln" }, [s.name ? el("b", { text: s.name }) : null, s.t]));
        if (e.question) {
          body.append(el("p", { class: "muted", text: e.question }));
          if (e.common) body.append(el("div", { class: "common" }, [el("b", { text: e.common.title }), el("ul", {}, e.common.list.map((t) => el("li", { text: t })))]));
          for (const c of e.cards) body.append(clueCard(c));
        }
      }
      if (!res.entries.length) body.append(el("p", { class: "muted", text: "まだ記録はありません。" }));
    },
    onFail: () => body.replaceChildren(el("p", { class: "muted", text: "読み込めませんでした" })),
  });
}
$("#btnLogClose").addEventListener("click", () => ($("#logSheet").hidden = true));

render();
