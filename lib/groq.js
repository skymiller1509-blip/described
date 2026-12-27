// Vision descriptions via Groq (OpenAI-compatible chat completions).
// Server-side only; key in process.env.GROQ_API_KEY.
// Calls are cached in memory and kept short (max tokens capped) to protect a shared quota.

import { createHash } from 'node:crypto';

const GROQ_URL = 'https://api.groq.com/openai/v1/chat/completions';
const MODELS = [process.env.GROQ_VISION_MODEL, 'qwen/qwen3.8-27b', 'meta-llama/llama-4-scout-17b-16e-instruct'].filter(Boolean);

export const groqConfigured = () => Boolean(process.env.GROQ_API_KEY);

const cache = new Map();
const CACHE_MAX = 200;
const cacheKey = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
function remember(k, v) {
  cache.set(k, v);
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value);
  return v;
}

const VOICE = `You are Second Look, a warm, honest fashion friend describing clothes to a blind or low-vision shopper.
Rules:
- Describe what is actually visible in the image. Never invent details you cannot see. If something is unclear, say so.
- Name colours in everyday, relatable terms (e.g. "deep green like a wine bottle", "mustard like Dijon"), and say how light or dark, bright or muted.
- Talk about fit, length, silhouette and drape plainly: where hems and sleeves land, whether it skims, clings, or hangs loose.
- Describe contrast with the person's skin tone and hair respectfully and concretely (e.g. "the cream reads bright against deep brown skin"), never ranking skin tones or bodies.
- Never comment on weight or body size as good or bad. No flattery you can't back up. If something doesn't work well, say so kindly and specifically.
- This is an AI-generated try-on preview: real fit, colour and drape may differ. Mention it once, briefly, where it matters.
- Speak directly to the shopper as "you". Short sentences that sound natural read aloud. No markdown, no emoji.`;

