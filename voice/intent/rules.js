// Intent Router（ルールだけ）。決まった 順に ためし、あてはまらなければ 聞きかえす。推測では 実行しない。
// 返すもの: { type: "action", action, arguments } | { type: "yes" | "no" } | { type: "ask", reason, candidates? }
//   どれにも stage（どの 段階で きまったか）が つく。
import { normalize, digits } from "./normalize.js";

const FILLER = /^(えっと|えーっと|えーと|ええと|あのー?|うーん|んー|じゃあ?|やっぱりー?|やっぱ|たぶん|答えは|こたえは|正解は)+/;
const TAIL = /(を|が|に|で)?(します|する|して|しよう|えらんで|選んで|えらぶ|選ぶ|おねがい|お願い|いい|いく|です|だよ|だとおもう|だと思う|とおもう|と思う|かな|だ|よ|ね|ください|下さい)$/;
function strip(s) {
  let t = s.replace(FILLER, "");
  for (let prev; prev !== t;) { prev = t; t = t.replace(TAIL, ""); }
  return t || s;
}

// ---------- 1. 決まった ことば ----------
const Q = "(問題|もんだい)";
const COMMANDS = [
  ["next_question", {}, new RegExp(`^(次|つぎ)(へ|に|の${Q}|は)?(いって|行って|すすんで|進んで|すすむ|進む)?$|^(すすむ|進む|すすんで|進んで)$`)],
  ["read_question", {}, new RegExp(`^(もう1回)?(この)?(${Q}(を|文を)?)?(もう1回)?(よんで|読んで|よみあげて|読み上げて|きかせて|聞かせて)$|^もう1回$`)],
  ["get_progress", {}, /^(今|いま)?(は)?(何|なん|なに)(問|もん)(め|目|ね)?$|^あと(何|なん)(問|もん)$/],
  ["go_home", {}, /^(最初|さいしょ|はじめ|初め|ほーむ)(の(画面|がめん))?(に|へ|から)?(もどる|戻る|もどって|戻って|やりなおす)?$|^(もどる|戻る|おわり|終わり|おわる|終わる|やめる)$/],
  ["start_quiz", { mode: "wrong" }, /^(にがて|苦手)(な(問題|もんだい))?(くいず)?(を)?(ふくしゅう|復習)?(はじめて|始めて)?$/],
  ["start_quiz", { mode: "random" }, /^らんだむ(くいず)?(で|を)?(はじめて|始めて)?$/],
  ["start_quiz", { mode: "new" }, /^(まだ|新しい|あたらしい)(やってない)?(問題|もんだい|くいず)?(を)?(はじめて|始めて)?$/],
  ["start_quiz", { mode: "today" }, /^(今日|きょう)?の?おすすめ(を|で)?(はじめて|始めて)?$/],
  ["start_quiz", {}, /^(くいず)?(を)?(はじめて|始めて|はじめる|始める|開始|かいし|すたーと)$|^くいず$|^もう1回(やる|やって|くいず)?$/],
];
const YES = /^(はい|うん|ええ|いいよ|いい|おっけー|ok|そう|そうだよ|それ|それで|それでいい|決定|けってい|答える|こたえる)$/;
const NO = /^(いいえ|いえ|いや|ううん|ちがう|違う|ちがうよ|違うよ|だめ|やめて|とりけし|取り消し|取り消して|とりけして|きゃんせる)$/;

// ---------- 2. 番号・位置 ----------
const range = (n) => [...Array(n).keys()];
const DIR = { 右: "right", みぎ: "right", 左: "left", ひだり: "left", 上: "up", うえ: "up", 下: "down", した: "down" };
const D = "右|みぎ|左|ひだり|上|うえ|下|した";

