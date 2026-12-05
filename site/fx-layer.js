// Pixel-art bursts drawn over the page: link sparkles, star-ups and the results celebration.
// Purely decorative: the game never waits on it, and if this module fails to load nothing else changes.
// Effects come from pixelfx (MIT, fx/LICENSE). Each is loaded the first time it's used.
import { createFrame, clearFrame, createFx, composite } from './fx/core/index.js';

const calm = matchMedia('(prefers-reduced-motion: reduce)');
const PATHS = {
  burst: './fx/fx/pickups/collect-burst.js',
  confetti: './fx/fx/ui/confetti.js',
  firework: './fx/fx/explosions/firework-burst.js'
};
// Where each effect's visual centre sits above its origin, in art pixels, so callers can aim at a point.
const LIFT = { burst: 30, confetti: 0, firework: -40 };
const mods = {};
const load = name => mods[name] || (mods[name] = import(PATHS[name]).then(m => m, () => null));

const cv = document.createElement('canvas');
cv.className = 'fxlayer'; cv.setAttribute('aria-hidden', 'true');
document.body.append(cv);
const ctx = cv.getContext('2d');
let K = 3, frame = null, img = null;
function size() {
  K = innerWidth < 560 ? 2 : 3;
  const w = Math.ceil(innerWidth / K), h = Math.ceil(innerHeight / K);
  if (frame && frame.w === w && frame.h === h) return;
  cv.width = w; cv.height = h;
  cv.style.width = w * K + 'px'; cv.style.height = h * K + 'px';
  frame = createFrame(w, h); img = ctx.createImageData(w, h);
}
size();
addEventListener('resize', size);

const live = [];
let raf = 0, last = 0, seed = 1;
function loop(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now;
  clearFrame(frame);
  for (let i = live.length - 1; i >= 0; i--) {
    const f = live[i];
    f.update(dt); f.draw(frame);
    if (f.done()) live.splice(i, 1);
  }
  composite(frame, img.data, null);
  ctx.putImageData(img, 0, 0);
  raf = live.length ? requestAnimationFrame(loop) : 0;
  if (!raf) ctx.clearRect(0, 0, cv.width, cv.height);
}

// name: burst | confetti | firework. x, y: viewport pixels. opts: palette, seed and the effect's own options.
async function play(name, x, y, opts = {}) {
  if (calm.matches || document.hidden || !PATHS[name]) return;
  const mod = await load(name);
  if (!mod) return;
  if (!cv.isConnected) document.body.append(cv);
  size();
  live.push(createFx(mod, Object.assign({ seed: seed++ * 7 + 3 }, opts, { x: Math.round(x / K), y: Math.round(y / K + LIFT[name]) })));
  if (!raf) { last = performance.now(); raf = requestAnimationFrame(loop) }
}
// Aim at the middle of an element.
function at(name, el, opts) {
  if (!el) return;
  const r = el.getBoundingClientRect();
  if (!r.width) return;
  play(name, r.left + r.width / 2, r.top + r.height / 2, opts);
}
function clear() { live.length = 0 }

window.FX = { play, at, clear, preload: () => Object.keys(PATHS).forEach(load) };
// Fetch the effects in a quiet moment so the first one plays without a delay.
if (window.requestIdleCallback) requestIdleCallback(() => window.FX.preload(), { timeout: 4000 });
else setTimeout(() => window.FX.preload(), 2000);
