// Openread UI: screens, settings, input sources, voice commands and gestures.

import { Reader, loadVoices, pickDeviceVoice, voiceForLang, describeVoice, LANGUAGE_CODES } from "./speech.js";
import { titleFrom } from "./text.js";
import { explain, translate, scanPhoto, readPdf, connectSample } from "./assistant.js";

const $ = (sel, root = document) => root.querySelector(sel);
const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

/* ---------- Saved state (this device only) ---------- */

const DEFAULTS = {
  welcomed: false, profiles: [], voiceURI: "", rate: 1, textSize: 1,
  touch: false, highlight: true, describe: true, theme: "", translateTo: "English",
};
const TEXT_SIZES = [18, 22, 28, 36];
const TEXT_SIZE_NAMES = ["Small", "Medium", "Large", "Extra large"];

function readStore(key, fallback) {
  try {
    return JSON.parse(localStorage.getItem(key)) ?? fallback;
  } catch {
    return fallback;
  }
}
function writeStore(key, value) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch { /* storage full or blocked: the app still works for this visit */ }
}

const settings = { ...DEFAULTS, ...readStore("openread.settings", {}) };
let doc = readStore("openread.doc", null); // { title, text, idx }
const saveSettings = () => writeStore("openread.settings", settings);

const reader = new Reader();
let voices = [];
let wordEls = [];
let lastAnswer = null;

/* ---------- Messages ---------- */

let toastTimer;
function notify(message, { speak = false } = {}) {
  const toast = $("#toast");
  toast.textContent = message;
  toast.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toast.hidden = true), 5000);
  if (speak || settings.touch) reader.say(message);
}

/* ---------- Screens ---------- */

const VIEWS = ["welcome", "home", "reading", "voice-display"];

