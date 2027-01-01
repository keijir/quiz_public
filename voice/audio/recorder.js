// 押して 話す ための 録音。start() → stop() で 16kHz・モノラルの Float32Array を 返す。
const RATE = 16000;

/** opts(): { keepMic: マイクを つないだまま, processed: ブラウザの 雑音おさえを 使う, session: audioSession を 切りかえる }（実機で くらべる ため 毎回 読む） */
export function createRecorder({ version, opts }) {
  let ctx = null, ready = null, stream = null, source = null, node = null, chunks = null, usedProcessed = null;
  const setSession = (type) => { if (opts().session && navigator.audioSession) try { navigator.audioSession.type = type; } catch (e) { /* 対応していない */ } };

  /** ゆびの 操作の なかで 呼ぶ（iOS は 操作なしに 音の 処理を はじめられない） */
  function unlock() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      ready = ctx.audioWorklet.addModule(`audio/capture.worklet.js${version}`);
      ready.catch(() => {}); // 失敗は start() で 出す
    }
    if (ctx.state !== "running") ctx.resume().catch(() => {});
  }
  function release() {
    source?.disconnect();
    if (node) { node.port.onmessage = null; node.disconnect(); }
    stream?.getTracks().forEach((t) => t.stop());
    stream = source = node = null;
    setSession("playback");
    setSession("auto");
  }
  async function start() {
    unlock();
    await ready;
    const { processed } = opts();
    if (stream && (!stream.active || usedProcessed !== processed)) release();
    if (!stream) {
      setSession("play-and-record");
      stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: processed, noiseSuppression: processed, autoGainControl: processed } });
      usedProcessed = processed;
      source = ctx.createMediaStreamSource(stream);
      node = new AudioWorkletNode(ctx, "capture", { numberOfOutputs: 1 });
      node.port.onmessage = ({ data }) => chunks?.push(data);
      source.connect(node).connect(ctx.destination); // 出力は 無音。つながないと 動かない ブラウザが ある
    }
    // マイクを つないだ あとなら 動くはず。動かない まま 待ちつづけない
    if (ctx.state !== "running") await Promise.race([ctx.resume(), new Promise((_, ng) => setTimeout(() => ng(new Error("audio_suspended")), 2000))]);
    chunks = [];
  }
  async function stop() {
    const got = chunks || [], rate = ctx ? ctx.sampleRate : RATE;
    chunks = null;
    if (!opts().keepMic) release();
    const n = got.reduce((s, c) => s + c.length, 0);
    const all = new Float32Array(n);
    got.reduce((at, c) => (all.set(c, at), at + c.length), 0);
    return toRate(all, rate);
  }
  return { unlock, start, stop, cancel() { chunks = null; release(); }, get rate() { return ctx?.sampleRate; } };
}

/** 16kHz に する（ブラウザの 変換を 使う） */
export async function toRate(pcm, rate) {
  if (!pcm.length || rate === RATE) return pcm;
  const off = new OfflineAudioContext(1, Math.ceil((pcm.length * RATE) / rate), RATE);
  const buf = off.createBuffer(1, pcm.length, rate);
  buf.copyToChannel(pcm, 0);
  const src = off.createBufferSource();
  src.buffer = buf;
  src.connect(off.destination);
  src.start();
  return (await off.startRendering()).getChannelData(0).slice();
}

/** いちばん 大きい ところの 大きさ（0〜1）。マイクが 無音か どうかを 見る */
export const peak = (pcm) => pcm.reduce((m, v) => Math.max(m, Math.abs(v)), 0);
