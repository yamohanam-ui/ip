// Gesture Reactions — meniru fitur Reactions iPhone di browser
// Deteksi tangan memakai MediaPipe Gesture Recognizer (dimuat dari CDN).
import { RECORD_FPS, setupRecorder } from "./recorder.js";

const video = document.getElementById("cam");
const canvas = document.getElementById("fx");
const ctx = canvas.getContext("2d", { desynchronized: true });
const statusEl = document.getElementById("status");
const toastEl = document.getElementById("toast");
const preview = document.getElementById("preview");

// ---------- Ukuran kanvas ----------
let W = 0, H = 0, recordingSize = null;
function resize() {
  W = window.innerWidth;
  H = window.innerHeight;
  const dpr = recordingSize
    ? Math.min(2, recordingSize.width / W, recordingSize.height / H)
    : Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(W * dpr);
  canvas.height = Math.round(H * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
}
window.addEventListener("resize", resize);
resize();

// ---------- Utilitas & easing ----------
const TAU = Math.PI * 2;
const rand = (a, b) => a + Math.random() * (b - a);
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const easeOutCubic = (t) => 1 - Math.pow(1 - t, 3);
const easeInOutSine = (t) => -(Math.cos(Math.PI * t) - 1) / 2;
const easeOutBack = (t) => {
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};
// Kurva muncul-hilang yang halus: naik selama `fin` detik, turun selama `fout` detik terakhir
const env = (t, life, fin, fout) =>
  clamp01(Math.min(easeOutCubic(clamp01(t / fin)), easeOutCubic(clamp01((life - t) / fout))));
// Skala ukuran relatif terhadap layar (720px = 1)
const U = () => Math.min(W, H) / 720;

function hexRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [n >> 16, (n >> 8) & 255, n & 255];
}
const rgba = (hex, a) => { const [r, g, b] = hexRgb(hex); return `rgba(${r},${g},${b},${a})`; };
// amt > 0 = lebih terang, amt < 0 = lebih gelap
function shade(hex, amt) {
  const t = amt < 0 ? 0 : 255, p = Math.abs(amt);
  const [r, g, b] = hexRgb(hex).map((v) => Math.round(v + (t - v) * p));
  return `rgb(${r},${g},${b})`;
}

const COLORS = ["#ff3b30", "#ff9500", "#ffcc00", "#34c759", "#5ac8fa", "#007aff", "#af52de", "#ff2d55"];
const HEART_COLORS = ["#ff2d55", "#ff375f", "#ff5c8a", "#e0002e"];
const BALLOON_COLORS = ["#ff3b30", "#ff9f0a", "#ffd60a", "#30d158", "#0a84ff", "#bf5af2", "#ff375f", "#64d2ff"];
const FW_COLORS = ["#ff453a", "#ffd60a", "#30d158", "#64d2ff", "#bf5af2", "#ff9f0a", "#ff375f"];
const LASER_COLORS = ["#ff2d55", "#00e5ff", "#7cff4f", "#ffd60a", "#bf5af2", "#ff9f0a"];

const LABELS = {
  hearts: "🫶 Hati",
  thumbsup: "👍 Jempol",
  fireworks: "🎆 Kembang api",
  thumbsdown: "👎 Jempol bawah",
  rain: "🌧️ Hujan",
  balloons: "🎈 Balon",
  confetti: "🎉 Confetti",
  lasers: "🤘 Laser",
  cat: "🐱 Kucing",
};

let toastTimer;
function toast(text) {
  toastEl.textContent = text;
  toastEl.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove("show"), 1500);
}

// ---------- Sprite (digambar sekali, dipakai berulang) ----------
const cache = new Map();
function cached(key, size, draw) {
  let s = cache.get(key);
  if (!s) {
    s = document.createElement("canvas");
    s.width = s.height = size;
    draw(s.getContext("2d"), size);
    cache.set(key, s);
  }
  return s;
}
function blit(c, img, x, y, w, h = w, alpha = 1, rot = 0) {
  if (alpha <= 0.003 || w <= 0) return;
  c.globalAlpha = Math.min(1, alpha);
  if (rot) {
    c.save();
    c.translate(x, y);
    c.rotate(rot);
    c.drawImage(img, -w / 2, -h / 2, w, h);
    c.restore();
  } else {
    c.drawImage(img, x - w / 2, y - h / 2, w, h);
  }
  c.globalAlpha = 1;
}

function emojiSprite(char) {
  return cached(`emoji|${char}`, 200, (c, S) => {
    c.font = `128px "Apple Color Emoji","Segoe UI Emoji","Noto Color Emoji",sans-serif`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    c.shadowColor = "rgba(0,0,0,0.35)";
    c.shadowBlur = 18;
    c.shadowOffsetY = 8;
    c.fillText(char, S / 2, S / 2);
  });
}

// Titik cahaya: pusat putih, pinggir berwarna lalu transparan
function glowSprite(color) {
  return cached(`glow|${color}`, 128, (c, S) => {
    const g = c.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, "rgba(255,255,255,1)");
    g.addColorStop(0.15, rgba(color, 0.9));
    g.addColorStop(0.45, rgba(color, 0.25));
    g.addColorStop(1, rgba(color, 0));
    c.fillStyle = g;
    c.fillRect(0, 0, S, S);
  });
}
// Kabut cahaya lembut tanpa pusat putih
function softSprite(color) {
  return cached(`soft|${color}`, 128, (c, S) => {
    const g = c.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
    g.addColorStop(0, rgba(color, 0.6));
    g.addColorStop(1, rgba(color, 0));
    c.fillStyle = g;
    c.fillRect(0, 0, S, S);
  });
}