function showView() {
  let name = location.hash.replace(/^#\/?/, "") || "home";
  if (!VIEWS.includes(name)) name = "home";
  if (!settings.welcomed) name = "welcome";
  for (const v of VIEWS) $(`#view-${v}`).hidden = v !== name;
  $("#tabbar").hidden = name !== "home";
  $$("#tabbar a").forEach((a) =>
    a.dataset.tab === name ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current"));
  if (name === "home") renderHome();
  if (name === "reading" && !doc) renderEmptyDoc();
  touched = null;
  const heading = $(`#view-${name} h1`);
  document.title = `${heading.textContent} – Openread`;
  scrollTo(0, 0);
  return name;
}

function go(name) {
  if (location.hash === `#${name}`) showView();
  else location.hash = name;
}
const currentView = () => VIEWS.find((v) => !$(`#view-${v}`).hidden);

function renderHome() {
  const h = new Date().getHours();
  $("#greeting").textContent = h < 12 ? "Good morning" : h < 18 ? "Good afternoon" : "Good evening";
  $("#resume-block").hidden = !doc;
  if (!doc) return;
  const left = Math.max(0, reader.total - reader.idx - 1);
  const mins = Math.ceil(left / (170 * settings.rate));
  $("#resume-title").textContent = doc.title;
  $("#resume-meta").textContent = left ? `About ${mins} min left` : "Finished";
  $("#resume-bar").style.width = `${percentRead()}%`;
}

/* ---------- Reading ---------- */

const percentRead = () => (reader.total > 1 ? Math.round((reader.idx / (reader.total - 1)) * 100) : 0);

function renderEmptyDoc() {
  $("#reading-title").textContent = "Reading";
  $("#doc").innerHTML = "<p>Nothing to read yet. Go back to Home to scan, open or paste some text.</p>";
}

function renderDoc() {
  const box = $("#doc");
  box.replaceChildren();
  wordEls = [];
  let para = null;
  let p = null;
  reader.words.forEach((w, i) => {
    if (w.para !== para) {
      para = w.para;
      p = box.appendChild(document.createElement("p"));
    }
    const span = document.createElement("span");
    span.className = "w ahead";
    span.dataset.i = i;
    span.textContent = w.text;
    p.append(span, " ");
    wordEls.push(span);
  });
  $("#reading-title").textContent = doc.title;
  paintedIdx = -1;
  paintWord(reader.idx);
}

let paintedIdx = -1;
function paintWord(idx) {
  if (!wordEls.length) return;
  const from = Math.max(0, Math.min(paintedIdx, idx));
  const to = Math.max(paintedIdx, idx);
  for (let i = from; i <= to; i++) {
    wordEls[i].classList.toggle("now", i === idx);
    wordEls[i].classList.toggle("ahead", i > idx);
  }
  paintedIdx = idx;

  // Keep the word in view by scrolling only the document box, never the page.
  const box = $("#doc");
  const b = box.getBoundingClientRect();
  const w = wordEls[idx].getBoundingClientRect();
  if (w.top < b.top + 20 || w.bottom > b.bottom - 40) box.scrollTop += w.top - b.top - b.height / 3;

  const pct = percentRead();
  const left = reader.total - idx - 1;
  $("#progress-bar").style.width = `${pct}%`;
  $("#progress-label").textContent = `${pct}% read`;
  $("#words-left").textContent = left === 1 ? "1 word left" : `${left} words left`;
}

function openDocument(text, title, { play = true } = {}) {
  const clean = text.trim();
  if (!clean) return notify("There was no text to read.", { speak: true });
  doc = { title: title || titleFrom(clean), text: clean, idx: 0 };
  writeStore("openread.doc", doc);
  reader.load(clean);
  renderDoc();
  $("#toast").hidden = true;
  go("reading");
  if (play) reader.play(0);
}

function savePlace() {
  if (!doc) return;
  doc.idx = reader.idx;
  writeStore("openread.doc", doc);
}

reader.addEventListener("word", (e) => paintWord(e.detail));
reader.addEventListener("state", (e) => {
  const btn = $("#play-btn");
  btn.classList.toggle("playing", e.detail.playing);
  btn.setAttribute("aria-label", e.detail.playing ? "Pause" : "Play");
  if (!e.detail.playing) savePlace();
});
let warnedSilent = false;
reader.addEventListener("silent", () => {
  if (warnedSilent) return;
  warnedSilent = true;
  notify("This device has no voice installed, so words are highlighted without sound.");
});
reader.addEventListener("claude-problem", (e) => {
  notify({
    not_granted: "The Claude voice is turned off for this page. Press play to use your device's voice.",
    no_gesture: "Press play once more to start.",
    busy: "The microphone is in use. Press play again when it's finished.",
    rate_limited: "You've reached the Claude voice limit for now, so your device's voice is taking over.",
  }[e.detail] || "The Claude voice had a problem, so your device's voice is taking over.");
  if (reader.claudeVoice) return;
  reader.claude = null;
  applyVoice();
});
addEventListener("pagehide", savePlace);

function setRate(rate) {
  // Claude voices speak from 0.75x to 1.5x; device voices go further.
  const [min, max] = claudeNow() ? [0.75, 1.5] : [0.5, 3];
  $("#rate").min = min;
  $("#rate").max = max;
  settings.rate = Math.min(max, Math.max(min, Math.round(rate * 4) / 4));
  saveSettings();
  if (reader.rate !== settings.rate) reader.setRate(settings.rate);
  renderRate();
}
function renderRate() {
  const label = `${settings.rate}×`;
  $("#speed-label").textContent = label;
  $("#rate-value").textContent = label;
  $("#rate").value = settings.rate;
  $("#rate").setAttribute("aria-valuetext", `${settings.rate} times normal speed`);
}

/* ---------- Explain and translate ---------- */

async function ask(kind, title, button) {
  if (!doc) return notify("Open something to read first.", { speak: true });
  reader.pause();
  const code = LANGUAGE_CODES[settings.translateTo] || "en-GB";
  button.setAttribute("aria-busy", "true");
  $("#answer-title").textContent = title;
  $("#answer-text").textContent = "One moment…";
  $("#answer-text").lang = kind === "translate" ? code : "en-GB";
  $("#answer-dialog").showModal();
  lastAnswer = null;
  try {
    const sentence = reader.currentSentence();
    const text = kind === "explain"
      ? await explain(bareWord(), sentence)
      : await translate(sentence, settings.translateTo);
    const voice = kind === "translate" ? voiceForLang(voices, code) : reader.voice;
    lastAnswer = { text, opts: { voice, lang: kind === "translate" ? code : undefined, natural: true } };
    $("#answer-text").textContent = text;
    if ($("#answer-dialog").open) reader.say(text, lastAnswer.opts);
  } catch (error) {
    $("#answer-text").textContent = error.message;
    if ($("#answer-dialog").open) reader.say(error.message);
  } finally {
    button.removeAttribute("aria-busy");
  }
}

const bareWord = () =>
  reader.words[reader.idx].text.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "") || reader.words[reader.idx].text;

/* ---------- Getting text in ---------- */

/** Phone photos are huge; 2000px on the long side is plenty for reading text. */
async function shrinkPhoto(file) {
  let bitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("That picture couldn't be opened.");
  }
  const scale = Math.min(1, 2000 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.88));
}

