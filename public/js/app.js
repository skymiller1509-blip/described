import { CATALOG, DEMO_PEOPLE } from './catalog.js';
import { speak, stopSpeaking, setSpeechPrefs, getSpeechPrefs, listVoices, ttsSupported, VoiceCommands, recognitionSupported } from './speech.js';
import { GuidedCamera, fileToJpeg } from './camera.js';
import { listLooks, putLook, deleteLook, spokenSummary } from './closet.js';

const $ = (s) => document.querySelector(s);
const el = (tag, attrs = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === null || v === undefined || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c !== null && c !== undefined) n.append(c.nodeType ? c : document.createTextNode(c));
  return n;
};
const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : String(Date.now()) + Math.random().toString(16).slice(2));

const state = {
  health: null,
  ready: new Set(),
  person: null,   // { kind:'demo', id, name } | { kind:'photo', dataUrl }
  garment: null,  // catalog item + kind:'catalog' | { kind:'link', title, imageUrl, details, alt }
  look: null,     // current result
  history: [],    // looks this session, newest last
  chat: [],
  busy: false,
};

// ---------- announcements
function announce(msg, { speakIt = true, assertive = false } = {}) {
  const region = assertive ? $('#alerter') : $('#announcer');
  region.textContent = '';
  setTimeout(() => { region.textContent = msg; }, 30);
  if (speakIt) speak(msg);
}

// ---------- settings
const SETTINGS_KEY = 'second-look-settings';
function loadSettings() {
  let s = {};
  try { s = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}'); } catch {}
  const voice = s.voice !== undefined ? s.voice : true;
  $('#opt-voice').checked = voice && ttsSupported();
  $('#opt-voice').disabled = !ttsSupported();
  $('#opt-rate').value = s.rate || 1;
  $('#opt-contrast').checked = Boolean(s.contrast);
  $('#opt-large').checked = Boolean(s.large);
  applySettings(s.voiceName || '');
}
function applySettings(voiceName) {
  const rate = Number($('#opt-rate').value);
  $('#opt-rate-val').textContent = `${rate.toFixed(1)} times`;
  document.documentElement.classList.toggle('contrast', $('#opt-contrast').checked);
  document.documentElement.classList.toggle('large', $('#opt-large').checked);
  const name = voiceName !== undefined ? voiceName : $('#opt-voice-name').value;
  setSpeechPrefs({ enabled: $('#opt-voice').checked, rate, voiceName: name || '' });
  localStorage.setItem(SETTINGS_KEY, JSON.stringify({
    voice: $('#opt-voice').checked, rate, contrast: $('#opt-contrast').checked, large: $('#opt-large').checked, voiceName: name || '',
  }));
}
function fillVoices() {
  const sel = $('#opt-voice-name');
  const current = getSpeechPrefs().voiceName;
  const voices = listVoices();
  sel.replaceChildren(el('option', { value: '', text: 'Device default' }), ...voices.map((v) => el('option', { value: v.name, text: `${v.name} (${v.lang})` })));
  sel.value = voices.some((v) => v.name === current) ? current : '';
}
function changeRate(delta) {
  const r = $('#opt-rate');
  r.value = Math.min(2, Math.max(0.6, Number(r.value) + delta)).toFixed(1);
  applySettings();
  speak(`Speed ${Number(r.value).toFixed(1)}.`);
}