function heartPath(c, x, y, s) {
  const t = s / 2;
  c.beginPath();
  c.moveTo(x, y + t * 0.95);
  c.bezierCurveTo(x - t * 1.25, y + t * 0.05, x - t * 1.05, y - t * 1.05, x, y - t * 0.45);
  c.bezierCurveTo(x + t * 1.05, y - t * 1.05, x + t * 1.25, y + t * 0.05, x, y + t * 0.95);
  c.closePath();
}
// Hati 3D mengilap
function heartSprite(color, blur = 0) {
  return cached(`heart|${color}|${blur}`, 200, (c, S) => {
    if (blur) c.filter = `blur(${blur}px)`;
    const x = S / 2, y = S / 2 + 4, s = S * 0.66;
    c.shadowColor = rgba(color, 0.8);
    c.shadowBlur = 22;
    heartPath(c, x, y, s);
    const g = c.createRadialGradient(x - s * 0.22, y - s * 0.28, s * 0.04, x, y, s * 0.8);
    g.addColorStop(0, shade(color, 0.55));
    g.addColorStop(0.45, color);
    g.addColorStop(1, shade(color, -0.5));
    c.fillStyle = g;
    c.fill();
    c.shadowBlur = 0;
    c.save();
    heartPath(c, x, y, s);
    c.clip();
    // kilau atas-kiri
    const h = c.createRadialGradient(x - s * 0.24, y - s * 0.24, 0, x - s * 0.24, y - s * 0.24, s * 0.3);
    h.addColorStop(0, "rgba(255,255,255,0.9)");
    h.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = h;
    c.fillRect(0, 0, S, S);
    // pantulan bawah-kanan
    const r = c.createRadialGradient(x + s * 0.25, y + s * 0.2, 0, x + s * 0.25, y + s * 0.2, s * 0.32);
    r.addColorStop(0, "rgba(255,255,255,0.28)");
    r.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = r;
    c.fillRect(0, 0, S, S);
    c.restore();
  });
}

// Balon mengilap; simpul berada di +0.34 ukuran dari tengah
function balloonSprite(color, blur = 0) {
  return cached(`balloon|${color}|${blur}`, 200, (c) => {
    if (blur) c.filter = `blur(${blur}px)`;
    const cx = 100, cy = 88, rx = 58, ry = 70;
    c.fillStyle = shade(color, -0.25);
    c.beginPath();
    c.moveTo(cx - 8, cy + ry + 10);
    c.lineTo(cx + 8, cy + ry + 10);
    c.lineTo(cx, cy + ry - 4);
    c.closePath();
    c.fill();
    c.beginPath();
    c.ellipse(cx, cy, rx, ry, 0, 0, TAU);
    const g = c.createRadialGradient(cx - 22, cy - 28, 6, cx, cy, ry * 1.15);
    g.addColorStop(0, shade(color, 0.55));
    g.addColorStop(0.4, color);
    g.addColorStop(1, shade(color, -0.5));
    c.fillStyle = g;
    c.fill();
    c.save();
    c.translate(cx - 24, cy - 30);
    c.rotate(-0.6);
    c.scale(0.6, 1);
    const h = c.createRadialGradient(0, 0, 0, 0, 0, 24);
    h.addColorStop(0, "rgba(255,255,255,0.9)");
    h.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = h;
    c.beginPath();
    c.arc(0, 0, 24, 0, TAU);
    c.fill();
    c.restore();
    const r = c.createRadialGradient(cx + 22, cy + 38, 0, cx + 22, cy + 38, 26);
    r.addColorStop(0, "rgba(255,255,255,0.22)");
    r.addColorStop(1, "rgba(255,255,255,0)");
    c.fillStyle = r;
    c.beginPath();
    c.ellipse(cx, cy, rx, ry, 0, 0, TAU);
    c.fill();
  });
}

function cloudSprite() {
  return cached("cloud", 256, (c) => {
    const puffs = [[128, 150, 95], [70, 160, 62], [186, 160, 66], [104, 112, 62], [156, 108, 58]];
    for (const [x, y, r] of puffs) {
      const g = c.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, "rgba(72,80,98,0.95)");
      g.addColorStop(0.6, "rgba(60,68,86,0.55)");
      g.addColorStop(1, "rgba(60,68,86,0)");
      c.fillStyle = g;
      c.fillRect(0, 0, 256, 256);
    }
  });
}

// Bintang kilau 4 sudut
function drawStar(c, x, y, r, color, a) {
  if (a <= 0.01) return;
  c.globalCompositeOperation = "lighter";
  blit(c, glowSprite(color), x, y, r * 3.2, r * 3.2, a * 0.8);
  c.globalAlpha = a;
  c.fillStyle = "#fff";
  c.beginPath();
  c.moveTo(x, y - r);
  c.quadraticCurveTo(x, y, x + r, y);
  c.quadraticCurveTo(x, y, x, y + r);
  c.quadraticCurveTo(x, y, x - r, y);
  c.quadraticCurveTo(x, y, x, y - r);
  c.fill();
  c.globalAlpha = 1;
  c.globalCompositeOperation = "source-over";
}

// ---------- Mesin efek ----------
// Setiap efek: update(dt) -> true jika masih hidup, draw(ctx), dan z (urutan lapisan, kecil = belakang)
const MAX_EFFECTS = 1800;
const effects = [];
let needSort = false;
function add(e) {
  if (effects.length >= MAX_EFFECTS) return;
  if (e.z === undefined) e.z = 1;
  effects.push(e);
  needSort = true;
}

// Memunculkan `count` item secara bertahap selama `duration` detik
function spawnOver(duration, count, fn) {
  const times = Array.from({ length: count }, (_, i) => (i / count) * duration + rand(0, duration / count))
    .sort((a, b) => a - b);
  add({
    t: 0, i: 0,
    update(dt) {
      this.t += dt;
      while (this.i < times.length && times[this.i] <= this.t) fn(this.i++);
      return this.i < times.length;
    },
    draw() {},
  });
}

