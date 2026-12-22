// Turning text into words and sentences the reader can step through.
// Pure functions, so they are easy to test (see test/text.test.js).

/**
 * Split text into words, keeping each word's character offsets and paragraph.
 * @returns {{text: string, start: number, end: number, para: number}[]}
 */
export function tokenize(text) {
  const words = [];
  const normalised = text.replace(/\r\n?/g, "\n");
  const paragraphs = normalised.split(/\n\s*\n/);
  let offset = 0;
  paragraphs.forEach((para, p) => {
    const base = normalised.indexOf(para, offset);
    const re = /\S+/g;
    let m;
    while ((m = re.exec(para))) {
      words.push({ text: m[0], start: base + m.index, end: base + m.index + m[0].length, para: p });
    }
    offset = base + para.length;
  });
  return words;
}

/** Index of the first word of each sentence. */
export function sentenceStarts(words) {
  const starts = words.length ? [0] : [];
  for (let i = 0; i < words.length - 1; i++) {
    const endsSentence = /[.!?…]["'”’)\]]*$/.test(words[i].text);
    const newParagraph = words[i + 1].para !== words[i].para;
    if (endsSentence || newParagraph) starts.push(i + 1);
  }
  return starts;
}

/** The [first, last] word indexes of the sentence holding word `idx`. */
export function sentenceAround(starts, total, idx) {
  let first = 0;
  for (const s of starts) {
    if (s <= idx) first = s;
    else break;
  }
  const next = starts.find((s) => s > idx);
  return [first, (next ?? total) - 1];
}

/** Map a character position in `text` to the word that contains or follows it. */
export function wordAtChar(words, charIndex) {
  let lo = 0;
  let hi = words.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (words[mid].end <= charIndex) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

/** A short title for a piece of text: its first line, trimmed. */
export function titleFrom(text, fallback = "Pasted text") {
  const line = text.trim().split("\n")[0].trim();
  if (!line) return fallback;
  return line.length > 48 ? line.slice(0, 45).trimEnd() + "…" : line;
}