// ---------- step 1: person
function renderPeople() {
  $('#people-list').replaceChildren(...DEMO_PEOPLE.map((p) => el('li', {},
    el('div', { class: 'card', id: `person-${p.id}` },
      el('img', { src: p.image, alt: p.alt, loading: 'lazy', width: 848, height: 1264 }),
      el('h3', { class: 'card-title', text: `${p.name} (demo model)` }),
      el('p', { text: p.note }),
      el('button', { type: 'button', class: 'btn', 'aria-pressed': 'false', 'data-person': p.id, text: `Use ${p.name}`, onclick: () => choosePerson(p) }),
    ),
  )));
}
function choosePerson(p) {
  state.person = { kind: 'demo', id: p.id, name: p.name };
  document.querySelectorAll('[data-person]').forEach((b) => {
    const on = b.dataset.person === p.id;
    b.setAttribute('aria-pressed', String(on));
    b.textContent = on ? `Using ${DEMO_PEOPLE.find((x) => x.id === b.dataset.person).name}` : `Use ${DEMO_PEOPLE.find((x) => x.id === b.dataset.person).name}`;
    b.closest('.card').classList.toggle('selected', on);
  });
  $('#person-preview').hidden = true;
  $('#person-status').textContent = `Using ${p.name}, a synthetic demo model.`;
  speak(`Using ${p.name}.`);
  renderCatalogReadiness();
  updateSummary();
}
function usePhoto(dataUrl, how) {
  state.person = { kind: 'photo', dataUrl };
  document.querySelectorAll('[data-person]').forEach((b) => {
    b.setAttribute('aria-pressed', 'false');
    b.textContent = `Use ${DEMO_PEOPLE.find((x) => x.id === b.dataset.person).name}`;
    b.closest('.card').classList.remove('selected');
  });
  const img = $('#person-preview');
  img.src = dataUrl;
  img.alt = 'Your photo';
  img.hidden = false;
  $('#person-status').textContent = `Your photo is ready (${how}). It stays in this browser until you try something on.`;
  speak('Your photo is ready.');
  renderCatalogReadiness();
  updateSummary();
}

// ---------- step 2: garment
function renderCatalog() {
  $('#catalog-list').replaceChildren(...CATALOG.map((g) => el('li', {},
    el('article', { class: 'card', id: `garment-${g.id}`, 'aria-labelledby': `gt-${g.id}` },
      el('img', { src: g.image, alt: g.alt, width: 1024, height: 1024 }),
      el('h4', { id: `gt-${g.id}`, text: g.title }),
      el('p', { class: 'ready-tag', 'data-ready': g.id }),
      el('details', {},
        el('summary', { text: 'Colour, feel and fit' }),
        el('dl', {},
          el('dt', { text: 'Colour' }), el('dd', { text: g.colour }),
          el('dt', { text: 'Feel' }), el('dd', { text: g.feel }),
          el('dt', { text: 'Fit' }), el('dd', { text: g.fit }),
          el('dt', { text: 'Care' }), el('dd', { text: g.care }),
        ),
      ),
      el('button', { type: 'button', class: 'btn', 'aria-pressed': 'false', 'data-garment': g.id, 'aria-describedby': `gt-${g.id}`, text: 'Choose this', onclick: () => chooseGarment(g) }),
    ),
  )));
  renderCatalogReadiness();
}
function renderCatalogReadiness() {
  document.querySelectorAll('[data-ready]').forEach((p) => {
    const pid = state.person?.kind === 'demo' ? state.person.id : null;
    p.textContent = pid && state.ready.has(`${pid}__${p.dataset.ready}`) ? 'Ready instantly for this model' : '';
  });
}
function markGarmentButtons(id) {
  document.querySelectorAll('[data-garment]').forEach((b) => {
    const on = b.dataset.garment === id;
    b.setAttribute('aria-pressed', String(on));
    b.textContent = on ? 'Chosen' : 'Choose this';
    b.closest('.card').classList.toggle('selected', on);
  });
}
function chooseGarment(g, { quiet = false } = {}) {
  state.garment = { kind: 'catalog', ...g };
  markGarmentButtons(g.id);
  $('#garment-status').textContent = `Chosen: ${g.title}.`;
  if (!quiet) speak(`${g.title}. ${g.colour}`);
  updateSummary();
}
function stepGarment(dir) {
  const i = state.garment?.kind === 'catalog' ? CATALOG.findIndex((g) => g.id === state.garment.id) : -1;
  const next = CATALOG[(i + dir + CATALOG.length) % CATALOG.length];
  chooseGarment(next);
  document.querySelector(`[data-garment="${next.id}"]`)?.focus();
}

