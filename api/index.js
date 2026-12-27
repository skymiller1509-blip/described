// Described API: one Vercel Node function, routed by path.
// All Clothsy and Groq calls happen here; no key ever reaches the browser.

import { randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import { getClothsy, ClothsyError, friendly } from '../lib/clothsy.js';
import { describeLook, compareLooks, askAboutLook, describeGarment, groqConfigured } from '../lib/groq.js';
import { safeFetch, parseProductPage, toJpegOrPng, sniffImageType, take, clientIp } from '../lib/net.js';
import { LOOKS, COMPARISONS, ANSWERS, lookId, normQ } from '../lib/looks.js';
import { findGarment, findPerson } from '../public/js/catalog.js';

const CLOTHSY_RESULT_HOST = 'api.clothsyai.fabricvton.com';
const MAX_PHOTO_BYTES = 4 * 1024 * 1024;

const send = (res, status, body, headers = {}) => {
  res.statusCode = status;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
  res.end(JSON.stringify(body));
};
const fail = (res, status, code, message, extra = {}) => send(res, status, { error: message, code, ...extra });

function readBody(req) {
  if (req.body && typeof req.body === 'object' && !Buffer.isBuffer(req.body)) return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return {}; } }
  return {};
}
const origin = (req) => process.env.PUBLIC_ORIGIN || `${req.headers['x-forwarded-proto'] || 'https'}://${req.headers['x-forwarded-host'] || req.headers.host}`;
const abs = (req, p) => (p && p.startsWith('/') ? origin(req) + p : p);
const safeEq = (a, b) => {
  if (!a || !b) return false;
  const x = createHash('sha256').update(String(a)).digest();
  const y = createHash('sha256').update(String(b)).digest();
  return timingSafeEqual(x, y);
};
const isAdmin = (req) => safeEq(req.headers['x-admin-token'], process.env.ADMIN_TOKEN);

function liveAccess(req, body) {
  if (isAdmin(req)) return true;
  const code = process.env.TRYON_ACCESS_CODE;
  if (!code) return true; // no gate configured (local dev)
  return safeEq(String(body.accessCode || '').trim().toLowerCase(), code.trim().toLowerCase());
}

/** Image URLs we are willing to send to the vision model: our own files and Clothsy results only. */
function allowedImageUrl(req, url) {
  try {
    const u = new URL(abs(req, url));
    // Our own host: the configured public origin, or the domain this request came in on
    // (the app is served on more than one *.vercel.app alias).
    const own = new Set([new URL(origin(req)).host, req.headers['x-forwarded-host'] || req.headers.host].filter(Boolean));
    return u.protocol === 'https:' && (own.has(u.host) || u.host === CLOTHSY_RESULT_HOST) ? u.toString() : null;
  } catch { return null; }
}

let creditCache = { at: 0, value: null };
async function credits() {
  if (Date.now() - creditCache.at < 30000) return creditCache.value;
  try { creditCache = { at: Date.now(), value: (await getClothsy().account()).credits }; } catch { creditCache = { at: Date.now(), value: null }; }
  return creditCache.value;
}

function decodePhoto(dataUrl) {
  const m = String(dataUrl || '').match(/^data:(image\/(?:jpeg|png));base64,([A-Za-z0-9+/=]+)$/);
  if (!m) throw Object.assign(new Error('Please add a JPEG or PNG photo.'), { status: 400, code: 'UNSUPPORTED_IMAGE' });
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length > MAX_PHOTO_BYTES) throw Object.assign(new Error(friendly('IMAGE_TOO_LARGE')), { status: 413, code: 'IMAGE_TOO_LARGE' });
  const sniffed = sniffImageType(bytes);
  if (sniffed !== 'image/jpeg' && sniffed !== 'image/png') throw Object.assign(new Error(friendly('UNSUPPORTED_IMAGE')), { status: 400, code: 'UNSUPPORTED_IMAGE' });
  return { bytes, contentType: sniffed };
}

// ---------- handlers

async function health(req, res) {
  const c = getClothsy();
  send(res, 200, {
    ok: true,
    clothsy: c.mock ? 'mock' : 'live',
    vision: groqConfigured() ? 'ready' : 'not-configured',
    liveLocked: Boolean(process.env.TRYON_ACCESS_CODE),
    credits: await credits(),
    ready: Object.keys(LOOKS),
  });
}

