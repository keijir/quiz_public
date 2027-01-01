// 解釈する がわ（ルール・将来の LLM）に わたす 状態。
// 正解・解説・問題の id・正誤は 入れない。項目を 足すときは tests/voice.js の「正解が もれない」も 見る。

const RUBY = /\{([^{}|]+)\|([^{}]+)\}/g;
const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{1F3FB}-\u{1F3FF}]/gu;
const clean = (s) => s.replace(EMOJI, "").trim();

/** 選択肢の 文字（{漢字|よみ} 入り）→ 見た目と よみ */
export function toChoice(raw, index) {
  const label = clean(raw.replace(RUBY, "$1"));
  const reading = clean(raw.replace(RUBY, "$2"));
  const readings = reading === label ? [] : [reading];
  const frac = label.match(/^(\d+)\/(\d+)$/);
  if (frac) readings.push(`${frac[2]}分の${frac[1]}`);
  return { index, label, readings };
}

/**
 * @param snapshot app.js の snapshot()
 * @param view { columns: 選択肢が 何列で ならんでいるか, selected: かりに えらんだ 番号 | null }
 */
export function toPublicState(snapshot, view) {
  const q = snapshot.question;
  if (!q) return { screen: snapshot.screen, answered: false, selectedChoice: null, choices: [], ...(snapshot.themes && { themes: snapshot.themes }) };
  return {
    screen: snapshot.screen,
    questionNumber: q.number,
    total: q.total,
    question: [...new Set([q.text.replace(RUBY, "$1"), q.text.replace(RUBY, "$2"), q.say || ""].map(clean))].filter(Boolean), // 画面に 出ている 文・よみ・読みあげる 文
    columns: view.columns,
    choices: q.choices.map(toChoice),
    selectedChoice: q.answered ? null : view.selected,
    answered: q.answered,
  };
}
