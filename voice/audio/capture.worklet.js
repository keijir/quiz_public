// マイクの 音を そのまま メインに わたす（16kHz への 変換は recorder.js）
registerProcessor("capture", class extends AudioWorkletProcessor {
  process(inputs) {
    const c = inputs[0][0];
    if (c) { const copy = c.slice(); this.port.postMessage(copy, [copy.buffer]); }
    return true;
  }
});