async function importProduct(url) {
  $('#garment-status').textContent = 'Reading the product page…';
  announce('Reading the product page.');
  try {
    const r = await fetch(`/api/product?url=${encodeURIComponent(url)}`);
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Could not read that page.');
    state.garment = { kind: 'link', title: d.title || 'Clothing item', imageUrl: d.imageUrl, details: d.details || '', source: d.source, alt: '' };
    markGarmentButtons(null);
    const box = el('div', { class: 'card selected', id: 'link-card' },
      el('img', { src: d.imageUrl, alt: d.details ? `Product photo: ${d.details.slice(0, 200)}` : `Product photo for ${d.title}`, referrerpolicy: 'no-referrer' }),
      el('h4', { text: d.title || 'Clothing item' }),
      d.details ? el('p', { text: d.details.slice(0, 300) }) : null,
      el('button', { type: 'button', class: 'btn', text: 'Describe this product photo', onclick: describeProductPhoto }),
    );
    $('#link-card')?.remove();
    $('#product-form').after(box);
    const first = (d.details || '').split(/(?<=\.)\s/)[0];
    $('#garment-status').textContent = `Found: ${d.title}.`;
    announce(`Found ${d.title}. ${first || ''}`);
    updateSummary();
  } catch (e) {
    $('#garment-status').textContent = e.message;
    announce(e.message, { assertive: true });
  }
}
async function describeProductPhoto() {
  if (state.garment?.kind !== 'link') return;
  announce('Describing the product photo.');
  try {
    const r = await fetch('/api/product/alt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ imageUrl: state.garment.imageUrl, title: state.garment.title }) });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    state.garment.alt = d.alt;
    const img = $('#link-card img');
    if (img) img.alt = d.alt;
    $('#garment-status').textContent = d.alt;
    announce(d.alt);
  } catch (e) { announce(e.message || 'Could not describe that photo.', { assertive: true }); }
}

// ---------- summary + try
function needsLive() {
  if (!state.person || !state.garment) return false;
  return !(state.person.kind === 'demo' && state.garment.kind === 'catalog' && state.ready.has(`${state.person.id}__${state.garment.id}`));
}
function updateSummary() {
  const who = state.person ? (state.person.kind === 'demo' ? state.person.name : 'your photo') : null;
  const what = state.garment ? state.garment.title : null;
  let text;
  if (who && what) text = `Ready: ${what} on ${who}.`;
  else if (who) text = `Using ${who}. Now choose a piece in step 2.`;
  else if (what) text = `Chosen: ${what}. Now choose a photo in step 1.`;
  else text = 'Choose a photo and a piece first.';
  if (who && what && needsLive() && state.health?.clothsy === 'live') text += ' This one is a live try-on and uses one credit.';
  $('#selection-summary').textContent = text;
  $('#access-field').hidden = !(needsLive() && state.health?.liveLocked);
}

async function tryOn() {
  if (state.busy) return announce('Still working on the last try-on.');
  if (!$('#consent').checked) { announce('Please confirm you are 18 or older and agree to your photo being processed. The checkbox is in step 1.', { assertive: true }); $('#consent').focus(); return; }
  if (!state.person) { announce('Please choose a demo model or add your photo first.', { assertive: true }); $('#btn-camera').focus(); return; }
  if (!state.garment) { announce('Please choose a piece from the catalog, or paste a product link.', { assertive: true }); $('#product-url').focus(); return; }
  const live = needsLive();
  if (live && state.health?.liveLocked && !$('#access-code').value.trim()) {
    $('#access-field').hidden = false;
    announce('This combination needs a live try-on. Enter the access code, or choose a look marked ready instantly.', { assertive: true });
    $('#access-code').focus();
    return;
  }
  state.busy = true;
  $('#btn-try').setAttribute('aria-disabled', 'true');
  const progress = $('#progress');
  const bar = el('span');
  progress.replaceChildren(el('span', { id: 'progress-text', text: live ? 'Starting your try-on. Most take under 30 seconds.' : 'Opening the saved look.' }), el('div', { class: 'bar', 'aria-hidden': 'true' }, bar));
  speak(live ? 'Starting your try-on. Most take under 30 seconds.' : 'Opening the look.');
  const body = {
    consent: true,
    idempotencyKey: uuid(),
    accessCode: $('#access-code').value.trim(),
    person: state.person.kind === 'demo' ? { demoId: state.person.id } : { photo: state.person.dataUrl },
    garment: state.garment.kind === 'catalog' ? { catalogId: state.garment.id } : { imageUrl: state.garment.imageUrl, title: state.garment.title },
  };
  try {
    let r = await fetch('/api/tryon', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    let d = await r.json();
    if (!r.ok) throw Object.assign(new Error(d.error || 'The try-on did not start.'), { code: d.code });
    if (d.status === 'pending') {
      const started = Date.now();
      let lastSpoken = Date.now();
      for (;;) {
        await new Promise((res) => setTimeout(res, 2500));
        const secs = Math.round((Date.now() - started) / 1000);
        bar.style.width = `${Math.min(95, secs * 3)}%`;
        $('#progress-text').textContent = `Working on it… ${secs} seconds.`;
        if (Date.now() - lastSpoken > 12000) { speak(secs < 40 ? 'Still working.' : 'Almost there. Thanks for waiting.'); lastSpoken = Date.now(); }
        const p = await fetch(`/api/tryon/${encodeURIComponent(d.id)}`);
        const pd = await p.json();
        if (!p.ok && p.status !== 429) throw new Error(pd.error || 'Lost track of the try-on.');
        if (pd.status === 'success') { d = { ...d, ...pd }; break; }
        if (pd.status === 'failed') throw new Error(pd.message || 'That try-on did not finish. No credit was used.');
        if (secs > 180) throw new Error('This is taking too long. Please try again in a minute.');
      }
    }
    bar.style.width = '100%';
    const look = {
      key: uuid(),
      lookId: d.lookId || null,
      title: state.garment.title,
      garment: state.garment.kind === 'catalog'
        ? { title: state.garment.title, colour: state.garment.colour, feel: state.garment.feel, fit: state.garment.fit }
        : { title: state.garment.title, details: state.garment.details },
      who: state.person.kind === 'demo' ? state.person.name : 'you',
      resultUrl: d.resultUrl,
      cached: Boolean(d.cached),
      mock: Boolean(d.mock),
      description: null,
    };
    $('#progress-text').textContent = d.cached ? 'Look ready (pre-made, no credit used).' : d.mock ? 'Mock look ready (no API key on this server).' : 'Try-on ready.';
    await showLook(look);
  } catch (e) {
    progress.replaceChildren(el('span', { text: e.message }));
    announce(e.message, { assertive: true });
    if (e.code === 'LIVE_LOCKED') { $('#access-field').hidden = false; $('#access-code').focus(); }
  } finally {
    state.busy = false;
    $('#btn-try').removeAttribute('aria-disabled');
  }
}

// ---------- result
async function showLook(look) {
  if (state.look) state.history.push(state.look);
  state.look = look;
  state.chat = [];
  $('#chat-log').replaceChildren();
  $('#comparison').hidden = true;
  $('#result-empty').hidden = true;
  $('#result-body').hidden = false;
  const img = $('#result-img');
  img.src = look.resultUrl;
  img.alt = `AI-generated try-on preview of ${look.who === 'you' ? 'you' : look.who} wearing the ${look.title}. Description below.`;
  $('.result-figure figcaption').innerHTML = look.mock
    ? '<strong>Mock placeholder, not a try-on.</strong> This server has no Clothsy key, so it shows the original photo.'
    : '<strong>AI-generated try-on.</strong> Made with Clothsy AI. The real fit, colour and drape may differ.';
  if (look.mock) img.alt = `Mock placeholder: the original photo, not a try-on of the ${look.title}.`;
  $('#result-title').textContent = `${look.title}${look.who === 'you' ? ' on you' : ` on ${look.who}`}`;
  $('#btn-compare').setAttribute('aria-disabled', state.history.length ? 'false' : 'true');
  $('#result').focus();
  if (look.mock) {
    $('#description').replaceChildren(el('p', { text: 'No description for a mock placeholder. With a Clothsy key on the server, the real try-on is described here.' }));
    announce('Mock placeholder shown. There is no Clothsy key on this server.');
    return;
  }
  $('#description').replaceChildren(el('p', { text: 'Writing your description…' }));
  await describe({ fresh: false });
}

function visionUrl(look) {
  return new URL(look.resultUrl, location.origin).toString();
}

async function describe({ fresh }) {
  const look = state.look;
  if (!look) return announce('Try something on first.');
  if (look.description && !fresh) { renderDescription(look.description); speakDescription(look); return; }
  announce(fresh ? 'Writing a fresh description.' : 'Describing your look.', { speakIt: fresh });
  try {
    const r = await fetch('/api/describe', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(look.lookId ? { lookId: look.lookId, fresh } : { imageUrl: visionUrl(look), garment: look.garment, fresh }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Could not describe this look.');
    look.description = d;
    if (d.alt) $('#result-img').alt = `${d.alt} AI-generated; the real fit may differ.`;
    renderDescription(d);
    speakDescription(look);
  } catch (e) {
    $('#description').replaceChildren(el('p', { text: e.message }));
    announce(e.message, { assertive: true });
  }
}

const SECTIONS = [
  ['colour', 'Colour'],
  ['fit', 'Fit and shape'],
  ['contrast', 'Against your skin and hair'],
  ['occasion', 'Where to wear it'],
  ['pairings', 'Pair it with'],
  ['honest_take', 'Honest take'],
];
function renderDescription(d) {
  const box = $('#description');
  box.replaceChildren(
    d.headline ? el('p', { class: 'headline', text: d.headline }) : null,
    ...SECTIONS.filter(([k]) => d[k]).map(([k, label]) => [el('h4', { text: label }), el('p', { text: d[k] })]).flat(),
    el('p', { class: 'hint', text: 'Written by an AI vision model from an AI-generated preview. Check the label for fabric and care.' }),
  );
  announce('Description ready.', { speakIt: false });
}
function descriptionSpeech(look) {
  const d = look.description || {};
  const who = look.who === 'you' ? 'you' : look.who;
  const lines = [`Here's the ${look.title} on ${who}.`, d.headline];
  for (const [k, label] of SECTIONS) if (d[k]) lines.push(`${label}: ${d[k]}`);
  lines.push('Remember, this is an AI preview. The real fit and colour may differ.');
  return lines.filter(Boolean).join(' ');
}
function speakDescription(look) { speak(descriptionSpeech(look)); }

async function compare() {
  const cur = state.look;
  const prev = [...state.history].reverse().find((h) => h.resultUrl !== cur?.resultUrl);
  if (!cur || !prev) return announce('Try on a second piece first, then I can compare the two.', { assertive: true });
  const box = $('#comparison');
  box.hidden = false;
  box.replaceChildren(el('p', { text: `Comparing with ${prev.title}…` }));
  announce(`Comparing with the ${prev.title}.`);
  try {
    const r = await fetch('/api/compare', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        current: { lookId: cur.lookId, imageUrl: visionUrl(cur), title: cur.title },
        previous: { lookId: prev.lookId, imageUrl: visionUrl(prev), title: prev.title },
      }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Could not compare.');
    box.replaceChildren(
      el('h4', { text: `Compared with ${prev.title}` }),
      el('p', { text: d.summary }),
      d.differences?.length ? el('ul', {}, ...d.differences.map((x) => el('li', { text: x }))) : null,
      d.verdict ? el('p', {}, el('strong', { text: 'Verdict: ' }), d.verdict) : null,
    );
    speak([`Compared with the ${prev.title}.`, d.summary, ...(d.differences || []), d.verdict].filter(Boolean).join(' '));
  } catch (e) { box.replaceChildren(el('p', { text: e.message })); announce(e.message, { assertive: true }); }
}

async function ask(question) {
  const look = state.look;
  if (!look) return announce('Try something on first, then ask me about it.', { assertive: true });
  const q = String(question || '').trim();
  if (!q) { $('#ask-input').focus(); return announce('Type or say your question.'); }
  const log = $('#chat-log');
  log.append(el('li', { class: 'q' }, el('span', { class: 'visually-hidden', text: 'You asked: ' }), q));
  const pending = el('li', { class: 'a', text: 'Thinking…' });
  log.append(pending);
  try {
    const r = await fetch('/api/ask', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ question: q, lookId: look.lookId, imageUrl: visionUrl(look), garment: look.garment, history: state.chat }),
    });
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || 'Could not answer that.');
    pending.replaceChildren(el('span', { class: 'visually-hidden', text: 'Second Look: ' }), d.answer);
    state.chat.push({ q, a: d.answer });
    speak(d.answer);
  } catch (e) { pending.textContent = e.message; speak(e.message); }
}

