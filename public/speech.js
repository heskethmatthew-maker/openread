// The speech engine. Two ways to speak:
//  1. A Claude voice, where the page is opened on claude.ai (the `tts` capability).
//  2. The device's own voices (Web Speech API) everywhere else: works offline, and the
//     text stays with the browser. pickDeviceVoice() prefers a British English male voice.

import { tokenize, sentenceStarts, sentenceAround, wordAtChar } from "./text.js";

const MALE_HINTS = /\b(daniel|arthur|george|oliver|ryan|thomas|harry|james|alfie|malcolm|william|male|man|guy)\b/i;
// Android voices have codes, not names. These are its British male ones.
const ANDROID_MALE = /en-gb-x-(rjs|gbb|gbd)/i;
const FEMALE_HINTS = /\b(female|woman|serena|kate|martha|stephanie|libby|sonia|maisie|hazel|susan|fiona|moira|tessa|karen|samantha)\b/i;
const NATURAL_HINTS = /(natural|neural|enhanced|premium|online|wavenet|studio)/i;
const CLAUDE_BATCH = 40; // sentences handed to the Claude voice at a time
const CHUNK_WORDS = 40; // some browsers stop long utterances after ~15 seconds

export const LANGUAGE_CODES = {
  English: "en-GB", Arabic: "ar", Bengali: "bn", "Chinese (Simplified)": "zh-CN", French: "fr-FR",
  German: "de-DE", Hindi: "hi-IN", Italian: "it-IT", Japanese: "ja-JP", Polish: "pl-PL",
  Portuguese: "pt-PT", Punjabi: "pa-IN", Romanian: "ro-RO", Spanish: "es-ES", Turkish: "tr-TR",
  Ukrainian: "uk-UA", Urdu: "ur-PK", Welsh: "cy-GB",
};

/** Resolve the device's voices; some browsers load them a moment after the page. */
export function loadVoices(synth = globalThis.speechSynthesis) {
  if (!synth) return Promise.resolve([]);
  const now = synth.getVoices();
  if (now.length) return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => resolve(synth.getVoices());
    synth.addEventListener?.("voiceschanged", done, { once: true });
    setTimeout(done, 1500);
  });
}

/** Choose the default device voice: British English, male, natural-sounding. */
export function pickDeviceVoice(voices) {
  const score = (v) => {
    const lang = (v.lang || "").toLowerCase().replace("_", "-");
    let s = 0;
    if (lang === "en-gb") s += 100;
    else if (lang.startsWith("en")) s += 40;
    if (MALE_HINTS.test(v.name) || ANDROID_MALE.test(v.voiceURI)) s += 30;
    if (FEMALE_HINTS.test(v.name)) s -= 30;
    if (NATURAL_HINTS.test(v.name)) s += 15;
    if (/compact|eloquence/i.test(v.name)) s -= 10;
    if (v.localService) s += 2; // works offline
    return s;
  };
  return [...voices].sort((a, b) => score(b) - score(a))[0] || null;
}

/** The best voice for a language code such as "fr-FR". */
export function voiceForLang(voices, code) {
  const want = code.toLowerCase();
  const base = want.split("-")[0];
  return (
    voices.find((v) => v.lang.toLowerCase() === want) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(base)) ||
    null
  );
}

export function describeVoice(voice) {
  if (!voice) return "Your device has no voices installed";
  const region = voice.lang?.toLowerCase().startsWith("en-gb") ? "British English" : voice.lang;
  return `${voice.name.replace(/^(Microsoft|Google|Apple)\s+/i, "")} · ${region}`;
}

/**
 * Reads a document aloud and reports which word is being spoken.
 * Events: "word" (detail: index), "state" (detail: {playing}), "end".
 */
export class Reader extends EventTarget {
  constructor(synth = globalThis.speechSynthesis) {
    super();
    this.synth = synth || null;
    this.text = "";
    this.words = [];
    this.starts = [];
    this.idx = 0;
    this.rate = 1;
    this.voice = null;
    this.playing = false;
    this.token = 0;
    this.timer = null;
    this.claude = null; // the tts capability, once available
    this.claudeVoice = null; // "buttery", "airy", "glassy", "rounded", or null for a device voice
    this.msPerChar = 62; // Claude's pace at 1x, refined after every sentence
    this.run = null; // the Claude reading under way
    this.held = false; // that reading is paused, not stopped
  }

