// chibi-tts（WebAssembly）を うごかす Worker。文は 外に 出さない。モデルは 公開元の きまった 版から 取り、SHA-256 を たしかめて ためる（vendor の catalog と fetch）。
// 受けとる: {id, type: "init"} / {id, type: "speak", job, text, words, voice, speed}
// 返す:     {id, ok, ...} / {type: "progress", percent}
import { fetchModel, fetchText } from "./vendor/chibi-runtime-0.8.0/js/fetch.mjs";
import { limitPeak, load as loadTts } from "./vendor/chibi-runtime-0.8.0/js/tts.mjs";
import { load as loadYomi } from "./vendor/chibi-runtime-0.8.0/js/yomi.mjs";
import { finished, sentences } from "./vendor/chibi-runtime-0.8.0/js/frontend.js";

const GAP = 0.2; // 文と 文の あいだ（秒）
let speaker = null, queue = [], latest = 0;

async function init() {
  const t0 = performance.now(), got = [0, 0];
  let shown = -1;
  // progress は ダウンロードの ときだけ 来る
  const at = (i, weight) => (f) => {
    got[i] = f * weight;
    const p = Math.floor(got[0] + got[1]);
    if (p !== shown) { shown = p; postMessage({ type: "progress", percent: p }); }
  };
  const [voice, yomi, words] = await Promise.all([fetchModel("chibi-tts", { progress: at(0, 31) }), fetchModel("chibi-yomi", { progress: at(1, 69) }), fetchText("chibi-yomi:words")]);
  const t1 = performance.now();
  speaker = await loadTts(voice, { reader: await loadYomi(yomi, { words }) });
  return { downloaded: shown >= 0, fetchMs: t1 - t0, loadMs: performance.now() - t1 };
}

function speak({ text, words, voice, speed }) {
  const t0 = performance.now(), rate = speaker.sampleRate, chunks = [];
  const usable = words.filter(([w, r]) => !speaker.reader.word_error(w, r));
  for (const sentence of sentences(finished(text))) {
    const spoken = speaker.utterances(sentence, { words: usable }).map((u) => speaker.synthesize(u, { voice, speed }));
    if (spoken.length && chunks.length) chunks.push(new Float32Array(Math.round(GAP * rate)));
    chunks.push(...spoken);
  }
  const audio = new Float32Array(chunks.reduce((n, c) => n + c.length, 0));
  let n = 0;
  for (const c of chunks) { audio.set(c, n); n += c.length; }
  limitPeak(audio);
  return { audio, rate, ms: performance.now() - t0 };
}

// とどいた ぶんを 見てから 1つずつ 作る。つぎの 読みあげが 来て いたら、古い ものは 作らない
function work() {
  const data = queue.shift();
  if (!data) return;
  if (queue.length) setTimeout(work);
  if (data.job !== latest) return postMessage({ id: data.id, ok: false, error: "old" });
  try {
    const out = speak(data);
    postMessage({ id: data.id, ok: true, ...out }, [out.audio.buffer]);
  } catch (e) { postMessage({ id: data.id, ok: false, error: String(e?.message || e) }); }
}
onmessage = async ({ data }) => {
  if (data.type === "speak") {
    latest = data.job;
    queue.push(data);
    if (queue.length === 1) setTimeout(work);
    return;
  }
  try { postMessage({ id: data.id, ok: true, ...await init() }); } catch (e) { postMessage({ id: data.id, ok: false, error: String(e?.message || e) }); }
};
