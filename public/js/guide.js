// Pure framing logic for the voice-guided camera. Kept free of browser APIs so it can be unit tested.
// Inputs come from the *unmirrored* camera frame: x = 0 is the left edge of what the camera sees.
// Facing a front camera, the camera's left is the user's right, so a person on the image's left
// should move to *their* left to get to the centre.

/**
 * @param {object} m
 * @param {number} m.brightness  mean luma 0-255
 * @param {object|null} m.pose   { visible:boolean, centerX, top, bottom, height, feetVisible, headVisible } in 0..1 frame units
 * @returns {{ ok:boolean, key:string, say:string }}
 */
export function frameGuidance(m) {
  if (m.brightness < 60) return { ok: false, key: 'dark', say: 'It is quite dark. Turn on a light or face a window.' };
  if (m.brightness > 220) return { ok: false, key: 'bright', say: 'Too much light behind you. Turn so the light is in front of you.' };
  const p = m.pose;
  if (!p) return { ok: true, key: 'nopose-model', say: 'Light looks good. Stand facing the camera, then take the photo.' };
  if (!p.visible) return { ok: false, key: 'none', say: 'I cannot see you yet. Step in front of the camera.' };
  if (p.centerX < 0.38) return { ok: false, key: 'left', say: 'Move a little to your left.' };
  if (p.centerX > 0.62) return { ok: false, key: 'right', say: 'Move a little to your right.' };
  if (!p.headVisible || p.top < 0.02) return { ok: false, key: 'head', say: 'Your head is cut off. Step back a little, or tilt the camera up.' };
  if (!p.feetVisible || p.bottom > 0.99) return { ok: false, key: 'feet', say: 'Step back so I can see your feet.' };
  if (p.height < 0.5) return { ok: false, key: 'far', say: 'Come a step closer.' };
  return { ok: true, key: 'good', say: 'Perfect. Hold still.' };
}

/** Summarise MediaPipe pose landmarks (normalised 0..1) into the shape frameGuidance needs. */
export function summarisePose(landmarks) {
  if (!landmarks || !landmarks.length) return { visible: false };
  const vis = (i) => (landmarks[i]?.visibility ?? 1) > 0.5 && landmarks[i].y >= 0 && landmarks[i].y <= 1 && landmarks[i].x >= 0 && landmarks[i].x <= 1;
  const pts = landmarks.filter((l) => (l.visibility ?? 1) > 0.5);
  if (pts.length < 6) return { visible: false };
  const xs = [11, 12, 23, 24].filter(vis).map((i) => landmarks[i].x);
  const centerX = xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : pts.reduce((a, l) => a + l.x, 0) / pts.length;
  const ys = pts.map((l) => l.y);
  // Head top is above the nose; estimate with eye-to-nose distance.
  const nose = landmarks[0];
  const headTop = nose ? nose.y - Math.abs((landmarks[2]?.y ?? nose.y) - nose.y) * 4 - 0.03 : Math.min(...ys);
  const feet = [27, 28, 29, 30, 31, 32].filter(vis);
  const bottom = feet.length ? Math.max(...feet.map((i) => landmarks[i].y)) : Math.max(...ys);
  return {
    visible: true,
    centerX,
    top: headTop,
    bottom,
    height: bottom - headTop,
    headVisible: vis(0) && headTop > 0,
    feetVisible: feet.length >= 2,
  };
}
