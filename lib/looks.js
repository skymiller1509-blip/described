// Pre-generated try-ons (demo models x catalog items) and their cached descriptions.
// Filled by scripts/precompute.mjs from real Clothsy + Groq calls, so the demo spends no credits.
// Result images are stored byte-for-byte as Clothsy returned them, so the AI-content XMP label survives.
import data from './looks-data.js';
export const LOOKS = data.looks || {};
export const COMPARISONS = data.comparisons || {};
export const ANSWERS = data.answers || {};
export const lookId = (personId, garmentId) => `${personId}__${garmentId}`;
export const normQ = (q) => String(q || '').toLowerCase().replace(/[^a-z0-9 ]/g, '').replace(/\s+/g, ' ').trim();