async function readFile(file) {
  if (!file) return;
  const name = file.name.replace(/\.[^.]+$/, "") || "Document";
  try {
    const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
    if (isPdf || file.type.startsWith("image/")) {
      notify(isPdf ? "Reading your PDF…" : "Reading your photo…", { speak: true });
      const onProgress = (message) => notify(message);
      const text = isPdf
        ? await readPdf(file, { describe: settings.describe, onProgress })
        : await scanPhoto(await shrinkPhoto(file), { describe: settings.describe, onProgress });
      return openDocument(text, isPdf ? name : titleFrom(text, "Scanned text"));
    }
    const raw = await file.text();
    if (/html/.test(file.type) || /\.html?$/i.test(file.name)) return openDocument(...htmlToText(raw, name));
    openDocument(raw, name);
  } catch (error) {
    notify(error.message, { speak: true });
  }
}

function htmlToText(html, fallbackTitle) {
  const page = new DOMParser().parseFromString(html, "text/html");
  $$("script, style, noscript, nav, footer, template", page).forEach((el) => el.remove());
  const root = $("article", page) || $("main", page) || page.body;
  const blocks = $$("h1, h2, h3, h4, p, li, blockquote, td, th, pre", root)
    .filter((el) => !el.querySelector("p, li, blockquote"))
    .map((el) => el.textContent.replace(/\s+/g, " ").trim())
    .filter(Boolean);
  return [blocks.join("\n\n") || root.textContent, page.title.trim() || fallbackTitle];
}

/* ---------- Read screen and "Speak what I touch" ---------- */

function spokenName(el) {
  const label = el.getAttribute("aria-label") || el.labels?.[0]?.textContent || el.textContent || "";
  let out = label.replace(/\s+/g, " ").trim();
  const role = el.getAttribute("role");
  if (role === "switch") out += el.getAttribute("aria-checked") === "true" ? ", on" : ", off";
  else if (role === "radio") out += el.getAttribute("aria-checked") === "true" ? ", selected" : "";
  else if (el.hasAttribute("aria-pressed")) out += el.getAttribute("aria-pressed") === "true" ? ", selected" : ", not selected";
  else if (el.tagName === "BUTTON") out += ", button";
  else if (el.tagName === "A") out += ", link";
  return out;
}

function readScreen() {
  const parts = $$("h1, h2, p, button, a, label", $(`#view-${currentView()}`))
    .filter((el) => el.offsetParent !== null && !el.parentElement.closest("button, a, label"))
    .map(spokenName)
    .filter(Boolean);
  reader.say(parts.join(". "));
}

