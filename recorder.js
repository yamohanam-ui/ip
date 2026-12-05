// Perekam: menggabungkan video kamera + efek ke satu kanvas, lalu merekamnya.
// Hasil bisa disimpan ke galeri (lewat menu Bagikan di HP) atau diunduh.

const MAX_SECONDS = 60;

function pickMime() {
  const types = [
    "video/mp4;codecs=avc1.42E01E,mp4a.40.2", // paling cocok untuk galeri iPhone & Android
    "video/mp4;codecs=avc1",
    "video/mp4",
    "video/webm;codecs=vp9,opus",
    "video/webm;codecs=vp8,opus",
    "video/webm",
  ];
  return types.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || "";
}

const pad = (n) => String(n).padStart(2, "0");
function fileName(ext) {
  const d = new Date();
  return `reaksi-${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}.${ext}`;
}

export function setupRecorder({ video, fx, toast }) {
  const btn = document.getElementById("recBtn");
  const timerEl = document.getElementById("recTimer");
  const modal = document.getElementById("preview");
  const player = document.getElementById("previewVideo");
  const saveBtn = document.getElementById("saveBtn");
  const downloadBtn = document.getElementById("downloadBtn");
  const closeBtn = document.getElementById("closeBtn");
  const flashEl = document.getElementById("flash");

  // Kanvas gabungan (tidak ditampilkan)
  const rec = document.createElement("canvas");
  const rctx = rec.getContext("2d");

  let recorder = null, chunks = [], mic = null, startedAt = 0, timerId = 0;
  let recording = false, lastFile = null, lastUrl = null;

  if (!window.MediaRecorder || !rec.captureStream) {
    btn.disabled = true;
    btn.title = "Browser ini belum mendukung perekaman";
  }

  function compose() {
    const cw = rec.width, ch = rec.height;
    rctx.fillStyle = "#000";
    rctx.fillRect(0, 0, cw, ch);
    if (video.readyState >= 2 && video.videoWidth) {
      // sama seperti tampilan layar: memenuhi layar (cover) dan dicerminkan
      const vw = video.videoWidth, vh = video.videoHeight;
      const s = Math.max(cw / vw, ch / vh), dw = vw * s, dh = vh * s;
      rctx.save();
      rctx.translate(cw, 0);
      rctx.scale(-1, 1);
      rctx.drawImage(video, (cw - dw) / 2, (ch - dh) / 2, dw, dh);
      rctx.restore();
    }
    rctx.drawImage(fx, 0, 0, cw, ch);
  }

  async function start() {
    if (recording) return;
    // ukuran rekaman = bentuk layar, maksimal 1280px di sisi terpanjang
    const W = window.innerWidth, H = window.innerHeight;
    const scale = Math.min(1, 1280 / Math.max(W, H));
    rec.width = Math.round((W * scale) / 2) * 2;
    rec.height = Math.round((H * scale) / 2) * 2;
    compose();

    const stream = rec.captureStream(30);
    try {
      mic = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      mic.getAudioTracks().forEach((t) => stream.addTrack(t));
    } catch {
      mic = null; // tanpa suara jika mikrofon tidak diizinkan
      toast("Merekam tanpa suara");
    }

    const mimeType = pickMime();
    try {
      recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: 6_000_000 });
    } catch {
      recorder = new MediaRecorder(stream);
    }
    chunks = [];
    recorder.ondataavailable = (e) => e.data && e.data.size && chunks.push(e.data);
    recorder.onstop = finish;
    recorder.start(250);

    recording = true;
    startedAt = performance.now();
    document.body.classList.add("recording");
    flashEl.classList.remove("go");
    void flashEl.offsetWidth;
    flashEl.classList.add("go");
    tick();
    timerId = setInterval(tick, 250);
  }

  function tick() {
    const s = Math.floor((performance.now() - startedAt) / 1000);
    timerEl.textContent = `${pad(Math.floor(s / 60))}:${pad(s % 60)}`;
    if (s >= MAX_SECONDS) stop();
  }

  function stop() {
    if (!recording) return;
    recording = false;
    clearInterval(timerId);
    document.body.classList.remove("recording");
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  function finish() {
    if (mic) mic.getTracks().forEach((t) => t.stop());
    mic = null;
    const type = (recorder.mimeType || "video/webm").split(";")[0];
    const ext = type.includes("mp4") ? "mp4" : "webm";
    const blob = new Blob(chunks, { type });
    chunks = [];
    if (!blob.size) { toast("Rekaman gagal, coba lagi"); return; }
    lastFile = new File([blob], fileName(ext), { type });
    if (lastUrl) URL.revokeObjectURL(lastUrl);
    lastUrl = URL.createObjectURL(blob);
    player.src = lastUrl;
    modal.classList.add("open");
    player.play().catch(() => {});
  }

  function download() {
    const a = document.createElement("a");
    a.href = lastUrl;
    a.download = lastFile.name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  }

  async function saveToGallery() {
    if (!lastFile) return;
    // Di HP, menu Bagikan punya pilihan "Simpan Video" (iPhone) / "Simpan ke Galeri/Foto" (Android)
    if (navigator.canShare && navigator.canShare({ files: [lastFile] })) {
      try {
        await navigator.share({ files: [lastFile], title: "Reaksi" });
        return;
      } catch (e) {
        if (e.name === "AbortError") return; // pengguna menutup menu Bagikan
      }
    }
    download();
    toast("Video diunduh");
  }

  function close() {
    modal.classList.remove("open");
    player.pause();
  }

  btn.addEventListener("click", () => (recording ? stop() : start()));
  saveBtn.addEventListener("click", saveToGallery);
  downloadBtn.addEventListener("click", () => lastFile && download());
  closeBtn.addEventListener("click", close);
  window.addEventListener("keydown", (e) => {
    if (e.key === "r" || e.key === "R") recording ? stop() : modal.classList.contains("open") || start();
    if (e.key === "Escape") close();
  });

  return {
    // dipanggil setiap frame setelah efek digambar
    onFrame() {
      if (recording) compose();
    },
  };
}
