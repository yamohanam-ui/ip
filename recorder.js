// Perekam: menggabungkan video kamera + efek ke satu kanvas, lalu merekamnya.
// Hasil bisa disimpan ke galeri (lewat menu Bagikan di HP) atau diunduh.

const MAX_SECONDS = 60;
export const RECORD_FPS = 60;

function pickMime() {
  const types = [
    "video/mp4;codecs=avc1.42E02A,mp4a.40.2",
    "video/mp4;codecs=avc1",
    "video/mp4",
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

export function setupRecorder({ video, fx, toast, onRecordingChange }) {
  const btn = document.getElementById("recBtn");
  const timerEl = document.getElementById("recTimer");
  const modal = document.getElementById("preview");
  const player = document.getElementById("previewVideo");
  const saveBtn = document.getElementById("saveBtn");
  const downloadBtn = document.getElementById("downloadBtn");
  const closeBtn = document.getElementById("closeBtn");
  const flashEl = document.getElementById("flash");

  const quality = document.getElementById("recordQuality");
  const soundMode = document.getElementById("soundMode");
  const soundFile = document.getElementById("soundFile");
  const rec = document.createElement("canvas");
  const rctx = rec.getContext("2d", { alpha: false });

  const supported = Boolean(window.MediaRecorder && rec.captureStream && rctx);
  let session = null;
  let lastFile = null;
  let lastUrl = null;

  btn.disabled = !supported;
  if (!supported) btn.title = "Browser ini belum mendukung perekaman";

  soundMode.addEventListener("change", () => {
    soundFile.hidden = !["music", "both"].includes(soundMode.value);
  });

  function compose(hasEffects) {
    const cw = rec.width, ch = rec.height;
    if (video.readyState >= 2 && video.videoWidth) {
      const vw = video.videoWidth, vh = video.videoHeight;
      const scale = Math.max(cw / vw, ch / vh);
      const sw = cw / scale, sh = ch / scale;
      rctx.setTransform(-1, 0, 0, 1, cw, 0);
      rctx.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, cw, ch);
      rctx.resetTransform();
    } else {
      rctx.fillStyle = "#000";
      rctx.fillRect(0, 0, cw, ch);
    }
    if (hasEffects) rctx.drawImage(fx, 0, 0, cw, ch);
  }

  async function prepareAudio(current, mode, file) {
    if (file) {
      const AudioContext = window.AudioContext || window.webkitAudioContext;
      if (!AudioContext) throw new Error("AudioContext unavailable");
      const audio = current.audio = new AudioContext();
      try {
        await audio.resume();
        current.musicBuffer = await audio.decodeAudioData(await file.arrayBuffer());
      } catch {
        throw new Error("File audio tidak bisa dibaca. Coba file MP3 atau WAV.");
      }
    }

    if (mode === "mic" || mode === "both") {
      try {
        current.mic = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
        });
      } catch {
        toast(file ? "Mikrofon tidak tersedia. Merekam dengan file audio." : "Mikrofon tidak tersedia. Merekam tanpa suara.");
      }
    }
  }

  function addAudioTracks(current) {
    const { audio, mic, stream, musicBuffer } = current;
    if (!audio) {
      mic?.getAudioTracks().forEach((track) => stream.addTrack(track));
      return;
    }

    current.destination = audio.createMediaStreamDestination();
    const music = current.music = audio.createBufferSource();
    music.buffer = musicBuffer;
    music.loop = true;
    const volume = audio.createGain();
    volume.gain.value = mic ? 0.3 : 0.85;
    music.connect(volume).connect(current.destination);
    if (mic) {
      const voice = audio.createGain();
      voice.gain.value = 0.7;
      audio.createMediaStreamSource(mic).connect(voice).connect(current.destination);
    }
    current.destination.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
  }

  async function start() {
    if (!supported || session || modal.classList.contains("open")) return;
    const mode = soundMode.value;
    const file = ["music", "both"].includes(mode) ? soundFile.files[0] : null;
    if ((mode === "music" || mode === "both") && !file) {
      toast("Pilih file audio dulu");
      soundFile.focus();
      return;
    }

    const current = session = { chunks: [], phase: "starting" };
    btn.disabled = quality.disabled = soundMode.disabled = soundFile.disabled = true;
    try {
      await prepareAudio(current, mode, file);

      const width = window.innerWidth, height = window.innerHeight;
      const fullHD = quality.value === "1080";
      const longSide = Math.max(width, height), shortSide = Math.min(width, height);
      const scale = fullHD ? Math.min(1920 / longSide, 1080 / shortSide) : Math.min(1, 960 / longSide);
      rec.width = Math.max(2, Math.round(width * scale / 2) * 2);
      rec.height = Math.max(2, Math.round(height * scale / 2) * 2);
      compose(true);

      const manual = Boolean(window.CanvasCaptureMediaStreamTrack?.prototype.requestFrame);
      current.stream = rec.captureStream(manual ? 0 : RECORD_FPS);
      current.videoTrack = current.stream.getVideoTracks()[0];
      current.manual = manual;
      addAudioTracks(current);

      const options = { videoBitsPerSecond: fullHD ? 8_000_000 : 4_000_000 };
      const mimeType = pickMime();
      try {
        current.recorder = new MediaRecorder(current.stream, mimeType ? { ...options, mimeType } : options);
      } catch {
        current.recorder = new MediaRecorder(current.stream, options);
      }
      const recorder = current.recorder;
      recorder.ondataavailable = ({ data }) => {
        if (data.size) current.chunks.push(data);
      };
      recorder.onstop = () => finish(current);
      recorder.onerror = () => fail(current, "Perekaman terhenti. Coba rekam lagi.");
      recorder.start(1000);
      if (manual) current.videoTrack.requestFrame();
      current.music?.start();

      current.startedAt = performance.now();
      current.phase = "recording";
      btn.disabled = false;
      btn.setAttribute("aria-label", "Hentikan rekaman");
      document.body.classList.add("recording");
      onRecordingChange({ width: rec.width, height: rec.height });
      flashEl.classList.remove("go");
      requestAnimationFrame(() => {
        if (session === current) flashEl.classList.add("go");
      });
      tick(current);
      current.timerId = setInterval(() => tick(current), 250);
    } catch (error) {
      console.error(error);
      fail(current, error.message?.startsWith("File audio") ? error.message : "Perekaman tidak bisa dimulai. Coba lagi.");
    }
  }

  function tick(current) {
    const seconds = Math.floor((performance.now() - current.startedAt) / 1000);
    const time = `${pad(Math.floor(seconds / 60))}:${pad(seconds % 60)}`;
    if (timerEl.textContent !== time) timerEl.textContent = time;
    if (seconds >= MAX_SECONDS) stop();
  }

  function stop() {
    if (session?.phase !== "recording") return;
    session.phase = "stopping";
    btn.disabled = true;
    clearInterval(session.timerId);
    session.recorder.stop();
  }

  function release(current) {
    if (session !== current) return;
    session = null;
    clearInterval(current.timerId);
    if (current.recorder && current.recorder.state !== "inactive") current.recorder.stop();
    current.music?.disconnect();
    current.stream?.getTracks().forEach((track) => track.stop());
    current.mic?.getTracks().forEach((track) => track.stop());
    current.destination?.stream.getTracks().forEach((track) => track.stop());
    current.audio?.close().catch(() => {});
    if (document.body.classList.contains("recording")) {
      document.body.classList.remove("recording");
      onRecordingChange(null);
    }
    btn.disabled = quality.disabled = soundMode.disabled = soundFile.disabled = false;
    btn.setAttribute("aria-label", "Rekam");
  }

  function fail(current, message) {
    if (session !== current) return;
    release(current);
    toast(message);
  }

  function finish(current) {
    if (session !== current) return;
    const type = (current.chunks[0]?.type || current.recorder.mimeType || "video/webm").split(";")[0];
    const blob = new Blob(current.chunks, { type });
    release(current);
    if (!blob.size) { toast("Rekaman gagal, coba lagi"); return; }
    lastFile = new File([blob], fileName(type.includes("mp4") ? "mp4" : "webm"), { type });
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

  const toggle = () => session?.phase === "recording" ? stop() : start();
  btn.addEventListener("click", toggle);
  saveBtn.addEventListener("click", saveToGallery);
  downloadBtn.addEventListener("click", () => lastFile && download());
  closeBtn.addEventListener("click", close);
  window.addEventListener("keydown", (e) => {
    if (!e.repeat && e.key.toLowerCase() === "r" &&
        !e.target.matches?.("input, select, textarea, [contenteditable]")) toggle();
    if (e.key === "Escape") close();
  });

  return {
    onFrame(hasEffects) {
      if (session?.phase !== "recording") return;
      compose(hasEffects);
      if (session.manual) session.videoTrack.requestFrame();
    },
  };
}
