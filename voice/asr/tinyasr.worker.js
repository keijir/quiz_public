// TinyASR（WebAssembly）を うごかす Worker。モデルの 取得・確認・保存も ここで する。音声は 外に 出さない。
// 受けとる: {id, type: "init", manifest} / {id, type: "transcribe", pcm(16kHz), lang}
// 返す:     {id, ok, ...} / {type: "progress", done, total}
"use strict";
const CACHE = "quiz-voice-models"; // アプリ本体の キャッシュとは 分ける
let x = null, models = 0;

const mem = () => new Uint8Array(x.memory.buffer);
function put(bytes) { const p = x.tinyasr_alloc(bytes.length); mem().set(bytes, p); return [p, bytes.length]; }
const free = ([p, n]) => x.tinyasr_dealloc(p, n);
const cstr = (s) => put(new TextEncoder().encode(s + "\0"));
function str(p) { if (!p) return null; const m = mem(); let e = p; while (m[e]) e++; return new TextDecoder().decode(m.slice(p, e)); }

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
async function openCache() { try { return await caches.open(CACHE); } catch (e) { return null; } } // 使えなければ 毎回 取る

/** ためて あれば それを、なければ 取って ハッシュを たしかめて から ためる */
async function getFile(cache, source, f, onBytes) {
  const url = `${source}${f.path}?h=${f.sha256.slice(0, 12)}`;
  const hit = cache && await cache.match(url);
  if (hit) { onBytes(f.bytes); return { bytes: new Uint8Array(await hit.arrayBuffer()), cached: true }; }
  const res = await fetch(url);
  if (!res.ok) throw new Error(`download ${f.path}: ${res.status}`);
  const out = new Uint8Array(f.bytes);
  const reader = res.body.getReader();
  let n = 0;
  for (let r; !(r = await reader.read()).done;) {
    if (n + r.value.length > out.length) throw new Error(`size ${f.path}`);
    out.set(r.value, n); n += r.value.length; onBytes(r.value.length);
  }
  if (n !== f.bytes || hex(await crypto.subtle.digest("SHA-256", out)) !== f.sha256) throw new Error(`hash ${f.path}`);
  let saved = false;
  if (cache) try { await cache.put(url, new Response(out)); saved = true; } catch (e) { /* 容量不足：ためずに つづける */ }
  return { bytes: out, cached: false, saved };
}
async function gunzip(bytes) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer());
}

async function init({ manifest }) {
  const t0 = performance.now(), F = manifest.files, source = manifest.source;
  const cache = await openCache();
  const total = F.model.bytes + F.vad.bytes + F.wasmRelaxed.bytes;
  let done = 0, shown = -1;
  const onBytes = (n) => { done += n; const p = Math.min(100, Math.floor((done / total) * 100)); if (p !== shown) { shown = p; postMessage({ type: "progress", percent: p }); } };
  // はやい 命令（relaxed SIMD）が 使えなければ ふつうの 版
  let wasm = (await getFile(cache, source, F.wasmRelaxed, onBytes)).bytes;
  const relaxed = WebAssembly.validate(wasm);
  if (!relaxed) wasm = (await getFile(cache, source, F.wasm, () => {})).bytes;
  const vadFile = await getFile(cache, source, F.vad, onBytes);
  const modelFile = await getFile(cache, source, F.model, onBytes);
  // 古い 版を かたづける
  if (cache) {
    const keep = new Set(Object.values(F).map((f) => f.sha256.slice(0, 12)));
    for (const r of await cache.keys()) if (!keep.has(new URL(r.url).searchParams.get("h"))) await cache.delete(r);
  }
  const t1 = performance.now();
  x = (await WebAssembly.instantiate(wasm, { env: { now: () => performance.now() / 1000 } })).instance.exports;
  const vad = put(await gunzip(vadFile.bytes)), model = put(await gunzip(modelFile.bytes)), err = put(new Uint8Array(512));
  models = x.tinyasr_load(model[0], model[1], vad[0], vad[1], err[0], 512);
  const reason = str(err[0]);
  free(vad); free(model); free(err);
  if (!models) throw new Error(reason || "load");
  return { relaxed, cached: modelFile.cached, saved: modelFile.cached || modelFile.saved, fetchMs: t1 - t0, loadMs: performance.now() - t1, memoryMB: x.memory.buffer.byteLength / 1048576 };
}

function transcribe({ pcm, lang }) {
  const t0 = performance.now();
  const l = cstr(lang), err = put(new Uint8Array(512));
  const file = x.tinyasr_file_new(models, l[0], 0, err[0], 512);
  const reason = str(err[0]);
  free(l); free(err);
  if (!file) throw new Error(reason || "start");
  try {
    const audio = put(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength));
    x.tinyasr_file_push(file, audio[0], pcm.length);
    free(audio);
    x.tinyasr_file_finish(file);
    let text = "";
    for (let r; (r = x.tinyasr_file_next(file));) text += JSON.parse(str(r)).map((w) => w.text).join("");
    return { text, ms: performance.now() - t0 };
  } finally { x.tinyasr_file_free(file); }
}

onmessage = async ({ data }) => {
  try {
    const out = data.type === "init" ? await init(data) : transcribe(data);
    postMessage({ id: data.id, ok: true, ...out });
  } catch (e) { postMessage({ id: data.id, ok: false, error: String(e && e.message || e) }); }
};