  /** Connect the Claude voice. */
  setClaude(tts) {
    this.claude = tts;
    tts.onLine(({ id }) => this.#claudeLine(id));
    tts.onPosition(({ ms, id }) => this.#claudePosition(ms, id));
  }

  load(text, idx = 0) {
    this.stop();
    this.text = text.replace(/\r\n?/g, "\n");
    this.words = tokenize(this.text);
    this.starts = sentenceStarts(this.words);
    this.idx = Math.min(Math.max(0, idx), Math.max(0, this.words.length - 1));
    this.#emit("word", this.idx);
  }

  get total() {
    return this.words.length;
  }

  currentSentence() {
    const [a, b] = sentenceAround(this.starts, this.total, this.idx);
    return this.words.slice(a, b + 1).map((w) => w.text).join(" ");
  }

  play(from = this.idx) {
    if (!this.total) return;
    if (from >= this.total - 1 && this.idx >= this.total - 1) from = 0; // replay from the top
    this.playing = true;
    this.#emit("state", { playing: true });
    if (this.held && from === this.idx) {
      this.held = false;
      this.claude.resume().catch(() => this.playing && this.#speakFrom(this.idx));
      return;
    }
    this.#speakFrom(from);
  }

  pause() {
    if (this.playing && this.run) {
      this.playing = false;
      this.held = true;
      this.claude.pause().catch(() => {});
    } else if (!this.held) this.stop();
    this.#emit("state", { playing: false });
  }

  toggle() {
    this.playing ? this.pause() : this.play();
  }

  stop() {
    this.playing = false;
    this.token++;
    clearInterval(this.timer);
    this.synth?.cancel();
    this.#dropClaude();
  }

  seek(idx) {
    if (this.held) this.stop();
    this.idx = Math.min(Math.max(0, idx), Math.max(0, this.total - 1));
    this.#emit("word", this.idx);
    if (this.playing) this.#speakFrom(this.idx);
  }

  nextSentence() {
    const n = this.starts.find((s) => s > this.idx);
    if (n !== undefined) this.seek(n);
  }

  prevSentence() {
    // Like a music player: first press goes to the start of this sentence, next press goes back one.
    const [first] = sentenceAround(this.starts, this.total, this.idx);
    if (this.idx > first) return this.seek(first);
    const earlier = this.starts.filter((s) => s < first);
    this.seek(earlier.length ? earlier[earlier.length - 1] : 0);
  }

  setRate(rate) {
    this.rate = rate;
    if (this.run) this.claude.setRate?.(rate);
    else if (this.playing) this.#speakFrom(this.idx);
  }

  setVoice(voice, claudeVoice = null) {
    if (voice === this.voice && claudeVoice === this.claudeVoice) return;
    if (this.held) this.stop();
    this.voice = voice;
    this.claudeVoice = claudeVoice;
    if (this.playing) this.#speakFrom(this.idx);
  }

  /**
   * Speak a one-off message, interrupting any reading. Short interface messages use the
   * device voice, which is instant; `natural` asks for the Claude voice (answers, samples).
   */
  async say(text, { voice = this.voice, lang, natural = false } = {}) {
    if (this.playing) this.#emit("state", { playing: false });
    this.stop();
    if (natural && text && this.claude && this.claudeVoice) {
      const token = this.token;
      try {
        await this.claude.speak(text.slice(0, 2000), { voice: this.claudeVoice, rate: this.rate });
        return;
      } catch (error) {
        // Never override someone who stopped it or turned it off.
        if (token !== this.token || ["stopped", "not_granted"].includes(error?.code)) return;
      }
    }
    if (!this.synth || !text) return;
    return new Promise((resolve) => {
      const u = new SpeechSynthesisUtterance(text);
      if (voice) u.voice = voice;
      u.lang = lang || voice?.lang || "en-GB";
      u.rate = Math.min(this.rate, 1.5);
      u.onend = u.onerror = () => resolve();
      this.synth.speak(u);
    });
  }

  #speakFrom(from) {
    const token = ++this.token;
    clearInterval(this.timer);
    this.timer = null;
    this.synth?.cancel();
    this.idx = from;
    this.#emit("word", from);
    if (this.claude && this.claudeVoice) return this.#claudeFrom(from, token);
    this.#dropClaude();

    const [, sentenceEnd] = sentenceAround(this.starts, this.total, from);
    const last = Math.min(sentenceEnd, from + CHUNK_WORDS - 1);
    const base = this.words[from].start;
    const slice = this.text.slice(base, this.words[last].end);

    const next = () => {
      if (token !== this.token || !this.playing) return;
      clearInterval(this.timer);
      if (last + 1 < this.total) {
        this.#speakFrom(last + 1);
      } else {
        this.playing = false;
        this.#emit("state", { playing: false });
        this.#emit("end");
      }
    };

    // Browsers without word events (and devices without voices) still get highlighting:
    // a timer walks the words at roughly the speaking pace until real events arrive.
    let gotBoundary = false;
    const msPerWord = 60000 / (170 * this.rate);
    const walk = (silent) => {
      clearInterval(this.timer);
      let i = this.idx;
      this.timer = setInterval(() => {
        if (token !== this.token || gotBoundary) return clearInterval(this.timer);
        if (i < last) this.#emit("word", (this.idx = ++i));
        else if (silent) next();
      }, msPerWord);
    };

    if (!this.synth) return walk(true);

    const u = new SpeechSynthesisUtterance(slice);
    if (this.voice) u.voice = this.voice;
    u.lang = this.voice?.lang || "en-GB";
    u.rate = this.rate;
    u.onboundary = (e) => {
      if (token !== this.token || (e.name && e.name !== "word")) return;
      gotBoundary = true;
      const i = Math.min(wordAtChar(this.words, base + e.charIndex), last);
      if (i !== this.idx) this.#emit("word", (this.idx = i));
    };
    u.onend = next;
    u.onerror = (e) => {
      if (token !== this.token || e.error === "interrupted" || e.error === "canceled") return;
      this.#emit("silent"); // no usable voice: keep highlighting at reading pace
      walk(true);
    };
    this.synth.speak(u);
    setTimeout(() => {
      if (token === this.token && !gotBoundary && this.timer === null) walk(false);
    }, 700);
  }

  /* ----- Claude voice ----- */

  #dropClaude() {
    if (!this.run && !this.held && !this.claude?.active()) return;
    this.run = null;
    this.held = false;
    this.claude?.stop().catch(() => {});
  }

  // Each sentence is one line, so the highlight is exact at every sentence start and
  // estimated within it: the voice reports time heard, not words.
  #claudeFrom(from, token) {
    this.held = false;
    const lines = [];
    let i = from;
    while (i < this.total) {
      const [, end] = sentenceAround(this.starts, this.total, i);
      let last = i;
      while (last < end && this.words[last + 1].end - this.words[i].start <= 1500) last++;
      const text = this.text.slice(this.words[i].start, this.words[last].end).slice(0, 2000);
      if (/[\p{L}\p{N}]/u.test(text)) lines.push({ first: i, last, text });
      i = last + 1;
    }
    this.run = { token, lines, sent: 0, at: 0, ms: 0 };
    if (!lines.length) return this.#claudeDone(token);
    this.#claudeSend("speak");
  }

