// 押して 話す：状態の 管理。録音 → 文字に する → onText へ。
//   idle → loading_model → ready → requesting_permission → listening → transcribing → ready
import { peak } from "./audio/recorder.js";

const MAX_MS = 8000;  // これ より ながい 録音は しない（とめわすれ）
const TAP_MS = 350;   // これ より みじかい 押しかたは「1回 おして はじめ、もう1回で おわり」

/**
 * @param understands (text) => この 文字で 操作が きまるか
 * @param onText (text, { turn, asrMs, ... }) 認識した 文字
 * @param onState (state, detail)
 */
export function createVoice({ asr, recorder, getTurn, beforeListen, understands, onText, onState }) {
  let state = "idle", pressedAt = 0, turn = 0, timer = null, want = false;
  const set = (s, detail) => { state = s; onState(s, detail); };
  const SEEN = { NotAllowedError: "denied", SecurityError: "denied", NotFoundError: "no_mic", NotReadableError: "mic_busy" };

  async function load() {
    if (state !== "idle") return null;
    set("loading_model", 0);
    try {
      const info = await asr.initialize((p) => set("loading_model", p));
      set("ready");
      return info;
    } catch (e) { console.error(e); set("idle", "load_failed"); return { error: e.message }; }
  }

  async function begin() {
    set("requesting_permission");
    beforeListen();
    turn = getTurn();
    want = true;
    try { await recorder.start(); } catch (e) { console.error(e); recorder.cancel(); return set("ready", SEEN[e.name] || "mic_failed"); }
    if (state !== "requesting_permission") return recorder.cancel(); // その間に うらに まわった
    set("listening");
    timer = setTimeout(finish, MAX_MS);
    if (!want) timer = (clearTimeout(timer), setTimeout(finish, 1500)); // 許可を 待つ あいだに はなした
  }
  async function finish() {
    if (state !== "listening") return;
    clearTimeout(timer);
    set("transcribing");
    const t0 = performance.now();
    try {
      const pcm = await recorder.stop();
      const info = { turn, sec: pcm.length / 16000, peak: peak(pcm) };
      if (info.sec < 0.3) return set("ready", "too_short");
      if (info.peak < 0.003) return set("ready", "silent");
      // 漢字かな → きまらなければ ひらがなでも 聞く
      const first = await asr.transcribe(pcm);
      let text = first.text, kana = null;
      if (!(await understands(text))) {
        kana = await asr.transcribe(pcm, { kana: true });
        if (!text || (await understands(kana.text))) text = kana.text;
      }
      if (state !== "transcribing") return; // うらに まわったので すてる
      set("ready", text ? undefined : "silent");
      if (text) await onText(text, { ...info, heard: first.text, heardKana: kana?.text, asrMs: performance.now() - t0 });
    } catch (e) { console.error(e); set("ready", "asr_failed"); }
  }
  return {
    load, finish,
    get state() { return state; },
    press() {
      recorder.unlock();
      if (state === "listening") return finish();
      if (state !== "ready") return;
      pressedAt = performance.now();
      begin();
    },
    /** ながく 押していた ときは、はなしたら おわり */
    release() {
      recorder.unlock(); // iOS は「はなした とき」を 操作と みなす
      if (!pressedAt || performance.now() - pressedAt < TAP_MS) { pressedAt = 0; return; }
      pressedAt = 0;
      want = false;
      finish();
    },
    /** アプリが うらに まわった とき */
    suspend() {
      pressedAt = 0;
      clearTimeout(timer);
      recorder.cancel();
      if (["requesting_permission", "listening", "transcribing"].includes(state)) set("ready");
    },
    unload() { this.suspend(); asr.dispose(); set("idle"); },
  };
}