async function save() {
  const look = state.look;
  if (!look) return announce('Try something on first.', { assertive: true });
  let blob = null;
  try {
    if (/^https:\/\/api\.clothsyai\.fabricvton\.com\//.test(look.resultUrl)) {
      const r = await fetch(`/api/result-image?u=${encodeURIComponent(look.resultUrl)}`);
      if (r.ok) blob = await r.blob();
    }
    await putLook({
      id: look.key,
      title: look.title,
      who: look.who,
      savedAt: Date.now(),
      description: look.description,
      src: blob ? null : look.resultUrl,
      blob,
      alt: $('#result-img').alt,
    });
    announce(`Saved the ${look.title} to your closet.`);
    renderCloset();
  } catch { announce('Could not save this look on this device.', { assertive: true }); }
}

const objectUrls = [];
async function renderCloset() {
  let looks = [];
  try { looks = await listLooks(); } catch {}
  objectUrls.splice(0).forEach((u) => URL.revokeObjectURL(u));
  $('#closet-empty').hidden = looks.length > 0;
  $('#closet-list').replaceChildren(...looks.map((l) => {
    const src = l.blob ? (objectUrls.push(URL.createObjectURL(l.blob)), objectUrls.at(-1)) : l.src;
    const summary = spokenSummary(l);
    return el('li', {},
      el('article', { class: 'card closet-item', 'aria-labelledby': `cl-${l.id}` },
        el('img', { src, alt: l.alt || `AI-generated try-on of ${l.title}` }),
        el('h4', { id: `cl-${l.id}`, text: `${l.title}${l.who === 'you' ? '' : ` (${l.who})`}` }),
        el('p', { text: summary }),
        el('div', { class: 'row' },
          el('button', { type: 'button', class: 'btn', 'aria-describedby': `cl-${l.id}`, text: 'Hear summary', onclick: () => speak(summary, { force: true }) }),
          el('button', { type: 'button', class: 'btn ghost', 'aria-describedby': `cl-${l.id}`, text: 'Remove', onclick: async () => { await deleteLook(l.id); announce(`Removed ${l.title}.`); renderCloset(); $('#h-closet').focus?.(); } }),
        ),
      ),
    );
  }));
}

