// Openread server: serves the web app and three Claude-powered endpoints.
//
//   POST /api/scan       { mediaType, data, describe }  -> { text }
//   POST /api/explain    { word, sentence }             -> { text }
//   POST /api/translate  { text, target }               -> { text }
//   GET  /api/health                                    -> { ok: true }
//
// Speech itself never leaves the device: the browser speaks with its own
// voices (see public/speech.js). Only scans, explain and translate call Claude.

import http from "node:http";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";

const here = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(here, "public");
const PORT = Number(process.env.PORT) || 8080;
// This machine only by default: anyone who can reach /api/* spends your Claude credits.
const HOST = process.env.HOST || "127.0.0.1";
const MODEL = process.env.OPENREAD_MODEL || "claude-opus-5-6";
const MAX_BODY_BYTES = 20 * 1024 * 1024; // photos and PDFs arrive as base64

const SCAN_TYPES = new Set(["image/jpeg", "image/png", "image/webp", "image/gif", "application/pdf"]);

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

// Credentials: ANTHROPIC_API_KEY, or an `ant auth login` profile.
let client = null;
function claude() {
  if (!client) client = new Anthropic();
  return client;
}

export class UserError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const SYSTEM = [
  "You are the reading assistant inside Openread, a screen reader used by blind and low-vision people,",
  "people with dyslexia, and language learners. Everything you write is read aloud by a speech voice,",
  "so write plain text only: no Markdown, no bullet symbols, no emoji, no headings.",
  "Use British English spelling unless asked to translate.",
].join(" ");

// One call to Claude. Fallbacks re-run a declined request on another model inside the same call.
export async function askClaude({ content, effort = "low", maxTokens = 16000 }) {
  const response = await claude().beta.messages.create({
    model: MODEL,
    max_tokens: maxTokens,
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    output_config: { effort },
    system: SYSTEM,
    messages: [{ role: "user", content }],
  });

  if (response.stop_reason === "refusal") {
    throw new UserError(422, "Sorry, I can't help with that one.");
  }
  const text = response.content
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("")
    .trim();
  if (!text) throw new UserError(502, "No answer came back. Please try again.");
  return text;
}

function requireString(value, name, max) {
  if (typeof value !== "string" || !value.trim()) throw new UserError(400, `Missing ${name}.`);
  if (value.length > max) throw new UserError(413, `${name} is too long.`);
  return value.trim();
}

export const handlers = {
  async scan(body) {
    const mediaType = requireString(body.mediaType, "mediaType", 40);
    if (!SCAN_TYPES.has(mediaType)) throw new UserError(415, "Use a photo (JPEG, PNG, WebP, GIF) or a PDF.");
    const data = requireString(body.data, "data", MAX_BODY_BYTES);
    const describe = body.describe !== false;

    const source = { type: "base64", media_type: mediaType, data };
    const block = mediaType === "application/pdf" ? { type: "document", source } : { type: "image", source };
    const ask = [
      "Transcribe every piece of readable text here, in natural reading order, exactly as written.",
      "Join words that were split across lines. Output only the text.",
      describe
        ? "If there is little or no text, instead describe what the picture shows in two or three short sentences, starting with 'Picture:'."
        : "If there is no text, reply exactly: No text found.",
    ].join(" ");

    return { text: await askClaude({ content: [block, { type: "text", text: ask }], effort: "medium" }) };
  },

  async explain(body) {
    const word = requireString(body.word, "word", 120);
    const sentence = typeof body.sentence === "string" ? body.sentence.slice(0, 2000) : "";
    const ask =
      `Explain what "${word}" means${sentence ? ` in this sentence: "${sentence}"` : ""}. ` +
      "Use one or two short, simple sentences a twelve-year-old would understand.";
    return { text: await askClaude({ content: ask }) };
  },

  async translate(body) {
    const text = requireString(body.text, "text", 20000);
    const target = requireString(body.target, "target", 40);
    const ask = `Translate this into ${target}. Output only the translation.\n\n${text}`;
    return { text: await askClaude({ content: ask }) };
  },
};

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY_BYTES) throw new UserError(413, "That file is too big. Try a smaller photo or PDF.");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new UserError(400, "Bad request.");
  }
}

function send(res, status, payload) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(payload));
}

async function serveStatic(req, res) {
  const url = new URL(req.url, "http://localhost");
  let rel;
  try {
    rel = decodeURIComponent(url.pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (rel.endsWith("/")) rel += "index.html";
  const file = path.join(PUBLIC_DIR, path.normalize(rel));
  if (rel.includes("\0") || !file.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403).end();
    return;
  }
  try {
    if (!(await stat(file)).isFile()) throw new Error("not a file");
    const body = await readFile(file);
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file)] || "application/octet-stream",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(body);
  } catch {
    res.writeHead(404, { "Content-Type": "text/plain" }).end("Not found");
  }
}

export function createServer() {
  return http.createServer(async (req, res) => {
    const url = new URL(req.url, "http://localhost");
    if (!url.pathname.startsWith("/api/")) return serveStatic(req, res);

    if (url.pathname === "/api/health") return send(res, 200, { ok: true });

    const name = url.pathname.slice("/api/".length);
    const handler = Object.hasOwn(handlers, name) ? handlers[name] : null;
    if (!handler) return send(res, 404, { error: "Not found." });
    if (req.method !== "POST") return send(res, 405, { error: "Use POST." });

    try {
      send(res, 200, await handler(await readJson(req)));
    } catch (error) {
      if (error instanceof UserError) return send(res, error.status, { error: error.message });
      // The SDK throws a plain AnthropicError when it finds no credentials at all.
      const noCredentials = error instanceof Anthropic.AnthropicError && !(error instanceof Anthropic.APIError);
      if (noCredentials || error instanceof Anthropic.AuthenticationError) {
        console.error("Claude sign-in missing or invalid:", error.message);
        return send(res, 503, { error: "The reading assistant isn't set up on this server yet." });
      }
      if (error instanceof Anthropic.RateLimitError) {
        return send(res, 429, { error: "Lots of people are reading right now. Try again in a moment." });
      }
      if (error instanceof Anthropic.APIError) {
        console.error(`Claude API error ${error.status}:`, error.message);
        return send(res, 502, { error: "The reading assistant had a problem. Please try again." });
      }
      console.error(error);
      return send(res, 500, { error: "Something went wrong." });
    }
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  createServer().listen(PORT, HOST, () => console.log(`Openread running at http://localhost:${PORT}`));
}