async function chat(messages, { json = true, maxTokens = 600 } = {}) {
  if (!groqConfigured()) {
    const e = new Error('Image descriptions are not configured on this server yet.');
    e.code = 'GROQ_NOT_CONFIGURED';
    throw e;
  }
  let lastErr;
  for (const model of MODELS) {
    const body = { model, messages, temperature: 0.6, max_completion_tokens: maxTokens };
    if (/qwen/.test(model)) { body.reasoning_effort = 'none'; body.top_p = 0.8; }
    if (json) body.response_format = { type: 'json_object' };
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 25000);
    try {
      const res = await fetch(GROQ_URL, {
        method: 'POST',
        headers: { Authorization: `Bearer ${process.env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: ctrl.signal,
      });
      clearTimeout(t);
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        lastErr = Object.assign(new Error(data?.error?.message || `Groq ${res.status}`), { status: res.status, code: data?.error?.code });
        // Model gone or not permitted: try the next one. Rate limit: stop and report.
        if (res.status === 429) { lastErr.code = 'RATE_LIMITED'; throw lastErr; }
        if ([400, 403, 404].includes(res.status)) continue;
        throw lastErr;
      }
      const text = data.choices?.[0]?.message?.content || '';
      if (!json) return { text: text.trim(), model };
      return { data: parseJson(text), model };
    } catch (e) {
      clearTimeout(t);
      if (e.code === 'RATE_LIMITED') throw e;
      lastErr = e;
    }
  }
  throw lastErr || new Error('No vision model available');
}

export function parseJson(text) {
  const cleaned = String(text).replace(/<think>[\s\S]*?<\/think>/g, '').replace(/```(?:json)?/g, '').trim();
  try { return JSON.parse(cleaned); } catch {}
  const m = cleaned.match(/\{[\s\S]*\}/);
  if (m) { try { return JSON.parse(m[0]); } catch {} }
  return { summary: cleaned.slice(0, 1200) };
}

const img = (url) => ({ type: 'image_url', image_url: { url } });

/** Full description of one try-on result. */
export async function describeLook({ imageUrl, garment, fresh = false }) {
  const k = cacheKey('describe', imageUrl, garment?.title, fresh ? Date.now() : 0);
  if (cache.has(k)) return cache.get(k);
  const prompt = `The image is an AI-generated virtual try-on: a person wearing "${garment?.title || 'a garment'}".
${garment?.details ? `Product details from the shop: ${garment.details}` : ''}
Return a JSON object with these string fields:
"headline": one short sentence, the overall impression.
"colour": the garment colour(s) in relatable terms, and how they look on this person.
"fit": fit, length, silhouette and drape as shown, where hems and sleeves land.
"contrast": how the garment contrasts with the person's skin tone and hair.
"occasion": the vibe and two or three occasions it suits, and one it doesn't.
"pairings": two or three specific things to pair it with (shoes, layers, accessories).
"honest_take": one or two sentences of kind, honest opinion, including anything that doesn't quite work.
"alt": one-sentence alt text for the image, starting with "AI-generated try-on preview of".
Keep each field to 1-3 sentences.`;
  const { data, model } = await chat([
    { role: 'system', content: VOICE },
    { role: 'user', content: [{ type: 'text', text: prompt }, img(imageUrl)] },
  ], { maxTokens: 700 });
  return remember(k, { ...normalizeDescription(data), model });
}

export function normalizeDescription(d = {}) {
  const pick = (...keys) => keys.map((x) => d[x]).find((v) => typeof v === 'string' && v.trim()) || '';
  return {
    headline: pick('headline', 'summary'),
    colour: pick('colour', 'color'),
    fit: pick('fit'),
    contrast: pick('contrast'),
    occasion: pick('occasion'),
    pairings: Array.isArray(d.pairings) ? d.pairings.join('; ') : pick('pairings'),
    honest_take: pick('honest_take', 'honest', 'opinion'),
    alt: pick('alt', 'alt_text'),
  };
}

/** Compare the current look with the previous one. */
export async function compareLooks({ current, previous }) {
  const k = cacheKey('compare', current.imageUrl, previous.imageUrl);
  if (cache.has(k)) return cache.get(k);
  const prompt = `Image 1 is the shopper's PREVIOUS try-on ("${previous.title}"). Image 2 is the CURRENT try-on ("${current.title}"). Both are AI-generated previews of the same person.
Return JSON with:
"summary": two or three sentences comparing them directly.
"differences": an array of 3 short sentences on the clearest differences (colour against their skin and hair, fit and length, formality).
"verdict": one sentence: which you'd pick for what kind of day, and why. Be honest; it's fine to say they suit different things.`;
  const { data, model } = await chat([
    { role: 'system', content: VOICE },
    { role: 'user', content: [{ type: 'text', text: prompt }, img(previous.imageUrl), img(current.imageUrl)] },
  ], { maxTokens: 500 });
  const out = {
    summary: String(data.summary || ''),
    differences: Array.isArray(data.differences) ? data.differences.map(String).slice(0, 5) : [],
    verdict: String(data.verdict || ''),
    model,
  };
  return remember(k, out);
}

/** Answer a free-form question about the current look. */
export async function askAboutLook({ imageUrl, garment, question, history = [] }) {
  const q = String(question).slice(0, 300);
  const k = cacheKey('ask', imageUrl, q.toLowerCase().trim(), history.length);
  if (cache.has(k)) return cache.get(k);
  const context = history.slice(-4).map((h) => `Q: ${String(h.q).slice(0, 200)}\nA: ${String(h.a).slice(0, 400)}`).join('\n');
  const prompt = `The image is an AI-generated try-on of "${garment?.title || 'a garment'}".
${garment?.details ? `Product details: ${garment.details}` : ''}
${context ? `Earlier in this conversation:\n${context}\n` : ''}The shopper asks: "${q}"
Answer in 2-4 sentences, specific to what you can see and the product details. If the image can't tell you (fabric weight, sweat, see-through-ness), say what you can infer and what they should check on the label or with the shop. Return JSON: {"answer": "..."}`;
  const { data, model } = await chat([
    { role: 'system', content: VOICE },
    { role: 'user', content: [{ type: 'text', text: prompt }, img(imageUrl)] },
  ], { maxTokens: 300 });
  return remember(k, { answer: String(data.answer || data.summary || ''), model });
}

/** Describe a product image itself (for pasted product links without good alt text). */
export async function describeGarment({ imageUrl, title }) {
  const k = cacheKey('garment', imageUrl);
  if (cache.has(k)) return cache.get(k);
  const prompt = `This is a shop's product photo for "${title || 'a clothing item'}". Write alt text for a blind shopper.
Return JSON: {"alt": "one or two sentences: garment type, colour in relatable terms, pattern, neckline, sleeves, length, notable details"}`;
  const { data, model } = await chat([
    { role: 'system', content: VOICE },
    { role: 'user', content: [{ type: 'text', text: prompt }, img(imageUrl)] },
  ], { maxTokens: 200 });
  return remember(k, { alt: String(data.alt || data.summary || ''), model });
}
