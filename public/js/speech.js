// Voice output (Web Speech synthesis) and voice commands (Web Speech recognition).
// Everything spoken is also written on screen, so screen reader users never depend on it.

const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
const prefs = {
  enabled: true,
  rate: 1,
  voiceName: '',
};

export function setSpeechPrefs(p) { Object.assign(prefs, p); }
export function getSpeechPrefs() { return { ...prefs }; }
export const ttsSupported = () => Boolean(synth);

export function listVoices() {
  if (!synth) return [];
  return synth.getVoices().filter((v) => /^en(-|_|$)/i.test(v.lang)).sort((a, b) => a.lang.localeCompare(b.lang) || a.name.localeCompare(b.name));
}

/** Speak text in sentence-sized chunks (long utterances get cut off in some browsers). */
export function speak(text, { interrupt = true, force = false } = {}) {
  if (!synth || (!prefs.enabled && !force) || !text) return Promise.resolve();
  if (interrupt) synth.cancel();
  const chunks = String(text).match(/[^.!?]+[.!?]*\s*/g) || [String(text)];
  const voice = prefs.voiceName ? synth.getVoices().find((v) => v.name === prefs.voiceName) : null;
  return new Promise((resolve) => {
    chunks.forEach((c, i) => {
      const u = new SpeechSynthesisUtterance(c.trim());
      u.rate = prefs.rate;
      if (voice) u.voice = voice;
      if (i === chunks.length - 1) { u.onend = resolve; u.onerror = resolve; }
      synth.speak(u);
    });
  });
}
export function stopSpeaking() { synth?.cancel(); }
export const isSpeaking = () => Boolean(synth?.speaking);

// ---------- voice commands
const Recognition = typeof window !== 'undefined' ? (window.SpeechRecognition || window.webkitSpeechRecognition) : null;
export const recognitionSupported = () => Boolean(Recognition);

/** Map a transcript to a command. Exported for tests. */
export function parseCommand(raw) {
  const t = String(raw || '').toLowerCase().replace(/[.,!?]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return null;
  const q = t.match(/^(?:question|ask|hey second look|second look)\s+(.+)$/);
  if (q) return { cmd: 'ask', arg: q[1] };
  if (/\b(try (this|it)( on)?|try on)\b/.test(t)) return { cmd: 'try' };
  if (/\b(describe( it)? again|repeat|say (that|it) again|read (it )?again)\b/.test(t)) return { cmd: 'describe' };
  if (/\bfresh description|describe (it )?differently\b/.test(t)) return { cmd: 'fresh' };
  if (/\bcompare\b/.test(t)) return { cmd: 'compare' };
  if (/\b(save( it| this| look)?|add to (my )?closet)\b/.test(t)) return { cmd: 'save' };
  if (/\b(slower|slow down)\b/.test(t)) return { cmd: 'slower' };
  if (/\b(faster|speed up)\b/.test(t)) return { cmd: 'faster' };
  if (/\b(stop|quiet|be quiet|pause)\b/.test(t)) return { cmd: 'stop' };
  if (/\b(closet|my looks)\b/.test(t)) return { cmd: 'closet' };
  if (/\b(help|what can i say|commands)\b/.test(t)) return { cmd: 'help' };
  if (/\b(next|next item)\b/.test(t)) return { cmd: 'next' };
  if (/\b(previous|previous item|back)\b/.test(t)) return { cmd: 'previous' };
  if (/\b(take (the )?photo|camera)\b/.test(t)) return { cmd: 'camera' };
  // Natural questions spoken without a keyword
  if (/^(will|is|does|do|can|should|would|how|what)\b/.test(t) && t.split(' ').length >= 3) return { cmd: 'ask', arg: t };
  return null;
}

export class VoiceCommands {
  constructor(onCommand, onState) {
    this.onCommand = onCommand;
    this.onState = onState || (() => {});
    this.active = false;
    this.rec = null;
  }
  start() {
    if (!Recognition) return false;
    this.active = true;
    const rec = new Recognition();
    rec.lang = 'en-US';
    rec.continuous = true;
    rec.interimResults = false;
    rec.onresult = (e) => {
      const res = e.results[e.results.length - 1];
      if (!res.isFinal) return;
      const text = res[0].transcript;
      // Ignore our own voice being picked up while speaking (except "stop").
      const parsed = parseCommand(text);
      if (!parsed) { this.onState('unknown', text); return; }
      if (isSpeaking() && parsed.cmd !== 'stop') return;
      this.onCommand(parsed, text);
    };
    rec.onerror = (e) => {
      if (e.error === 'not-allowed' || e.error === 'service-not-allowed') { this.active = false; this.onState('denied'); }
    };
    rec.onend = () => { if (this.active) { try { rec.start(); } catch {} } else this.onState('off'); };
    try { rec.start(); } catch { return false; }
    this.rec = rec;
    this.onState('on');
    return true;
  }
  stop() {
    this.active = false;
    try { this.rec?.stop(); } catch {}
    this.onState('off');
  }
}
