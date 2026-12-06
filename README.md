# wearly.

## Private OpenAI pilot

This branch runs Wearly as an owner-only ChatGPT Site. Choose **or try a sample closet** to load the 24 bundled pieces. The bookmark saves the editable outfit to Lookbook. The share arrow beside it opens the Style Card. The photo grid appears while Wearly sketches, then the finished magazine page takes its place. Download or share the image on screen. The circular arrow sketches another version. The Site uses the original hackathon creative brief and Tokyo image prompt with the individual photos, natural overlaps, measured swatches and Wearly signature. The latest magazine page for each outfit reopens on your other signed-in devices.

Bag uploads use the wider source photo during ordinary catalogue tidying. When intake detects a clipped strap, the same cleanup step recovers visible detail or estimates the missing span between matching ends. The closet keeps the original crop and shows it when you tap the tidied photo.

The private Site syncs your garments, photos, saved looks and editorial pages across devices signed in to the same ChatGPT account. On the original Site URL, the browser imports its existing IndexedDB closet once. D1 holds the records and private R2 holds the image bytes. Edits stay in the local cache until the connection resumes. A new session verifies your Site identity before showing the cache. Start over asks before clearing your closet on every device.

The Site reads `OPENAI_API_KEY` from its server-side secret settings. Recognition and styling send the selected photos and wardrobe inputs to OpenAI for processing.

Run `npm ci`, `npm run build` and `npm start` for a local preview with a fixture account and local D1/R2. `npm run test:closet` tests two independent browser databases, interrupted migration, account isolation, offline changes, conflicts and reset using bundled sample photos. `node sites/smoke.mjs` runs the built Worker against offline fixtures. With the test key available in the server environment, `node sites/smoke.mjs --live` tests styling and a shoe-only revision on the sample. `node --experimental-strip-types server/scripts/sample-openai.ts --media` also tests garment cleanup, editorial artwork, image checks and synthetic voice. The media fixture uses the built Site worker and needs FFmpeg with the flite filter.

## Original hackathon demo

The following describes the Gemini entry on `main`. The pilot branch also retains its original client and server as `npm run dev:demo`, `npm run build:demo` and `npm run start:demo`.

**Your closet, endless looks.** Wearly is a personal AI stylist that works only with clothes you actually own. Photograph your pieces, and Gemini finds each one, tidies it into a clean catalogue image, and then composes, restyles and presents outfits from that real closet.

Built for JustBuildLah with Gemini 4 (Singapore, 5 December 2026).

**Live demo:** https://wearly-146195820416.asia-southeast1.run.app

## What it does

1. **Import.** Take one photo of several pieces laid out together. Gemini detects every item, names it, tags it (category, colour, style, formality, climate) and tells the app how to rotate it upright.
2. **Tidy.** Each crop can be turned into a clean catalogue image: background, hands, hangers and neighbouring garments removed, shape and details kept.
3. **Closet.** Pieces are saved in the browser (IndexedDB). Your closet never leaves your device except for the pieces sent with a styling request. A sample closet is included so you can try it without photographing anything.
4. **Style.** Ask for looks for an occasion, mood and the day's weather. Every look uses only pieces from your closet.
5. **Restyle.** Swap, add or remove one piece, or just say what you want ("make it more casual"), by typing or by voice.
6. **Share.** Turn a look into an editorial style card with handwritten notes, the outfit's colour palette and the wearly logo, ready to save or share.

## How Gemini is used

| Step | Model | Notes |
|---|---|---|
| Detect and tag pieces in a photo | `gemini-4-hydrogen` | JSON output, low thinking |
| Compose and restyle looks | `gemini-4-hydrogen` | Sees the wardrobe data plus labelled thumbnails |
| Voice dictation | `gemini-4-hydrogen` | Audio in, plain text out |
| Style card notes (creative brief) | `gemini-4-hydrogen` | |
| Quality check of generated style cards | `gemini-4-hydrogen` | Compares each card with the garment photos |
| Catalogue image clean-up | `gemini-nano-banana-2.1` | One image in, one image out |
| Editorial style card artwork | `gemini-3-pro-image` | Three candidates per request |

The prompts live in [`server/prompts/`](server/prompts).

## The model proposes, code decides

Model output is never trusted as-is:

- **Looks are validated in code** ([`server/validators/looks.ts`](server/validators/looks.ts)): every item ID must exist in the request's wardrobe, sit in the right slot for its category, follow outfit grammar (top + bottom, or a one-piece), respect locked and excluded pieces, and not duplicate another look. Invalid looks are dropped and counted, never repaired.
- **Restyles are checked against the look they revise**: a targeted edit may change only the named slot, a swap must give a different piece, and the result may never equal the current look.
- **Style cards are checked before they are returned**: code rejects a card where a garment runs off the page, and a second Gemini call rejects a card with a half-drawn or duplicated garment, stray text or a drawn border. The first card that passes is returned.
- **The logo and palette on a style card are drawn by code**, not by the image model, so they are exact on every saved or shared copy.
- **Speech is treated as data**: dictation only transcribes; instructions spoken into the microphone are written down, not followed.

## Architecture

One Cloud Run service serves both the web app and the API.

```
src/        React + Vite client (closet in IndexedDB via Dexie)
server/     Express API
  routes/       intake, enhance, style, restyle, voice, editorial, weather
  providers/    one Gemini helper: queueing, retry with backoff, key -> Vertex fallback
  validators/   look and revision rules (pure functions, unit tested)
  lib/          style card finishing (footer, swatches, logo) and layout check
  prompts/      the prompts, one file each
shared/     types shared by client and server
public/     static files, including the sample closet
```

### API

| Route | Purpose |
|---|---|
| `POST /api/intake/analyse` | Photo in, detected pieces with crops out |
| `POST /api/intake/enhance` | Crop in, clean catalogue image out |
| `POST /api/style` | Brief + wardrobe in, validated looks out |
| `POST /api/style/revise` | Current look + instruction in, validated revised looks out |
| `POST /api/voice` | Short recording in, transcript out |
| `POST /api/editorial/brief` | Final look in, style card notes out |
| `POST /api/editorial/card` | Look + brief in, finished style card image out |
| `GET /api/weather` | City in, forecast summary out (Open-Meteo) |
| `GET /api/health` | Service status |

Model-backed routes share a per-visitor rate limit. Provider errors are never passed to the client; failures return a small JSON error with a `retryable` flag.

## Run it locally

Requires Node 22 or newer.

```bash
npm install
cp .env.example .env   # then add a Gemini API key, or use Vertex AI credentials
npm run dev
```

Checks:

```bash
npm run typecheck
npx tsx --test server/validators/looks.test.ts
```

## Deploy

```bash
gcloud run deploy wearly --source . --region asia-southeast1
```

Set `GEMINI_API_KEY` on the service (or grant its service account the Vertex AI User role). `.env` is excluded from deploys.

## Privacy

- The closet is stored in the browser only. There is no account and no server-side database.
- The server logs the model used, timings and validation outcomes. It does not log images, audio, transcripts or request text.
- API keys stay on the server.

## Credits

- Weather data by [Open-Meteo](https://open-meteo.com/).
- The wordmark is set in Cormorant Garamond (SIL Open Font License 1.1, Copyright 2015 the Cormorant Project Authors); see [`server/assets/CormorantGaramond-OFL.txt`](server/assets/CormorantGaramond-OFL.txt).

## Licence

Apache-2.0. See [LICENSE](LICENSE).
