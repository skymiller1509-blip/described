// Voice-guided camera capture. Uses MediaPipe Pose Landmarker (loaded on demand from a CDN)
// to check framing, plus a simple brightness check. Falls back to light-only guidance if
// the pose model cannot load, and the user can always take the photo manually.

import { frameGuidance, summarisePose } from './guide.js';
import { speak } from './speech.js';

const MP_VERSION = '0.10.14';
const MP_BUNDLE = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/vision_bundle.mjs`;
const MP_WASM = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MP_VERSION}/wasm`;
const MP_MODEL = 'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';

let landmarkerPromise;
function loadLandmarker() {
  landmarkerPromise ||= (async () => {
    const vision = await import(/* @vite-ignore */ MP_BUNDLE);
    const fileset = await vision.FilesetResolver.forVisionTasks(MP_WASM);
    return vision.PoseLandmarker.createFromOptions(fileset, {
      baseOptions: { modelAssetPath: MP_MODEL, delegate: 'GPU' },
      runningMode: 'VIDEO',
      numPoses: 2,
    });
  })().catch(() => null);
  return landmarkerPromise;
}

export class GuidedCamera {
  constructor({ dialog, video, canvas, guideEl, onPhoto }) {
    Object.assign(this, { dialog, video, canvas, guideEl, onPhoto });
    this.stream = null;
    this.timer = null;
    this.lastKey = '';
    this.lastSpokenAt = 0;
    this.goodStreak = 0;
    this.counting = false;
  }

  say(text, key, { always = false } = {}) {
    this.guideEl.textContent = text;
    const now = Date.now();
    if (always || key !== this.lastKey || now - this.lastSpokenAt > 6000) {
      // Speak even if description voice is off: the camera is useless without it for blind users.
      speak(text, { force: true });
      this.lastSpokenAt = now;
    }
    this.lastKey = key;
  }

  async open() {
    this.dialog.showModal();
    this.goodStreak = 0;
    this.counting = false;
    this.lastKey = '';
    this.say('Starting the camera.', 'start', { always: true });
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user', width: { ideal: 1280 }, height: { ideal: 1706 } }, audio: false });
    } catch {
      this.say('I could not open the camera. Check camera permission, or choose a photo file instead.', 'denied', { always: true });
      return;
    }
    this.video.srcObject = this.stream;
    await this.video.play().catch(() => {});
    this.say('Camera is on. Loading the framing helper.', 'loading', { always: true });
    this.landmarker = await loadLandmarker();
    if (!this.landmarker) this.say('Framing helper unavailable. I will check the light, and you can take the photo when ready.', 'nomodel', { always: true });
    this.timer = setInterval(() => this.tick(), 700);
  }

  brightness() {
    const w = 64, h = 85;
    this.canvas.width = w; this.canvas.height = h;
    const ctx = this.canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(this.video, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    return sum / (d.length / 4);
  }

  tick() {
    if (this.counting || !this.video.videoWidth) return;
    let pose = null;
    if (this.landmarker) {
      try {
        const r = this.landmarker.detectForVideo(this.video, performance.now());
        if ((r.landmarks?.length || 0) > 1) { this.say('I can see more than one person. Please be alone in the picture.', 'many'); this.goodStreak = 0; return; }
        pose = summarisePose(r.landmarks?.[0]);
      } catch { pose = null; }
    }
    const g = frameGuidance({ brightness: this.brightness(), pose });
    if (g.ok && this.landmarker) {
      this.goodStreak++;
      if (this.goodStreak >= 3) return this.countdown();
      this.say(g.say, g.key);
    } else {
      this.goodStreak = 0;
      this.say(g.say, g.key);
    }
  }

  async countdown() {
    this.counting = true;
    for (const n of ['3', '2', '1']) {
      this.guideEl.textContent = n;
      await speak(n, { force: true });
      await new Promise((r) => setTimeout(r, 350));
    }
    this.snap();
  }

  snap() {
    if (!this.video.videoWidth) return;
    const maxSide = 1280;
    const s = Math.min(1, maxSide / Math.max(this.video.videoWidth, this.video.videoHeight));
    this.canvas.width = Math.round(this.video.videoWidth * s);
    this.canvas.height = Math.round(this.video.videoHeight * s);
    this.canvas.getContext('2d').drawImage(this.video, 0, 0, this.canvas.width, this.canvas.height);
    const dataUrl = this.canvas.toDataURL('image/jpeg', 0.88);
    speak('Got it. Photo taken.', { force: true });
    this.close();
    this.onPhoto(dataUrl);
  }

  close() {
    clearInterval(this.timer);
    this.timer = null;
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    if (this.dialog.open) this.dialog.close();
  }
}

/** Resize a chosen file to a JPEG data URL (max 1280 px), so uploads stay small. */
export function fileToJpeg(file, maxSide = 1280) {
  return new Promise((resolve, reject) => {
    if (!/^image\/(jpeg|png)$/.test(file.type)) return reject(new Error('Please choose a JPEG or PNG photo.'));
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const s = Math.min(1, maxSide / Math.max(img.width, img.height));
      const c = document.createElement('canvas');
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      URL.revokeObjectURL(url);
      resolve(c.toDataURL('image/jpeg', 0.88));
    };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('That file could not be opened as an image.')); };
    img.src = url;
  });
}
