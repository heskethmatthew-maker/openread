// Draws every store and launcher image from the one icon. Run after changing it:
//   npm i --no-save playwright && node native/icons.js
import { createRequire } from "node:module";
import { readdir, mkdir } from "node:fs/promises";
const { chromium } = createRequire(import.meta.url)("playwright");

const MARK = `<path d="M112 208v96M184 152v208M256 96v320M328 170v172M400 224v64" fill="none" stroke="#F7F6F2" stroke-width="36" stroke-linecap="round"/>`;
const svg = (body, box = "0 0 512 512") => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${box}" width="100%" height="100%" preserveAspectRatio="xMidYMid slice">${body}</svg>`;
const full = svg(`<rect width="512" height="512" fill="#121212"/>${MARK}`);
const rounded = svg(`<rect width="512" height="512" rx="112" fill="#121212"/>${MARK}`);
const round = svg(`<circle cx="256" cy="256" r="256" fill="#121212"/><g transform="translate(51 51) scale(.8)">${MARK}</g>`);
const foreground = svg(MARK, "-256 -256 1024 1024"); // Android may crop the outer third
const splash = svg(`<rect x="-1500" y="-1500" width="3512" height="3512" fill="#121212"/>${MARK}`, "-1024 -1024 2560 2560");
const banner = `<div style="height:100%;background:#121212;color:#F7F6F2;display:flex;align-items:center;justify-content:center;gap:40px;font:700 88px 'Atkinson Hyperlegible',Verdana,sans-serif"><div style="width:220px;height:220px">${full}</div>Openread</div>`;

const browser = await chromium.launch();
async function draw(path, html, width, height = width, clear = false) {
  const page = await browser.newPage({ viewport: { width, height } });
  await page.setContent(`<style>html,body{margin:0;height:100%}svg{display:block}</style>${html}`);
  await page.screenshot({ path, omitBackground: clear });
  await page.close();
}

const res = "android/app/src/main/res";
const scale = { mdpi: 1, hdpi: 1.5, xhdpi: 2, xxhdpi: 3, xxxhdpi: 4 };
for (const [name, x] of Object.entries(scale)) {
  await draw(`${res}/mipmap-${name}/ic_launcher.png`, rounded, 48 * x, 48 * x, true);
  await draw(`${res}/mipmap-${name}/ic_launcher_round.png`, round, 48 * x, 48 * x, true);
  await draw(`${res}/mipmap-${name}/ic_launcher_foreground.png`, foreground, 108 * x, 108 * x, true);
}
const long = { mdpi: [480, 320], hdpi: [800, 480], xhdpi: [1280, 720], xxhdpi: [1600, 960], xxxhdpi: [1920, 1280] };
for (const [name, [a, b]] of Object.entries(long)) {
  await draw(`${res}/drawable-land-${name}/splash.png`, splash, a, b);
  await draw(`${res}/drawable-port-${name}/splash.png`, splash, b, a);
}
await draw(`${res}/drawable/splash.png`, splash, 480, 320);

const ios = "ios/App/App/Assets.xcassets";
await draw(`${ios}/AppIcon.appiconset/AppIcon-512@2x.png`, full, 1024);
for (const f of await readdir(`${ios}/Splash.imageset`)) if (f.endsWith(".png")) await draw(`${ios}/Splash.imageset/${f}`, splash, 2732);

await mkdir("store/images", { recursive: true });
await draw("store/images/play-icon-512.png", full, 512);
await draw("store/images/play-banner-1024x500.png", banner, 1024, 500);
await browser.close();
