// ながれつづける 音から、話しはじめと 話しおわりを 見つけて 1つの 発話に 切りだす。
// 車の 中など うるさい ところでも わかる ように、つぎの 3つで 見分ける。
//   1. 大きさは、低い 音（走行音・風・空調）を へらしてから はかる（認識に わたす 音は そのまま）
//   2. まわりの 音（floor）は、さいきん 3秒の しずかな ほうの 大きさ。話して いる あいだも はかりつづける
//   3. 話しおわりは、その 声の 大きさと まわりの 音の あいだまで 下がったか で きめる
const FRAME = 0.02, PRE = 0.3;      // 1コマの 長さ・話しはじめの まえに つける 分（秒）
const START = 0.06, MIN = 0.12;     // これだけ つづいたら 話しはじめ・声が これより みじかければ すてる
const END = 0.5, MAX = 6;           // これだけ しずかなら 話しおわり・1つの 発話の 長さの 上限
const QUIET = 0.003, RATIO = 2.2;   // 話しはじめの 大きさ：QUIET と floor×RATIO の 大きい ほう
const LOW_CUT = 300, WINDOW = 3;    // へらす 低い 音（Hz）・まわりの 音を はかる 長さ（秒）

/** onStart() 話しはじめ / onEnd(pcm, info) 話しおわり / onDrop() ものおと だった */
export function createSegmenter({ rate, onStart, onEnd, onDrop = () => {} }) {
  const size = Math.round(rate * FRAME), frames = (sec) => Math.round(sec / FRAME);
  const k = Math.exp((-2 * Math.PI * LOW_CUT) / rate);
  let rest = new Float32Array(0), pre = [], cur = null, loud = 0;
  let x1 = 0, y1 = 0, y2 = 0, z2 = 0, smooth = 0, past = [];

  function levelOf(f) {
    let sum = 0;
    for (const x of f) { // 1次の ハイパスを 2回
      y1 = k * (y1 + x - x1); x1 = x;
      z2 = k * (z2 + y1 - y2); y2 = y1;
      sum += z2 * z2;
    }
    smooth += (Math.sqrt(sum / f.length) - smooth) * 0.5;
    return smooth;
  }
  function floorNow(level) {
    past.push(level);
    if (past.length > frames(WINDOW)) past.shift();
    return past.length < frames(0.2) ? QUIET / RATIO : past.toSorted((a, b) => a - b)[Math.floor(past.length * 0.15)];
  }
  function frame(f) {
    const level = levelOf(f), floor = floorNow(level);
    if (!cur) {
      pre.push(f);
      if (pre.length > frames(PRE)) pre.shift();
      loud = level > Math.max(QUIET, floor * RATIO) ? loud + 1 : 0;
      if (loud < frames(START)) return;
      cur = { frames: pre, voiced: loud, silent: 0, top: level, floor };
      pre = []; loud = 0;
      return onStart();
    }
    cur.frames.push(f);
    cur.top = Math.max(cur.top, level);
    const gate = Math.max(QUIET * 0.6, floor * 1.4, Math.sqrt(floor * cur.top));
    if (level > gate) { cur.voiced++; cur.silent = 0; } else cur.silent++;
    if (cur.silent < frames(END) && cur.frames.length < frames(MAX)) return;
    const done = cur;
    cur = null;
    if (done.voiced < frames(MIN)) return onDrop();
    const pcm = new Float32Array(done.frames.length * size);
    done.frames.forEach((x, i) => pcm.set(x, i * size));
    onEnd(pcm, { floor: done.floor, top: done.top, cut: !done.silent });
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