// ---------- commands
function run(cmd, arg) {
  switch (cmd) {
    case 'try': return tryOn();
    case 'describe': return describe({ fresh: false });
    case 'fresh': return describe({ fresh: true });
    case 'compare': return compare();
    case 'save': return save();
    case 'ask': return ask(arg);
    case 'stop': return stopSpeaking();
    case 'slower': return changeRate(-0.2);
    case 'faster': return changeRate(0.2);
    case 'next': return stepGarment(1);
    case 'previous': return stepGarment(-1);
    case 'camera': return camera.open();
    case 'closet': $('#h-closet').scrollIntoView(); return renderCloset().then(async () => {
      const looks = await listLooks().catch(() => []);
      speak(looks.length ? `You have ${looks.length} saved looks. ${looks.map(spokenSummary).join('. ')}` : 'Your closet is empty.', { force: true });
    });
    case 'help': return speak('You can say: try this, describe again, compare, save, next, previous, slower, faster, stop, or question, followed by what you want to know.', { force: true });
    default: return null;
  }
}

const voice = new VoiceCommands(({ cmd, arg }, text) => {
  announce(`Heard: ${text}`, { speakIt: false });
  run(cmd, arg);
}, (s, text) => {
  const b = $('#btn-listen');
  if (s === 'on') { b.setAttribute('aria-pressed', 'true'); b.textContent = 'Turn off voice commands'; announce('Voice commands on. Say help to hear what you can say.'); }
  if (s === 'off') { b.setAttribute('aria-pressed', 'false'); b.textContent = 'Turn on voice commands'; }
  if (s === 'denied') { b.setAttribute('aria-pressed', 'false'); b.textContent = 'Turn on voice commands'; announce('Microphone permission was not given, so voice commands are off.', { assertive: true }); }
  if (s === 'unknown') announce(`I heard "${text}" but did not catch a command.`, { speakIt: false });
});
function toggleListen() {
  if (!recognitionSupported()) return announce('Voice commands are not supported in this browser. Chrome, Edge and Safari support them. Keyboard shortcuts work everywhere.', { assertive: true });
  if (voice.active) { voice.stop(); announce('Voice commands off.'); } else voice.start();
}

