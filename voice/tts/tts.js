// しぜんな 声（chibi-tts）。本体の 読みあげ（../app.js の speak）に、えらべる 声を 足す。
// つかえない とき（じゅんび中・失敗）は speak() が false を 返し、本体が 端末の 声で 読む。英語は いつも 端末の 英語の 声。
import { toParts } from "./reading.js";

const CACHE = "chibi-runtime"; // vendor の fetch.mjs が つかう 名前
const RETRY_MS = 60000;        // 失敗した あと、つぎに ためすまで
const VOICES = [{ id: "chibi:mio", name: "しぜんな こえ mio（はじめに 10MB ダウンロード）" }, { id: "chibi:yamato", name: "しぜんな こえ yamato（はじめに 10MB ダウンロード）" }];
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));

/** onState(state, percent): "loading"（ダウンロード中）/ "ready"（ダウンロードが おわった）/ "failed" */
export function createTts({ version, onState }) {
  let worker = null, state = "off", failedAt = -Infinity, seq = 0, job = 0;
  let ctx = null, source = null, speaking = false, wanted = false, info = null, last = null;
  const waiting = new Map();
  const owns = (id) => VOICES.some((v) => v.id === id);

  function call(message) {
    return new Promise((ok, ng) => { const id = ++seq; waiting.set(id, { ok, ng }); worker.postMessage({ id, ...message }); });
  }
  function unload() {
    stop();
    worker?.terminate();
    worker = null; state = "off";
    for (const { ng } of waiting.values()) ng(new Error("disposed"));
    waiting.clear();
  }
  async function start() {
    const me = worker = new Worker(new URL(`chibi.worker.js${version}`, import.meta.url), { type: "module" });
    me.onmessage = ({ data }) => {
      if (data.type === "progress") return onState("loading", data.percent);
      const w = waiting.get(data.id);
      waiting.delete(data.id);
      if (data.ok) w?.ok(data); else w?.ng(new Error(data.error));
    };
    me.onerror = (e) => { for (const { ng } of waiting.values()) ng(new Error(e.message || "worker")); waiting.clear(); };
    return call({ type: "init" });
  }
  async function load() {
    if (state !== "off" || performance.now() - failedAt < RETRY_MS) return;
    state = "loading";
    for (let k = 0; ; k++) { // 通信が とぎれた ときの ために 1回だけ やりなおす
      try {
        const got = await start();
        state = "ready"; info = got;
        navigator.storage?.persist?.().catch(() => {});
        if (got.downloaded) onState("ready");
        return;
      } catch (e) {
        if (e.message === "disposed") return; // とちゅうで 声を かえた
        console.error(e);
        unload();
        info = { failed: e.message };
        if (k) { failedAt = performance.now(); return onState("failed"); }
        state = "loading";
      }
    }
  }

  // iPhone は、ゆびの 操作の なかで はじめないと 音が 出ない
  function unlock() {
    if (!wanted) return;
    ctx ||= new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state !== "running") ctx.resume().catch(() => {});
  }
  for (const type of ["click", "touchend"]) document.addEventListener(type, unlock, true);

  // マイクを 使って いない ときは、消音スイッチが 入って いても 聞こえる ように する（端末の 声と おなじ）
  function session(from, to) { const s = navigator.audioSession; if (s && from.includes(s.type)) try { s.type = to; } catch (e) { /* 対応していない */ } }

  function stop() {
    job++;
    speaking = false;
    try { source?.stop(); } catch (e) { /* まだ はじまって いない */ }
    source = null;
    session(["playback"], "auto");
  }
  function play({ audio, rate }) {
    const buffer = ctx.createBuffer(1, audio.length, rate);
    buffer.copyToChannel(audio, 0);
    const s = source = ctx.createBufferSource();
    s.buffer = buffer;
    s.connect(ctx.destination);
    return Promise.race([new Promise((ok) => { s.onended = ok; s.start(); }), wait(buffer.duration * 1000 + 1500)]);
  }
  /** 端末の 声で 読む。おわりの しらせが こない ときも 先へ すすむ */
  function device(u) {
    return new Promise((ok) => {
      let timer = setTimeout(ok, 1500);
      u.addEventListener("start", () => { clearTimeout(timer); timer = setTimeout(ok, 3000 + u.text.length * 400); });
      for (const type of ["end", "error"]) u.addEventListener(type, () => { clearTimeout(timer); ok(); });
      speechSynthesis.speak(u);
    });
  }
  async function run(me, parts, { voice, rate, delay, utter }) {
    const due = wait(delay), asked = performance.now();
    // 待って いる あいだに ぜんぶ 作りはじめる
    const made = parts.map((p) => (p.en ? null : call({ type: "speak", job: me, text: p.text, words: p.words, voice: voice.split(":")[1], speed: rate / 0.95 })));
    for (const m of made) m?.catch(() => {});
    for (let i = 0; i < parts.length; i++) {
      const sound = await made[i];
      if (!i) {
        last = { ms: performance.now() - asked, synthMs: sound?.ms, sec: sound ? sound.audio.length / sound.rate : 0 };
        await due;
        if (me !== job) return;
        if (ctx && ctx.state !== "running") await Promise.race([ctx.resume(), wait(500)]);
        if (ctx?.state !== "running") throw new Error("audio_suspended");
        session(["auto"], "playback");
      }
      if (me !== job) return;
      speaking = true;
      if (sound) await play(sound);
      else if (window.speechSynthesis) await device(utter(parts[i].text, true));
      if (me !== job) return;
    }
    stop();
  }

  return {
    voices: VOICES,
    /** この 声が えらばれた（ページを ひらいた ときも）。ほかの 声なら かたづける */
    select(id) {
      wanted = owns(id);
      if (wanted) { failedAt = -Infinity; load(); } else if (state !== "off") unload();
    },
    /** 読めるなら true。opts: { voice, rate, delay, plain, utter(text, en) → 端末の 声の 発話, fallback() → 端末の 声で ぜんぶ 読む } */
    speak(text, opts) {
      if (!owns(opts.voice)) return false;
      wanted = true;
      if (state !== "ready") { load(); return false; }
      const parts = toParts(text, opts.plain);
      if (!parts.length) return false;
      const me = ++job;
      run(me, parts, opts).catch((e) => {
        if (me !== job) return;
        console.error(e);
        last = { failed: e.message };
        stop();
        opts.fallback();
      });
      return true;
    },
    stop,
    get speaking() { return speaking; },
    /** モデルを けす。この 声が えらばれて いたら true */
    async remove() { const was = wanted; wanted = false; unload(); try { await caches.delete(CACHE); } catch (e) { /* なければ よい */ } return was; },
    debug: () => ({ state, audio: ctx?.state, ...info, last }),
  };
}
