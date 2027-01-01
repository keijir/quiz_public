// ASR Provider（TinyASR）。別の 認識に かえる ときは、おなじ 3つの 関数を もつ ものに 差しかえる。
//   initialize(onProgress) → 情報 / transcribe(pcm16k, { kana }) → { text, ms } / dispose()
const CACHE = "quiz-voice-models";

export function createTinyAsr({ version }) {
  let worker = null, seq = 0, onProgress = () => {};
  const waiting = new Map();
  const fail = (e) => { for (const { ng } of waiting.values()) ng(e); waiting.clear(); };

  function call(message, transfer = []) {
    return new Promise((ok, ng) => {
      const id = ++seq;
      waiting.set(id, { ok, ng });
      worker.postMessage({ id, ...message }, transfer);
    });
  }
  function dispose() {
    worker?.terminate();
    worker = null;
    fail(new Error("disposed"));
  }
  return {
    name: "TinyASR ja",
    async initialize(progress) {
      onProgress = progress;
      const res = await fetch(new URL(`manifest.json${version}`, import.meta.url));
      if (!res.ok) throw new Error(`manifest: ${res.status}`);
      const manifest = await res.json();
      worker = new Worker(new URL(`tinyasr.worker.js${version}`, import.meta.url));
      worker.onmessage = ({ data }) => {
        if (data.type === "progress") return onProgress(data.percent);
        const w = waiting.get(data.id);
        waiting.delete(data.id);
        if (data.ok) w?.ok(data); else w?.ng(new Error(data.error));
      };
      worker.onerror = (e) => fail(new Error(e.message || "worker"));
      try {
        return await call({ type: "init", manifest });
      } catch (e) { dispose(); throw e; }
    },
    /** kana: true なら ひらがなだけで 書き出す（ひらがなの 選択肢に あわせやすい） */
    transcribe: (pcm, { kana = false } = {}) => call({ type: "transcribe", pcm, lang: kana ? "ja-Hira" : "ja" }),
    dispose,
  };
}

/** モデルが この 端末に もう あるか */
export async function hasModel() {
  try { return (await caches.has(CACHE)) && (await (await caches.open(CACHE)).keys()).some((r) => r.url.includes("ja.tzf.gz")); } catch (e) { return false; }
}
export async function deleteModel() { try { await caches.delete(CACHE); } catch (e) { /* なければ よい */ } }
