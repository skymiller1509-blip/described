// Safe outbound fetching for user-supplied product links (blocks private networks),
// product page parsing (Open Graph + JSON-LD), and a small in-memory rate limiter.

import { lookup } from 'node:dns/promises';
import { isIP } from 'node:net';

export function isPrivateIp(ip) {
  if (isIP(ip) === 6) {
    const l = ip.toLowerCase();
    if (l === '::1' || l === '::' || l.startsWith('fc') || l.startsWith('fd') || l.startsWith('fe80')) return true;
    const m = l.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    return m ? isPrivateIp(m[1]) : false;
  }
  const p = ip.split('.').map(Number);
  if (p.length !== 4 || p.some((n) => Number.isNaN(n))) return true;
  return p[0] === 10 || p[0] === 127 || p[0] === 0 || (p[0] === 169 && p[1] === 254) ||
    (p[0] === 172 && p[1] >= 16 && p[1] <= 31) || (p[0] === 192 && p[1] === 168) ||
    (p[0] === 100 && p[1] >= 64 && p[1] <= 127) || p[0] >= 224;
}

export async function assertPublicHttps(raw) {
  let u;
  try { u = new URL(raw); } catch { throw Object.assign(new Error('That does not look like a web address.'), { status: 400 }); }
  if (u.protocol !== 'https:') throw Object.assign(new Error('Please use an https:// link.'), { status: 400 });
  if (u.port && u.port !== '443') throw Object.assign(new Error('That link uses an unusual port.'), { status: 400 });
  const host = u.hostname;
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => []);
  if (!addrs.length) throw Object.assign(new Error('Could not find that website.'), { status: 400 });
  if (addrs.some((a) => isPrivateIp(a.address))) throw Object.assign(new Error('That address is not allowed.'), { status: 400 });
  return u;
}

/** Fetch a public https URL, following up to 3 redirects, each re-checked. Caps the body size. */
export async function safeFetch(raw, { maxBytes = 2_000_000, timeoutMs = 9000, accept = '*/*' } = {}) {
  let url = raw;
  for (let hop = 0; hop < 4; hop++) {
    const u = await assertPublicHttps(url);
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    let res;
    try {
      res = await fetch(u, {
        redirect: 'manual',
        signal: ctrl.signal,
        headers: { Accept: accept, 'User-Agent': 'Mozilla/5.0 (compatible; SecondLook/1.0; +https://github.com/skymiller1509-blip/second-look)' },
      });
    } catch {
      clearTimeout(t);
      throw Object.assign(new Error('That website did not respond in time.'), { status: 502 });
    }
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      clearTimeout(t);
      url = new URL(res.headers.get('location'), u).toString();
      continue;
    }
    if (!res.ok) { clearTimeout(t); throw Object.assign(new Error(`That website answered with an error (${res.status}).`), { status: 502 }); }
    const reader = res.body.getReader();
    const chunks = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.length;
      if (size > maxBytes) { ctrl.abort(); clearTimeout(t); throw Object.assign(new Error('That file is too large.'), { status: 413 }); }
      chunks.push(value);
    }
    clearTimeout(t);
    return { url: u.toString(), contentType: (res.headers.get('content-type') || '').split(';')[0].trim(), bytes: Buffer.concat(chunks) };
  }
  throw Object.assign(new Error('Too many redirects.'), { status: 502 });
}

const decode = (s = '') => s.replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&#x27;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/\s+/g, ' ').trim();

function meta(html, key) {
  const re = new RegExp(`<meta[^>]+(?:property|name)=["']${key}["'][^>]*>`, 'i');
  const tag = html.match(re)?.[0];
  if (!tag) return '';
  return decode(tag.match(/content=["']([^"']*)["']/i)?.[1] || '');
}

function findProductLd(html) {
  const blocks = [...html.matchAll(/<script[^>]+application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)].map((m) => m[1]);
  const walk = (n) => {
    if (!n || typeof n !== 'object') return null;
    if (Array.isArray(n)) { for (const x of n) { const r = walk(x); if (r) return r; } return null; }
    const t = n['@type'];
    if (t === 'Product' || (Array.isArray(t) && t.includes('Product'))) return n;
    if (n['@graph']) return walk(n['@graph']);
    return null;
  };
  for (const b of blocks) {
    try { const r = walk(JSON.parse(b.trim())); if (r) return r; } catch {}
  }
  return null;
}

/** Pull title, main image and details out of a product page. */
export function parseProductPage(html, baseUrl) {
  const ld = findProductLd(html) || {};
  let image = ld.image;
  if (Array.isArray(image)) image = image[0];
  if (image && typeof image === 'object') image = image.url || image.contentUrl;
  image = image || meta(html, 'og:image:secure_url') || meta(html, 'og:image') || meta(html, 'twitter:image');
  const title = decode(ld.name || '') || meta(html, 'og:title') || decode(html.match(/<title[^>]*>([^<]*)/i)?.[1] || '');
  const description = decode(String(ld.description || '').replace(/<[^>]+>/g, ' ')) || meta(html, 'og:description') || meta(html, 'description');
  const extra = [ld.color && `Colour: ${ld.color}`, ld.material && `Material: ${ld.material}`, ld.brand?.name && `Brand: ${ld.brand.name}`].filter(Boolean).join('. ');
  let abs = '';
  try { abs = image ? new URL(image, baseUrl).toString() : ''; } catch {}
  if (abs.startsWith('http://')) abs = 'https://' + abs.slice(7);
  return {
    title: title.slice(0, 120),
    imageUrl: abs,
    details: [extra, description].filter(Boolean).join('. ').slice(0, 600),
  };
}

export function sniffImageType(buf) {
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return 'image/webp';
  if (buf.slice(4, 12).toString().includes('ftypavif')) return 'image/avif';
  return null;
}

/** Convert webp/avif to JPEG if sharp is available; resize anything larger than ~4 MB. */
export async function toJpegOrPng(buf) {
  const type = sniffImageType(buf);
  if ((type === 'image/jpeg' || type === 'image/png') && buf.length <= 4 * 1024 * 1024) return { bytes: buf, contentType: type };
  try {
    const { default: sharp } = await import('sharp');
    const out = await sharp(buf).rotate().resize({ width: 1600, height: 1600, fit: 'inside', withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
    return { bytes: out, contentType: 'image/jpeg' };
  } catch {
    throw Object.assign(new Error('That product image is in a format I could not convert. Try a different product link.'), { status: 415 });
  }
}

// ---------- rate limiting (per warm instance; good enough to slow abuse of shared quotas)
const buckets = new Map();
export function take(key, limit, windowMs) {
  const now = Date.now();
  const b = buckets.get(key) || { n: 0, reset: now + windowMs };
  if (now > b.reset) { b.n = 0; b.reset = now + windowMs; }
  b.n++;
  buckets.set(key, b);
  if (buckets.size > 5000) buckets.delete(buckets.keys().next().value);
  return { ok: b.n <= limit, retryAfter: Math.ceil((b.reset - now) / 1000) };
}
export function clientIp(req) {
  return String(req.headers['x-forwarded-for'] || req.socket?.remoteAddress || 'unknown').split(',')[0].trim();
}