// With "Speak what I touch" on, the first tap says what a control is and a second
// tap uses it. Keyboard and switch presses (detail 0) always act straight away.
const CONTROLS = "button, a, select, input, .w";
let touched = null;
document.addEventListener("click", (e) => {
  if (!settings.touch || e.detail === 0) return;
  const el = e.target.closest(CONTROLS);
  if (!el || el === touched) return;
  // Play and pause must always work first time.
  if (el.id === "play-btn") return;
  e.preventDefault();
  e.stopImmediatePropagation();
  touched = el;
  reader.say(`${spokenName(el)}${el.matches(".w") ? "" : ". Tap again to use."}`);
}, true);
document.addEventListener("focusin", (e) => {
  if (!settings.touch || reader.playing || !e.target.matches?.(CONTROLS) || !e.target.matches(":focus-visible")) return;
  reader.say(spokenName(e.target));
});

/* ---------- Voice commands ---------- */

const Recognition = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;
let listening = null;
let dictation = null;

function parseCommand(said) {
  const s = said.toLowerCase();
  const has = (re) => re.test(s);
  if (has(/\b(pause|stop|quiet)\b/)) return "pause";
  if (has(/\b(faster|speed up)\b/)) return "faster";
  if (has(/\b(slower|slow down)\b/)) return "slower";
  if (has(/\b(next|skip)\b/)) return "next";
  if (has(/\b(previous|back|again|repeat)\b/)) return "prev";
  if (has(/\b(scan|camera|photo)\b/)) return "scan";
  if (has(/\bpaste\b/)) return "paste";
  if (has(/\b(file|pdf)\b/)) return "open-file";
  if (has(/\bsettings?\b/)) return "voice-display";
  if (has(/\bhome\b/)) return "home";
  if (has(/\bscreen\b/)) return "read-screen";
  if (has(/\b(read|play|continue|carry on|start)\b/)) return "read";
  return null;
}

const PROFILE_WORDS = {
  see: /\b(see|blind|sight|vision|eyes?)\b/, tricky: /\b(tricky|tiring|tired|dyslexi\w*|hard)\b/,
  hands: /\b(listen|go|driving|walking|hands)\b/, lang: /\b(language|translate|learning)\b/,
};

function runVoiceCommand(said) {
  if (currentView() === "welcome") {
    const s = said.toLowerCase();
    const hits = Object.keys(PROFILE_WORDS).filter((k) => PROFILE_WORDS[k].test(s));
    if (!hits.length) return finishWelcome();
    settings.profiles = [...new Set([...settings.profiles, ...hits])];
    renderProfiles();
    return finishWelcome();
  }
  const cmd = parseCommand(said);
  if (cmd === "home" || cmd === "voice-display") return go(cmd);
  if (cmd === "read") {
    if (!doc) return notify("Nothing to read yet. Try saying: scan, or paste.", { speak: true });
    go("reading");
    return reader.play();
  }
  if (cmd === "pause") return reader.pause();
  // Browsers only open a camera or file picker straight after a tap, not after speech.
  if (cmd === "scan" || cmd === "open-file") {
    go("home");
    $(`#view-home [data-action="${cmd}"]`).focus();
    return notify(cmd === "scan" ? "Tap Scan text to open the camera." : "Tap Open a file to choose one.", { speak: true });
  }
  if (cmd) return actions[cmd]();
  notify(`I heard “${said}”. Try: read, pause, faster, slower, next or back.`, { speak: true });
}

const micIdle = () => {
  listening = null;
  $("#mic-label").textContent = "Say “Read this to me”";
};

/** On claude.ai: words come from the page's dictation capability. */
function listenWithDictation() {
  let heard = "";
  listening = { stop: () => dictation.stop().catch(() => {}) };
  const off = [
    dictation.onFinal(({ text }) => {
      heard += ` ${text}`;
      listening?.stop();
    }),
    dictation.onState(({ state }) => {
      if (state !== "idle" || !listening) return;
      off.forEach((f) => f());
      micIdle();
      if (heard.trim()) runVoiceCommand(heard.trim());
    }),
  ];
  dictation.start().catch((error) => {
    off.forEach((f) => f());
    micIdle();
    notify(error?.code === "not_granted" ? "Openread needs permission to listen. Every command is also a button." : "Listening didn't start. Please try again.");
  });
}