/** ある 向きの はしから k 番目の 列・段に ある 選択肢（k は 1 から） */
function lineFrom(dir, k, { n, cols }) {
  const size = dir === "left" || dir === "right" ? cols : Math.ceil(n / cols);
  const at = dir === "left" || dir === "up" ? k - 1 : size - k;
  return range(n).filter((i) => (dir === "left" || dir === "right" ? i % cols : Math.floor(i / cols)) === at);
}
function neighbor(i, dir, step, { n, cols }) {
  const col = i % cols;
  const to = { left: col - step >= 0 ? i - step : -1, right: col + step < cols ? i + step : -1, up: i - step * cols, down: i + step * cols }[dir];
  return to >= 0 && to < n ? [to] : [];
}
/** null = 位置の 言いかたでは ない。[] = その 位置に 選択肢が ない */
function byPosition(t, g) {
  let m;
  if ((m = t.match(/^(\d+)番目?め?$|^(\d+)(つ|こ|個)(目|め)$/))) { const k = Number(m[1] || m[2]); return k >= 1 && k <= g.n ? [k - 1] : []; }
  if ((m = t.match(new RegExp(`^(${D})から(\\d+)(番|つ|こ|個)(目|め)?$`)))) return lineFrom(DIR[m[1]], Number(m[2]), g);
  if ((m = t.match(new RegExp(`^1番(${D})(のやつ|のほう|の)?$`)))) return lineFrom(DIR[m[1]], 1, g);
  if (/^(1番)?(最後|さいご)(のやつ|の)?$/.test(t)) return [g.n - 1];
  if ((m = t.match(/^(右|みぎ|左|ひだり)(上|うえ|下|した)(のやつ|の)?$/))) {
    if (g.cols === 1) return [];
    const row = lineFrom(DIR[m[2]], 1, g);
    return lineFrom(DIR[m[1]], 1, g).filter((i) => row.includes(i));
  }
  return null;
}

// ---------- 3. 選択肢の なまえ ----------
function byLabel(t, choices) {
  const texts = choices.map((c) => [c.label, ...c.readings].map(normalize));
  const exact = texts.flatMap((xs, i) => (xs.includes(t) ? [i] : []));
  if (exact.length || !/^\d+$/.test(t)) return exact;
  // 「5」→「5こ」「5cm」（数が おなじ ものが 1つだけの とき）
  const unit = texts.flatMap((xs, i) => (xs.some((x) => x.match(/^(\d+)[^\d./:]+$/)?.[1] === t) ? [i] : []));
  return unit.length === 1 ? unit : [];
}

// ---------- 4. かんたんな あいまい表現 ----------
/** { reason } = わかったが きめられない。null = この 言いかたでは ない */
function byRelation(t, g, s) {
  if (/^(さっき|まえ|前)の(選択肢|せんたくし|やつ|の)?(に|へ)?(もどして|戻して|もどす|戻す)?$/.test(t)) {
    return s.previousChoice === null ? { reason: "no_previous" } : { at: [s.previousChoice] };
  }
  const m = t.match(new RegExp(`^(.*?)(?:の|から)?(?:(?:(\\d)つ)?(${D})(?:どなり|となり|隣)?|(?:となり|どなり|隣))(?:のやつ|のほう|の)?$`));
  if (!m) return null;
  const head = m[1].replace(/の$/, "");
  let base;
  if (/^(今|いま|それ|これ|そこ|ここ|今の|いまの)?$|^((さっき|いま|今|それ)の?)?(じゃなくて|じゃない|ちがう|違う|ではなくて)(その)?$|^その$/.test(head)) {
    if (!head && !/隣|となり|どなり|\dつ/.test(t)) return null; // 「右」だけでは きめない
    if (s.selectedChoice === null) return { reason: "no_selection" };
    base = [s.selectedChoice];
  } else base = byPosition(head, g) || byLabel(head, s.choices);
  if (base.length !== 1) return base.length ? { at: base, reason: "ambiguous" } : null;
  const step = Number(m[2] || 1);
  const at = m[3] ? neighbor(base[0], DIR[m[3]], step, g)
    : g.cols === 1 ? [...neighbor(base[0], "up", 1, g), ...neighbor(base[0], "down", 1, g)]
    : [...neighbor(base[0], "left", 1, g), ...neighbor(base[0], "right", 1, g)];
  return { at };
}