// ---------- Efek pendukung ----------
// Cahaya berwarna di pinggir layar
function edgeGlow(color, strength, life) {
  add({
    z: 0.02, t: 0,
    update(dt) { this.t += dt; return this.t < life; },
    draw(c) {
      const a = env(this.t, life, 0.5, 0.9) * strength;
      const R = Math.hypot(W, H) / 2;
      const g = c.createRadialGradient(W / 2, H / 2, R * 0.45, W / 2, H / 2, R);
      g.addColorStop(0, rgba(color, 0));
      g.addColorStop(1, rgba(color, a));
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
    },
  });
}

function dim(alpha, life, color = "#000000") {
  add({
    z: 0.01, t: 0,
    update(dt) { this.t += dt; return this.t < life; },
    draw(c) {
      c.fillStyle = rgba(color, alpha * env(this.t, life, 0.4, 0.8));
      c.fillRect(0, 0, W, H);
    },
  });
}

function sparkle(x, y, vx, vy, color, r, life, z = 1.5) {
  const ph = rand(0, TAU);
  add({
    z, x, y, vx, vy, t: 0,
    update(dt) {
      this.t += dt;
      const d = Math.pow(0.08, dt);
      this.vx *= d;
      this.vy = this.vy * d + 30 * dt;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      return this.t < life;
    },
    draw(c) {
      const a = env(this.t, life, 0.05, life * 0.6) * (0.65 + 0.35 * Math.sin(this.t * 25 + ph));
      drawStar(c, this.x, this.y, r * (0.7 + 0.3 * Math.sin(this.t * 9 + ph)), color, a);
    },
  });
}

function ring(color, delay, width) {
  add({
    z: 1.8, t: -delay, life: 0.9,
    update(dt) { this.t += dt; return this.t < this.life; },
    draw(c) {
      if (this.t < 0) return;
      const p = easeOutCubic(this.t / this.life);
      c.globalCompositeOperation = "lighter";
      c.globalAlpha = (1 - p) * 0.8;
      c.strokeStyle = color;
      c.lineWidth = lerp(width, 1, p) * U();
      c.beginPath();
      c.arc(W / 2, H / 2, Math.min(W, H) * lerp(0.08, 0.55, p), 0, TAU);
      c.stroke();
      c.globalAlpha = 1;
      c.globalCompositeOperation = "source-over";
    },
  });
}

function rays(color) {
  add({
    z: 0.9, t: 0, life: 2,
    update(dt) { this.t += dt; return this.t < this.life; },
    draw(c) {
      const a = env(this.t, this.life, 0.3, 0.7);
      const R = Math.min(W, H) * 0.5 * easeOutCubic(clamp01(this.t / 0.6));
      if (a <= 0 || R <= 1) return;
      c.save();
      c.translate(W / 2, H / 2);
      c.rotate(this.t * 0.35);
      c.globalCompositeOperation = "lighter";
      const g = c.createRadialGradient(0, 0, R * 0.08, 0, 0, R);
      g.addColorStop(0, rgba(color, 0.4 * a));
      g.addColorStop(1, rgba(color, 0));
      c.fillStyle = g;
      c.beginPath();
      for (let i = 0; i < 14; i++) {
        const a0 = (i / 14) * TAU, w = Math.PI / 30;
        c.moveTo(0, 0);
        c.arc(0, 0, R, a0 - w, a0 + w);
        c.closePath();
      }
      c.fill();
      c.restore();
      c.globalCompositeOperation = "lighter";
      blit(c, softSprite(color), W / 2, H / 2, R * 1.4, R * 1.4, a * 0.7);
      c.globalCompositeOperation = "source-over";
    },
  });
}

// Emoji kecil yang melayang naik (dir = -1) atau turun (dir = 1)
function floatEmoji(char, size, life, dir = -1) {
  const img = emojiSprite(char), u = U();
  add({
    z: 1.2,
    x: rand(W * 0.05, W * 0.95), y: dir < 0 ? H + size : -size,
    vy: dir * rand(H * 0.3, H * 0.5), sway: rand(0, TAU), swayAmp: rand(10, 26) * u, rot0: rand(-0.25, 0.25), t: 0,
    update(dt) {
      this.t += dt;
      this.sway += dt * 2.2;
      this.y += this.vy * (1 - 0.4 * (this.t / life)) * dt;
      return this.t < life;
    },
    draw(c) {
      const s = size * u * (0.45 + 0.55 * easeOutBack(clamp01(this.t / 0.4))) * 1.55;
      blit(c, img, this.x + Math.sin(this.sway) * this.swayAmp, this.y, s, s,
        env(this.t, life, 0.25, 0.9), this.rot0 + Math.sin(this.sway) * 0.12);
    },
  });
}

// ---------- 👍 / 👎 ----------
function emojiPop(char, positive) {
  const color = positive ? "#ffd60a" : "#8e9bb5";
  const img = emojiSprite(char);
  if (positive) {
    rays(color);
    edgeGlow("#ffb800", 0.25, 2);
  } else {
    dim(0.3, 2.2, "#101830");
  }
  ring(color, 0, 16);
  ring("#ffffff", 0.12, 8);

  add({
    z: 2, t: 0, life: 2.1,
    update(dt) { this.t += dt; return this.t < this.life; },
    draw(c) {
      const t = this.t;
      const base = Math.min(W, H) * 0.42;
      const scale = t < 0.5 ? easeOutBack(t / 0.5) : 1 + 0.03 * Math.sin((t - 0.5) * 5);
      const tilt = Math.sin(t * 9) * 0.22 * Math.exp(-t * 3) * (positive ? 1 : -1);
      const y = H * 0.5 + (positive ? -1 : 1) * easeInOutSine(clamp01((t - 1.2) / 0.9)) * H * 0.12;
      blit(c, img, W / 2, y, base * scale, base * scale, env(t, this.life, 0.1, 0.55), tilt);
    },
  });

  if (positive) {
    const u = U();
    for (let i = 0; i < 22; i++) {
      const a = rand(0, TAU), s = rand(300, 750) * u;
      sparkle(W / 2, H / 2, Math.cos(a) * s, Math.sin(a) * s, pick(["#ffd60a", "#ffffff", "#ff9f0a"]), rand(6, 13) * u, rand(0.8, 1.5));
    }
    spawnOver(0.8, 10, () => floatEmoji(char, rand(28, 50), rand(2.2, 3), -1));
  } else {
    spawnOver(1, 10, () => floatEmoji(char, rand(26, 44), rand(2.2, 3), 1));
  }
}

