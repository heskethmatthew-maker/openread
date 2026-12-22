# Openread

A reading app for anyone: it reads photos, PDFs, files and pasted text aloud and lights up each word.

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

## Run your own copy (optional)

`server.js` serves the app and gives it Claude for photos, Explain and Translate.

    ant auth login   # or set ANTHROPIC_API_KEY, ant CLI: https://platform.claude.com/docs/en/cli-sdks-libraries/cli/quickstart
    npm start        # http://localhost:8080

It uses `claude-opus-5-6` (which needs 30-day data retention); set `OPENREAD_MODEL` to change it. It listens on
this machine only. The endpoints have no sign-in or rate limit, so add both before setting `HOST` to expose it.

## Third-party parts

pdf.js, Tesseract.js and Tesseract language data (Apache 2.0); Atkinson Hyperlegible (SIL Open Font License).
