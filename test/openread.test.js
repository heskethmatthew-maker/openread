import test from "node:test";
import assert from "node:assert/strict";
import { tokenize, sentenceStarts, sentenceAround, wordAtChar } from "../public/text.js";
import { pickDeviceVoice } from "../public/speech.js";
import { installAndroidSpeech, nameVoices } from "../native/android-speech.js";
import { createServer } from "../server.js";

const TEXT = "Hello there. Bring this letter.\n\nThank you";

test("words keep their place in the text", () => {
  const words = tokenize(TEXT);
  assert.equal(words.length, 7);
  for (const w of words) assert.equal(TEXT.slice(w.start, w.end), w.text);
  assert.equal(words[6].para, 1);
});

test("sentences split on full stops and paragraphs", () => {
  const starts = sentenceStarts(tokenize(TEXT));
  assert.deepEqual(starts, [0, 2, 5]);
  assert.deepEqual(sentenceAround(starts, 7, 3), [2, 4]);
  assert.deepEqual(sentenceAround(starts, 7, 6), [5, 6]);
});

test("speech positions map to words", () => {
  const words = tokenize(TEXT);
  assert.equal(wordAtChar(words, 0), 0);
  assert.equal(wordAtChar(words, 6), 1);
  assert.equal(wordAtChar(words, 13), 2);
});

test("the default device voice is a British male voice", () => {
  const v = (name, lang) => ({ name, lang, localService: true });
  const list = [v("Samantha", "en-US"), v("Google UK English Female", "en-GB"), v("Google UK English Male", "en-GB"), v("Thomas", "fr-FR")];
  assert.equal(pickDeviceVoice(list).name, "Google UK English Male");
  assert.equal(pickDeviceVoice([v("Kate", "en-GB"), v("Daniel", "en-GB")]).name, "Daniel");
  assert.equal(pickDeviceVoice([]), null);
});

test("server serves the app and rejects bad input", async (t) => {
  const server = createServer().listen(0);
  t.after(() => server.close());
  const base = `http://localhost:${server.address().port}`;
  const post = (p, body) => fetch(base + p, { method: "POST", body: JSON.stringify(body) });
  assert.equal((await fetch(`${base}/`)).status, 200);
  assert.equal((await fetch(`${base}/..%2fserver.js`)).status, 404);
  assert.equal((await fetch(`${base}/%E0%A4%A`)).status, 400);
  assert.equal((await post("/api/explain", {})).status, 400);
  assert.equal((await post("/api/scan", { mediaType: "image/svg+xml", data: "x" })).status, 415);
  assert.equal((await post("/api/toString", {})).status, 404);
});

test("Android: offline voices are numbered and keep their place in the phone's list", () => {
  const v = (voiceURI, localService) => ({ name: "English United Kingdom", lang: "en-GB", voiceURI, localService });
  const named = nameVoices([v("en-gb-x-gba-network", false), v("en-gb-x-gba-local", true), v("en-gb-x-rjs-local", true)]);
  assert.deepEqual(named.map((x) => [x.name, x.index]), [["English United Kingdom 1", 1], ["English United Kingdom 2", 2]]);
  assert.equal(pickDeviceVoice(named).voiceURI, "en-gb-x-rjs-local");
});

test("Android: words, endings and cancelled speech reach the right utterance", async () => {
  let range;
  const calls = [];
  const tts = {
    addListener: (_, f) => (range = f), getSupportedVoices: async () => ({ voices: [] }), stop: async () => calls.push("stop"),
    speak: () => new Promise((res) => calls.push(res)),
  };
  const page = {};
  const synth = installAndroidSpeech(tts, page);
  const log = [];
  const say = (name) => {
    const u = new page.SpeechSynthesisUtterance(name);
    u.onend = () => log.push(`${name} end`);
    u.onboundary = (e) => log.push(`${name} ${e.charIndex}`);
    synth.speak(u);
  };
  say("a");
  range({ start: 4 });
  synth.cancel();
  range({ start: 9 });
  say("b");
  calls[0](); // the cancelled one finishing late changes nothing
  calls[2]();
  await new Promise(setImmediate);
  assert.deepEqual(log, ["a 4", "b end"]);
});