// ---------- 🫶 Hati ----------
function heartParticle() {
  const z = rand(0.35, 1), color = pick(HEART_COLORS), img = heartSprite(color, z < 0.55 ? 4 : 0);
  const u = U(), size = lerp(45, 130, z) * u, life = rand(2.8, 3.8), ph = rand(0, TAU);
  add({
    z, x: rand(W * 0.03, W * 0.97), y: H + size, vy: -lerp(0.25, 0.55, z) * H,
    sway: rand(0, TAU), swayAmp: rand(10, 30) * u, rot0: rand(-0.3, 0.3), t: 0,
    update(dt) {
      this.t += dt;
      this.sway += dt * 2;
      this.y += this.vy * (1 - 0.35 * (this.t / life)) * dt;
      return this.t < life;
    },
    draw(c) {
      const beat = 1 + 0.05 * Math.max(0, Math.sin(this.t * 7 + ph));
      const s = size * (0.3 + 0.7 * easeOutBack(clamp01(this.t / 0.5))) * beat;
      blit(c, img, this.x + Math.sin(this.sway) * this.swayAmp, this.y, s, s,
        env(this.t, life, 0.25, 0.9) * lerp(0.6, 1, z), this.rot0 + Math.sin(this.sway) * 0.15);
    },
  });
}
function bokeh(color) {
  const u = U(), size = rand(14, 40) * u, life = rand(2.5, 3.5), ph = rand(0, TAU);
  add({
    z: 0.2, x: rand(0, W), y: rand(H * 0.3, H), vy: -rand(30, 80) * u, t: 0,
    update(dt) { this.t += dt; this.y += this.vy * dt; return this.t < life; },
    draw(c) {
      c.globalCompositeOperation = "lighter";
      blit(c, glowSprite(color), this.x, this.y, size, size, env(this.t, life, 0.5, 1) * (0.4 + 0.25 * Math.sin(this.t * 4 + ph)));
      c.globalCompositeOperation = "source-over";
    },
  });
}
function hearts() {
  edgeGlow("#ff2d55", 0.35, 3.6);
  spawnOver(1.2, 48, heartParticle);
  spawnOver(1.4, 26, () => bokeh(pick(["#ff5c8a", "#ffb3c8"])));
}

// ---------- 🎈 Balon ----------
function balloon() {
  const z = rand(0.4, 1), color = pick(BALLOON_COLORS), img = balloonSprite(color, z < 0.6 ? 3 : 0);
  const u = U(), D = lerp(80, 190, z) * u, life = 8;
  add({
    z, x: rand(D / 2, W - D / 2), y: H + D, vy: -lerp(110, 240, z) * u,
    vx: rand(-15, 15) * u, sway: rand(0, TAU), t: 0,
    update(dt) {
      this.t += dt;
      this.sway += dt * 1.4;
      this.y += this.vy * dt;
      this.x += this.vx * dt;
      return this.y > -D * 2 && this.t < life;
    },
    draw(c) {
      c.save();
      c.translate(this.x + Math.sin(this.sway) * 22 * u, this.y);
      c.rotate(Math.cos(this.sway) * 0.1);
      const a = env(this.t, life, 0.3, 0.6) * lerp(0.65, 1, z);
      // tali bergelombang
      const k = D * 0.34, L = D * 1.1, w = Math.sin(this.sway * 1.7) * 10 * u;
      c.globalAlpha = a * 0.6;
      c.strokeStyle = "#ffffff";
      c.lineWidth = 1.3 * z;
      c.beginPath();
      c.moveTo(0, k);
      c.bezierCurveTo(w, k + L * 0.33, -w, k + L * 0.66, w * 0.5, k + L);
      c.stroke();
      c.globalAlpha = 1;
      blit(c, img, 0, 0, D, D, a);
      c.restore();
    },
  });
}
function balloons() {
  spawnOver(1.4, 22, balloon);
}

// ---------- 🎉 Confetti ----------
function confettiPiece(x0, y0, vx, vy) {
  const u = U(), color = pick(COLORS), shape = pick(["rect", "rect", "circle", "ribbon"]);
  const w = rand(7, 12) * u, h = rand(12, 20) * u, life = rand(4.5, 6), ph = rand(0, TAU);
  add({
    z: rand(0.8, 1.2), x: x0, y: y0, vx, vy,
    rot: rand(0, TAU), vr: rand(-6, 6), flip: rand(0, TAU), vflip: rand(5, 10), t: 0,
    update(dt) {
      this.t += dt;
      const drag = Math.pow(0.3, dt);
      this.vx *= drag;
      this.vy = this.vy * (this.vy < 0 ? drag : 1) + 1100 * u * dt;
      if (this.vy > 0) this.vy = Math.min(this.vy, 170 * u); // melayang turun pelan
      const flutter = this.vy > 0 ? Math.sin(this.t * 3 + ph) * 55 * u : 0;
      this.x += (this.vx + flutter) * dt;
      this.y += this.vy * dt;
      this.rot += this.vr * dt;
      this.flip += this.vflip * dt;
      return this.y < H + 50 && this.t < life;
    },
    draw(c) {
      c.save();
      c.globalAlpha = env(this.t, life, 0.05, 0.7);
      c.translate(this.x, this.y);
      c.rotate(this.rot);
      const f = Math.cos(this.flip);
      c.scale(1, f);
      c.beginPath();
      if (shape === "rect") c.rect(-w / 2, -h / 2, w, h);
      else if (shape === "circle") c.arc(0, 0, w * 0.6, 0, TAU);
      else { c.moveTo(0, -h); c.bezierCurveTo(w * 1.2, -h * 0.3, -w * 1.2, h * 0.3, 0, h); }
      const paint = (style) => {
        if (shape === "ribbon") { c.strokeStyle = style; c.lineWidth = w * 0.45; c.stroke(); }
        else { c.fillStyle = style; c.fill(); }
      };
      paint(color);
      const dark = (1 - Math.abs(f)) * 0.5; // bayangan saat kertas miring
      if (dark > 0.02) paint(`rgba(0,0,0,${dark})`);
      if (Math.abs(f) > 0.9) paint("rgba(255,255,255,0.35)"); // kilap saat menghadap kamera
      c.restore();
    },
  });
}
function confetti() {
  const u = U();
  // dua "meriam" dari pojok bawah
  for (const [x, dir] of [[0, 1], [W, -1]]) {
    spawnOver(0.35, 120, () => {
      const a = dir > 0 ? rand(-1.35, -0.9) : rand(-Math.PI + 0.9, -Math.PI + 1.35);
      const s = rand(900, 1600) * u;
      confettiPiece(x, H + 10, Math.cos(a) * s, Math.sin(a) * s);
    });
  }
  // sebagian turun dari atas
  spawnOver(1.2, 70, () => confettiPiece(rand(0, W), rand(-60, -10), rand(-40, 40) * u, rand(60, 160) * u));
  spawnOver(1.6, 30, () =>
    sparkle(rand(0, W), rand(0, H * 0.6), 0, 40 * u, pick(["#ffffff", "#ffd60a"]), rand(4, 9) * u, rand(0.6, 1.2), 1.3)
  );
}

