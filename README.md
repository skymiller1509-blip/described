# Second Look

**An accessible virtual try-on for blind and low-vision shoppers.**
Try a piece of clothing on a photo of yourself with the Clothsy AI try-on API, then hear an honest, specific description of how it looks on you: the colour in everyday terms, the fit and length, how it sits against your skin and hair, where you could wear it, and what to pair it with.

- **Live app:** https://second-look-a11y.vercel.app
- **Hackathon:** HackTheFashion Global '26, track **Fashion for Everyone**
- **License:** MIT

> Note: the project name is shared by an unrelated HackTheFashion entry (a closet-aware buy/skip tool). This repo is the screen-reader-first accessibility project.

## Why

Virtual try-on is a visual feature. For someone who can't see the screen, a generated image of them wearing a dress is just another picture they can't check. A sighted friend in a changing room answers questions like "Does this green work on me?", "Where does the hem land?", "Is this too much for a wedding?" Second Look tries to be that friend, while staying honest that the image is an AI preview.

## What it does

1. **Consent first.** The shopper confirms they're an adult and agree to their photo being processed. The server refuses any try-on without `consent: true`.
2. **Your photo, guided by voice.** A guided camera speaks framing instructions ("move a little to your left", "step back so I can see your feet", "it is quite dark") using an on-device pose model, then counts down and takes the photo itself. Uploading a file works too. Two synthetic adult demo models (made with AI, not real people) are available.
3. **The piece.** Paste a product link (Second Look reads the product name, photo and details from JSON-LD / Open Graph) or pick from a demo catalog where every item has real alt text plus colour, feel, fit and care notes.
4. **Try it on.** The server calls Clothsy, polls for the result, and announces progress.
5. **Hear the look.** A vision model describes the result in warm, plain language, read aloud with the Web Speech API at an adjustable rate (and always shown as text for screen readers).
6. **Compare** with the previous look, **ask a question** ("Will this show sweat?", "Is it too formal for a wedding?"), and **save** looks to a closet with short spoken summaries.

Every result is captioned **"AI-generated try-on. Made with Clothsy AI. The real fit, colour and drape may differ."**, and the alt text says it is AI-generated too, as Clothsy's AI content label guide asks.

## Accessibility

Built screen-reader-first, targeting WCAG 2.2 AA:

- Semantic landmarks, one `h1`, ordered headings, skip link, labelled controls, `fieldset`/`legend` for grouped choices.
- ARIA live regions: polite status for progress and results, assertive alerts for errors, a polite chat log for answers. Focus moves to the result when it's ready.
- Full keyboard use. Shortcuts: <kbd>Alt</kbd>+<kbd>T</kbd> try on, <kbd>D</kbd> describe again, <kbd>C</kbd> compare, <kbd>S</kbd> save, <kbd>Q</kbd> ask, <kbd>X</kbd> stop speaking, <kbd>V</kbd> voice commands (matched on physical key so they work with macOS Option).
- Voice commands (Web Speech recognition, where supported): "try this", "describe again", "fresh description", "compare", "save", "next", "previous", "slower", "faster", "stop", "closet", "help", and "question …" (or just ask a question naturally).
- Built-in voice can be turned off for people who prefer their own screen reader, so the two don't talk over each other. Rate and voice are adjustable and remembered.
- High-contrast mode (black/yellow/white) and large-text mode; respects `prefers-reduced-motion`; 48 px minimum targets; reflows to 320 px without horizontal scrolling.
- Product photos from links get alt text from the shop's own description, and a "Describe this product photo" button asks the vision model for alt text when the shop provides none.

**Testing.** `npm run a11y` runs axe-core (WCAG 2.0/2.1/2.2 A and AA rules plus best practices) on the page in default, high-contrast, large-text and 320 px mobile layouts, before and after a keyboard-only try-on, and checks that every required control is reachable by Tab. Last run: **0 violations in all five states**. Automated checks catch only part of WCAG; manual screen reader testing with NVDA/VoiceOver is still the real test (see Limitations).

## How the Clothsy API is used

All calls are server-side in `api/index.js` / `lib/clothsy.js`. The key lives only in the `CLOTHSY_API_KEY` environment variable on Vercel; it is never sent to the browser and is not in this repo.

| Clothsy endpoint | Where |
| --- | --- |
| `POST /images` (multipart) | The shopper's photo (resized to 1280 px JPEG in the browser), and shop product images after download, type sniffing and WebP/AVIF → JPEG conversion with `sharp`. |
| `POST /tryons` | `personImageId`/`personImageUrl`, `garmentImageId`/`garmentImageUrl`, the product `title`, `consent: true`, and an `Idempotency-Key` generated per click in the browser so a double-press or retry never charges twice. |
| `GET /tryons/{id}` | Polled every 2.5 s through `GET /api/tryon/:id`, with spoken progress, giving up after 3 minutes. |
| `POST /tryons/sync` | Implemented in the client for scripts. |
| `GET /account` | Health check and credit floor (cached 30 s). |

