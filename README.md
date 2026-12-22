# Openread

A reading app for anyone: it reads photos, PDFs, files and pasted text aloud and lights up each word.

Open it: https://heskethmatthew-maker.github.io/openread/  
Download it as one file: https://heskethmatthew-maker.github.io/openread/openread.html (save the page, then double-click it)

| | Web version (claude.ai) | Downloaded file (`dist/openread.html`) |
|---|---|---|
| Voice | Claude voice where offered, otherwise the device's | The device's voice |
| Photos and scanned PDFs | Claude, or on the device | On the device, English only |
| Text PDFs, text files, pasted text | Yes | Yes |
| Explain and Translate | Yes, with Claude | No |
| Works offline | No | Yes (some device voices need a connection) |

It reads what you give it. It can't read other apps' screens: browsers don't allow that, and it would need
a native accessibility service.

## Build and test

    npm install
    npm run build    # writes public/vendor/ and dist/openread.html
    npm test

## Publishing

Every push to `main` is tested, built and published to GitHub Pages by `.github/workflows/pages.yml`.
In the repository's Settings > Pages, Source must be set to "GitHub Actions". The Pages version behaves like
the downloaded file: device voice, on-device photo reading, no Explain or Translate.

## Run your own copy (optional)

`server.js` serves the app and gives it Claude for photos, Explain and Translate.

    ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
    npm start        # http://localhost:8080

It uses `claude-opus-5-6` (which needs 30-day data retention); set `OPENREAD_MODEL` to change it. It listens on
this machine only. The endpoints have no sign-in or rate limit, so add both before setting `HOST` to expose it.

## Android and iPhone apps

`android/` and `ios/` hold the store apps, made with [Capacitor](https://capacitorjs.com). They contain the same app
with its files built in, and speak with the phone's own voices. `npm run apps` (Node 24+) builds the app and copies it into both.
`.github/workflows/apps.yml` builds them on every change and tries them on simulated phones.
Text, images and answers for the store forms are in `store/`. Raise `versionCode` in `android/app/build.gradle`,
or `CURRENT_PROJECT_VERSION` in the Xcode project, before each new upload.

## Licence

Openread's own code is under the [MIT licence](LICENSE). The parts it includes keep their own licences, copied in
`public/licences/`: pdf.js, Tesseract.js and Tesseract language data (Apache 2.0), and the Atkinson Hyperlegible font.