// ---------- 🎆 Kembang api ----------
function ember(x, y, color) {
  const life = rand(0.35, 0.7), u = U();
  add({
    z: 0.9, x: x + rand(-3, 3), y, vy: rand(20, 70) * u, t: 0,
    update(dt) { this.t += dt; this.y += this.vy * dt; return this.t < life; },
    draw(c) {
      c.globalCompositeOperation = "lighter";
      blit(c, glowSprite(color), this.x, this.y, 10 * u, 10 * u, (1 - this.t / life) * 0.8);
      c.globalCompositeOperation = "source-over";
    },
  });
}

function explode(type, x, y, c1, c2) {
  const u = U(), willow = type === "willow";
  const N = willow ? 100 : 140, life = willow ? 2.6 : 1.9;
  const dragBase = willow ? 0.35 : 0.12, grav = (willow ? 90 : 150) * u;
  const ps = [];
  for (let i = 0; i < N; i++) {
    let a, s;
    if (type === "ring") { a = (i / N) * TAU; s = 300 * u * rand(0.95, 1.05); }
    else { a = rand(0, TAU); s = Math.cbrt(Math.random()) * (willow ? 300 : 380) * u; }
    const color = type === "twotone" ? (i % 2 ? c1 : c2) : willow ? "#ffc861" : c1;
    ps.push({ x, y, vx: Math.cos(a) * s, vy: Math.sin(a) * s, color, tw: rand(0, TAU) });
  }
  const colors = [...new Set(ps.map((p) => p.color))];

  // kilatan cahaya yang menerangi layar
  add({
    z: 0.05, t: 0, life: 0.6,
    update(dt) { this.t += dt; return this.t < this.life; },
    draw(c) {
      const p = this.t / this.life, R = Math.min(W, H) * 0.7;
      const g = c.createRadialGradient(x, y, 0, x, y, R);
      g.addColorStop(0, rgba(willow ? "#ffc861" : c1, 0.35 * (1 - p)));
      g.addColorStop(1, rgba(willow ? "#ffc861" : c1, 0));
      c.globalCompositeOperation = "lighter";
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
      c.globalCompositeOperation = "source-over";
    },
  });

  let crackled = false;
  add({
    z: 1, t: 0,
    update(dt) {
      this.t += dt;
      const drag = Math.pow(dragBase, dt);
      for (const p of ps) {
        p.vx *= drag;
        p.vy = p.vy * drag + grav * dt;
        p.x += p.vx * dt;
        p.y += p.vy * dt;
      }
      // letupan kecil (crackle) di tengah umur ledakan
      if (!crackled && !willow && this.t > life * 0.5) {
        crackled = true;
        for (let i = 0; i < 24; i++) {
          const p = pick(ps);
          sparkle(p.x, p.y, rand(-40, 40) * u, rand(-40, 40) * u, "#ffffff", rand(3, 6) * u, rand(0.3, 0.6), 1.1);
        }
      }
      return this.t < life;
    },
    draw(c) {
      const a = env(this.t, life, 0.02, life * 0.6);
      const tail = willow ? 0.16 : 0.06;
      const twinkle = this.t > life * 0.55;
      c.globalCompositeOperation = "lighter";
      c.lineCap = "round";
      for (const col of colors) {
        const path = new Path2D();
        for (const p of ps) {
          if (p.color !== col) continue;
          path.moveTo(p.x - p.vx * tail, p.y - p.vy * tail - (willow ? grav * tail * 0.5 : 0));
          path.lineTo(p.x, p.y);
        }
        c.strokeStyle = col;
        c.globalAlpha = a * 0.25; c.lineWidth = 6 * u; c.stroke(path);
        c.globalAlpha = a; c.lineWidth = 2 * u; c.stroke(path);
        c.strokeStyle = "#ffffff";
        c.globalAlpha = a * 0.7; c.lineWidth = 0.8 * u; c.stroke(path);
      }
      c.globalAlpha = 1;
      const hs = (willow ? 8 : 11) * u;
      for (const p of ps) {
        const tw = twinkle ? 0.4 + 0.6 * Math.abs(Math.sin(this.t * 22 + p.tw)) : 1;
        blit(c, glowSprite(p.color), p.x, p.y, hs, hs, a * tw);
      }
      c.globalCompositeOperation = "source-over";
    },
  });
}

