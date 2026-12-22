// Gives Android's web view the standard speechSynthesis interface, backed by the
// phone's own text-to-speech, so speech.js works unchanged.

export function installAndroidSpeech(tts, target = globalThis) {
  let voices = [];
  let current = null;

  class Utterance {
    constructor(text) {
      Object.assign(this, { text, lang: "", voice: null, rate: 1, onend: null, onerror: null, onboundary: null });
    }
  }

  class Synth extends EventTarget {
    getVoices() {
      return voices;
    }
    speak(u) {
      current = u;
      const finish = (event, detail) => {
        if (current !== u) return;
        current = null;
        u[event]?.(detail);
      };
      tts.speak({ text: u.text, lang: u.voice?.lang || u.lang || "en-GB", rate: u.rate, voice: u.voice?.index ?? -1 })
        .then(() => finish("onend", {}), () => finish("onerror", { error: "synthesis-failed" }));
    }
    cancel() {
      if (!current) return;
      current = null;
      tts.stop().catch(() => {});
    }
  }

  const synth = new Synth();
  tts.addListener("onRangeStart", ({ start }) => current?.onboundary?.({ name: "word", charIndex: start }));

  // The speech service takes a moment to start, and fails until it has.
  const load = async (tries) => {
    const all = await tts.getSupportedVoices().then((r) => r.voices, () => []);
    if (!all.length) return tries > 0 && setTimeout(load, 500, tries - 1);
    voices = nameVoices(all);
    synth.dispatchEvent(new Event("voiceschanged"));
  };
  load(20);

  const define = (name, value) => Object.defineProperty(target, name, { value, configurable: true, writable: true });
  define("speechSynthesis", synth);
  define("SpeechSynthesisUtterance", Utterance);
  return synth;
}

/**
 * Android calls every British voice "English United Kingdom", so number them.
 * Voices that send text over the internet are left out, unless there are no others.
 */
export function nameVoices(all) {
  const indexed = all.map((v, index) => ({ ...v, index }));
  const offline = indexed.filter((v) => v.localService);
  const seen = {};
  return (offline.length ? offline : indexed).map((v) => {
    seen[v.name] = (seen[v.name] || 0) + 1;
    return { ...v, name: `${v.name.trim()} ${seen[v.name]}` };
  });
}
