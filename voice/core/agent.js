// 入力 1つぶんの 流れ：解釈 → 道具を よぶ → 結果。確認待ち（「はい」を 待つ 操作）も ここで もつ。
import { route } from "../intent/rules.js";

/**
 * @param tools ToolProvider
 * @param getState () => 公開用の 状態
 * @param getTurn () => いまの 問題の 番号（app.js の turn）
 * @param getPrevious () => ひとつ まえに かりに えらんだ 番号 | null
 */
export function createAgent({ tools, getState, getTurn, getPrevious }) {
  let pending = null; // { name, args, turn }
  let seq = 0;
  const log = []; // 新しい順

  async function call(name, args, turn, confirmed) {
    const result = await tools.callTool(name, args, { utteranceId: ++seq, turn, confirmed });
    pending = result.reason === "needs_confirmation" ? { name, args, turn } : null;
    return { action: name, args, result };
  }

  async function interpret(text, spoken) {
    if (pending && pending.turn !== getTurn()) pending = null;
    const names = (await tools.listTools()).map((t) => t.name);
    return route(text, { ...getState(), availableActions: names, previousChoice: getPrevious(), confirming: !!pending, spoken });
  }

  /** turn: 話しはじめた ときの 問題の 番号（省くと いま）。info: ログに のこす こと（声の とき） */
  async function handle(text, { turn = getTurn(), spoken = false, ...info } = {}) {
    const t0 = performance.now();
    const intent = await interpret(text, spoken);
    const waiting = pending;
    let out;
    if (intent.type === "yes") out = waiting ? await call(waiting.name, waiting.args, waiting.turn, true) : await call("submit_answer", {}, turn);
    else if (intent.type === "no" && waiting) { pending = null; out = { action: null, result: { ok: true, cancelled: true } }; }
    else if (intent.type === "no") out = await call("cancel_selection", {}, turn);
    else if (intent.type === "action") out = await call(intent.action, intent.arguments, turn);
    else out = { action: null, result: { ok: false, reason: intent.reason, candidates: intent.candidates } };
    const entry = { ...info, text, stage: intent.stage, ...out, ms: performance.now() - t0 };
    log.unshift(entry);
    log.length = Math.min(log.length, 50);
    return entry;
  }

  /** どの 段階で きまったかの 数（開発用） */
  const stats = () => log.reduce((m, e) => ({ ...m, [e.stage]: (m[e.stage] || 0) + 1 }), {});
  /** 声を この 文字で 聞きとって、操作が きまるか（実行は しない） */
  async function understands(text) {
    const r = await interpret(text, true);
    return r.type !== "ask" || r.reason === "ambiguous";
  }
  return { handle, understands, stats, log, isConfirming: () => !!pending && pending.turn === getTurn() };
}