const camera = new GuidedCamera({
  dialog: $('#camera-dialog'), video: $('#camera-video'), canvas: $('#camera-canvas'), guideEl: $('#camera-guide'),
  onPhoto: (dataUrl) => { usePhoto(dataUrl, 'taken with the guided camera'); $('#btn-try').focus(); },
});

// ---------- health / mode
async function loadHealth() {
  try {
    const r = await fetch('/api/health');
    const h = await r.json();
    state.health = h;
    state.ready = new Set(h.ready || []);
    const banner = $('#mode-banner');
    if (h.clothsy === 'mock') banner.textContent = 'Mock mode: this server has no Clothsy key, so try-ons return a placeholder. Pre-made demo looks still work.';
    else if (!state.ready.size) banner.textContent = `Live mode: try-ons run on Clothsy AI${h.liveLocked ? ' and need an access code, because this demo has only a few free credits' : ''}. Pre-made demo looks are not ready yet.`;
    else banner.textContent = `Demo mode is on: ${state.ready.size} looks with our two synthetic models are pre-made and open instantly, so they use no try-on credits. Live try-ons with your own photo or a shop link run on Clothsy AI${h.liveLocked ? ' and need an access code' : ''}.`;
    renderCatalogReadiness();
    updateSummary();
  } catch {
    $('#mode-banner').textContent = 'Could not reach the Second Look server. Check your connection.';
  }
}

