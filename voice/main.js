// 部品を つなぐ。クイズの 本体（../app.js）とは 接続口（window.QUIZ_CORE）だけで つながる。
import { createRegistry } from "./core/actions.js";
import { createAgent } from "./core/agent.js";
import { toPublicState } from "./core/public-state.js";
import { createLocalQuizToolProvider } from "./core/tool-provider.js";
import { createPanel, messageFor, VOICE_ERRORS } from "./ui/panel.js";
import { createTinyAsr, hasModel, deleteModel } from "./asr/tinyasr.js";
import { createRecorder } from "./audio/recorder.js";
import { createVoice } from "./voice.js";
import { createTts } from "./tts/tts.js";

const core = window.QUIZ_CORE, version = window.QUIZ_VOICE_Q;
const app = document.getElementById("app");

// かりの 選択（こたえる まえ）。問題が かわったら 消える
const session = {
  selected: null, previous: null, turn: 0,
  select(index) {
    if (this.selected !== null && this.selected !== index) this.previous = this.selected;
    this.selected = index;
    app.querySelectorAll(".choice").forEach((b, i) => b.classList.toggle("voice-selected", i === index));
  },
  sync() {
    const { turn } = core.snapshot();
    if (turn !== this.turn) Object.assign(this, { turn, selected: null, previous: null });
  },
};
// 選択肢が 何列かは、じっさいの 画面から 読む
function columns() {
  const box = app.querySelector(".choices");
  return box ? getComputedStyle(box).gridTemplateColumns.split(" ").length : 1;
}
const getState = () => { session.sync(); return toPublicState(core.snapshot(), { columns: columns(), selected: session.selected }); };

const registry = createRegistry({ core, session, getState });
const agent = createAgent({
  tools: createLocalQuizToolProvider(registry),
  getState,
  getTurn: () => core.snapshot().turn,
  getPrevious: () => session.previous,
});

// 実機で くらべる ための 切りかえ（ログの なか）
const SETTINGS_KEY = "nanikana-quiz-voice-settings";
const settings = { bargeIn: false, processed: false, session: true };
try {
  const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY)) || {};
  for (const k in settings) if (typeof saved[k] === "boolean") settings[k] = saved[k];
} catch (e) { /* はじめの 値の まま */ }

const asking = (state) => state.selectedChoice !== null || agent.isConfirming();
async function submit(text, info) {
  const entry = await agent.handle(text, info);
  const state = getState();
  if (info?.spoken && entry.result.reason === "question_text") return panel.refresh(); // 問題文を 読んだだけ
  const message = messageFor(entry, state);
  panel.show(info?.spoken ? [`「${text}」`, message].filter(Boolean).join(" ") : message, asking(state));
  // 読みあげと 正誤の 声は 本体が 出す。声で 話している ときは、返事を 読むと つぎが 聞けないので 文字だけに する
  if (message && (!info?.spoken || SPOKEN_REPLY.includes(entry.action))) core.say(message);
}

const SPOKEN_REPLY = ["get_progress", "go_home"]; // 声で 聞いた ときも、声で こたえる もの

// 読みあげ中か。iPhone の speechSynthesis.speaking だけでは 切れ目が わからないので、はじまりと おわりの しらせも 見る
const reading = new Set();
const synth = window.speechSynthesis;
let watching = false;
function watchReading() { // こえの 操作を 使う ときだけ
  if (!synth || watching) return;
  watching = true;
  try {
    const speak = synth.speak.bind(synth), cancel = synth.cancel.bind(synth);
    synth.speak = (u) => {
      const r = { until: performance.now() + 1500 }; // はじまらなければ、すぐ あきらめる
      reading.add(r);
      u.addEventListener("start", () => { r.until = performance.now() + 3000 + u.text.length * 400; }); // おわりの しらせが こない ときの ため
      for (const type of ["end", "error"]) u.addEventListener(type, () => reading.delete(r));
      speak(u);
    };
    synth.cancel = () => { reading.clear(); cancel(); };
  } catch (e) { console.error(e); }
}
const isReading = () => {
  for (const r of reading) if (performance.now() > r.until) reading.delete(r);
  return !!synth?.speaking || reading.size > 0 || tts.speaking;
};

// しぜんな 声（設定の「こえ」で えらぶ）
const TTS_STATE = { loading: (p) => `あたらしい こえを じゅんびちゅう… ${p}%`, ready: () => "あたらしい こえが つかえるよ", failed: () => "こえの じゅんびが できなかったよ。いつもの こえで よむね" };
const tts = createTts({ version, onState: (state, p) => panel.show(TTS_STATE[state](p), asking(getState())) });