async function startTryon(req, res) {
  const body = readBody(req);
  if (body.consent !== true) return fail(res, 403, 'CONSENT_REQUIRED', friendly('CONSENT_REQUIRED'));
  const person = body.person || {};
  const garmentIn = body.garment || {};
  const catalogItem = garmentIn.catalogId ? findGarment(garmentIn.catalogId) : null;
  const demoPerson = person.demoId ? findPerson(person.demoId) : null;
  if (garmentIn.catalogId && !catalogItem) return fail(res, 400, 'UNKNOWN_GARMENT', 'That catalog item does not exist.');
  if (person.demoId && !demoPerson) return fail(res, 400, 'UNKNOWN_PERSON', 'That demo model does not exist.');

  // 1. Cache: pre-generated demo looks cost nothing.
  if (demoPerson && catalogItem && !body.forceLive) {
    const hit = LOOKS[lookId(demoPerson.id, catalogItem.id)];
    if (hit) return send(res, 200, { status: 'success', cached: true, lookId: hit.id, resultUrl: hit.resultUrl, title: catalogItem.title });
  }

  // 2. Live try-on: gated to protect a small credit balance.
  const client = getClothsy();
  if (!client.mock && !liveAccess(req, body)) {
    return fail(res, 403, 'LIVE_LOCKED', demoPerson && catalogItem
      ? 'This pairing is not pre-generated yet. Live try-ons need the access code, because this demo has only a handful of free try-on credits. The pre-made looks for Ada and Tunde work without it.'
      : 'Live try-ons with your own photo or a shop link need the access code, because this demo has only a handful of free try-on credits. You can still try the pre-made looks with Ada and Tunde.');
  }
  if (!isAdmin(req)) {
    const rl = take(`tryon:${clientIp(req)}`, Number(process.env.TRYON_PER_HOUR || 6), 3600e3);
    if (!rl.ok) return fail(res, 429, 'RATE_LIMITED', friendly('RATE_LIMITED'), { retryAfter: rl.retryAfter });
    const floor = Number(process.env.CREDIT_FLOOR || 0);
    const left = await credits();
    if (!client.mock && left !== null && left <= floor) return fail(res, 402, 'INSUFFICIENT_CREDITS', friendly('INSUFFICIENT_CREDITS'));
  }

  try {
    // Person: demo model by public URL, or the shopper's own photo uploaded (POST /images).
    let personRef;
    const viaUpload = body.preferUpload === true || process.env.CLOTHSY_UPLOAD_ASSETS === '1';
    const ownAsset = async (path) => {
      if (!viaUpload) return { url: abs(req, path) };
      const r = await fetch(abs(req, path));
      if (!r.ok) throw Object.assign(new Error('Demo image missing.'), { status: 500 });
      const bytes = Buffer.from(await r.arrayBuffer());
      return { imageId: (await client.uploadImage(bytes, sniffImageType(bytes) || 'image/jpeg')).id };
    };
    if (demoPerson) personRef = await ownAsset(demoPerson.image);
    else if (person.photo) {
      const { bytes, contentType } = decodePhoto(person.photo);
      personRef = { imageId: (await client.uploadImage(bytes, contentType)).id };
    } else return fail(res, 400, 'MISSING_PERSON', 'Please add your photo or choose a demo model first.');

    // Garment: catalog item by public URL, or a shop's image downloaded, normalised and uploaded.
    let garmentRef; let title;
    if (catalogItem) { garmentRef = await ownAsset(catalogItem.image); title = catalogItem.title; }
    else if (garmentIn.imageUrl) {
      const img = await safeFetch(garmentIn.imageUrl, { maxBytes: 12_000_000, accept: 'image/*' });
      const norm = await toJpegOrPng(img.bytes);
      garmentRef = { imageId: (await client.uploadImage(norm.bytes, norm.contentType)).id };
      title = String(garmentIn.title || 'Clothing item').slice(0, 120);
    } else return fail(res, 400, 'MISSING_GARMENT', 'Please choose a piece from the catalog or paste a product link.');

    const key = /^[A-Za-z0-9_-]{8,128}$/.test(body.idempotencyKey || '') ? body.idempotencyKey : randomUUID();
    const started = await client.createTryon({
      person: personRef, garment: garmentRef, title, idempotencyKey: key,
    });
    creditCache.at = 0;
    return send(res, 202, { status: 'pending', id: started.id, title, mock: Boolean(client.mock) });
  } catch (e) {
    return tryonError(res, e);
  }
}

