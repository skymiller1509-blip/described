// Screenshots of the deployed app (no try-on, no credits used).
import { chromium } from 'playwright-core';
const BASE = process.env.SL_BASE || 'https://second-look-a11y.vercel.app';
const b = await chromium.launch({ executablePath: process.env.CHROME });
const p = await b.newPage({ viewport: { width: 1280, height: 900 } });
// Sandboxed browsers may not reach the internet directly: proxy requests through Node's fetch.
if (process.env.VIA_NODE) await p.route('**/*', async (route) => {
  const r = route.request();
  try {
    const res = await fetch(r.url(), { method: r.method(), headers: r.headers(), body: r.postDataBuffer() || undefined });
    await route.fulfill({ status: res.status, headers: Object.fromEntries(res.headers), body: Buffer.from(await res.arrayBuffer()) });
  } catch { await route.abort(); }
});
await p.goto(BASE, { waitUntil: 'networkidle' });
await p.waitForTimeout(1500);
await p.screenshot({ path: 'docs/screenshots/00-live-home.png' });
await p.locator('#step-you').scrollIntoViewIfNeeded(); await p.screenshot({ path: 'docs/screenshots/06-step-you.png' });
await p.locator('#h-catalog').scrollIntoViewIfNeeded(); await p.screenshot({ path: 'docs/screenshots/07-catalog.png' });
await b.close();