function rocket() {
  const u = U();
  const tx = rand(W * 0.15, W * 0.85), ty = rand(H * 0.12, H * 0.42);
  const x0 = tx + rand(-60, 60) * u, dur = rand(0.65, 0.95);
  const type = pick(["peony", "peony", "ring", "willow", "twotone"]);
  const c1 = pick(FW_COLORS);
  let c2 = pick(FW_COLORS);
  if (c2 === c1) c2 = "#ffffff";
  add({
    z: 1, t: 0, emb: 0,
    pos(t) { const p = easeOutCubic(Math.min(1, t / dur)); return [lerp(x0, tx, p), lerp(H, ty, p)]; },
    update(dt) {
      this.t += dt;
      this.emb += dt;
      while (this.emb > 0.018) { this.emb -= 0.018; const [x, y] = this.pos(this.t); ember(x, y, "#ffcf7a"); }
      if (this.t >= dur) { explode(type, tx, ty, c1, c2); return false; }
      return true;
    },
    draw(c) {
      const [x, y] = this.pos(this.t), [qx, qy] = this.pos(Math.max(0, this.t - 0.1));
      c.globalCompositeOperation = "lighter";
      c.lineCap = "round";
      c.strokeStyle = "#ffdd99";
      c.lineWidth = 3 * u;
      c.beginPath();
      c.moveTo(qx, qy);
      c.lineTo(x, y);
      c.stroke();
      blit(c, glowSprite("#ffcf7a"), x, y, 26 * u, 26 * u, 1);
      c.globalCompositeOperation = "source-over";
    },
  });
}
function fireworks() {
  dim(0.35, 3.6);
  spawnOver(2.2, 8, rocket);
}

// ---------- 🌧️ Hujan ----------
function rain() {
  const u = U(), life = 4.4;
  const mk = (near) => ({
    near, x: rand(0, W + 150), y: rand(-H, 0),
    s: (near ? rand(1000, 1400) : rand(550, 800)) * u,
    l: (near ? rand(22, 36) : rand(10, 16)) * u,
    floor: H - rand(0, 40) * u,
  });
  const drops = [...Array.from({ length: 180 }, () => mk(false)), ...Array.from({ length: 140 }, () => mk(true))];
  const splashes = [];
  const clouds = Array.from({ length: 9 }, (_, i) => ({
    x: (i / 8) * W + rand(-40, 40) * u, y: rand(-50, 30) * u, s: rand(300, 460) * u, v: rand(5, 15) * u,
  }));

  add({
    z: 0.1, t: 0,
    update(dt) {
      this.t += dt;
      for (const d of drops) {
        d.y += d.s * dt;
        d.x -= d.s * 0.15 * dt;
        const limit = d.near ? d.floor : H + 20;
        if (d.y > limit) {
          if (d.near && splashes.length < 160) splashes.push({ x: d.x, y: d.floor, t: 0 });
          if (this.t < life - 1) { d.y = rand(-80, -10); d.x = rand(0, W + 150); }
          else d.y = H * 10; // berhenti di akhir
        }
      }
      for (let i = splashes.length - 1; i >= 0; i--) {
        splashes[i].t += dt;
        if (splashes[i].t > 0.35) splashes.splice(i, 1);
      }
      for (const cl of clouds) cl.x += cl.v * dt;
      return this.t < life;
    },
    draw(c) {
      const fade = env(this.t, life, 0.7, 0.9);
      // langit mendung
      const g = c.createLinearGradient(0, 0, 0, H);
      g.addColorStop(0, `rgba(18,24,40,${0.8 * fade})`);
      g.addColorStop(1, `rgba(18,24,40,${0.35 * fade})`);
      c.fillStyle = g;
      c.fillRect(0, 0, W, H);
      // kilat
      const fl = Math.max(0, Math.exp(-(this.t - 1.4) * 14) * (this.t > 1.4 ? 0.45 : 0))
        + Math.max(0, Math.exp(-(this.t - 1.58) * 16) * (this.t > 1.58 ? 0.3 : 0));
      if (fl > 0.01) { c.fillStyle = `rgba(220,230,255,${fl * fade})`; c.fillRect(0, 0, W, H); }
      // awan
      const cy = lerp(-160 * u, 0, easeOutCubic(clamp01(this.t / 0.9)));
      for (const cl of clouds) blit(c, cloudSprite(), cl.x, cl.y + cy, cl.s, cl.s * 0.75, fade * 0.95);
      // tetesan: lapisan jauh lalu dekat
      c.lineCap = "round";
      for (const near of [false, true]) {
        c.strokeStyle = near ? `rgba(190,215,255,${0.75 * fade})` : `rgba(160,185,230,${0.35 * fade})`;
        c.lineWidth = (near ? 1.7 : 1) * u;
        c.beginPath();
        for (const d of drops) {
          if (d.near !== near) continue;
          c.moveTo(d.x, d.y);
          c.lineTo(d.x - d.l * 0.15, d.y + d.l);
        }
        c.stroke();
      }
      // cipratan
      c.strokeStyle = `rgba(200,220,255,${0.6 * fade})`;
      c.lineWidth = 1.2 * u;
      for (const s of splashes) {
        const p = s.t / 0.35;
        c.globalAlpha = 1 - p;
        c.beginPath();
        c.ellipse(s.x, s.y, 14 * u * p + 1, 4 * u * p + 0.5, 0, Math.PI, TAU);
        c.stroke();
      }
      c.globalAlpha = 1;
    },
  });
}