function tryonError(res, e) {
  if (e instanceof ClothsyError) {
    const status = e.status >= 500 ? 502 : e.status;
    console.error('clothsy error', e.status, e.code, e.message);
    return fail(res, status, e.code, friendly(e.code, e.message), { upstreamStatus: e.status, detail: String(e.message || '').slice(0, 200), ...(e.retryAfter ? { retryAfter: e.retryAfter } : {}) });
  }
  return fail(res, e.status || 500, e.code || 'ERROR', e.message || 'Something went wrong.');
}

async function pollTryon(req, res, id) {
  if (!/^[A-Za-z0-9_-]{6,80}$/.test(id)) return fail(res, 400, 'BAD_ID', 'Bad try-on id.');
  try {
    const t = await getClothsy().getTryon(id);
    send(res, 200, { id: t.id, status: t.status, resultUrl: t.resultUrl || null, message: t.message || null });
  } catch (e) { tryonError(res, e); }
}

function visionLimit(req, res) {
  if (isAdmin(req)) return true;
  const rl = take(`vision:${clientIp(req)}`, Number(process.env.VISION_PER_HOUR || 25), 3600e3);
  if (!rl.ok) { fail(res, 429, 'RATE_LIMITED', 'You have asked a lot this hour. Please take a short break and try again.', { retryAfter: rl.retryAfter }); return false; }
  return true;
}
function visionError(res, e) {
  if (e.code === 'GROQ_NOT_CONFIGURED') return fail(res, 503, e.code, e.message);
  if (e.code === 'RATE_LIMITED') return fail(res, 429, 'RATE_LIMITED', 'The description service is busy. Please try again in a minute.');
  return fail(res, 502, 'VISION_FAILED', 'I could not describe this look just now. Please try again.');
}

async function describe(req, res) {
  const body = readBody(req);
  const cached = body.lookId && LOOKS[body.lookId];
  if (cached?.description && !body.fresh) return send(res, 200, { ...cached.description, cached: true });
  const url = allowedImageUrl(req, cached ? cached.resultUrl : body.imageUrl);
  if (!url) return fail(res, 400, 'BAD_IMAGE', 'That image cannot be described.');
  if (!visionLimit(req, res)) return;
  const g = cached ? findGarment(cached.garmentId) : body.garment || {};
  try {
    const d = await describeLook({ imageUrl: url, garment: { title: String(g.title || '').slice(0, 120), details: garmentDetails(g) }, fresh: Boolean(body.fresh) });
    send(res, 200, d);
  } catch (e) { visionError(res, e); }
}

function garmentDetails(g = {}) {
  return [g.colour && `Colour: ${g.colour}`, g.feel && `Feel: ${g.feel}`, g.fit && `Fit: ${g.fit}`, g.details].filter(Boolean).join(' ').slice(0, 700);
}

async function compare(req, res) {
  const body = readBody(req);
  const cur = body.current || {}; const prev = body.previous || {};
  const ck = `${prev.lookId}|${cur.lookId}`;
  if (prev.lookId && cur.lookId && COMPARISONS[ck]) return send(res, 200, { ...COMPARISONS[ck], cached: true });
  const curUrl = allowedImageUrl(req, cur.lookId && LOOKS[cur.lookId] ? LOOKS[cur.lookId].resultUrl : cur.imageUrl);
  const prevUrl = allowedImageUrl(req, prev.lookId && LOOKS[prev.lookId] ? LOOKS[prev.lookId].resultUrl : prev.imageUrl);
  if (!curUrl || !prevUrl) return fail(res, 400, 'BAD_IMAGE', 'Those looks cannot be compared.');
  if (!visionLimit(req, res)) return;
  try {
    send(res, 200, await compareLooks({
      current: { imageUrl: curUrl, title: String(cur.title || 'current look').slice(0, 120) },
      previous: { imageUrl: prevUrl, title: String(prev.title || 'previous look').slice(0, 120) },
    }));
  } catch (e) { visionError(res, e); }
}

