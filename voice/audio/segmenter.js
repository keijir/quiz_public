// ながれつづける 音から、話しはじめと 話しおわりを 見つけて 1つの 発話に 切りだす。
// まわりの 音の 大きさ（floor）を おぼえて、それより はっきり 大きい 音を「話している」と みなす。
const FRAME = 0.02, PRE = 0.3;      // 1コマの 長さ・話しはじめの まえに つける 分（秒）
const START = 0.06, MIN = 0.12;     // これだけ つづいたら 話しはじめ・声が これより みじかければ すてる
const END = 0.5, MAX = 8;           // これだけ しずかなら 話しおわり・1つの 発話の 長さの 上限
const QUIET = 0.004, RATIO = 3;     // 話しはじめの 大きさ：QUIET と floor×RATIO の 大きい ほう

/** onStart() 話しはじめ / onEnd(pcm, info) 話しおわり / onDrop() ものおと だった */
export function createSegmenter({ rate, onStart, onEnd, onDrop = () => {} }) {
  const size = Math.round(rate * FRAME), frames = (sec) => Math.round(sec / FRAME);
  let rest = new Float32Array(0), floor = 0.002, pre = [], cur = null, loud = 0;

  function frame(f) {
    const level = Math.sqrt(f.reduce((s, v) => s + v * v, 0) / f.length);
    const gate = Math.max(QUIET, floor * RATIO);
    if (!cur) {
      // しずかに なったら すぐ、うるさく なったら ゆっくり あわせる
      floor += (level - floor) * (level < floor ? 0.2 : 0.02);
      pre.push(f);
      if (pre.length > frames(PRE)) pre.shift();
      loud = level > gate ? loud + 1 : 0;
      if (loud < frames(START)) return;
      cur = { frames: pre, voiced: loud, silent: 0, low: level, floor };
      pre = []; loud = 0;
      return onStart();
    }
    cur.frames.push(f);
    cur.low = Math.min(cur.low, level);
    if (level > gate * 0.6) { cur.voiced++; cur.silent = 0; } else cur.silent++;
    if (cur.silent < frames(END) && cur.frames.length < frames(MAX)) return;
    const done = cur;
    cur = null;
    // ずっと 大きいまま だった：まわりの 音だったと みて、しきいを 上げる
    if (!done.silent) floor = Math.max(floor, done.low);
    if (done.voiced < frames(MIN)) return onDrop();
    const pcm = new Float32Array(done.frames.length * size);
    done.frames.forEach((x, i) => pcm.set(x, i * size));
    onEnd(pcm, { floor: done.floor, voicedSec: done.voiced * FRAME });
  }
  return {
    push(chunk) {
      const all = new Float32Array(rest.length + chunk.length);
      all.set(rest); all.set(chunk, rest.length);
      let at = 0;
      for (; at + size <= all.length; at += size) frame(all.slice(at, at + size));
      rest = all.slice(at);
    },
    /** とちゅうの 音を すてる（読みあげが はじまった とき など） */
    reset() { rest = new Float32Array(0); pre = []; cur = null; loud = 0; },
  };
}