/** 声では 区別できない、おなじ よみの 選択肢も くわえる */
function withSameSound(at, choices) {
  const sounds = (c) => (c.readings.length ? c.readings : [c.label]).map(normalize);
  const heard = new Set(at.flatMap((i) => sounds(choices[i])));
  return choices.filter((c) => at.includes(c.index) || sounds(c).some((x) => heard.has(x))).map((c) => c.index);
}

/** つづけて 言った ことばを 分ける：「2番。はい。」「2番はい」→ ["2番", "はい"]。おなじ ことばの くりかえしは 1つに する */
export function splitWords(text) {
  return text.normalize("NFKC").split(/(?:[\s、。!?]|[.,](?!\d))+/)
    .flatMap((w) => { const m = w.match(/^(.*(?:番|ばん|ばんめ|番目|つ|\d))(はい|うん|いいえ|ちがう)$/); return m ? [m[1], m[2]] : [w]; })
    .filter((w, i, all) => w && w !== all[i - 1]);
}

/**
 * @param text 入力された 文字
 * @param s 公開用の 状態 ＋ { availableActions, previousChoice, confirming, spoken: 声で 入力した }
 */
export function route(text, s) {
  const label = normalize(text); // 選択肢と くらべる 形
  const ask = (stage, reason, candidates) => ({ type: "ask", stage, reason, candidates });
  if (!label) return ask("none", "empty");
  const raw = digits(label.replace(FILLER, "") || label), t = digits(strip(label)); // 操作の ことばとして 読む 形
  const choosing = s.screen === "question" && !s.answered;

  // 「はい」「ちがう」「つぎ」などが 選択肢に ある 問題も あるので、選択肢と あわせて 判断する
  let named = choosing ? [...new Set([...byLabel(label, s.choices), ...byLabel(strip(label), s.choices)])] : [];
  if (s.spoken) named = withSameSound(named, s.choices);
  const command = findCommand([raw, t], s);
  if (command && !named.length) return { ...command, stage: "command" };
  if (command?.type === "yes" && named.length === 1 && named[0] === s.selectedChoice) return { ...command, stage: "command" };
  if (command) return ask("command", "ambiguous", named);

  const g = { n: s.choices.length, cols: s.columns || 1 };
  const isQuestion = s.screen === "question";
  const choose = (at, stage) => {
    const all = [...new Set(at)].sort();
    if (all.length === 1) return { type: "action", stage, action: "select_choice", arguments: { index: all[0] } };
    return all.length ? ask(stage, "ambiguous", all) : ask(stage, "no_such_choice");
  };
  if (isQuestion) {
    const at = byPosition(t, g);
    if (at) return at.length || named.length ? choose([...at, ...named], "position") : ask("position", "no_such_choice");
    // 数字だけ：選択肢の 数とも 番号とも とれる ときは 聞きかえす
    if (/^\d+$/.test(label)) {
      const n = Number(label), pos = n >= 1 && n <= g.n ? [n - 1] : [];
      const hit = choosing ? named : byLabel(label, s.choices);
      return choose([...hit, ...pos], hit.length ? "label" : "position");
    }
    if (named.length) return choose(named, "label");
    const rel = byRelation(raw, g, s) || byRelation(t, g, s);
    if (rel?.reason) return ask("relation", rel.reason, rel.at);
    if (rel) return choose(rel.at, "relation");
  }
  // いまは できない 操作（回答まえの「つぎへ」など）は、できないと 伝える ために そのまま 返す
  const blocked = COMMANDS.find(([, , re]) => re.test(raw) || re.test(t));
  if (blocked) return { type: "action", stage: "command", action: blocked[0], arguments: blocked[1] };
  return ask("none", "unknown");
}

/** いま できる 操作の なかで あてはまる もの */
function findCommand(texts, s) {
  const has = (re) => texts.some((t) => re.test(t));
  if (s.confirming || s.selectedChoice !== null) {
    if (has(YES)) return { type: "yes" };
    if (has(NO)) return { type: "no" };
  }
  const c = COMMANDS.find(([name, , re]) => s.availableActions.includes(name) && has(re));
  return c ? { type: "action", action: c[0], arguments: c[1] } : null;
}
