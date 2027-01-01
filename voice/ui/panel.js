// 画面の 上の マイクボタン・返事・文字の 入力らん・ログ。
const nums = (at) => at.map((i) => `${i + 1}ばん？`).join(" ");

/** 結果を 子どもに みせる ことばに する */
export function messageFor({ action, result }, state) {
  if (result.cancelled) return "じゃあ、つづけよう";
  if (result.ok) {
    switch (action) {
      case "select_choice": return `${state.selectedChoice + 1}ばんで いい？`;
      case "cancel_selection": return "とりけしたよ";
      case "get_progress": return `${result.total}もん ちゅう ${result.number}もんめだよ`;
      default: return "";
    }
  }
  switch (result.reason) {
    case "needs_confirmation": return "とちゅうで やめて、はじめに もどる？";
    case "ambiguous": return result.candidates.length > 1 ? nums(result.candidates) : "ばんごうで いってね";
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

const MIC = {
  idle: "おんせいを つかう（41MB ダウンロード）", ready: "おして はなす",
  requesting_permission: "まってね…", listening: "はなしてね", transcribing: "きいているよ…",
};
/** 声が つかえなかった ときの ことば */
export const VOICE_ERRORS = {
  load_failed: "おんせいの じゅんびが できなかったよ。もういちど おしてね",
  denied: "マイクが つかえないよ。せっていで ゆるしてね", no_mic: "マイクが みつからないよ", mic_busy: "ほかの アプリが マイクを つかっているよ",
  mic_failed: "マイクが うごかなかったよ。もういちど おしてね", asr_failed: "うまく きけなかったよ。もういちど いってね",
  too_short: "ボタンを おしたまま はなしてね", silent: "きこえなかったよ。もういちど いってね",
};
const OPTIONS = [["keepMic", "マイクを つないだまま にする"], ["processed", "ざつおんおさえ（ブラウザ）を つかう"], ["session", "audioSession を きりかえる"]];

/**
 * onSubmit(text): 入力らん・「はい」「ちがう」ボタンの どれでも おなじ 入口を 通す
 * voice: { press, release, load, state }、settings: 実機で くらべる ための 切りかえ
 */
export function createPanel(root, { onSubmit, debugInfo, voice, settings, onSetting, onDelete }) {
  root.innerHTML = `
    <div class="vrow">
      <button type="button" class="main vmic"></button>
      <button type="button" data-t="form" aria-expanded="false">もじ</button>
      <button type="button" data-t="log" aria-expanded="false">ログ</button>
    </div>
    <form class="vrow" hidden>
      <input type="text" aria-label="ことばで そうさ" placeholder="れい：2ばん／つぎ／よんで" autocomplete="off" enterkeyhint="send" maxlength="100">
      <button class="main">おくる</button>
    </form>
    <div class="vmsg"><span role="status"></span>
      <button type="button" class="main" data-v="はい" hidden>はい</button>
      <button type="button" data-v="ちがう" hidden>ちがう</button>
    </div>
    <div class="vlog" hidden>
      ${OPTIONS.map(([k, n]) => `<label><input type="checkbox" data-o="${k}" ${settings[k] ? "checked" : ""}> ${n}</label>`).join("")}
      <button type="button" data-a="copy">ログを コピー</button><button type="button" data-a="delete">モデルを けす</button>
      <pre></pre>
    </div>`;
  const $ = (s) => root.querySelector(s);
  const input = $("form input"), log = $(".vlog"), mic = $(".vmic");
  const drawLog = () => { if (!log.hidden) $("pre").textContent = debugInfo(); };

  $("form").addEventListener("submit", (ev) => {
    ev.preventDefault();
    const text = input.value;
    input.value = "";
    if (text.trim()) onSubmit(text);
  });
  root.addEventListener("click", async (ev) => {
    const { v, t, a } = ev.target.dataset;
    if (v) return onSubmit(v);
    if (t) {
      const box = t === "form" ? $("form") : log;
      box.hidden = !box.hidden;
      ev.target.setAttribute("aria-expanded", String(!box.hidden));
      return drawLog();
    }
    if (a === "delete") { await onDelete(); drawLog(); }
    if (a === "copy") {
      try { await navigator.clipboard.writeText(debugInfo()); ev.target.textContent = "コピーしたよ"; } catch (e) { ev.target.textContent = "コピーできません"; }
    }
  });
  root.addEventListener("change", (ev) => { if (ev.target.dataset.o) onSetting(ev.target.dataset.o, ev.target.checked); });

  // マイク：押している あいだ 話す。みじかく 押したら もう1回で おわり。キーボードは 1回ごとに 切りかえ
  mic.addEventListener("pointerdown", (ev) => { if (ev.button === 0 && voice.state !== "idle") { mic.setPointerCapture(ev.pointerId); voice.press(); } });
  for (const type of ["pointerup", "pointercancel"]) mic.addEventListener(type, () => voice.release());
  mic.addEventListener("click", (ev) => { if (voice.state === "idle") voice.load(); else if (ev.detail === 0) voice.press(); });
  mic.addEventListener("contextmenu", (ev) => ev.preventDefault());

  return {
    /** asking: 「はい」「ちがう」を 出すか */
    show(message, asking) {
      $("[role=status]").textContent = message;
      for (const b of root.querySelectorAll(".vmsg button")) b.hidden = !asking;
      drawLog();
    },
    mic(state, detail) {
      mic.dataset.state = state;
      mic.textContent = state === "loading_model" ? `じゅんびちゅう… ${detail}%` : MIC[state];
      mic.disabled = state === "loading_model";
    },
  };
}