// ---------- 🤘 Laser ----------
function lasers() {
  const u = U(), life = 3.9;
  const origins = [[0, H], [W, H], [0, 0], [W, 0]];
  const beams = Array.from({ length: 10 }, (_, i) => {
    const [ox, oy] = origins[i % 4];
    return {
      ox, oy, color: LASER_COLORS[i % LASER_COLORS.length],
      base: Math.atan2(H / 2 - oy, W / 2 - ox) + rand(-0.35, 0.35),
      phase: rand(0, TAU), speed: rand(1.1, 2.3), amp: rand(0.35, 0.6),
    };
  });
  const dust = Array.from({ length: 70 }, () => ({ x: rand(0, W), y: rand(0, H), vx: rand(-12, 12) * u, vy: rand(-12, 12) * u }));
  const len = Math.hypot(W, H);

  add({
    z: 0.5, t: 0,
    update(dt) {
      this.t += dt;
      for (const d of dust) { d.x += d.vx * dt; d.y += d.vy * dt; }
      return this.t < life;
    },
    draw(c) {
      const fade = env(this.t, life, 0.4, 0.7) * (0.92 + 0.08 * Math.sin(this.t * 40));
      c.fillStyle = `rgba(0,0,0,${0.5 * fade})`;
      c.fillRect(0, 0, W, H);
      c.globalCompositeOperation = "lighter";
      // kabut warna di sumber laser
      origins.forEach(([ox, oy], i) => blit(c, softSprite(LASER_COLORS[i]), ox, oy, 560 * u, 560 * u, 0.45 * fade));

      c.lineCap = "round";
      const segs = [];
      for (const b of beams) {
        const ang = b.base + Math.sin(this.t * b.speed + b.phase) * b.amp;
        const dx = Math.cos(ang), dy = Math.sin(ang);
        const ex = b.ox + dx * len, ey = b.oy + dy * len;
        segs.push([b.ox, b.oy, dx, dy]);
        const g = c.createLinearGradient(b.ox, b.oy, ex, ey);
        g.addColorStop(0, rgba(b.color, 1));
        g.addColorStop(0.6, rgba(b.color, 0.6));
        g.addColorStop(1, rgba(b.color, 0));
        c.strokeStyle = g;
        for (const [w, a] of [[26, 0.1], [12, 0.25], [5, 0.85]]) {
          c.globalAlpha = a * fade;
          c.lineWidth = w * u;
          c.beginPath(); c.moveTo(b.ox, b.oy); c.lineTo(ex, ey); c.stroke();
        }
        const gw = c.createLinearGradient(b.ox, b.oy, ex, ey);
        gw.addColorStop(0, "rgba(255,255,255,1)");
        gw.addColorStop(0.7, "rgba(255,255,255,0)");
        c.strokeStyle = gw;
        c.globalAlpha = fade;
        c.lineWidth = 1.6 * u;
        c.beginPath(); c.moveTo(b.ox, b.oy); c.lineTo(ex, ey); c.stroke();
      }
      c.globalAlpha = 1;
      // debu yang berkilau saat terkena sinar
      const reach = 22 * u;
      for (const d of dust) {
        let lit = 0;
        for (const [ox, oy, dx, dy] of segs) {
          const px = d.x - ox, py = d.y - oy;
          const along = px * dx + py * dy;
          if (along < 0) continue;
          const dd = Math.abs(px * dy - py * dx);
          if (dd < reach) lit = Math.max(lit, 1 - dd / reach);
        }
        blit(c, glowSprite("#ffffff"), d.x, d.y, (5 + lit * 9) * u, (5 + lit * 9) * u, (0.12 + lit * 0.85) * fade);
      }
      // suar di sumber laser
      origins.forEach(([ox, oy], i) => blit(c, glowSprite(LASER_COLORS[i]), ox, oy, 150 * u, 150 * u, fade));
      c.globalCompositeOperation = "source-over";
    },
  });
}

const FX = {
  hearts,
  thumbsup: () => emojiPop("👍", true),
  thumbsdown: () => emojiPop("👎", false),
  fireworks,
  rain,
  balloons,
  confetti,
  lasers,
  cat: () => emojiPop("🐱", true),
};

function trigger(name) {
  if (!FX[name]) return;
  FX[name]();
  toast(LABELS[name]);
}

// Siapkan sprite di awal supaya tidak ada jeda saat efek pertama muncul
["👍", "👎", "🐱"].forEach(emojiSprite);
HEART_COLORS.forEach((c) => { heartSprite(c); heartSprite(c, 4); });
BALLOON_COLORS.forEach((c) => { balloonSprite(c); balloonSprite(c, 3); });
cloudSprite();

const recorder = setupRecorder({
  video,
  fx: canvas,
  toast,
  onRecordingChange(size) {
    recordingSize = size;
    nextFrame = 0;
    resize();
  },
});

// ---------- Loop animasi ----------
let last = performance.now();
let nextFrame = 0;
let hadEffects = false;
function frame(now) {
  requestAnimationFrame(frame);
  if (recordingSize) {
    if (now + 1 < nextFrame) return;
    const interval = 1000 / RECORD_FPS;
    nextFrame = now - nextFrame >= interval ? now + interval : nextFrame + interval;
  }

  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (effects.length || hadEffects) ctx.clearRect(0, 0, W, H);

  let n = 0;
  for (let i = 0; i < effects.length; i++) {
    const e = effects[i];
    if (e.update(dt)) effects[n++] = e;
  }
  effects.length = n;
  if (needSort) { effects.sort((a, b) => a.z - b.z); needSort = false; }

  for (const e of effects) e.draw(ctx);
  hadEffects = effects.length > 0;
  recorder.onFrame(hadEffects);
}
requestAnimationFrame(frame);

// Tombol & keyboard (1–9) untuk tes tanpa kamera
document.querySelectorAll("#panel button").forEach((b) =>
  b.addEventListener("click", () => trigger(b.dataset.fx))
);
const keyOrder = Object.keys(LABELS);
window.addEventListener("keydown", (e) => {
  if (e.repeat || e.target.matches?.("input, select, textarea, [contenteditable]")) return;
  const n = parseInt(e.key, 10);
  if (n >= 1 && n <= keyOrder.length) trigger(keyOrder[n - 1]);
});

// ---------- Deteksi gerakan tangan ----------
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

// Jari dianggap lurus jika ujungnya lebih jauh dari pergelangan daripada ruas tengahnya
function extended(lm, tip, pip) {
  return dist(lm[0], lm[tip]) > dist(lm[0], lm[pip]) * 1.1;
}

