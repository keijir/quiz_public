// クイズの 文を、chibi-tts が 読みまちがえにくい 形に する。読みは モデル（chibi-yomi）が きめ、ここは なおす ところだけ。

const RUBY = /\{([^{}|]+)\|([^{}]+)\}/g;
const UNITS = { mm: "ミリメートル", cm: "センチメートル", km: "キロメートル", m: "メートル", mL: "ミリリットル", dL: "デシリットル", L: "リットル", kg: "キログラム", g: "グラム", t: "トン" };
// ひらがなの 助数詞は 区切りを まちがえやすい（6にん → シクニン）ので、漢字に もどす
const FIX = [
  [/なん\s*(mm|cm|km|mL|dL|kg|m|L|g|t)(?![A-Za-z])/g, (_, u) => `なん${UNITS[u]}`],
  [/(\d)にん/g, "$1人"],
  [/(\d)こ(?=$|[\s、。，,？?！!）)」]|ぶん|いり|の|は|で|と|を|が|ずつ)/g, "$1個"],
  [/(\d)じ(?=$|[\s\d、。？?！!）)」]|はん|半|の|は|に|から|まで|かん|と|を|で)/g, "$1時"],
  [/(\d)[ふぷ]ん/g, "$1分"],
  [/(\d)ど(?=$|[\s、。？?！!）)」]|の|は|で|と|を|に|が)/g, "$1度"],
  [/へいほう(?=メートル|センチ|キロ|ミリ)/g, "平方"], [/りっぽう(?=メートル|センチ|キロ|ミリ)/g, "立方"],
  [/(?<!\d)1けた/g, "ひとけた"], [/(?<!\d)2けた/g, "ふたけた"], [/(\d)けた/g, "$1桁"],
];
// モデルが まちがえた ことば（気づいたら ここに 足す）
const WORDS = `上底 ジョウテイ|下底 カテイ|底面積 テイメンセキ|真分数 シンブンスウ|度数分布 ドスウブンプ|わる数 ワルスウ|打ぼく ダボク|こん立 コンダテ|川はば カワハバ|走りはばとび ハシリハバトビ
水そう スイソウ|水よう液 スイヨウエキ|水じょう気 スイジョウキ|水てき スイテキ|水面 スイメン|じょう水場 ジョウスイジョウ|こう水 コウズイ|重そう水 ジュウソウスイ|海そう カイソウ|湖 ミズウミ|平地 ヘイチ|平野 ヘイヤ|雲の クモノ|実が ミガ|こん虫 コンチュウ
冷ぞう庫 レイゾウコ|せん風機 センプウキ|風車 カザグルマ|帆かけ車 ホカケグルマ|上皿 ウワザラ|ふん火 フンカ|等星 トウセイ|本初子午線 ホンショシゴセン|へそのお ヘソノオ|育って ソダッテ|何色 ナニイロ|そで口 ソデグチ|ひなん所 ヒナンジョ|役立て ヤクダテ|年れい ネンレイ|緑の ミドリノ|赤の アカノ
君死に キミシニ|長野県 ナガノケン|高松 タカマツ|石うす イシウス|交しょう コウショウ|言語道断 ゴンゴドウダン|七転八起 シチテンハッキ|千差万別 センサバンベツ|十人十色 ジュウニントイロ|過客 カカク|思ふ オモウ|いふもの イウモノ|110番 ヒャクトオバン`.split(/[|\n]/).map((w) => w.split(" "));

// 式の なかの 数は、桁を とばして 読む ことが ある（50 ひく 20 → ニュウ）ので、よみを きめて わたす
const ONES = ["", "いち", "に", "さん", "よん", "ご", "ろく", "なな", "はち", "きゅう"];
const SMALL = [["", ONES], ["じゅう", {}], ["ひゃく", { 3: "さんびゃく", 6: "ろっぴゃく", 8: "はっぴゃく" }], ["せん", { 3: "さんぜん", 8: "はっせん" }]];
const four = (n) => [3, 2, 1, 0].map((k) => { const d = Math.floor(n / 10 ** k) % 10; return !d ? "" : k ? SMALL[k][1][d] || (d > 1 ? ONES[d] : "") + SMALL[k][0] : ONES[d]; }).join("");
export function readNumber(s) {
  const [int, dec] = s.split("."), n = Number(int);
  if (n >= 1e8) return s;
  const man = Math.floor(n / 1e4);
  let head = (man ? four(man) + "まん" : "") + four(n % 1e4) || (dec ? "れい" : "ぜろ");
  if (!dec) return head;
  if (/[1-9]$/.test(int)) head = head.replace(/に$/, "にい").replace(/ご$/, "ごお").replace(/いち$/, "いっ").replace(/はち$/, "はっ"); // にいてん・ごおてん・いってん
  else head = head.replace(/じゅう$/, "じゅっ");
  return `${head}てん${[...dec].map((d) => ONES[d] || "ぜろ").join("")}`;
}
const NUMBER = /(?<![\d.A-Za-z])(\d+(?:\.\d+)?)(?=$|[\s、。？?！!）)」・]|度|[はのをにがと](?![ぁ-ん])|(えん|円))/g;

const kata = (s) => s.replace(/[ぁ-ゖ]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 96));

// 英単語・英文は 端末の 英語の 声に まかせる。1文字（A・x）と 大文字の 略語（LED）は 日本語の 文の 中で 読む
const ENGLISH = /([A-Za-z][A-Za-z0-9'’ .,!?-]*[A-Za-z.!?]|[A-Za-z])/;
const isEnglish = (s) => !/^[A-Z0-9]+$/.test(s) && s.length > 1;

/**
 * @param raw   クイズの 文（ふりがなの しるしつき）
 * @param plain 本体の 読み上げ用の 変換（絵文字を はずし、記号・単位・分数を ことばに する）
 * @return [{ en: 英語か, text, words: [[漢字, カタカナの 読み]] }]
 */
export function toParts(raw, plain) {
  // ふりがなは 文には まぜず、読みとして わたす（漢字の ままの ほうが 区切りと 高低が 自然）
  const ruby = [...String(raw).matchAll(RUBY)].map((m) => [m[1], kata(m[2])]);
  let text = plain(String(raw).replace(RUBY, "$1"));
  for (const [re, to] of FIX) text = text.replace(re, to);
  text = text.replace(/(\d)〜(?=\d)/g, "$1から").replace("元（モンゴル）", "げん（モンゴル）")
    .replace(NUMBER, (_, n, yen) => (yen ? readNumber(n).replace(/よん$/, "よ") : readNumber(n)));
  const words = [...ruby, ...WORDS].filter(([w]) => text.includes(w));
  const parts = [];
  text.split(ENGLISH).forEach((s, i) => {
    const en = i % 2 === 1 && isEnglish(s), last = parts[parts.length - 1];
    if (!en && last && !last.en) last.text += s; else parts.push({ en, text: s, words: en ? [] : words });
  });
  return parts.filter((p) => /[\p{L}\p{N}]/u.test(p.text));
}
