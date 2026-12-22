// npm run build
//   public/vendor/      libraries for reading photos and PDFs on the device
//   www/                the files inside the Android and iPhone apps
//   dist/openread.html  the whole app in one file: double-click to open, works offline

import { build } from "esbuild";
import { readFile, writeFile, mkdir, cp, rm } from "node:fs/promises";

const nm = (p) => new URL(`node_modules/${p}`, import.meta.url);
const text = (p) => readFile(nm(p), "utf8");
const noMap = (s) => s.replace(/\n?\/\/# sourceMappingURL=.*\s*$/, "\n");

const vendor = {
  "pdf.js": noMap(await text("pdfjs-dist/legacy/build/pdf.min.mjs")),
  "pdf-worker.js": noMap(await text("pdfjs-dist/legacy/build/pdf.worker.min.mjs")),
  "tesseract.js": noMap(await text("tesseract.js/dist/tesseract.esm.min.js")),
  // Core first: the worker then finds it ready and never loads anything from the network.
  "ocr-worker.js":
    noMap(await text("tesseract.js-core/tesseract-core-simd-lstm.wasm.js")) +
    "\nself.TesseractCore = TesseractCore;\n" +
    noMap(await text("tesseract.js/dist/worker.min.js")),
  "ocr-english.txt": (await readFile(nm("@tesseract.js-data/eng/4.0.0_best_int/eng.traineddata.gz"))).toString("base64"),
};
await mkdir("public/vendor", { recursive: true });
for (const [name, body] of Object.entries(vendor)) await writeFile(`public/vendor/${name}`, body);

const js = (await build({ entryPoints: ["public/app.js"], bundle: true, format: "esm", write: false, charset: "utf8" })).outputFiles[0].text;
const font = async (w) =>
  `@font-face{font-family:"Atkinson Hyperlegible";font-weight:${w};src:url(data:font/woff2;base64,${(
    await readFile(nm(`@fontsource/atkinson-hyperlegible/files/atkinson-hyperlegible-latin-${w}-normal.woff2`))
  ).toString("base64")}) format("woff2")}`;
const fonts = `${await font(400)}\n${await font(700)}\n`;
await writeFile("public/vendor/fonts.css", fonts);
const css = `${fonts}${await readFile("public/styles.css", "utf8")}`;
const icon = (await readFile("public/icons/icon.svg")).toString("base64");

// Inside a <script>, these two sequences would confuse the HTML parser.
const safe = (s) => s.replace(/<\/script/gi, "<\\/script").replace(/<!--/g, "<\\!--");

let html = await readFile("public/index.html", "utf8");
const swap = (find, put) => {
  if (!html.includes(find)) throw new Error(`index.html no longer contains: ${find}`);
  html = html.replace(find, () => put);
};
html = html.replace(/<link rel="manifest".*\n/, "");
swap('<link rel="stylesheet" href="vendor/fonts.css">\n', "");
swap('href="privacy.html"', 'href="https://heskethmatthew-maker.github.io/openread/privacy.html"');
swap("icons/icon.svg", `data:image/svg+xml;base64,${icon}`);
swap('<link rel="stylesheet" href="styles.css">', `<style>\n${css}\n</style>`);
swap('<script type="module" src="app.js"></script>\n', "");
swap("</body>",
  Object.entries(vendor).map(([n, b]) => `<script type="text/plain" id="vendor:${n}">${safe(b)}</script>`).join("\n") +
  `\n<script type="module">\n${safe(js)}\n</script>\n</body>`);
await mkdir("dist", { recursive: true });
await writeFile("dist/openread.html", html);
console.log(`dist/openread.html ${(html.length / 1e6).toFixed(1)} MB`);

// The store apps: the same files, with app.js replaced by the native entry point.
const skip = /(sw\.js|manifest\.webmanifest|openread\.html)$/;
await rm("www", { recursive: true, force: true });
await cp("public", "www", { recursive: true, filter: (f) => !skip.test(f) });
await build({ entryPoints: ["native/main.js"], bundle: true, format: "esm", outfile: "www/app.js", charset: "utf8" });
for (const f of ["speech.js", "text.js", "assistant.js"]) await rm(`www/${f}`);