async function ask(req, res) {
  const body = readBody(req);
  const question = String(body.question || '').trim();
  if (!question) return fail(res, 400, 'EMPTY', 'Please type or say a question.');
  if (question.length > 300) return fail(res, 400, 'TOO_LONG', 'Please keep the question under 300 characters.');
  const cached = body.lookId && LOOKS[body.lookId];
  const pre = cached && ANSWERS[`${body.lookId}|${normQ(question)}`];
  if (pre && !(body.history || []).length) return send(res, 200, { answer: pre, cached: true });
  const url = allowedImageUrl(req, cached ? cached.resultUrl : body.imageUrl);
  if (!url) return fail(res, 400, 'BAD_IMAGE', 'That look cannot be discussed.');
  if (!visionLimit(req, res)) return;
  const g = cached ? findGarment(cached.garmentId) : body.garment || {};
  try {
    send(res, 200, await askAboutLook({
      imageUrl: url, question,
      garment: { title: String(g.title || '').slice(0, 120), details: garmentDetails(g) },
      history: Array.isArray(body.history) ? body.history : [],
    }));
  } catch (e) { visionError(res, e); }
}

async function product(req, res, query) {
  const link = query.get('url');
  if (!link) return fail(res, 400, 'MISSING_URL', 'Please paste a product link.');
  const rl = take(`product:${clientIp(req)}`, 30, 3600e3);
  if (!rl.ok) return fail(res, 429, 'RATE_LIMITED', friendly('RATE_LIMITED'));
  try {
    const page = await safeFetch(link, { accept: 'text/html,application/xhtml+xml' });
    let item;
    if (page.contentType.startsWith('image/')) item = { title: 'Clothing item', imageUrl: page.url, details: '' };
    else item = parseProductPage(page.bytes.toString('utf8'), page.url);
    if (!item.imageUrl) return fail(res, 422, 'NO_IMAGE', 'I could not find a product photo on that page. Try the link to a single product.');
    send(res, 200, { ...item, source: page.url });
  } catch (e) {
    fail(res, e.status || 502, 'PRODUCT_FETCH_FAILED', e.message || 'Could not read that product page.');
  }
}

async function productAlt(req, res) {
  const body = readBody(req);
  if (!body.imageUrl) return fail(res, 400, 'MISSING_URL', 'No product image.');
  if (!visionLimit(req, res)) return;
  try {
    // Vision models fetch the image themselves; pass the shop URL only if it is public https.
    const page = await safeFetch(body.imageUrl, { maxBytes: 12_000_000, accept: 'image/*' });
    const norm = await toJpegOrPng(page.bytes);
    const dataUrl = `data:${norm.contentType};base64,${norm.bytes.toString('base64')}`;
    send(res, 200, await describeGarment({ imageUrl: dataUrl, title: String(body.title || '').slice(0, 120) }));
  } catch (e) {
    if (e.status) return fail(res, e.status, 'PRODUCT_FETCH_FAILED', e.message);
    visionError(res, e);
  }
}

/** Streams a Clothsy result image unchanged, so the closet can keep the bytes (and the AI label). */
async function resultImage(req, res, query) {
  let u;
  try { u = new URL(query.get('u') || ''); } catch { return fail(res, 400, 'BAD_URL', 'Bad image address.'); }
  if (u.protocol !== 'https:' || u.host !== CLOTHSY_RESULT_HOST) return fail(res, 400, 'BAD_URL', 'Only try-on results can be fetched.');
  const r = await fetch(u, { redirect: 'error' }).catch(() => null);
  if (!r || !r.ok) return fail(res, 404, 'EXPIRED', 'This try-on image has expired.');
  const bytes = Buffer.from(await r.arrayBuffer());
  res.statusCode = 200;
  res.setHeader('Content-Type', r.headers.get('content-type') || 'image/jpeg');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.end(bytes);
}

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://x');
  const path = url.pathname.replace(/\/+$/, '');
  try {
    if (path === '/api/health' && req.method === 'GET') return await health(req, res);
    if (path === '/api/tryon' && req.method === 'POST') return await startTryon(req, res);
    const m = path.match(/^\/api\/tryon\/([^/]+)$/);
    if (m && req.method === 'GET') return await pollTryon(req, res, m[1]);
    if (path === '/api/describe' && req.method === 'POST') return await describe(req, res);
    if (path === '/api/compare' && req.method === 'POST') return await compare(req, res);
    if (path === '/api/ask' && req.method === 'POST') return await ask(req, res);
    if (path === '/api/product' && req.method === 'GET') return await product(req, res, url.searchParams);
    if (path === '/api/product/alt' && req.method === 'POST') return await productAlt(req, res);
    if (path === '/api/result-image' && req.method === 'GET') return await resultImage(req, res, url.searchParams);
    return fail(res, 404, 'NOT_FOUND', 'No such endpoint.');
  } catch (e) {
    console.error('unhandled', e?.message);
    return fail(res, 500, 'ERROR', 'Something went wrong.');
  }
}
