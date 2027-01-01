// 右下の マイクボタン・その となりの 返事と 文字の 入力らん・いちばん下の ログ。
const nums = (at) => at.map((i) => `${i + 1}ばん？`).join(" ");

/** 結果を 子どもに みせる ことばに する */
export function messageFor({ action, result }, state) {
  if (result.cancelled) return "じゃあ、つづけよう";
  if (result.ok) {
    switch (action) {
      case "select_choice": return `${state.selectedChoice + 1}ばんで いい？`;
      case "cancel_selection": return "とりけしたよ";
      case "set_level": return `${result.level === "k" ? "ねんちょう" : `${result.level}ねんせい`}に したよ`;
      case "get_progress": return `${result.total}もん ちゅう ${result.number}もんめだよ`;
      default: return "";
    }
  }
  switch (result.reason) {
    case "needs_confirmation": return "とちゅうで やめて、はじめに もどる？";
    case "ambiguous": return result.candidates.length > 1 ? nums(result.candidates) : "ばんごうで いってね";
    case "which_theme": return result.candidates.length ? `${result.candidates.join("？ ")}？` : "テーマの なまえで いってね";
    case "no_such_choice": case "invalid_arguments": return `1〜${state.choices.length || 4}ばんで えらんでね`;
    case "no_selection": case "no_previous": return "さきに ばんごうで えらんでね";
    case "no_questions": return "いまは もんだいが ないよ";
    case "not_available":
      if (action === "next_question" && state.screen === "question") return "さきに こたえを えらんでね";
      if (action === "select_choice" && state.answered) return "もう こたえたよ。「つぎ」と いってね";
      return "いまは できないよ";
    default: return "もういちど いってね";
  }
}

const svg = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
const MIC_ICON = svg('<rect x="9" y="3" width="6" height="11" rx="3" fill="currentColor"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3"/>');
const SKIP_ICON = svg('<path d="M5 5l8 7-8 7zM18 5v14" fill="currentColor"/>');
// [ボタンの 説明, 絵, 見せる 文字]
const MIC = {
  idle: ["おんせいを つかう（41MB ダウンロード）", MIC_ICON, "おんせいを つかう<small>41MB ダウンロード</small>"],
  ready: ["こえで あそぶ", MIC_ICON], requesting_permission: ["まってね", MIC_ICON],
  wait: ["きいているよ。おすと とめる", MIC_ICON], hear: ["きこえているよ", MIC_ICON], think: ["かんがえちゅう", MIC_ICON],
  read: ["よみあげを とばす", SKIP_ICON, "とばす"],
};
/** 声が つかえなかった ときの ことば */
export const VOICE_ERRORS = {
  load_failed: "おんせいの じゅんびが できなかったよ。もういちど おしてね",
  denied: "マイクが つかえないよ。せっていで ゆるしてね", no_mic: "マイクが みつからないよ", mic_busy: "ほかの アプリが マイクを つかっているよ",
  mic_failed: "マイクが うごかなかったよ。もういちど おしてね", asr_failed: "うまく きけなかったよ。もういちど いってね",
  idle_stop: "しずかだから、きくのを やめたよ",
};
const OPTIONS = [["bargeIn", "よみあげちゅうも きく（ためし）"], ["processed", "ざつおんおさえ（ブラウザ）を つかう"], ["session", "audioSession を きりかえる"]];

/**
 * root: 下に うかぶ もの、tools: ホームの いちばん下の 「こえの せってい」
 * onSubmit(text): 入力らん・「はい」「ちがう」ボタンの どれでも おなじ 入口を 通す
 * voice: { press, load, state }、settings: 実機で くらべる ための 切りかえ
 */