// 🤘 telunjuk & kelingking lurus, jari tengah & manis ditekuk
function isHorns(lm) {
  return extended(lm, 8, 6) && extended(lm, 20, 18) && !extended(lm, 12, 10) && !extended(lm, 16, 14);
}

// 🫶 ujung jempol kedua tangan bertemu, ujung telunjuk bertemu, telunjuk di atas jempol
function isHeart(a, b) {
  const size = (dist(a[0], a[9]) + dist(b[0], b[9])) / 2;
  return (
    dist(a[4], b[4]) < size * 0.6 &&
    dist(a[8], b[8]) < size * 0.6 &&
    a[8].y < a[4].y && b[8].y < b[4].y
  );
}

function classify(res) {
  const lms = res.landmarks || [];
  const names = (res.gestures || []).map((g) => g[0]?.categoryName);
  const count = (n) => names.filter((x) => x === n).length;

  if (lms.length === 2) {
    if (isHeart(lms[0], lms[1])) return "hearts";
    if (isHorns(lms[0]) && isHorns(lms[1])) return "lasers";
    if (count("Thumb_Up") === 2) return "fireworks";
    if (count("Thumb_Down") === 2) return "rain";
    if (count("Victory") === 2) return "confetti";
  }
  if (count("Thumb_Up") >= 1) return "thumbsup";
  if (count("Thumb_Down") >= 1) return "thumbsdown";
  if (count("Victory") >= 1) return "balloons";
  if (count("Open_Palm") >= 1) return "cat";
  return null;
}

// Deteksi dijalankan ~20x per detik (bukan tiap frame) supaya animasi tetap 60 fps.
// Hasilnya "divoting" dari beberapa pembacaan terakhir supaya tidak berkedip/salah baca.
const DETECT_FPS = 20;
const VOTE_WINDOW = 8;   // ~0,4 detik terakhir
const VOTE_NEED = 5;     // minimal 5 dari 8 pembacaan harus sama
const COOLDOWN_MS = 2000;
const history = [];
let lastFire = 0, lastFired = null, released = true, nullStreak = 0;

function vote(g) {
  history.push(g);
  if (history.length > VOTE_WINDOW) history.shift();

  // Gerakan yang sama baru bisa memicu lagi setelah tangan diturunkan sebentar
  nullStreak = g ? 0 : nullStreak + 1;
  if (nullStreak >= 3 || (g && g !== lastFired)) released = true;

  const tally = {};
  for (const h of history) if (h) tally[h] = (tally[h] || 0) + 1;
  let best = null, bestN = 0;
  for (const k in tally) if (tally[k] > bestN) { best = k; bestN = tally[k]; }

  const now = performance.now();
  if (best && bestN >= VOTE_NEED && now - lastFire > COOLDOWN_MS && (released || best !== lastFired)) {
    trigger(best);
    lastFire = now;
    lastFired = best;
    released = false;
    history.length = 0;
  }
}

function gestureDelegate() {
  const gl = document.createElement("canvas").getContext("webgl2");
  if (!gl) return "CPU";
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const renderer = info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : "";
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return /swiftshader|llvmpipe|software rasterizer/i.test(renderer) ? "CPU" : "GPU";
}

async function start() {
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "user", width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: RECORD_FPS, max: RECORD_FPS } },
      audio: false,
    });
    video.srcObject = stream;
    await video.play();
  } catch (err) {
    statusEl.textContent = "Kamera tidak bisa dibuka. Pakai tombol di bawah atau tombol 1–9.";
    console.error(err);
    return;
  }

  let recognizer;
  try {
    const { GestureRecognizer, FilesetResolver } = await import(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14"
    );
    const vision = await FilesetResolver.forVisionTasks(
      "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14/wasm"
    );
    recognizer = await GestureRecognizer.createFromOptions(vision, {
      baseOptions: {
        modelAssetPath:
          "https://storage.googleapis.com/mediapipe-models/gesture_recognizer/gesture_recognizer/float16/1/gesture_recognizer.task",
        delegate: gestureDelegate(),
      },
      runningMode: "VIDEO",
      numHands: 2,
    });
  } catch (err) {
    statusEl.textContent = "Model gagal dimuat (cek koneksi internet).";
    console.error(err);
    return;
  }

  statusEl.textContent = "Siap — coba buat gerakan tangan di depan kamera";
  setTimeout(() => statusEl.classList.add("hide"), 4000);

  const detectionFrame = document.createElement("canvas");
  const detectionContext = detectionFrame.getContext("2d", { alpha: false });
  let lastDetect = 0, lastVideoTime = -1, detectCost = 0;
  function detect(now) {
    requestAnimationFrame(detect);
    if (preview.classList.contains("open")) return;
    // Beri lebih banyak waktu untuk render dan encoder bila inferensi melambat.
    const interval = recordingSize ? Math.min(250, Math.max(1000 / 12, detectCost * 6)) : 1000 / DETECT_FPS;
    if (now - lastDetect >= interval && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
      const started = performance.now();
      lastDetect = now;
      lastVideoTime = video.currentTime;
      let input = video;
      if (recordingSize && detectionContext && video.videoWidth && video.videoHeight) {
        const scale = Math.min(1, 480 / Math.max(video.videoWidth, video.videoHeight));
        const width = Math.max(1, Math.round(video.videoWidth * scale));
        const height = Math.max(1, Math.round(video.videoHeight * scale));
        if (detectionFrame.width !== width || detectionFrame.height !== height) {
          detectionFrame.width = width;
          detectionFrame.height = height;
        }
        detectionContext.drawImage(video, 0, 0, width, height);
        input = detectionFrame;
      }
      const res = recognizer.recognizeForVideo(input, now);
      detectCost = detectCost * 0.7 + (performance.now() - started) * 0.3;
      vote(classify(res));
    }
  }
  requestAnimationFrame(detect);
}

start();
