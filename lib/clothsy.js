// Clothsy AI Virtual Try-On API client (server-side only).
// Docs: https://clothsyai.fabricvton.com/docs/api/
// The key is read from process.env.CLOTHSY_API_KEY and never leaves the server.
// When no key is set (local dev, tests) a mock with the same shape is used.

import { randomUUID } from 'node:crypto';

export const CLOTHSY_BASE = process.env.CLOTHSY_BASE_URL || 'https://api.clothsyai.fabricvton.com/api/v1';

export class ClothsyError extends Error {
  constructor(status, code, message, retryAfter) {
    super(message || code);
    this.status = status;
    this.code = code || 'UNKNOWN';
    this.retryAfter = retryAfter;
  }
}

const RETRYABLE = new Set([429, 500, 502, 503]);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Real HTTP client following the documented endpoints. */
export class ClothsyClient {
  constructor(key = process.env.CLOTHSY_API_KEY, base = CLOTHSY_BASE) {
    if (!key) throw new Error('CLOTHSY_API_KEY missing');
    this.key = key;
    this.base = base;
    this.mock = false;
  }

  async #request(path, { method = 'GET', body, headers = {}, retries = 2, timeoutMs = 20000 } = {}) {
    let attempt = 0;
    for (;;) {
      const ctrl = new AbortController();
      const t = setTimeout(() => ctrl.abort(), timeoutMs);
      let res;
      try {
        res = await fetch(this.base + path, {
          method,
          body,
          headers: { Authorization: `Bearer ${this.key}`, ...headers },
          signal: ctrl.signal,
        });
      } catch (e) {
        clearTimeout(t);
        if (attempt++ < retries) { await sleep(1000 * 2 ** (attempt - 1)); continue; }
        throw new ClothsyError(504, 'NETWORK_ERROR', 'Could not reach the try-on service.');
      }
      clearTimeout(t);
      const text = await res.text();
      let data = {};
      try { data = text ? JSON.parse(text) : {}; } catch { data = { error: text.slice(0, 200) }; }
      if (res.ok) return { status: res.status, data };
      const retryAfter = Number(res.headers.get('retry-after')) || undefined;
      // Retry only what the docs call safe to retry, with the same Idempotency-Key (headers are reused).
      if (RETRYABLE.has(res.status) && attempt++ < retries) {
        await sleep(retryAfter ? Math.min(retryAfter, 5) * 1000 : 1000 * 2 ** (attempt - 1));
        continue;
      }
      throw new ClothsyError(res.status, data.code, data.error, retryAfter);
    }
  }

  /** POST /images: multipart upload, returns { id, expiresAt }. Free, ids last 24h. */
  async uploadImage(bytes, contentType = 'image/jpeg') {
    const form = new FormData();
    form.append('file', new Blob([bytes], { type: contentType }), contentType === 'image/png' ? 'photo.png' : 'photo.jpg');
    const { data } = await this.#request('/images', { method: 'POST', body: form });
    return data;
  }

  /** POST /tryons: returns { id, status: 'pending', pollUrl }. */
  async createTryon({ person, garment, title, idempotencyKey = randomUUID() }) {
    const body = { consent: true };
    if (person.imageId) body.personImageId = person.imageId; else body.personImageUrl = person.url;
    if (garment.imageId) body.garmentImageId = garment.imageId; else body.garmentImageUrl = garment.url;
    if (title) body.title = String(title).slice(0, 120);
    const { data } = await this.#request('/tryons', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
    });
    return data;
  }

  /** POST /tryons/sync: waits ~45s; 200 = final, 202 = keep polling. Used by scripts only. */
  async createTryonSync({ person, garment, title, idempotencyKey = randomUUID() }) {
    const body = { consent: true };
    if (person.imageId) body.personImageId = person.imageId; else body.personImageUrl = person.url;
    if (garment.imageId) body.garmentImageId = garment.imageId; else body.garmentImageUrl = garment.url;
    if (title) body.title = String(title).slice(0, 120);
    const { data } = await this.#request('/tryons/sync', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'Content-Type': 'application/json', 'Idempotency-Key': idempotencyKey },
      timeoutMs: 75000,
    });
    return data;
  }

  /** GET /tryons/{id}: { id, status, resultUrl, message }. */
  async getTryon(id) {
    const { data } = await this.#request(`/tryons/${encodeURIComponent(id)}`, { retries: 1 });
    return data;
  }

  /** GET /account: { credits, scope }. Free. */
  async account() {
    const { data } = await this.#request('/account', { retries: 1, timeoutMs: 8000 });
    return data;
  }
}