export function createPanel(root, tools, { onSubmit, debugInfo, voice, settings, onSetting, onDelete, onForm }) {
  tools.insertAdjacentHTML("beforeend", `
    <div class="vtools">
      <button type="button" data-t="form" aria-expanded="false">もじで そうさ</button>
      <button type="button" data-t="log" aria-expanded="false">ログ</button>
    </div>
    <div class="vlog" hidden>
      ${OPTIONS.map(([k, n]) => `<label><input type="checkbox" data-o="${k}" ${settings[k] ? "checked" : ""}> ${n}</label>`).join("")}
      <button type="button" data-a="copy">ログを コピー</button><button type="button" data-a="delete">モデルを けす</button>
      <pre></pre>
    </div>`);
  root.innerHTML = `
    <div class="vdock">
      <div class="vleft">
        <div class="vmsg" hidden><span role="status"></span>
          <button type="button" class="main" data-v="はい" hidden>はい</button>
          <button type="button" data-v="ちがう" hidden>ちがう</button>
        </div>
        <form hidden>
          <input type="text" aria-label="ことばで そうさ" placeholder="れい：2ばん" autocomplete="off" enterkeyhint="send" maxlength="100">
          <button class="main">おくる</button>
          <button type="button" data-t="form" aria-label="とじる">×</button>
        </form>
      </div>
      <button type="button" class="vmic"></button>
    </div>`;
  const $ = (s) => root.querySelector(s) || tools.querySelector(s);
  const input = $("form input"), log = $(".vlog"), mic = $(".vmic");
  const drawLog = () => { if (!log.hidden) $("pre").textContent = debugInfo(); };

  $("form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const text = input.value;
    input.value = "";
    if (text.trim()) onSubmit(text);
  });
  const onClick = async (ev) => {
    const { v, t, a } = ev.target.dataset;
    if (v) return onSubmit(v);
    if (t) {
      const box = t === "form" ? $("form") : log;
      box.hidden = !box.hidden;
      tools.querySelector(`[data-t="${t}"]`).setAttribute("aria-expanded", String(!box.hidden));
      if (t === "form") onForm(!box.hidden);
      drawLog();
      if (!box.hidden) (t === "form" ? input.focus() : log.scrollIntoView({ block: "nearest" }));
      return;
    }
    if (a === "delete") { await onDelete(); drawLog(); }
    if (a === "copy") {
      try { await navigator.clipboard.writeText(debugInfo()); ev.target.textContent = "コピーしたよ"; } catch (e) { ev.target.textContent = "コピーできません"; }
    }
  };
  for (const el of [root, tools]) el.addEventListener("click", onClick);
  tools.addEventListener("change", (ev) => { if (ev.target.dataset.o) onSetting(ev.target.dataset.o, ev.target.checked); });

  // マイク：1回 押すと 聞きつづけ、もう1回で とめる（読みあげ中は 読みあげを とばす）
  mic.addEventListener("click", () => { if (voice.state === "idle") voice.load(); else voice.press(); });

  let timer = null;
  return {
    refresh: drawLog,
    /** asking: 「はい」「ちがう」を 出すか。出さない ときは すこし たつと 消える（選択肢に かぶせた ままに しない） */
    show(message, asking) {
      $("[role=status]").textContent = message;
      for (const b of root.querySelectorAll(".vmsg button")) b.hidden = !asking;
      $(".vmsg").classList.toggle("asking", asking);
      clearTimeout(timer);
      $(".vmsg").hidden = !message && !asking;
      if (!asking) timer = setTimeout(() => { $(".vmsg").hidden = true; }, 5000);
      drawLog();
    },
    mic(state, detail) {
      mic.dataset.state = state;
      if (state === "listening" && !MIC[detail]) return; // 聞きながらの しらせ（VOICE_ERRORS）
      mic.dataset.phase = state === "listening" ? detail : "";
      const [name, icon, text] = state === "loading_model" ? ["じゅんびちゅう", MIC_ICON, `じゅんびちゅう ${detail}%`] : MIC[state === "listening" ? detail : state];
      mic.innerHTML = icon + (text ? `<span>${text}</span>` : "");
      mic.setAttribute("aria-label", name);
      mic.classList.toggle("wide", !!text);
      mic.disabled = state === "loading_model";
    },
  };
}