  #claudeSend(method) {
    const run = this.run;
    const batch = run.lines.slice(run.sent, run.sent + CLAUDE_BATCH)
      .map((l, k) => ({ text: l.text, voice: this.claudeVoice, id: `${run.token}:${run.sent + k}` }));
    run.sent += batch.length;
    const isLast = run.sent >= run.lines.length;
    if (method === "speak") this.claude.setRate?.(this.rate);
    this.claude[method](batch).then(
      () => isLast && this.#claudeDone(run.token),
      (error) => this.#claudeFailed(run.token, error),
    );
  }

  #claudeDone(token) {
    if (token !== this.token) return;
    this.token++;
    this.run = null;
    this.playing = false;
    this.#emit("word", (this.idx = this.total - 1));
    this.#emit("state", { playing: false });
    this.#emit("end");
  }

  #claudeFailed(token, error) {
    if (token !== this.token) return; // a reading we already replaced or stopped
    this.token++;
    this.run = null;
    this.held = false;
    const wasPlaying = this.playing;
    const code = error?.code || "upstream_error";
    if (code === "not_granted") this.claudeVoice = null;
    if (["stopped", "not_granted", "no_gesture", "busy"].includes(code)) {
      this.playing = false;
      this.#emit("state", { playing: false });
      if (code !== "stopped") this.#emit("claude-problem", code);
      return;
    }
    // Out of allowance or a fault: carry on from the same word in the device voice.
    this.claudeVoice = null;
    this.#emit("claude-problem", code);
    if (wasPlaying) this.#speakFrom(this.idx);
  }

  #claudeLineOf(id) {
    const [token, n] = String(id ?? "").split(":").map(Number);
    return this.run && token === this.token ? n : -1;
  }

  #claudeLine(id) {
    const n = this.#claudeLineOf(id);
    if (n < 0) return;
    const run = this.run;
    const before = run.lines[n - 1];
    if (before && run.at === n - 1 && run.ms > 800) {
      const seen = (run.ms * this.rate) / before.text.length;
      this.msPerChar = Math.min(120, Math.max(30, this.msPerChar * 0.6 + seen * 0.4));
    }
    run.at = n;
    run.ms = 0;
    this.#emit("word", (this.idx = run.lines[n].first));
    if (run.sent < run.lines.length && n >= run.sent - 8) this.#claudeSend("add");
  }

  #claudePosition(ms, id) {
    const n = this.#claudeLineOf(id);
    if (n < 0) return;
    const run = this.run;
    run.ms = ms;
    const line = run.lines[n];
    const char = this.words[line.first].start + (ms * this.rate) / this.msPerChar;
    const i = Math.min(wordAtChar(this.words, char), line.last);
    if (i > this.idx) this.#emit("word", (this.idx = i));
  }

  #emit(type, detail) {
    this.dispatchEvent(new CustomEvent(type, { detail }));
  }
}
