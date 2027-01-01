// 文字を くらべる まえに そろえる。
const KANJI = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const COUNTER = "番|ばん|つ|問|もん|回|かい|個|こ|度";

/** 全角・半角、カタカナ、空白、句読点の ちがいを なくす（選択肢の 比較にも 使う） */
export function normalize(s) {
  return s.normalize("NFKC").toLowerCase()
    .replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, "")
    .replace(/[ァ-ヶ]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60))
    .replace(/[\s、。，!?！？「」『』・…~〜]/g, "")
    .replace(/\.$/, "");
}

/** 「二番」「にばん」「ふたつ」などを 算用数字に する（操作の ことばを 読む ときだけ。選択肢には 使わない） */
export function digits(s) {
  return s
    .replace(new RegExp(`([一二三四五六七八九])(?=${COUNTER})`, "g"), (c) => KANJI[c])
    .replace(/いち(?=ばん|番)/g, "1").replace(/に(?=ばん|番)/g, "2").replace(/さん(?=ばん|番)/g, "3").replace(/よん?(?=ばん|番)/g, "4")
    .replace(/ひとつ/g, "1つ").replace(/ふたつ/g, "2つ").replace(/みっつ/g, "3つ").replace(/よっつ/g, "4つ")
    .replace(/いっ?(?=かい|回)/g, "1")
    .replace(/いちど|1度/g, "1回").replace(/ばん/g, "番").replace(/かい/g, "回");
}