function listen() {
  if (dictation && !listening) {
    reader.stop();
    $("#mic-label").textContent = "Listening…";
    return listenWithDictation();
  }
  if (listening) return listening.stop();
  if (!Recognition) return notify("Voice commands don't work in this browser. Every command is also a button.", { speak: true });
  reader.pause();
  const rec = (listening = new Recognition());
  rec.lang = "en-GB";
  $("#mic-label").textContent = "Listening…";
  if (currentView() === "welcome") notify("Listening. Say what makes reading hard, or say “skip”.");
  let failed = "";
  let heard = "";
  rec.onresult = (e) => (heard = e.results[0][0].transcript);
  rec.onerror = (e) => {
    failed = e.error === "not-allowed" ? "Openread needs permission to use the microphone." : "Sorry, I didn't catch that.";
  };
  rec.onend = () => {
    micIdle();
    if (heard) runVoiceCommand(heard);
    else if (failed) notify(failed, { speak: true });
  };
  rec.start();
}

/* ---------- Welcome ---------- */

function renderProfiles() {
  $$("[data-profile]").forEach((b) => b.setAttribute("aria-pressed", settings.profiles.includes(b.dataset.profile)));
  const n = settings.profiles.length;
  $("#welcome-cta").textContent = n ? `Continue with ${n} selected` : "Skip for now";
}

function finishWelcome() {
  const has = (p) => settings.profiles.includes(p);
  if (has("see")) Object.assign(settings, { touch: true, describe: true, textSize: 3 });
  if (has("tricky")) Object.assign(settings, { highlight: true, textSize: Math.max(settings.textSize, 2) });
  if (has("lang")) settings.rate = 0.75;
  settings.welcomed = true;
  saveSettings();
  applySettings();
  go("home");
}

/* ---------- Settings ---------- */