/** In-memory mock that follows the documented request/response shapes and error codes. */
export class MockClothsy {
  constructor() {
    this.mock = true;
    this.jobs = new Map();
    this.byKey = new Map();
    this.credits = 20;
  }
  async uploadImage(bytes, contentType = 'image/jpeg') {
    if (!/^image\/(jpeg|png)$/.test(contentType)) throw new ClothsyError(400, 'UNSUPPORTED_IMAGE', 'Images must be JPEG or PNG.');
    if (bytes.length > 4 * 1024 * 1024) throw new ClothsyError(413, 'IMAGE_TOO_LARGE', 'Image is larger than 4 MB.');
    return { id: `img_mock_${randomUUID()}`, expiresAt: new Date(Date.now() + 864e5).toISOString() };
  }
  async createTryon({ person, garment, title, idempotencyKey = randomUUID(), _resultUrl }) {
    if (!idempotencyKey || !/^[A-Za-z0-9_-]{8,128}$/.test(idempotencyKey)) throw new ClothsyError(400, 'MISSING_IDEMPOTENCY_KEY', 'Bad Idempotency-Key.');
    if (this.byKey.has(idempotencyKey)) return this.byKey.get(idempotencyKey);
    if (!(person?.imageId || person?.url) || !(garment?.imageId || garment?.url)) throw new ClothsyError(400, 'INVALID_IMAGE_URL', 'Person and garment images are required.');
    if (this.credits <= 0) throw new ClothsyError(402, 'INSUFFICIENT_CREDITS', 'The account has no credits left.');
    const id = randomUUID();
    this.jobs.set(id, { id, startedAt: Date.now(), title, resultUrl: _resultUrl || '/demo/mock-result.jpg' });
    const out = { id, status: 'pending', pollUrl: `/api/v1/tryons/${id}` };
    this.byKey.set(idempotencyKey, out);
    return out;
  }
  async createTryonSync(args) {
    const s = await this.createTryon(args);
    await sleep(50);
    return this.getTryon(s.id, true);
  }
  async getTryon(id, force = false) {
    const j = this.jobs.get(id);
    if (!j) throw new ClothsyError(404, 'NOT_FOUND', 'No try-on with that id belongs to this account.');
    if (!force && Date.now() - j.startedAt < 2500) return { id, status: 'pending', resultUrl: null };
    if (!j.charged) { j.charged = true; this.credits--; }
    return { id, status: 'success', resultUrl: j.resultUrl };
  }
  async account() { return { credits: this.credits, scope: 'account' }; }
}

let singleton;
export function getClothsy() {
  if (singleton) return singleton;
  singleton = process.env.CLOTHSY_API_KEY && process.env.CLOTHSY_MOCK !== '1' ? new ClothsyClient() : new MockClothsy();
  return singleton;
}
export function _resetClothsy() { singleton = undefined; }

/** Plain-language messages for each documented error code, written to be read aloud. */
export const FRIENDLY = {
  PERSON_PHOTO_REJECTED: 'The try-on service needs a clear photo of exactly one adult. Try the guided camera, standing alone, facing forward, head to feet in frame.',
  IMAGE_REJECTED: 'That image could not be used for a try-on. A different photo should work.',
  GARMENT_REJECTED: 'This item is not available for virtual try-on. Try another piece.',
  INSUFFICIENT_CREDITS: 'The try-on credits for this demo are used up. The pre-made demo looks still work.',
  RATE_LIMITED: 'Lots of try-ons right now. Please wait a few seconds and try again.',
  IMAGE_TOO_LARGE: 'That photo is too large. Please use one under 4 megabytes.',
  UNSUPPORTED_IMAGE: 'That image type is not supported. Please use a JPEG or PNG.',
  IMAGE_DOWNLOAD_FAILED: 'The product image could not be downloaded from that shop.',
  INVALID_IMAGE_URL: 'That product image address could not be used.',
  INVALID_IMAGE_ID: 'Your photo upload expired. Please add it again.',
  CONSENT_REQUIRED: 'Please confirm you are an adult and agree to your photo being processed.',
  INVALID_API_KEY: 'The try-on service is not configured correctly right now.',
  START_FAILED: 'The try-on could not start. No credit was used. Please try again.',
  UNAVAILABLE: 'The Clothsy try-on service is temporarily unavailable. No credit was used. Please try again a little later. The pre-made demo looks still work.',
  INTERNAL_ERROR: 'Something went wrong at the try-on service. Please try again.',
  NETWORK_ERROR: 'Could not reach the try-on service. Please try again.',
};
export const friendly = (code, fallback) => FRIENDLY[code] || fallback || 'Something went wrong with the try-on. Please try again.';