Reliability: 429/500/502/503 and network errors retry with backoff and the **same** Idempotency-Key, honouring `Retry-After`; 4xx are never retried. Every documented error code maps to a plain sentence written to be read aloud (`lib/clothsy.js`, `FRIENDLY`). A try-on that ends `failed` is reported with Clothsy's message and a note that no credit was used.

**Credits and caching.** A new account has 20 credits, so:

- **Demo cache:** `scripts/precompute.mjs` runs real try-ons for the demo models × catalog items once, saves each result image **byte-for-byte** (so Clothsy's XMP "made with AI" label survives) in `public/demo/results/`, and stores the vision descriptions, comparisons and answers to the suggested questions in `lib/looks-data.js`. Those looks open instantly and cost no credits or vision calls. Deterministic Idempotency-Keys mean re-running the script never pays twice.
- **Live gate:** live try-ons (your own photo, a shop link, or an un-cached pairing) need an access code (`TRYON_ACCESS_CODE`), are rate-limited per visitor, and stop at a credit floor (`CREDIT_FLOOR`).
- **Mock:** without a key, `MockClothsy` implements the same request/response shapes and error codes (idempotency, credit decrement, pending → success), and the UI says "Mock mode" plainly. It is used for local development and tests and never pretends to be a real result.

## Vision model

Descriptions, comparisons and answers come from Groq's OpenAI-compatible API with the vision model `qwen/qwen3.8-27b` in instruct mode (`reasoning_effort: "none"`, JSON mode), configurable with `GROQ_VISION_MODEL`. The prompt asks for colour in relatable terms, fit/length/silhouette, contrast with skin tone and hair (described respectfully, never ranking skin tones or bodies, no weight comments), occasion, pairings, and an honest take, and to say when something can't be seen. Calls are cached in memory, token-capped, rate-limited per visitor, and only accept images from this site or Clothsy's result host (so the endpoint can't be used as a free general vision API).

## Privacy

- Your photo goes from your browser to this server and on to Clothsy only when you press Try it on. The server does not store it.
- Saved looks stay in your browser (IndexedDB). Live results are copied as bytes because Clothsy result links expire after 24 hours.
- Only demo models (synthetic adults generated with AI) are used in the cache and the demo video. No real people, no minors.

## Run it locally

```bash
npm install
npm run dev            # http://localhost:3000, uses the Clothsy mock unless a key is set
npm test               # unit + API tests (mock)
CHROME=/path/to/chrome SL_BASE=http://localhost:3000 npm run a11y
```

Environment variables (set on Vercel, never committed):

| Variable | Purpose |
| --- | --- |
| `CLOTHSY_API_KEY` | Clothsy key (server only). Without it the mock is used. |
| `GROQ_API_KEY` | Vision descriptions. |
| `GROQ_VISION_MODEL` | Optional model override. |
| `TRYON_ACCESS_CODE` | Code required for live try-ons. |
| `ADMIN_TOKEN` | Lets `scripts/precompute.mjs` build the demo cache. |
| `PUBLIC_ORIGIN` | Public URL Clothsy fetches demo images from. |
| `CREDIT_FLOOR`, `TRYON_PER_HOUR`, `VISION_PER_HOUR` | Spending guards. |

Deploy: `vercel deploy --prod`. Build the demo cache: `node scripts/precompute.mjs tryons ada:emerald-dress …`, then `describe`, `compare "ada__emerald-dress|ada__cream-sweater"`, `answers`, and redeploy.

## Project layout

```
api/index.js           all server routes (try-on, poll, describe, compare, ask, product import, result proxy)
lib/clothsy.js         Clothsy client, mock, error messages
lib/groq.js            vision prompts and calls
lib/net.js             SSRF-safe fetch, product page parsing, image conversion, rate limits
lib/looks-data.js      pre-generated demo looks + cached text
public/                the app (vanilla JS modules, no framework)
public/js/guide.js     framing logic for the guided camera (unit tested)
scripts/               dev server, precompute, a11y audit
tests/                 node:test suites
```

## Limitations

- Descriptions come from an AI model looking at an AI-generated preview. They can be wrong, and fabric weight, sheerness or sweat-proneness often can't be seen; the app says so.
- Voice commands depend on the browser's speech recognition (Chrome, Edge, Safari).
- The guided camera's pose model loads from a CDN; if it fails, the camera falls back to light guidance and a manual shutter.
- Automated axe checks pass, but it has not yet been tested with blind users. That's the next step.
