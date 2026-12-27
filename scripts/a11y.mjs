// Accessibility check: runs axe-core (WCAG 2.0/2.1/2.2 A + AA rules) on the page in default,
// high-contrast and large-text modes, before and after a full keyboard-driven demo try-on.
// Also checks keyboard reachability of every control and saves screenshots.
// Usage: SL_BASE=http://localhost:3000 CHROME=/path/to/chrome node scripts/a11y.mjs
import { chromium } from 'playwright-core';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const AXE = readFileSync(require.resolve('axe-core/axe.min.js'), 'utf8');
const BASE = process.env.SL_BASE || 'http://localhost:3000';
const OUT = process.env.SL_OUT || 'docs/screenshots';
mkdirSync(OUT, { recursive: true });
const TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa', 'best-practice'];

const browser = await chromium.launch({ executablePath: process.env.CHROME, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
page.on('pageerror', (e) => console.log('PAGE ERROR', e.message));
const report = [];

async function axe(label) {
  await page.addScriptTag({ content: AXE });
  const r = await page.evaluate(async (tags) => {
    const res = await window.axe.run(document, { runOnly: { type: 'tag', values: tags } });
    return { violations: res.violations.map((v) => ({ id: v.id, impact: v.impact, help: v.help, nodes: v.nodes.length, targets: v.nodes.slice(0, 3).map((n) => n.target.join(' ')) })), passes: res.passes.length };
  }, TAGS);
  report.push({ label, ...r });
  console.log(`${label}: ${r.violations.length} violations, ${r.passes} rules passed`);
  for (const v of r.violations) console.log(`   - [${v.impact}] ${v.id}: ${v.help} (${v.nodes}) ${v.targets.join(' | ')}`);
}

await page.goto(BASE, { waitUntil: 'networkidle' });
await page.waitForFunction(() => !document.querySelector('#mode-banner').textContent.startsWith('Checking'));
await page.screenshot({ path: `${OUT}/01-home.png`, fullPage: false });
await axe('home (default)');

// Keyboard reachability: tab through the page and list focusable controls reached.
const reached = new Set();
await page.keyboard.press('Tab');
for (let i = 0; i < 80; i++) {
  const id = await page.evaluate(() => { const a = document.activeElement; return a ? (a.id || a.textContent.trim().slice(0, 30) || a.tagName) : ''; });
  reached.add(id);
  await page.keyboard.press('Tab');
}
const mustReach = ['opt-voice', 'opt-rate', 'opt-contrast', 'opt-large', 'btn-listen', 'consent', 'btn-camera', 'btn-file', 'product-url', 'btn-try'];
const missing = mustReach.filter((m) => !reached.has(m));
console.log('keyboard: reached', reached.size, 'stops; missing required:', missing.length ? missing : 'none');
report.push({ label: 'keyboard reachability', reachedStops: reached.size, missing });

// Keyboard-only demo flow: skip link, consent, Ada, a garment, Alt+T.
await page.goto(BASE, { waitUntil: 'networkidle' });
await page.keyboard.press('Tab');
const skip = await page.evaluate(() => document.activeElement.textContent.trim());
console.log('first tab stop:', skip);
await page.focus('#consent'); await page.keyboard.press('Space');
await page.focus('[data-person="ada"]'); await page.keyboard.press('Enter');
const garment = process.env.SL_GARMENT || 'emerald-dress';
await page.focus(`[data-garment="${garment}"]`); await page.keyboard.press('Enter');
await page.keyboard.press('Alt+KeyT');
await page.waitForSelector('#result-body:not([hidden])', { timeout: 120000 });
await page.waitForFunction(() => !document.querySelector('#description').textContent.includes('Writing your description'), null, { timeout: 60000 }).catch(() => {});
const focused = await page.evaluate(() => document.activeElement.id);
console.log('focus after result:', focused);
report.push({ label: 'focus moves to result', focused });
await page.locator('#result').scrollIntoViewIfNeeded();
await page.screenshot({ path: `${OUT}/02-result.png`, fullPage: false });
await axe('after try-on (default)');

await page.check('#opt-contrast');
await page.screenshot({ path: `${OUT}/03-high-contrast.png`, fullPage: false });
await axe('after try-on (high contrast)');
await page.uncheck('#opt-contrast');
await page.check('#opt-large');
await page.screenshot({ path: `${OUT}/04-large-text.png`, fullPage: false });
await axe('after try-on (large text)');
await page.uncheck('#opt-large');

// Mobile viewport + 200% zoom-equivalent reflow check (320 CSS px wide).
await page.setViewportSize({ width: 320, height: 800 });
const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
console.log('reflow at 320px: horizontal scroll =', overflow);
report.push({ label: 'reflow 320px', horizontalScroll: overflow });
await page.screenshot({ path: `${OUT}/05-mobile.png`, fullPage: false });
await axe('mobile 320px');

writeFileSync(`${OUT}/../a11y-report.json`, JSON.stringify(report, null, 2));
await browser.close();
