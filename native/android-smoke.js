// Uses the installed Android app the way a person would, on a connected phone or emulator:
//   node native/android-smoke.js        (needs adb, Node 22+ and the debug build installed)
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync, mkdirSync } from "node:fs";
import assert from "node:assert/strict";

const APP = "io.github.heskethmatthewmaker.openread";
const adb = (...args) => execFileSync("adb", args, { encoding: "utf8", maxBuffer: 1e8 }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
mkdirSync("smoke", { recursive: true });
const shot = (name) => writeFileSync(`smoke/${name}.png`, execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 1e8 }));

async function until(what, check, seconds = 60) {
  for (const end = Date.now() + seconds * 1000; Date.now() < end; await sleep(500)) {
    const value = await Promise.resolve().then(check).catch(() => null);
    if (value) return value;
  }
  shot("failed");
  throw new Error(`Timed out: ${what}`);
}

// No network: everything must work on the phone alone.
adb("shell", "svc", "wifi", "disable");
adb("shell", "svc", "data", "disable");
adb("shell", "am", "start", "-W", "-n", `${APP}/.MainActivity`);
const page = await until("the app's page", async () => {
  const pid = adb("shell", "pidof", APP);
  adb("forward", "tcp:9222", `localabstract:webview_devtools_remote_${pid}`);
  return (await (await fetch("http://127.0.0.1:9222/json")).json()).find((p) => p.type === "page");
});

const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((ok, no) => ((ws.onopen = ok), (ws.onerror = no)));
let id = 0;
const waiting = new Map();
const errors = [];
ws.onmessage = ({ data }) => {
  const m = JSON.parse(data);
  if (m.method === "Runtime.exceptionThrown") errors.push(m.params.exceptionDetails.exception?.description);
  waiting.get(m.id)?.(m);
};
const send = (method, params = {}) => new Promise((r) => (waiting.set(++id, r), ws.send(JSON.stringify({ id, method, params }))));
await send("Runtime.enable");
const run = async (expression) => {
  const { result } = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true, userGesture: true });
  if (result.exceptionDetails) throw new Error(result.exceptionDetails.exception?.description);
  return result.result.value;
};
const open = (input, file, type) => run(`{
  const bytes = Uint8Array.from(atob("${readFileSync(new URL(`smoke-files/${file}`, import.meta.url), "base64")}"), (c) => c.charCodeAt(0));
  const list = new DataTransfer();
  list.items.add(new File([bytes], "${file}", { type: "${type}" }));
  const input = document.querySelector("${input}");
  input.files = list.files;
  input.dispatchEvent(new Event("change", { bubbles: true }));
}`);
const words = `document.querySelector("#view-reading").hidden ? "" : document.querySelector("#doc").textContent`;

await until("the welcome screen", () => run(`!document.querySelector("#view-welcome").hidden`));
await sleep(1500);
shot("1-welcome");
await run(`document.querySelector("#welcome-cta").click()`);
await sleep(700);
shot("2-home");

for (const [input, file, type] of [["#scan-input", "photo.png", "image/png"], ["#file-input", "text.pdf", "application/pdf"]]) {
  await run(`location.hash = "home"`);
  await until("home", () => run(`document.querySelector("#view-reading").hidden`));
  await open(input, file, type);
  const text = await until(`reading ${file}`, () => run(words));
  assert.match(text, /Tuesday at 10:30/);
  console.log(`${file}: ${text.trim()}`);
}

const voices = await until("the phone's voices", () => run(`speechSynthesis.getVoices().length`), 30).catch(() => 0);
console.log(`voices: ${voices}; chosen: ${await run(`document.querySelector("#voice-name").textContent + " / " + document.querySelector("#voice-desc").textContent`)}`);
if (voices) {
  const spoken = await run(`new Promise((done) => {
    const u = new SpeechSynthesisUtterance("Please bring this letter with you.");
    let words = 0;
    u.onboundary = () => words++;
    u.onend = () => done("finished, " + words + " words followed");
    u.onerror = (e) => done("error " + e.error);
    setTimeout(done, 30000, "no answer");
    speechSynthesis.speak(u);
  })`);
  console.log(`speech: ${spoken}`);
  assert.match(spoken, /finished, [1-9]/);
}

await run(`document.querySelector("#play-btn").getAttribute("aria-label") === "Play" && document.querySelector("#play-btn").click()`);
await until("the highlight to move", () => run(`[...document.querySelectorAll("#doc *")].findIndex((w) => w.classList.contains("now")) > 1`), 30);
shot("3-reading");
await run(`location.hash = "voice-display"`);
await sleep(700);
shot("4-settings");
assert.deepEqual(errors, []);
console.log("Android app works, with the network off");
process.exit();
