// マイクの 音を ながしつづける。start(onChunk) → onChunk(Float32Array) が くりかえし よばれる。stop() まで マイクは つないだまま。
const RATE = 16000;

/** opts(): { processed: ブラウザの 雑音おさえを 使う, bargeIn: 読みあげ中も 聞く（エコーを けす ため 雑音おさえも 使う）, session: audioSession を 切りかえる } */
export function createRecorder({ version, opts }) {
  let ctx = null, ready = null, stream = null, source = null, node = null, asked = 0, mic = null;
  const setSession = (type) => { if (opts().session && navigator.audioSession) try { navigator.audioSession.type = type; } catch (e) { /* 対応していない */ } };

  /** ゆびの 操作の なかで 呼ぶ（iOS は 操作なしに 音の 処理を はじめられない） */
  function unlock() {
    if (!ctx) {
      ctx = new (window.AudioContext || window.webkitAudioContext)();
      ready = ctx.audioWorklet.addModule(new URL(`capture.worklet.js${version}`, import.meta.url));
      ready.catch(() => {}); // 失敗は start() で 出す
    }
    if (ctx.state !== "running") ctx.resume().catch(() => {});
  }
  function stop() {
    asked++; // 許可を 待っている start() は むだに なる
    if (!stream) return;
    source?.disconnect();
    if (node) { node.port.onmessage = null; node.disconnect(); }
    stream.getTracks().forEach((t) => { t.onended = null; t.stop(); });
    stream = source = node = null;
    setSession("playback");
    setSession("auto");
  }
  /** onLost(): 電話などで マイクが とめられた。とちゅうで stop() されたら false を 返す */
  async function start(onChunk, onLost) {
    stop();
    const me = asked;
    unlock();
    await ready;
    const on = opts().processed || opts().bargeIn;
    setSession("play-and-record");
    const got = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: on, noiseSuppression: on, autoGainControl: on } });
    if (me !== asked) { got.getTracks().forEach((t) => t.stop()); return false; }
    stream = got;
    stream.getTracks().forEach((t) => { t.onended = onLost; });
    source = ctx.createMediaStreamSource(stream);
    const track = stream.getAudioTracks()[0], st = track.getSettings?.() || {};
    mic = { name: track.label, rate: st.sampleRate, echo: st.echoCancellation, noise: st.noiseSuppression, gain: st.autoGainControl, session: navigator.audioSession?.type };
    node = new AudioWorkletNode(ctx, "capture", { numberOfOutputs: 1 });
    node.port.onmessage = ({ data }) => onChunk(data);
    source.connect(node).connect(ctx.destination); // 出力は 無音。つながないと 動かない ブラウザが ある
    // マイクを つないだ あとなら 動くはず。動かない まま 待ちつづけない
    if (ctx.state !== "running") await Promise.race([ctx.resume(), new Promise((_, ng) => setTimeout(() => ng(new Error("audio_suspended")), 2000))]);
    return me === asked;
  }
  return {
    unlock, start, stop,
    get rate() { return ctx?.sampleRate; },
    /** ログ用：どの マイクで、どんな 設定で 録って いるか（イヤホンや 車の マイクに かわると 聞こえかたが かわる） */
    get mic() { return mic; },
  };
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