// ---------- wiring
function wire() {
  ['#opt-voice', '#opt-rate', '#opt-contrast', '#opt-large', '#opt-voice-name'].forEach((s) => $(s).addEventListener('change', () => applySettings()));
  $('#opt-rate').addEventListener('input', () => applySettings());
  $('#opt-voice').addEventListener('change', () => { if (!$('#opt-voice').checked) stopSpeaking(); });
  $('#btn-listen').addEventListener('click', toggleListen);
  $('#btn-camera').addEventListener('click', () => camera.open());
  $('#btn-snap').addEventListener('click', () => camera.snap());
  $('#btn-camera-close').addEventListener('click', () => { camera.close(); stopSpeaking(); $('#btn-camera').focus(); });
  $('#camera-dialog').addEventListener('cancel', () => camera.close());
  $('#btn-file').addEventListener('click', () => $('#photo-file').click());
  $('#photo-file').addEventListener('change', async (e) => {
    const f = e.target.files?.[0];
    if (!f) return;
    try { usePhoto(await fileToJpeg(f), 'from a file'); } catch (err) { announce(err.message, { assertive: true }); }
  });
  $('#product-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = $('#product-url').value.trim();
    if (!v) { announce('Paste a product link first.', { assertive: true }); $('#product-url').focus(); return; }
    importProduct(v);
  });
  $('#btn-try').addEventListener('click', tryOn);
  $('#btn-describe').addEventListener('click', () => describe({ fresh: false }));
  $('#btn-fresh').addEventListener('click', () => describe({ fresh: true }));
  $('#btn-compare').addEventListener('click', compare);
  $('#btn-save').addEventListener('click', save);
  $('#btn-stop').addEventListener('click', stopSpeaking);
  $('#ask-form').addEventListener('submit', (e) => { e.preventDefault(); const q = $('#ask-input').value; $('#ask-input').value = ''; ask(q); });
  document.querySelectorAll('.chip').forEach((c) => c.addEventListener('click', () => ask(c.dataset.q)));
  $('#consent').addEventListener('change', () => speak($('#consent').checked ? 'Thanks. Consent given.' : 'Consent removed.'));

  document.addEventListener('keydown', (e) => {
    if (!e.altKey || e.ctrlKey || e.metaKey) return;
    const map = { KeyT: 'try', KeyD: 'describe', KeyC: 'compare', KeyS: 'save', KeyX: 'stop' };
    if (map[e.code]) { e.preventDefault(); run(map[e.code]); }
    else if (e.code === 'KeyQ') { e.preventDefault(); $('#result-body').hidden ? announce('Try something on first.') : $('#ask-input').focus(); }
    else if (e.code === 'KeyV') { e.preventDefault(); toggleListen(); }
  });

  if (ttsSupported()) {
    fillVoices();
    speechSynthesis.addEventListener?.('voiceschanged', fillVoices);
  }
  if (!recognitionSupported()) $('#listen-hint').textContent = 'Voice commands need Chrome, Edge or Safari. Keyboard shortcuts work in every browser.';
}

loadSettings();
renderPeople();
renderCatalog();
wire();
renderCloset();
loadHealth();