let modelInfo = null;
const recorder = createRecorder({ version, opts: () => settings });
const voice = createVoice({
  asr: createTinyAsr({ version }),
  recorder,
  getTurn: () => core.snapshot().turn,
  isReading: () => !settings.bargeIn && isReading(), // 読みあげの 声を 聞きとらない
  stopReading: core.stopSpeak,
  understands: agent.understands,
  onText: (text, info) => submit(text, { ...info, spoken: true }),
  onState(state, detail) {
    if (state === "loading_model") useVoice(true);
    panel.mic(state, detail);
    if (VOICE_ERRORS[detail]) { lastError = detail; panel.show(VOICE_ERRORS[detail], asking(getState())); }
  },
});
let lastError = null;
const loadVoice = voice.load;
voice.load = async () => {
  watchReading();
  modelInfo = (await loadVoice()) || modelInfo;
  navigator.storage?.persist?.().catch(() => {}); // モデルが 消されにくい ように たのむ
};
document.addEventListener("visibilitychange", () => { if (document.hidden) voice.stop(); });

const fixed = (o) => JSON.stringify(o, (_, v) => (typeof v === "number" ? Math.round(v * 1000) / 1000 : v));
// こえ（か 文字の 入力）を 使いはじめるまで、もんだいの 画面は いままでと おなじに して おく（voice.css）
const useVoice = (on) => document.body.classList.toggle("voice-on", on);
const panel = createPanel(document.getElementById("voice"), document.getElementById("vtools"), {
  onForm: (open) => useVoice(open || voice.state !== "idle"),
  onSubmit: submit,
  voice, settings,
  onSetting(key, on) { settings[key] = on; voice.stop(); try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) { /* ためられなくても つかえる */ } },
  async onDelete() { voice.unload(); useVoice(false); modelInfo = null; await deleteModel(); if (await tts.remove()) core.setVoice(""); },
  debugInfo: () => [
    `端末: ${navigator.userAgent}`,
    `ホーム画面版: ${matchMedia("(display-mode: standalone)").matches || !!navigator.standalone} / 録音: ${recorder.rate || "-"}Hz / 設定: ${fixed(settings)}`,
    `マイク: ${fixed(recorder.mic)}`,
    `モデル: ${fixed(modelInfo)} / さいごの 失敗: ${lastError || "-"}`,
    `こえ: ${fixed(tts.debug())}`,
    `段階ごとの 数: ${fixed(agent.stats())}`,
    ...agent.log.map((e) => `「${e.text}」 ${e.stage} → ${e.action || "-"} ${fixed(e.args || {})} ${e.result.ok ? "ok" : e.result.reason}`
      + (e.spoken ? ` | 漢字「${e.heard}」${e.heardKana != null ? ` かな「${e.heardKana}」` : ""} 音声${e.sec.toFixed(1)}秒${e.cut ? "（長すぎて 切った）" : ""} 大きさ${e.peak.toFixed(2)} 声${e.top.toFixed(4)} まわり${e.floor.toFixed(4)} 話しおわりから${Math.round(e.asrMs)}ms 読みあげの ${e.sinceRead == null ? "-" : e.sinceRead.toFixed(1)}秒あと` : "") + (e.choices?.length ? ` | 選択肢 ${e.choices.join("／")}` : "")),
    `わたしている 状態: ${JSON.stringify(getState(), null, 1)}`,
  ].join("\n"),
});

// ゆびで おして 画面が かわった ときも、返事を 古い まま のこさない
let shown = "";
function placeDock() { // こたえの あとに 下から 出る 面の 上に よける
  document.body.style.setProperty("--vsheet", `${app.querySelector(".sheet")?.offsetHeight || 0}px`);
}
addEventListener("resize", placeDock);
const foot = document.querySelector(".vfoot");
function sync() {
  placeDock();
  const s = core.snapshot();
  document.body.dataset.screen = s.screen;
  foot.hidden = s.screen !== "home";
  const key = `${s.screen}:${s.turn}:${!!s.question?.answered}`;
  if (key === shown) return;
  shown = key;
  panel.show("", asking(getState()));
}
new MutationObserver(sync).observe(app, { childList: true, subtree: true });
sync();
panel.mic("idle");
core.setTts(tts);
if (await hasModel()) voice.load(); // 2回め からは じどうで 用意する
