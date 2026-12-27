import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCommand } from '../public/js/speech.js';
import { frameGuidance, summarisePose } from '../public/js/guide.js';
import { parseProductPage, isPrivateIp, sniffImageType } from '../lib/net.js';
import { MockClothsy, friendly } from '../lib/clothsy.js';
import { parseJson, normalizeDescription } from '../lib/groq.js';

test('voice commands', () => {
  assert.deepEqual(parseCommand('Try this'), { cmd: 'try' });
  assert.deepEqual(parseCommand('describe again'), { cmd: 'describe' });
  assert.deepEqual(parseCommand('compare'), { cmd: 'compare' });
  assert.deepEqual(parseCommand('save it'), { cmd: 'save' });
  assert.deepEqual(parseCommand('slower please'), { cmd: 'slower' });
  assert.deepEqual(parseCommand('question is it too formal for a wedding'), { cmd: 'ask', arg: 'is it too formal for a wedding' });
  assert.deepEqual(parseCommand('will this show sweat'), { cmd: 'ask', arg: 'will this show sweat' });
  assert.deepEqual(parseCommand('hey described does this green suit me'), { cmd: 'ask', arg: 'does this green suit me' });
  assert.equal(parseCommand('banana'), null);
});

test('camera framing guidance', () => {
  const good = { visible: true, centerX: 0.5, top: 0.06, bottom: 0.95, height: 0.89, headVisible: true, feetVisible: true };
  assert.equal(frameGuidance({ brightness: 30, pose: good }).key, 'dark');
  assert.equal(frameGuidance({ brightness: 240, pose: good }).key, 'bright');
  assert.equal(frameGuidance({ brightness: 120, pose: { visible: false } }).key, 'none');
  // Person on the image's left (camera's left) = user's right, so they move to their left.
  assert.equal(frameGuidance({ brightness: 120, pose: { ...good, centerX: 0.2 } }).say, 'Move a little to your left.');
  assert.equal(frameGuidance({ brightness: 120, pose: { ...good, centerX: 0.8 } }).say, 'Move a little to your right.');
  assert.equal(frameGuidance({ brightness: 120, pose: { ...good, feetVisible: false } }).key, 'feet');
  assert.equal(frameGuidance({ brightness: 120, pose: { ...good, height: 0.3 } }).key, 'far');
  assert.equal(frameGuidance({ brightness: 120, pose: good }).ok, true);
  assert.equal(summarisePose([]).visible, false);
});

test('product page parsing (JSON-LD and Open Graph)', () => {
  const html = `<html><head><title>x</title><meta property="og:image" content="/img/og.jpg">
  <script type="application/ld+json">{"@context":"https://schema.org","@graph":[{"@type":"Product","name":"Linen Shirt","image":["https://cdn.shop.com/a.jpg"],"description":"<p>Breezy linen</p>","color":"Sage","material":"Linen"}]}</script></head></html>`;
  const p = parseProductPage(html, 'https://shop.com/p/1');
  assert.equal(p.title, 'Linen Shirt');
  assert.equal(p.imageUrl, 'https://cdn.shop.com/a.jpg');
  assert.match(p.details, /Sage/);
  const og = parseProductPage('<meta property="og:title" content="Red Dress &amp; Belt"><meta property="og:image" content="//cdn.x.com/r.jpg">', 'https://x.com/');
  assert.equal(og.title, 'Red Dress & Belt');
  assert.equal(og.imageUrl, 'https://cdn.x.com/r.jpg');
});

test('private IPs blocked', () => {
  for (const ip of ['127.0.0.1', '10.0.0.5', '192.168.1.1', '172.20.0.1', '169.254.169.254', '::1', '::ffff:10.0.0.1']) assert.equal(isPrivateIp(ip), true, ip);
  assert.equal(isPrivateIp('8.8.8.8'), false);
  assert.equal(sniffImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0])), 'image/jpeg');
});

test('mock Clothsy follows documented flow', async () => {
  const c = new MockClothsy();
  const img = await c.uploadImage(Buffer.from([1, 2, 3]), 'image/jpeg');
  assert.match(img.id, /^img_/);
  const s = await c.createTryon({ person: { imageId: img.id }, garment: { url: 'https://x/g.jpg' }, title: 'T', idempotencyKey: 'abcdefgh1' });
  assert.equal(s.status, 'pending');
  const again = await c.createTryon({ person: { imageId: img.id }, garment: { url: 'https://x/g.jpg' }, idempotencyKey: 'abcdefgh1' });
  assert.equal(again.id, s.id, 'same idempotency key returns same try-on');
  assert.equal((await c.getTryon(s.id)).status, 'pending');
  assert.equal((await c.getTryon(s.id, true)).status, 'success');
  assert.equal((await c.account()).credits, 19);
  await assert.rejects(c.createTryon({ person: {}, garment: {}, idempotencyKey: 'short' }), { code: 'MISSING_IDEMPOTENCY_KEY' });
  await assert.rejects(c.uploadImage(Buffer.from([1]), 'image/webp'), { code: 'UNSUPPORTED_IMAGE' });
  assert.match(friendly('PERSON_PHOTO_REJECTED'), /one adult/);
});

test('vision JSON parsing is forgiving', () => {
  assert.equal(parseJson('```json\n{"headline":"Nice"}\n```').headline, 'Nice');
  assert.equal(parseJson('<think>hmm</think>{"a":1}').a, 1);
  assert.equal(normalizeDescription({ color: 'Green', pairings: ['a', 'b'] }).pairings, 'a; b');
  assert.equal(normalizeDescription({ color: 'Green' }).colour, 'Green');
});
