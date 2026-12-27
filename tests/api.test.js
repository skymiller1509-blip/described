// API handler tests against the Clothsy mock (no key, no network for Clothsy).
import test from 'node:test';
import assert from 'node:assert/strict';
delete process.env.CLOTHSY_API_KEY;
delete process.env.GROQ_API_KEY;
const { default: handler } = await import('../api/index.js');

function call(method, url, body, headers = {}) {
  return new Promise((resolve) => {
    const req = { method, url, body, headers: { host: 'localhost:3000', 'x-forwarded-proto': 'http', ...headers }, socket: { remoteAddress: '1.2.3.4' } };
    const res = {
      statusCode: 200, headers: {},
      setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
      end(b) { resolve({ status: this.statusCode, body: b && this.headers['content-type']?.includes('json') ? JSON.parse(b) : b }); },
    };
    handler(req, res);
  });
}

test('health reports mock mode', async () => {
  const r = await call('GET', '/api/health');
  assert.equal(r.status, 200);
  assert.equal(r.body.clothsy, 'mock');
  assert.ok(Array.isArray(r.body.ready));
});

test('consent is required', async () => {
  const r = await call('POST', '/api/tryon', { person: { demoId: 'ada' }, garment: { catalogId: 'emerald-dress' } });
  assert.equal(r.status, 403);
  assert.equal(r.body.code, 'CONSENT_REQUIRED');
});

test('live try-on with an uploaded photo runs through the mock and polls to success', async () => {
  const tinyJpeg = 'data:image/jpeg;base64,' + Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10]).toString('base64');
  const r = await call('POST', '/api/tryon', { consent: true, idempotencyKey: 'test-key-123', person: { photo: tinyJpeg }, garment: { catalogId: 'navy-blazer' } });
  assert.equal(r.status, 202, JSON.stringify(r.body));
  assert.equal(r.body.mock, true);
  const p = await call('GET', `/api/tryon/${r.body.id}`);
  assert.equal(p.status, 200);
  assert.ok(['pending', 'success'].includes(p.body.status));
});

test('bad photo rejected', async () => {
  const r = await call('POST', '/api/tryon', { consent: true, person: { photo: 'data:image/gif;base64,R0lGOD' }, garment: { catalogId: 'navy-blazer' } });
  assert.equal(r.status, 400);
});

test('describe refuses arbitrary image hosts and explains when vision is not configured', async () => {
  const bad = await call('POST', '/api/describe', { imageUrl: 'https://evil.example.com/x.jpg' });
  assert.equal(bad.status, 400);
  const nocfg = await call('POST', '/api/describe', { imageUrl: 'https://api.clothsyai.fabricvton.com/i/abc' });
  assert.equal(nocfg.status, 503);
});

test('result-image proxy only serves Clothsy results', async () => {
  const r = await call('GET', '/api/result-image?u=' + encodeURIComponent('https://example.com/a.jpg'));
  assert.equal(r.status, 400);
});

test('product import blocks private addresses', async () => {
  const r = await call('GET', '/api/product?url=' + encodeURIComponent('https://127.0.0.1/x'));
  assert.equal(r.status, 400);
});