function applySettings() {
  // Until someone picks a colour scheme, follow the device (or the page around us).
  const around = document.documentElement.dataset.theme || (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");
  const look = settings.theme || around;
  document.documentElement.dataset.look = look;
  document.documentElement.style.setProperty("--reading-size", `${TEXT_SIZES[settings.textSize]}px`);
  $('meta[name="theme-color"]').content = { light: "#F7F6F2", dark: "#121212", yellow: "#000000" }[look];
  $("#doc").classList.toggle("no-highlight", !settings.highlight);
  $$("[data-setting]").forEach((b) => b.setAttribute("aria-checked", settings[b.dataset.setting]));
  $$("[data-theme-choice]").forEach((b) => {
    const on = b.dataset.themeChoice === look;
    b.setAttribute("aria-checked", on);
    b.tabIndex = on ? 0 : -1;
  });
  $("#translate-to").value = settings.translateTo;
  reader.rate = settings.rate;
  renderRate();
}

const CLAUDE_VOICES = ["buttery", "airy", "glassy", "rounded"];
const claudeNow = () => Boolean(reader.claude && reader.claudeVoice);

function applyVoice() {
  const wanted = settings.voiceURI;
  const chosen = voices.find((v) => v.voiceURI === wanted);
  const device = chosen || pickDeviceVoice(voices);
  let claudeVoice = null;
  if (reader.claude && !chosen) {
    const named = wanted.replace(/^claude:/, "");
    claudeVoice = CLAUDE_VOICES.includes(named) ? named : "buttery";
  }
  reader.setVoice(device, claudeVoice);

  const cap = (v) => v[0].toUpperCase() + v.slice(1);
  $("#voice-name").textContent = claudeVoice ? "Claude" : device ? device.name.replace(/^(Microsoft|Google|Apple)\s+/i, "") : "No voice found";
  $("#voice-desc").textContent = claudeVoice ? `${cap(claudeVoice)} · natural voice` : describeVoice(device);
  $('[data-action="voice-sample"]').setAttribute("aria-label", "Play a sample of this voice");

  const select = $("#voice-select");
  select.replaceChildren();
  if (reader.claude) CLAUDE_VOICES.forEach((v) => select.add(new Option(`Claude: ${cap(v)}`, `claude:${v}`)));
  else select.add(new Option("Best British voice on this device", ""));
  const rank = (v) => (/^en[-_]gb/i.test(v.lang) ? 0 : /^en/i.test(v.lang) ? 1 : 2);
  [...voices].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
    .forEach((v) => select.add(new Option(`${v.name} (${v.lang})`, v.voiceURI)));
  select.value = claudeVoice ? `claude:${claudeVoice}` : chosen ? chosen.voiceURI : "";
  setRate(settings.rate);
}

/* ---------- Actions ---------- */

const actions = {
  "read-screen": readScreen,
  "finish-welcome": finishWelcome,
  "voice-command": listen,
  scan: () => $("#scan-input").click(),
  "open-file": () => $("#file-input").click(),
  paste: async () => {
    const box = $("#paste-text");
    box.value = readStore("openread.draft", "");
    $("#paste-dialog").showModal();
    try {
      const clip = await navigator.clipboard.readText();
      if (!box.value) box.value = clip;
    } catch { /* no clipboard permission: the person can paste by hand */ }
  },
  toggle: () => reader.toggle(),
  next: () => reader.nextSentence(),
  prev: () => reader.prevSentence(),
  slower: () => setRate(settings.rate - 0.25),
  faster: () => setRate(settings.rate + 0.25),
  "text-size": () => {
    settings.textSize = (settings.textSize + 1) % TEXT_SIZES.length;
    saveSettings();
    applySettings();
    notify(`${TEXT_SIZE_NAMES[settings.textSize]} text`);
  },
  explain: (btn) => ask("explain", doc ? `“${bareWord()}”` : "Explain", btn),
  translate: (btn) => ask("translate", `In ${settings.translateTo}`, btn),
  "answer-again": () => lastAnswer && reader.say(lastAnswer.text, lastAnswer.opts),
  "voice-sample": () => reader.say("Hello. This is how I sound when I read to you.", { natural: true }),
  "change-voice": (btn) => {
    const panel = $("#voice-picker");
    panel.hidden = !panel.hidden;
    btn.setAttribute("aria-expanded", !panel.hidden);
    if (!panel.hidden) $("#voice-select").focus();
  },
  practise: () => {
    $("#gesture-result").textContent = "";
    $("#practise-dialog").showModal();
  },
};

document.addEventListener("click", (e) => {
  const el = e.target.closest("[data-action], [data-profile], [data-setting], [data-theme-choice], .w");
  if (!el) return;
  if (el.dataset.action) return actions[el.dataset.action]?.(el);
  if (el.matches(".w")) return reader.seek(Number(el.dataset.i));
  if (el.dataset.profile) {
    const p = el.dataset.profile;
    settings.profiles = settings.profiles.includes(p) ? settings.profiles.filter((x) => x !== p) : [...settings.profiles, p];
    return renderProfiles();
  }
  if (el.dataset.setting) settings[el.dataset.setting] = !settings[el.dataset.setting];
  if (el.dataset.themeChoice) settings.theme = el.dataset.themeChoice;
  saveSettings();
  applySettings();
});

for (const id of ["scan-input", "file-input"]) {
  $(`#${id}`).addEventListener("change", (e) => {
    const file = e.target.files[0];
    e.target.value = ""; // so the same file can be chosen again
    readFile(file);
  });
}
$("#paste-dialog").addEventListener("close", (e) => {
  writeStore("openread.draft", "");
  if (e.target.returnValue === "read") openDocument($("#paste-text").value);
  e.target.returnValue = "";
});
$("#paste-text").addEventListener("input", (e) => writeStore("openread.draft", e.target.value));
$("#answer-dialog").addEventListener("close", () => reader.stop());
$("#rate").addEventListener("input", (e) => setRate(Number(e.target.value)));
$("#translate-to").addEventListener("change", (e) => {
  settings.translateTo = e.target.value;
  saveSettings();
});
$("#voice-select").addEventListener("change", (e) => {
  settings.voiceURI = e.target.value;
  saveSettings();
  applyVoice();
  actions["voice-sample"]();
});

/* ---------- Keyboard ---------- */

document.addEventListener("keydown", (e) => {
  const radio = e.target.closest?.("[data-theme-choice]");
  if (radio && /^Arrow/.test(e.key)) {
    const all = $$("[data-theme-choice]");
    const step = /Right|Down/.test(e.key) ? 1 : -1;
    const target = all[(all.indexOf(radio) + step + all.length) % all.length];
    e.preventDefault();
    target.click();
    return target.focus();
  }
  if (currentView() !== "reading" || !doc || $("dialog[open]") || e.ctrlKey || e.metaKey || e.altKey) return;
  const onControl = e.target.closest?.("button, a, input, select, textarea");
  const key = { " ": "toggle", ArrowRight: "next", ArrowLeft: "prev", "+": "faster", "=": "faster", "-": "slower" }[e.key];
  if (!key || (e.key === " " && onControl)) return;
  e.preventDefault();
  actions[key]();
});

/* ---------- Gestures (each also has a button) ---------- */

function onGesture(el, handler) {
  let start = null;
  let lastTap = 0;
  el.addEventListener("pointerdown", (e) => (start = { x: e.clientX, y: e.clientY }));
  el.addEventListener("pointercancel", () => (start = null));
  el.addEventListener("pointerup", (e) => {
    if (!start) return;
    const dx = e.clientX - start.x;
    const dy = e.clientY - start.y;
    start = null;
    if (Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.5) return handler(dx > 0 ? "next" : "prev");
    if (Math.abs(dx) > 10 || Math.abs(dy) > 10) return;
    const now = e.timeStamp;
    if (now - lastTap < 350) {
      lastTap = 0;
      handler("toggle");
    } else lastTap = now;
  });
}
onGesture($("#doc"), (g) => doc && actions[g]());
onGesture($("#gesture-pad"), (g) => {
  const said = { next: "Swipe right: next sentence", prev: "Swipe left: previous sentence", toggle: "Double tap: play or pause" }[g];
  $("#gesture-result").textContent = said;
  reader.say(said);
});

/* ---------- Start ---------- */

function openShared() {
  // Android's Share menu opens Openread with the shared text in the address.
  const q = new URLSearchParams(location.search);
  const text = [q.get("title"), q.get("text"), q.get("url")].filter(Boolean).join("\n\n");
  if (!text) return;
  history.replaceState(null, "", location.pathname + "#home");
  settings.welcomed = true;
  saveSettings();
  openDocument(text, q.get("title") || undefined, { play: false }); // browsers block speech before a tap
}

applySettings();
renderProfiles();
if (doc) {
  reader.load(doc.text, doc.idx);
  renderDoc();
}
addEventListener("hashchange", () => {
  if (showView() !== "reading" && reader.playing) reader.pause();
});
showView();
openShared();
applyVoice();
loadVoices().then((list) => {
  voices = list;
  applyVoice();
});
globalThis.speechSynthesis?.addEventListener?.("voiceschanged", () => {
  voices = speechSynthesis.getVoices();
  applyVoice();
});

// On claude.ai the page can speak in a Claude voice, ask Claude and take dictation.
// Anywhere else these stay off and the device does the work.
const use = (name) => Promise.resolve(globalThis.claude?.use?.(name)).catch(() => null);
use("tts").then((tts) => {
  if (!tts) return;
  reader.setClaude(tts);
  applyVoice();
});
use("sample").then((sample) => sample && connectSample(sample));
use("dictation").then((d) => (dictation = d));

if ("serviceWorker" in navigator && location.protocol.startsWith("http")) navigator.serviceWorker.register("sw.js").catch(() => {});
