// Action Registry：ことばで できる 操作の 一覧と、実行まえの 検証。
// app.js の 関数は 番号や 画面を たしかめない（範囲外の 番号も 不正解として 記録する）ので、かならず ここを 通す。

export const LEVELS = ["k", "1", "2", "3", "4", "5", "6"];
const MODES = ["today", "new", "random", "wrong", "cat"];
const NO_ARGS = { type: "object", properties: {}, additionalProperties: false };
const open = (s) => s.screen === "question" && !s.answered; // まだ こたえていない 問題

/**
 * confirm(state): true なら、利用者が「はい」と 言うまで 実行しない。
 * execute(args, env): env = { core: app.js の 接続口, session, snapshot }。結果の 追加の 項目を 返しても よい。
 */
export const ACTIONS = [
  {
    name: "start_quiz",
    description: "クイズを はじめる。mode を 省くと、けっかの 画面では おなじ 出しかた、ホームでは きょうの おすすめ。cat は テーマの id（mode が cat の とき）、level は がくねんも かえる とき",
    parameters: { type: "object", properties: { mode: { type: "string", enum: MODES }, cat: { type: "string" }, level: { type: "string", enum: LEVELS } }, additionalProperties: false },
    canExecute: (s) => s.screen === "home" || s.screen === "result",
    validate: ({ mode, cat }, s) => (mode === "cat") === (cat !== undefined) && (!cat || s.themes.some((t) => t.id === cat)),
    execute({ mode, cat, level }, { core, snapshot }) {
      if (level) core.level(level);
      const again = !mode && snapshot.result;
      if (again) core.startRound(again.mode, again.cat || undefined);
      else core.startRound(mode || "today", cat);
      if (core.snapshot().screen !== "question") return { ok: false, reason: "no_questions" };
    },
  },
  {
    name: "set_level",
    description: "がくねんを えらぶ。k は ねんちょう、1〜6 は 小学生",
    parameters: { type: "object", properties: { level: { type: "string", enum: LEVELS } }, required: ["level"], additionalProperties: false },
    canExecute: (s) => s.screen === "home",
    execute({ level }, { core }) { core.level(level); return { level }; },
  },
  {
    name: "select_choice",
    description: "選択肢を かりに えらぶ（まだ こたえに ならない）。index は 0 から",
    parameters: { type: "object", properties: { index: { type: "integer", minimum: 0, maximum: 3 } }, required: ["index"], additionalProperties: false },
    canExecute: open,
    validate: ({ index }, s) => index < s.choices.length,
    execute({ index }, { session }) { session.select(index); },
  },
  {
    name: "cancel_selection",
    description: "かりに えらんだ 選択肢を とりけす",
    parameters: NO_ARGS,
    canExecute: (s) => open(s) && s.selectedChoice !== null,
    execute(_, { session }) { session.select(null); },
  },
  {
    name: "submit_answer",
    description: "かりに えらんだ 選択肢で こたえる（記録される）",
    parameters: NO_ARGS,
    canExecute: (s) => open(s) && s.selectedChoice !== null,
    execute(_, { core, session }) { core.answer(session.selected); session.select(null); },
  },
  {
    name: "next_question",
    description: "こたえた あとに つぎへ すすむ（さいごの 問題なら けっか）",
    parameters: NO_ARGS,
    canExecute: (s) => s.screen === "question" && s.answered,
    execute(_, { core }) { core.next(); },
  },
  {
    name: "read_question",
    description: "問題を もういちど 読みあげる",
    parameters: NO_ARGS,
    canExecute: (s) => s.screen === "question",
    execute(_, { core }) { core.read(); },
  },
  {
    name: "get_progress",
    description: "いま なんもんめかを こたえる",
    parameters: NO_ARGS,
    canExecute: (s) => s.screen === "question",
    execute(_, { snapshot }) { return { number: snapshot.question.number, total: snapshot.question.total }; },
  },
  {
    name: "go_home",
    description: "はじめの 画面に もどる（記録は 消えない）",
    parameters: NO_ARGS,
    canExecute: () => true,
    confirm: (s) => s.screen === "question",
    execute(_, { core }) { core.home(); },
  },
];

/** parameters（JSON Schema の うち ここで 使う 部分だけ）に あうか */
export function matchesSchema(schema, args) {
  if (!args || typeof args !== "object" || Array.isArray(args)) return false;
  if ((schema.required || []).some((k) => !Object.hasOwn(args, k))) return false;
  return Object.entries(args).every(([k, v]) => {
    const p = Object.hasOwn(schema.properties, k) && schema.properties[k];
    if (!p) return false;
    if (p.type === "integer") return Number.isInteger(v) && v >= p.minimum && v <= p.maximum;
    return typeof v === p.type && (!p.enum || p.enum.includes(v));
  });
}

/**
 * @param core app.js の 接続口
 * @param session { selected, select(index|null) } かりの 選択
 * @param getState () => 公開用の 状態
 */
export function createRegistry({ core, session, getState }) {
  const done = new Set(); // 実行した 発話の 番号（二重実行を ふせぐ）
  let busy = false;
  const list = () => { const s = getState(); return ACTIONS.filter((a) => a.canExecute(s)); };

  /** ctx: { utteranceId, turn: 発話を はじめた ときの 問題の 番号, confirmed: 利用者が「はい」と 言った } */
  async function execute(name, args, ctx) {
    const no = (reason) => ({ ok: false, reason, state: getState() });
    const action = ACTIONS.find((a) => a.name === name);
    if (!action) return no("unknown_action");
    if (!matchesSchema(action.parameters, args)) return no("invalid_arguments");
    if (busy) return no("busy");
    if (done.has(ctx.utteranceId)) return no("duplicate");
    const snapshot = core.snapshot();
    if (ctx.turn !== snapshot.turn) return no("stale"); // 話している あいだに 問題が かわった
    const state = getState();
    if (!action.canExecute(state)) return no("not_available");
    if (action.validate && !action.validate(args, state)) return no("invalid_arguments");
    if (action.confirm && action.confirm(state) && !ctx.confirmed) return no("needs_confirmation");
    busy = true;
    done.add(ctx.utteranceId);
    try {
      const extra = await action.execute(args, { core, session, snapshot });
      return { ok: true, ...extra, state: getState() };
    } catch (e) {
      console.error(e);
      return no("failed");
    } finally {
      busy = false;
    }
  }
  return { list, execute };
}
