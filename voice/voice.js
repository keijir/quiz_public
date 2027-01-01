// 聞きつづける：1回 押したら、とめるまで 話しおわりごとに 文字に して onText へ わたす。
//   idle → loading_model → ready → requesting_permission → listening → ready
//   listening の あいだの ようす（detail）：wait 待っている / hear 話している / think 文字に している / read 読みあげ中なので 聞いていない
import { peak, toRate } from "./audio/recorder.js";
import { createSegmenter } from "./audio/segmenter.js";

const IDLE_MS = 180000;  // だれも 話さない まま これだけ たったら、マイクを とめる
const TAIL_MS = 400;     // 読みあげの あと、ひびきが 消えるまで

/**
 * @param isReading () => 本体が 読みあげて いるか（その あいだの 音は すてる）
 * @param stopReading () 読みあげを とめる
 * @param understands (text) => この 文字で 操作が きまるか
 * @param onText (text, { turn, asrMs, ... }) 認識した 文字
 * @param onState (state, detail)
 */
export function createVoice({ asr, recorder, getTurn, isReading, stopReading, understands, onText, onState }) {
  let state = "idle", phase = null, seg = null, turn = 0, hearing = false, jobs = [], working = false;
  let readUntil = 0, readAt = null, skip = false, lastHeard = 0, since = null, run = 0;
  const set = (s, detail) => { state = s; phase = s === "listening" ? detail : null; onState(s, detail); };
  const show = (p) => { if (state === "listening" && phase !== p) set("listening", p); };
  const SEEN = { NotAllowedError: "denied", SecurityError: "denied", NotFoundError: "no_mic", NotReadableError: "mic_busy" };

  async function load() {
    if (state !== "idle") return null;
    set("loading_model", 0);
    const failed = [];
    for (let k = 0; ; k++) { // 通信が とぎれた ときの ために 1回だけ やりなおす
      try {
        const info = await asr.initialize((p) => set("loading_model", p));
        set("ready");
        return { ...info, failed };
      } catch (e) {
        console.error(e);
        failed.push(e.message);
        if (state !== "loading_model") return { failed };
        if (k) { set("idle", "load_failed"); return { failed }; }
      }
    }
  }

  function onChunk(chunk) {
    const now = performance.now(), reading = isReading();
    if (!reading) skip = false;
    else if (!skip) { readUntil = now + TAIL_MS; readAt = now; }
    if (now < readUntil) {
      if (hearing || phase !== "read") { hearing = false; seg.reset(); }
      return show("read");
    }
    seg.push(chunk);
    show(hearing ? "hear" : working ? "think" : "wait");
    if (now - lastHeard > IDLE_MS) stop("idle_stop");
  }
  async function start() {
    const me = ++run;
    set("requesting_permission");
    stopReading();
    try {
      const ok = await recorder.start((c) => { if (me === run && state === "listening") onChunk(c); }, () => stop("mic_failed"));
      if (!ok || me !== run) return;
    } catch (e) {
      console.error(e);
      if (me === run) stop(SEEN[e.name] || "mic_failed");
      return;
    }
    jobs = []; hearing = false; readUntil = 0; skip = false; lastHeard = performance.now();
    seg = createSegmenter({
      rate: recorder.rate,
      onStart() { hearing = true; turn = getTurn(); since = readAt === null ? null : (performance.now() - readAt) / 1000; },
      onDrop() { hearing = false; },
      onEnd(pcm, info) { hearing = false; jobs.push({ pcm, info: { ...info, sinceRead: since }, turn, run: me, endedAt: performance.now() }); work(); },
    });
    set("listening", "wait");
  }
  function stop(detail) {
    run++;
    jobs = []; hearing = false;
    recorder.stop();
    if (state === "requesting_permission" || state === "listening") set("ready", detail);
  }

  /** たまった 発話を 順に 文字に する（その あいだも 聞いている） */
  async function work() {
    if (working) return;
    working = true;
    for (let job; (job = jobs.shift());) {
      try { await transcribe(job); } catch (e) { console.error(e); if (job.run === run) onState("listening", "asr_failed"); }
    }
    working = false;
  }
  async function transcribe({ pcm: raw, info, turn: at, run: mine, endedAt }) {
    const pcm = await toRate(raw, recorder.rate);
    // 漢字かな → きまらなければ ひらがなでも 聞く
    const first = await asr.transcribe(pcm);
    if (!first.text || mine !== run) return; // 声では なかった
    let text = first.text, kana = null;
    if (!(await understands(text))) {
      kana = await asr.transcribe(pcm, { kana: true });
      if (await understands(kana.text)) text = kana.text;
    }
    if (mine !== run) return; // とめたので すてる
    lastHeard = performance.now();
    await onText(text, { ...info, turn: at, sec: pcm.length / 16000, peak: peak(pcm), heard: first.text, heardKana: kana?.text, asrMs: performance.now() - endedAt });
  }
  return {
    load, stop,
    get state() { return state; },
    /** マイクボタン：はじめる／とめる。読みあげ中は 読みあげを とめて すぐ 聞く */
    press() {
      recorder.unlock();
      if (state === "ready") return start();
      if (state !== "listening") return;
      if (phase !== "read") return stop();
      stopReading();
      skip = true; readUntil = 0;
      show("wait");
    },
    unload() { stop(); asr.dispose(); set("idle"); },
  };
}
