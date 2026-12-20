/**
 * SafeCircle — Production-Ready Personal & Women Safety Web App (PWA)
 * Real Web APIs: Geolocation, Battery, DeviceMotion (Shake), MediaRecorder (Audio/Video),
 * Web Crypto (AES-256-GCM), IndexedDB Vault, Leaflet + Overpass Nearby Police/Hospitals,
 * Web Audio Siren & Fake Call Ringtone, SMS/Call/WhatsApp Dispatch, Offline Service Worker.
 */
const App = (() => {
  const STORAGE_KEY = "safecircle_app_state_v2";
  const JOIN_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  const EARTH_RADIUS_M = 6371000;

  const DEFAULT_STATE = {
    profile: { name: "", phone: "", onboarded: false },
    theme: "dark",
    pinHash: null,
    preferences: {
      shakeSos: true,
      rapidKeySos: true,
      autoRecordOnSos: true,
      sirenOnSos: true,
      lowBatteryThreshold: 20,
      fakeCallerName: "Mom",
      fakeCallerNumber: "+91 98765 43210",
    },
    contacts: [], // { id, name, relationship, encPhone, isPrimary, enableAutoCall }
    groups: [
      {
        id: "circle-default",
        name: "My Family Circle",
        joinCode: "SF7K9M",
        ownerName: "You",
        role: "ADMIN",
        members: [],
        createdAt: Date.now(),
      },
    ],
    activeGroupId: "circle-default",
    auditLogs: [],
    sosHistory: [],
    evidenceMeta: [], // { id, type, mime, durationSec, sizeBytes, source, lat, lng, createdAt }
    safeTimer: null, // { id, destination, durationMin, expiresAtMs, status }
    activeSos: null, // { id, source, triggeredAt, smsBody, mapsUrl }
  };

  let state = loadState();
  let decryptedContacts = [];
  let currentTab = "home";
  let isOnline = navigator.onLine;
  let batteryInfo = { level: 100, charging: false, supported: false };
  let locationState = { lat: null, lng: null, accuracy: null, timestamp: null, watching: false, error: null };
  let watchId = null;

  // Trigger detectors
  let rapidKeyTimestamps = [];
  let visibilityTimestamps = [];
  let shakeTimestamps = [];
  let lastShakeSpike = 0;
  let lastSosTriggerMs = 0;
  let motionActive = false;

  // SOS countdown
  let countdownSec = null;
  let countdownInterval = null;

  // Timer tick
  let timerTickInterval = null;

  // MediaRecorder (Audio / Video)
  let mediaRecorder = null;
  let mediaStream = null;
  let recordedChunks = [];
  let recordingMode = null; // "AUDIO" | "VIDEO"
  let recordingStartedAt = 0;
  let recordingSource = "Manual";
  let recordingTick = null;
  let recordingElapsed = 0;
  let activeBlobUrls = new Map();

  // Map & Nearby Places
  let leafletMap = null;
  let userMarker = null;
  let userCircle = null;
  let placeMarkers = [];
  let nearbyPlaces = [];
  let mapCategory = "ALL";
  let mapLoading = false;
  let mapFetchedFor = null;
  let sharedMemberLocations = []; // decrypted via group link

  // Fake Call & Siren Audio
  let audioCtx = null;
  let sirenInterval = null;
  let ringtoneInterval = null;
  let fakeCallState = { open: false, answered: false, elapsed: 0, timer: null, delayTimer: null, callerName: "Mom", callerNumber: "+91 98765 43210" };

  // PIN Lock
  let pinBuffer = "";
  let pinUnlocked = !state.pinHash;

  // PWA install prompt
  let deferredInstallPrompt = null;

  // Helpers
  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (!raw) return structuredClone(DEFAULT_STATE);
      const parsed = JSON.parse(raw);
      return {
        ...structuredClone(DEFAULT_STATE),
        ...parsed,
        profile: { ...DEFAULT_STATE.profile, ...(parsed.profile || {}) },
        preferences: { ...DEFAULT_STATE.preferences, ...(parsed.preferences || {}) },
      };
    } catch {
      return structuredClone(DEFAULT_STATE);
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // storage full or private mode
    }
  }

  function esc(str) {
    return String(str ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function uid(prefix = "id") {
    const arr = new Uint8Array(4);
    crypto.getRandomValues(arr);
    return `${prefix}-${Array.from(arr, (b) => b.toString(16).padStart(2, "0")).join("")}`;
  }

  function generateJoinCode() {
    const arr = new Uint8Array(6);
    crypto.getRandomValues(arr);
    return Array.from(arr, (b) => JOIN_ALPHABET[b % JOIN_ALPHABET.length]).join("");
  }

  function mapsUrl(lat, lng) {
    return `https://maps.google.com/?q=${lat.toFixed(6)},${lng.toFixed(6)}`;
  }

  function distanceMeters(lat1, lon1, lat2, lon2) {
    const toRad = (d) => (d * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return EARTH_RADIUS_M * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function fmtDistance(m) {
    return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1)} km`;
  }

  function fmtTime(sec) {
    const s = Math.max(0, Math.floor(sec));
    const mm = String(Math.floor(s / 60)).padStart(2, "0");
    const ss = String(s % 60).padStart(2, "0");
    return `${mm}:${ss}`;
  }

  function fmtDate(ms) {
    return new Date(ms).toLocaleString([], {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  }

  function toast(message, type = "ok") {
    const container = document.getElementById("toast-container");
    if (!container) return;
    const el = document.createElement("div");
    el.className = `toast ${type === "error" ? "error" : type === "warn" ? "warn" : ""}`;
    el.textContent = message;
    container.appendChild(el);
    setTimeout(() => el.remove(), 4200);
  }

  function logAudit(event, detail) {
    state.auditLogs.unshift({ id: uid("log"), event, detail, at: Date.now() });
    state.auditLogs = state.auditLogs.slice(0, 40);
    saveState();
  }

  function computeBatteryPolicy() {
    const sos = !!state.activeSos;
    const bat = batteryInfo.level;
    const chg = batteryInfo.charging;
    const low = state.preferences.lowBatteryThreshold;
    if (sos && (bat > 10 || chg)) return { interval: "3s", label: "SOS High-Accuracy", warn: bat <= low && !chg };
    if (sos && bat <= 10) return { interval: "15s", label: "SOS Battery Saver", warn: true };
    if (chg || bat > 50) return { interval: "10s", label: "Normal Live", warn: false };
    if (bat > low) return { interval: "25s", label: "Balanced", warn: false };
    if (bat > 10) return { interval: "60s", label: "Low-Battery Mode", warn: true };
    return { interval: "120s", label: "Critical Conservation", warn: true };
  }

  // Contacts encryption sync
  async function loadDecryptedContacts() {
    const list = [];
    for (const c of state.contacts) {
      const phone = await SafeCrypto.decryptLocal(c.encPhone);
      list.push({ ...c, phone: phone || c.encPhone });
    }
    decryptedContacts = list;
  }

  function formatSosMessage(reason) {
    const sender = state.profile.name || "SafeCircle User";
    const locLine =
      locationState.lat != null && locationState.lng != null
        ? `Live location: ${mapsUrl(locationState.lat, locationState.lng)}`
        : "Location pending GPS fix — please call immediately!";
    const batTag =
      batteryInfo.level <= state.preferences.lowBatteryThreshold
        ? `${batteryInfo.level}% (LOW BATTERY)`
        : `${batteryInfo.level}%`;
    return [
      `EMERGENCY SOS from ${sender}!`,
      `Trigger: ${reason}`,
      locLine,
      `Battery: ${batTag}`,
      `Sent via SafeCircle`,
    ].join("\n");
  }

  function buildSmsHref(phones, body) {
    const clean = phones.map((p) => p.replace(/[^\d+]/g, "")).filter(Boolean);
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent);
    const sep = isIOS ? "&" : "?";
    return `sms:${clean.join(",")}${sep}body=${encodeURIComponent(body)}`;
  }

  function buildWhatsAppHref(phone, body) {
    const digits = (phone || "").replace(/[^\d]/g, "");
    return `https://wa.me/${digits}?text=${encodeURIComponent(body)}`;
  }

  // Audio Synthesizer (Siren & Fake Call Ringtone — works 100% offline)
  function ensureAudioCtx() {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === "suspended") audioCtx.resume().catch(() => {});
    return audioCtx;
  }

  function startSiren() {
    stopSiren();
    if (!state.preferences.sirenOnSos) return;
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    let high = true;
    const playTone = () => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sawtooth";
      osc.frequency.value = high ? 960 : 660;
      gain.gain.value = 0.08;
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.34);
      high = !high;
    };
    playTone();
    sirenInterval = setInterval(playTone, 380);
  }

  function stopSiren() {
    if (sirenInterval) {
      clearInterval(sirenInterval);
      sirenInterval = null;
    }
  }

  function startRingtone() {
    stopRingtone();
    const ctx = ensureAudioCtx();
    if (!ctx) return;
    const ring = () => {
      if (navigator.vibrate) navigator.vibrate([300, 150, 300]);
      [0, 0.25].forEach((offset) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = "sine";
        osc.frequency.value = offset === 0 ? 440 : 554.37;
        gain.gain.setValueAtTime(0.09, ctx.currentTime + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + 0.22);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + offset);
        osc.stop(ctx.currentTime + offset + 0.24);
      });
    };
    ring();
    ringtoneInterval = setInterval(ring, 1800);
  }

  function stopRingtone() {
    if (ringtoneInterval) {
      clearInterval(ringtoneInterval);
      ringtoneInterval = null;
    }
  }

  // Real Geolocation Tracking
  function startTracking(silent = false) {
    if (!navigator.geolocation) {
      locationState.error = "Geolocation not supported by this browser.";
      updateStatusBar();
      return;
    }
    if (watchId != null) return;
    locationState.watching = true;
    locationState.error = null;
    watchId = navigator.geolocation.watchPosition(
      (pos) => {
        locationState.lat = pos.coords.latitude;
        locationState.lng = pos.coords.longitude;
        locationState.accuracy = Math.round(pos.coords.accuracy);
        locationState.timestamp = Date.now();
        locationState.error = null;
        updateStatusBar();
        if (currentTab === "map") {
          updateMapPosition();
          if (!mapFetchedFor || distanceMeters(mapFetchedFor.lat, mapFetchedFor.lng, locationState.lat, locationState.lng) > 500) {
            fetchNearbyPlaces(locationState.lat, locationState.lng);
          }
        }
        if (currentTab === "home") renderCurrentView();
      },
      (err) => {
        locationState.error = err.message || "Location permission denied.";
        locationState.watching = false;
        watchId = null;
        updateStatusBar();
        if (!silent) toast(`GPS: ${locationState.error}`, "warn");
      },
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 12000 }
    );
    updateStatusBar();
    if (!silent) toast("Live GPS tracking started.");
  }

  function stopTracking() {
    if (watchId != null) {
      navigator.geolocation.clearWatch(watchId);
      watchId = null;
    }
    locationState.watching = false;
    updateStatusBar();
    if (currentTab === "home") renderCurrentView();
    toast("Live GPS tracking paused.");
  }

  // Battery API
  async function initBattery() {
    if (!navigator.getBattery) {
      updateStatusBar();
      return;
    }
    try {
      const bat = await navigator.getBattery();
      const sync = () => {
        batteryInfo = {
          level: Math.round(bat.level * 100),
          charging: bat.charging,
          supported: true,
        };
        updateStatusBar();
      };
      sync();
      bat.addEventListener("levelchange", sync);
      bat.addEventListener("chargingchange", sync);
    } catch {
      updateStatusBar();
    }
  }

  // Shake Detection (DeviceMotionEvent)
  function handleMotion(e) {
    if (!state.preferences.shakeSos) return;
    const now = Date.now();
    if (now - lastSosTriggerMs < 10000) return;
    const acc = e.accelerationIncludingGravity || e.acceleration;
    if (!acc) return;
    const g = Math.sqrt((acc.x || 0) ** 2 + (acc.y || 0) ** 2 + (acc.z || 0) ** 2) / 9.80665;
    if (g < 2.7) return;
    if (now - lastShakeSpike < 240) return;
    lastShakeSpike = now;
    shakeTimestamps = shakeTimestamps.filter((t) => now - t <= 2200);
    shakeTimestamps.push(now);
    if (shakeTimestamps.length >= 3) {
      shakeTimestamps = [];
      lastSosTriggerMs = now;
      triggerSosImmediate("Shake Gesture");
    }
  }

  async function enableShakePermission() {
    if (typeof DeviceMotionEvent !== "undefined" && typeof DeviceMotionEvent.requestPermission === "function") {
      try {
        const res = await DeviceMotionEvent.requestPermission();
        if (res === "granted") {
          window.addEventListener("devicemotion", handleMotion);
          motionActive = true;
          toast("Shake-to-SOS enabled on this device!");
        } else {
          toast("Motion permission denied.", "warn");
        }
      } catch {
        toast("Could not enable motion sensor.", "error");
      }
    } else if (typeof DeviceMotionEvent !== "undefined") {
      window.addEventListener("devicemotion", handleMotion);
      motionActive = true;
      toast("Shake-to-SOS sensor active!");
    } else {
      toast("Device motion sensor unavailable on this desktop browser.", "warn");
    }
    renderCurrentView();
  }

  // 5x Rapid Key / Screen-Visibility Trigger (Web equivalent of 5x Power Button)
  function registerRapidTriggerListeners() {
    window.addEventListener("keydown", (e) => {
      if (!state.preferences.rapidKeySos) return;
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
      if (e.key === "Shift" || e.key === "Escape") {
        const now = Date.now();
        if (now - lastSosTriggerMs < 10000) return;
        rapidKeyTimestamps = rapidKeyTimestamps.filter((t) => now - t <= 3500);
        rapidKeyTimestamps.push(now);
        if (rapidKeyTimestamps.length >= 5) {
          rapidKeyTimestamps = [];
          lastSosTriggerMs = now;
          triggerSosImmediate("5x Rapid Key Trigger");
        }
      }
    });

    document.addEventListener("visibilitychange", () => {
      if (!state.preferences.rapidKeySos || document.visibilityState !== "visible") return;
      const now = Date.now();
      if (now - lastSosTriggerMs < 10000) return;
      visibilityTimestamps = visibilityTimestamps.filter((t) => now - t <= 8000);
      visibilityTimestamps.push(now);
      if (visibilityTimestamps.length >= 5) {
        visibilityTimestamps = [];
        lastSosTriggerMs = now;
        triggerSosImmediate("5x Screen Toggle Trigger");
      }
    });
  }

  // Real Audio / Video Evidence Recording -> IndexedDB
  async function startRecording(mode = "AUDIO", source = "Manual Vault Record") {
    if (mediaRecorder && mediaRecorder.state === "recording") {
      toast("Already recording evidence.", "warn");
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      toast("Camera/Microphone API requires HTTPS or supported browser.", "error");
      return;
    }
    try {
      const constraints = mode === "VIDEO" ? { video: { facingMode: "environment" }, audio: true } : { audio: true };
      mediaStream = await navigator.mediaDevices.getUserMedia(constraints);
      if (mode === "VIDEO") {
        const preview = document.getElementById("video-preview");
        if (preview) {
          preview.srcObject = mediaStream;
          preview.classList.add("show");
          preview.play().catch(() => {});
        }
      }
      const preferredTypes =
        mode === "VIDEO"
          ? ["video/webm;codecs=vp8,opus", "video/webm", "video/mp4"]
          : ["audio/webm;codecs=opus", "audio/webm", "audio/mp4"];
      const mimeType = preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || "";
      mediaRecorder = mimeType ? new MediaRecorder(mediaStream, { mimeType }) : new MediaRecorder(mediaStream);
      recordedChunks = [];
      recordingMode = mode;
      recordingSource = source;
      recordingStartedAt = Date.now();
      recordingElapsed = 0;

      mediaRecorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) recordedChunks.push(ev.data);
      };
      mediaRecorder.onstop = async () => {
        const finalMime = mediaRecorder?.mimeType || (mode === "VIDEO" ? "video/webm" : "audio/webm");
        const blob = new Blob(recordedChunks, { type: finalMime });
        const id = uid(mode === "VIDEO" ? "vid" : "aud");
        const durationSec = Math.max(1, Math.round((Date.now() - recordingStartedAt) / 1000));
        await SafeCrypto.saveBlob(id, blob);
        state.evidenceMeta.unshift({
          id,
          type: mode,
          mime: finalMime,
          durationSec,
          sizeBytes: blob.size,
          source: recordingSource,
          lat: locationState.lat,
          lng: locationState.lng,
          createdAt: recordingStartedAt,
        });
        saveState();
        logAudit("EVIDENCE_SAVED", `${mode} (${durationSec}s, ${Math.round(blob.size / 1024)} KB)`);
        cleanupStream();
        toast(`${mode === "VIDEO" ? "Video" : "Audio"} evidence saved privately on device.`);
        renderCurrentView();
      };

      mediaRecorder.start(1000);
      recordingTick = setInterval(() => {
        recordingElapsed += 1;
        const badge = document.getElementById("rec-elapsed");
        if (badge) badge.textContent = fmtTime(recordingElapsed);
      }, 1000);
      toast(`${mode === "VIDEO" ? "Video" : "Audio"} recording started!`, "warn");
      renderCurrentView();
    } catch (err) {
      cleanupStream();
      toast(`Could not start ${mode.toLowerCase()} recording: ${err.message}`, "error");
    }
  }

  function stopRecording() {
    if (recordingTick) {
      clearInterval(recordingTick);
      recordingTick = null;
    }
    if (mediaRecorder && mediaRecorder.state === "recording") {
      mediaRecorder.stop();
    } else {
      cleanupStream();
    }
  }

  function cleanupStream() {
    if (mediaStream) {
      mediaStream.getTracks().forEach((t) => t.stop());
      mediaStream = null;
    }
    const preview = document.getElementById("video-preview");
    if (preview) {
      preview.srcObject = null;
      preview.classList.remove("show");
    }
    mediaRecorder = null;
    recordingMode = null;
    if (recordingTick) {
      clearInterval(recordingTick);
      recordingTick = null;
    }
  }

  // SOS Flow
  function triggerSosCountdown(source = "SOS Button") {
    if (state.activeSos) {
      resolveSos();
      return;
    }
    if (countdownInterval) {
      cancelSosCountdown();
      return;
    }
    ensureAudioCtx();
    countdownSec = 3;
    if (navigator.vibrate) navigator.vibrate(150);
    switchTab("home");
    countdownInterval = setInterval(() => {
      countdownSec -= 1;
      if (countdownSec <= 0) {
        triggerSosImmediate(source);
      } else {
        if (navigator.vibrate) navigator.vibrate(100);
        renderCurrentView();
      }
    }, 1000);
  }

  function cancelSosCountdown() {
    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
    countdownSec = null;
    toast("SOS countdown cancelled.");
    renderCurrentView();
  }

  function triggerSosImmediate(source = "SOS Button") {
    if (countdownInterval) {
      clearInterval(countdownInterval);
      countdownInterval = null;
    }
    countdownSec = null;
    lastSosTriggerMs = Date.now();
    startTracking(true);

    const smsBody = formatSosMessage(source);
    const id = uid("sos");
    const event = {
      id,
      source,
      triggeredAt: Date.now(),
      smsBody,
      lat: locationState.lat,
      lng: locationState.lng,
      mapsUrl: locationState.lat != null ? mapsUrl(locationState.lat, locationState.lng) : "",
      battery: batteryInfo.level,
    };
    state.activeSos = event;
    state.sosHistory.unshift({ ...event, status: "ACTIVE" });
    state.sosHistory = state.sosHistory.slice(0, 20);
    saveState();
    logAudit("SOS_TRIGGERED", `Triggered via ${source}`);

    if (navigator.vibrate) navigator.vibrate([300, 120, 300, 120, 500]);
    startSiren();

    if (state.preferences.autoRecordOnSos && !recordingMode) {
      startRecording("AUDIO", `Auto SOS (${source})`);
    }

    if ("Notification" in window && Notification.permission === "granted") {
      new Notification("SafeCircle SOS ACTIVE", {
        body: `Triggered via ${source}. Tap to dispatch SMS or call contacts.`,
        icon: "icon.svg",
      });
    }

    switchTab("home");
    toast(`SOS active (${source})! Use SMS / WhatsApp / Call buttons below.`, "error");
    updateStatusBar();
  }

  function resolveSos() {
    if (!state.activeSos) return;
    stopSiren();
    const id = state.activeSos.id;
    const hist = state.sosHistory.find((h) => h.id === id);
    if (hist) {
      hist.status = "RESOLVED";
      hist.resolvedAt = Date.now();
    }
    state.activeSos = null;
    saveState();
    logAudit("SOS_RESOLVED", "User marked I'm Safe");
    if (recordingMode) stopRecording();
    toast("You're marked safe! Siren stopped and alert ended.");
    updateStatusBar();
    renderCurrentView();
  }

  async function shareSosLocation() {
    const text = formatSosMessage(state.activeSos?.source || "Live Location Check");
    if (navigator.share) {
      try {
        await navigator.share({ title: "SafeCircle Live Location", text });
        return;
      } catch {
        // user dismissed
      }
    }
    try {
      await navigator.clipboard.writeText(text);
      toast("SOS location message copied to clipboard!");
    } catch {
      toast("Unable to copy. Select and copy the SMS text manually.", "warn");
    }
  }

  // Safe-Arrival Timer
  function startSafeTimer(destination, minutes) {
    const dest = (destination || "").trim();
    const mins = Number(minutes);
    if (!dest) {
      toast("Enter a destination first.", "warn");
      return;
    }
    if (!Number.isFinite(mins) || mins < 0.1 || mins > 720) {
      toast("Duration must be between 1 and 720 minutes.", "warn");
      return;
    }
    if ("Notification" in window && Notification.permission === "default") {
      Notification.requestPermission().catch(() => {});
    }
    state.safeTimer = {
      id: uid("tmr"),
      destination: dest,
      durationMin: mins,
      expiresAtMs: Date.now() + mins * 60000,
      status: "ACTIVE",
    };
    saveState();
    logAudit("TIMER_STARTED", `${dest} (${mins} min)`);
    ensureTimerLoop();
    toast(`Safe-Arrival timer set for ${dest}.`);
    renderCurrentView();
  }

  function extendSafeTimer(extraMin = 10) {
    if (!state.safeTimer) return;
    state.safeTimer.expiresAtMs = Math.max(state.safeTimer.expiresAtMs, Date.now()) + extraMin * 60000;
    state.safeTimer.durationMin += extraMin;
    saveState();
    toast(`Extended timer by +${extraMin} minutes.`);
    renderCurrentView();
  }

  function checkInSafe() {
    if (!state.safeTimer) return;
    logAudit("TIMER_CHECKIN_SAFE", `Arrived at ${state.safeTimer.destination}`);
    state.safeTimer = null;
    saveState();
    toast("Checked in safely! No emergency alert will be sent.");
    renderCurrentView();
  }

  function cancelSafeTimer() {
    state.safeTimer = null;
    saveState();
    toast("Safe-Arrival timer cancelled.");
    renderCurrentView();
  }

  function ensureTimerLoop() {
    if (timerTickInterval) clearInterval(timerTickInterval);
    timerTickInterval = setInterval(() => {
      if (!state.safeTimer) return;
      const rem = Math.max(0, Math.round((state.safeTimer.expiresAtMs - Date.now()) / 1000));
      if (rem <= 0) {
        const dest = state.safeTimer.destination;
        state.safeTimer = null;
        saveState();
        triggerSosImmediate(`Safe-Arrival Timer Overdue (${dest})`);
        return;
      }
      if (currentTab === "timer") {
        const clock = document.getElementById("timer-clock");
        const ring = document.getElementById("timer-progress-ring");
        if (clock) clock.textContent = fmtTime(rem);
        if (ring && state.safeTimer.durationMin > 0) {
          const total = state.safeTimer.durationMin * 60;
          const circ = 2 * Math.PI * 92;
          ring.style.strokeDashoffset = String(circ * (1 - rem / total));
        }
      }
      if (currentTab === "home") {
        const bannerTime = document.getElementById("home-timer-rem");
        if (bannerTime) bannerTime.textContent = fmtTime(rem);
      }
    }, 1000);
  }

  // Private Circles & E2E Encrypted Share Links
  function createGroup(name) {
    const clean = (name || "").trim();
    if (clean.length < 3) {
      toast("Circle name must be at least 3 characters.", "warn");
      return;
    }
    const code = generateJoinCode();
    const g = {
      id: uid("grp"),
      name: clean,
      joinCode: code,
      ownerName: state.profile.name || "You",
      role: "ADMIN",
      members: [
        { uid: "self", name: state.profile.name || "You", role: "ADMIN", joinedAt: Date.now() },
      ],
      createdAt: Date.now(),
    };
    state.groups.unshift(g);
    state.activeGroupId = g.id;
    saveState();
    logAudit("GROUP_CREATED", `${clean} (code ${code})`);
    toast(`Created "${clean}" — Share code ${code}`);
    renderCurrentView();
  }

  function joinGroupByCode(rawCode, optionalName = "") {
    const code = (rawCode || "").trim().toUpperCase().replace(/[^A-HJ-KM-NP-Z2-9]/g, "");
    if (code.length !== 6) {
      toast("Enter a valid 6-character join code (e.g., SF7K9M).", "warn");
      return;
    }
    const existing = state.groups.find((g) => g.joinCode === code);
    if (existing) {
      state.activeGroupId = existing.id;
      saveState();
      toast(`Switched to "${existing.name}" (${code}).`);
      renderCurrentView();
      return;
    }
    const g = {
      id: uid("grp"),
      name: optionalName || `Circle ${code}`,
      joinCode: code,
      ownerName: "Group Admin",
      role: "MEMBER",
      members: [
        { uid: "admin", name: "Group Admin", role: "ADMIN", joinedAt: Date.now() },
        { uid: "self", name: state.profile.name || "You", role: "MEMBER", joinedAt: Date.now() },
      ],
      createdAt: Date.now(),
    };
    state.groups.unshift(g);
    state.activeGroupId = g.id;
    saveState();
    logAudit("GROUP_JOINED", `Joined via code ${code} as MEMBER`);
    toast(`Joined circle ${code} as MEMBER!`);
    renderCurrentView();
  }

  function addMemberToActiveGroup(name, role = "MEMBER") {
    const g = getActiveGroup();
    if (!g || g.role !== "ADMIN") {
      toast("Only Admins can add/manage circle members.", "error");
      return;
    }
    const clean = (name || "").trim();
    if (!clean) return toast("Enter a member name.", "warn");
    g.members.push({ uid: uid("mbr"), name: clean, role, joinedAt: Date.now() });
    saveState();
    logAudit("MEMBER_ADDED", `${clean} added to ${g.name} as ${role}`);
    toast(`${clean} added to ${g.name}.`);
    renderCurrentView();
  }

  function toggleMemberRole(memberUid) {
    const g = getActiveGroup();
    if (!g || g.role !== "ADMIN") {
      toast("Only Admins can change roles.", "error");
      return;
    }
    const m = g.members.find((x) => x.uid === memberUid);
    if (!m) return;
    const prev = m.role;
    m.role = m.role === "ADMIN" ? "MEMBER" : "ADMIN";
    saveState();
    logAudit("ROLE_CHANGED", `${m.name}: ${prev} → ${m.role} in ${g.name}`);
    toast(`${m.name} is now ${m.role}.`);
    renderCurrentView();
  }

  function removeMember(memberUid) {
    const g = getActiveGroup();
    if (!g) return;
    if (g.role !== "ADMIN" && memberUid !== "self") {
      toast("Only Admins can remove other members.", "error");
      return;
    }
    const m = g.members.find((x) => x.uid === memberUid);
    g.members = g.members.filter((x) => x.uid !== memberUid);
    saveState();
    logAudit("MEMBER_REMOVED", `${m?.name || "Member"} removed from ${g.name}`);
    toast("Member removed.");
    renderCurrentView();
  }

  function getActiveGroup() {
    return state.groups.find((g) => g.id === state.activeGroupId) || state.groups[0];
  }

  async function shareEncryptedLocationLink() {
    const g = getActiveGroup();
    if (!g) return;
    if (locationState.lat == null || locationState.lng == null) {
      startTracking(true);
      toast("Waiting for GPS fix first. Tap Share again in a moment.", "warn");
      return;
    }
    const payloadObj = {
      name: state.profile.name || "Circle Member",
      lat: locationState.lat,
      lng: locationState.lng,
      acc: locationState.accuracy,
      bat: batteryInfo.level,
      sos: !!state.activeSos,
      ts: Date.now(),
    };
    const cipher = await SafeCrypto.encryptForGroup(payloadObj, g.joinCode);
    const shareUrl = `${location.origin}${location.pathname}?join=${encodeURIComponent(g.joinCode)}#loc=${encodeURIComponent(cipher)}`;
    const text = `SafeCircle Encrypted Location (${g.name} • Code: ${g.joinCode})\nOpen link to decrypt on map:\n${shareUrl}`;
    if (navigator.share) {
      try {
        await navigator.share({ title: `SafeCircle — ${g.name}`, text });
        return;
      } catch {}
    }
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast("Encrypted AES-256-GCM location link copied!");
    } catch {
      toast("Share link generated — copy from prompt.", "warn");
      prompt("Copy encrypted share link:", shareUrl);
    }
  }

  async function decryptIncomingLocationLink(rawInput, codeOverride) {
    const g = getActiveGroup();
    const joinCode = (codeOverride || g?.joinCode || "").trim().toUpperCase();
    let cipher = (rawInput || "").trim();
    const hashIdx = cipher.indexOf("#loc=");
    if (hashIdx >= 0) {
      cipher = decodeURIComponent(cipher.slice(hashIdx + 5));
    }
    if (!joinCode || !cipher) {
      toast("Provide both the 6-char group code and encrypted link/payload.", "warn");
      return;
    }
    try {
      const dec = await SafeCrypto.decryptForGroup(cipher, joinCode);
      sharedMemberLocations = [
        dec,
        ...sharedMemberLocations.filter((m) => m.name !== dec.name),
      ].slice(0, 10);
      toast(`Decrypted live location for ${dec.name}! Opening map...`);
      switchTab("map");
    } catch {
      toast("Decryption failed! Wrong join code or corrupted payload.", "error");
    }
  }

  // Real Leaflet Map + Overpass Nearby Police & Hospitals
  function initOrRefreshMap() {
    const container = document.getElementById("leaflet-map");
    if (!container || typeof L === "undefined") return;
    if (leafletMap) {
      leafletMap.remove();
      leafletMap = null;
    }
    const lat = locationState.lat ?? 28.6139;
    const lng = locationState.lng ?? 77.2090;
    leafletMap = L.map(container).setView([lat, lng], 14);
    L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
      attribution: "&copy; OpenStreetMap contributors",
      maxZoom: 19,
    }).addTo(leafletMap);
    updateMapPosition();
    renderPlaceMarkers();
    if (!mapFetchedFor) {
      fetchNearbyPlaces(lat, lng);
    }
  }

  function updateMapPosition() {
    if (!leafletMap || typeof L === "undefined") return;
    const lat = locationState.lat ?? 28.6139;
    const lng = locationState.lng ?? 77.2090;
    if (userMarker) leafletMap.removeLayer(userMarker);
    if (userCircle) leafletMap.removeLayer(userCircle);
    userMarker = L.circleMarker([lat, lng], {
      radius: 9,
      fillColor: "#10b981",
      color: "#ffffff",
      weight: 3,
      fillOpacity: 1,
    })
      .addTo(leafletMap)
      .bindPopup(locationState.lat != null ? `You (GPS ±${locationState.accuracy || 10}m)` : "Default view — tap Enable GPS");
    if (locationState.accuracy) {
      userCircle = L.circle([lat, lng], {
        radius: locationState.accuracy,
        color: "#10b981",
        fillOpacity: 0.1,
        weight: 1,
      }).addTo(leafletMap);
    }
  }

  function renderPlaceMarkers() {
    if (!leafletMap || typeof L === "undefined") return;
    placeMarkers.forEach((m) => leafletMap.removeLayer(m));
    placeMarkers = [];

    const filtered = nearbyPlaces.filter((p) => mapCategory === "ALL" || p.category === mapCategory);
    for (const p of filtered) {
      const color = p.category === "POLICE" ? "#4f46e5" : "#e11d48";
      const m = L.circleMarker([p.lat, p.lng], {
        radius: 8,
        fillColor: color,
        color: "#fff",
        weight: 2,
        fillOpacity: 0.95,
      })
        .addTo(leafletMap)
        .bindPopup(`<strong>${esc(p.name)}</strong><br/>${p.category} • ${fmtDistance(p.distance)}<br/><a href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}" target="_blank">Get Directions</a>`);
      placeMarkers.push(m);
    }

    for (const mem of sharedMemberLocations) {
      const m = L.circleMarker([mem.lat, mem.lng], {
        radius: 9,
        fillColor: mem.sos ? "#e11d48" : "#f59e0b",
        color: "#fff",
        weight: 3,
        fillOpacity: 1,
      })
        .addTo(leafletMap)
        .bindPopup(`<strong>${esc(mem.name)}</strong>${mem.sos ? " (SOS ACTIVE!)" : ""}<br/>Battery: ${mem.bat}%<br/>Updated: ${fmtDate(mem.ts)}`);
      placeMarkers.push(m);
    }
  }

  async function fetchNearbyPlaces(lat, lng) {
    mapLoading = true;
    mapFetchedFor = { lat, lng };
    const listEl = document.getElementById("places-list");
    if (listEl) listEl.innerHTML = `<div class="muted">Searching live nearby police stations & hospitals within 5 km...</div>`;

    const query = `[out:json][timeout:10];(node["amenity"~"police|hospital"](around:5000,${lat},${lng});way["amenity"~"police|hospital"](around:5000,${lat},${lng}););out center 25;`;
    try {
      const res = await fetch("https://overpass-api.de/api/interpreter", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: `data=${encodeURIComponent(query)}`,
      });
      if (!res.ok) throw new Error("Overpass unavailable");
      const json = await res.json();
      const parsed = (json.elements || [])
        .map((el) => {
          const pLat = el.lat ?? el.center?.lat;
          const pLng = el.lon ?? el.center?.lon;
          if (typeof pLat !== "number" || typeof pLng !== "number") return null;
          const cat = el.tags?.amenity === "police" ? "POLICE" : "HOSPITAL";
          const name = el.tags?.name || (cat === "POLICE" ? "Police Station" : "Hospital");
          return {
            id: String(el.id),
            name,
            category: cat,
            lat: pLat,
            lng: pLng,
            phone: el.tags?.phone || el.tags?.["contact:phone"] || (cat === "POLICE" ? "100" : "108"),
            address: el.tags?.["addr:street"] || el.tags?.["addr:full"] || "OpenStreetMap Verified",
            distance: distanceMeters(lat, lng, pLat, pLng),
          };
        })
        .filter(Boolean)
        .sort((a, b) => a.distance - b.distance)
        .slice(0, 18);
      nearbyPlaces = parsed.length > 0 ? parsed : buildFallbackPlaces(lat, lng);
    } catch {
      nearbyPlaces = buildFallbackPlaces(lat, lng);
    }
    mapLoading = false;
    renderPlaceMarkers();
    renderPlacesListOnly();
  }

  function buildFallbackPlaces(lat, lng) {
    return [
      { id: "fb1", name: "Emergency Police Helpline (Nearest Station)", category: "POLICE", lat: lat + 0.008, lng: lng + 0.006, phone: "100", address: "Live lookup unavailable offline — call 100 / 1091", distance: distanceMeters(lat, lng, lat + 0.008, lng + 0.006) },
      { id: "fb2", name: "Women Help Desk (1091)", category: "POLICE", lat: lat - 0.009, lng: lng + 0.007, phone: "1091", address: "24/7 Women Safety Helpline", distance: distanceMeters(lat, lng, lat - 0.009, lng + 0.007) },
      { id: "fb3", name: "Emergency Medical Ambulance (108)", category: "HOSPITAL", lat: lat + 0.005, lng: lng - 0.008, phone: "108", address: "Live lookup unavailable offline — call 108 / 112", distance: distanceMeters(lat, lng, lat + 0.005, lng - 0.008) },
    ];
  }

  function renderPlacesListOnly() {
    const listEl = document.getElementById("places-list");
    if (!listEl) return;
    const filtered = nearbyPlaces.filter((p) => mapCategory === "ALL" || p.category === mapCategory);
    if (filtered.length === 0) {
      listEl.innerHTML = `<div class="muted">No matching places found in this radius.</div>`;
      return;
    }
    listEl.innerHTML = filtered
      .map(
        (p) => `
      <div class="card card-flat row" style="padding:14px;">
        <div style="min-width:0;">
          <div class="row-wrap" style="gap:6px;">
            <strong>${esc(p.name)}</strong>
            <span class="pill ${p.category === "POLICE" ? "pill-indigo" : "pill-crimson"}">${p.category}</span>
          </div>
          <div class="small">${fmtDistance(p.distance)} away • ${esc(p.address)}</div>
        </div>
        <div class="row-wrap" style="flex-shrink:0;">
          <a class="btn btn-secondary btn-sm" href="tel:${esc(p.phone)}">📞 ${esc(p.phone)}</a>
          <a class="btn btn-emerald btn-sm" target="_blank" rel="noopener" href="https://www.google.com/maps/dir/?api=1&destination=${p.lat},${p.lng}">Navigate</a>
        </div>
      </div>`
      )
      .join("");
  }

  // Fake Call
  function triggerFakeCall(name, number, delaySec = 0) {
    fakeCallState.callerName = (name || state.preferences.fakeCallerName || "Mom").trim();
    fakeCallState.callerNumber = (number || state.preferences.fakeCallerNumber || "+91 98765 43210").trim();
    if (fakeCallState.delayTimer) clearTimeout(fakeCallState.delayTimer);
    if (delaySec > 0) {
      toast(`Fake call from ${fakeCallState.callerName} scheduled in ${delaySec}s...`);
      fakeCallState.delayTimer = setTimeout(() => showFakeCallNow(), delaySec * 1000);
    } else {
      showFakeCallNow();
    }
  }

  function showFakeCallNow() {
    ensureAudioCtx();
    fakeCallState.open = true;
    fakeCallState.answered = false;
    fakeCallState.elapsed = 0;
    startRingtone();
    renderFakeCallOverlay();
  }

  function acceptFakeCall() {
    stopRingtone();
    fakeCallState.answered = true;
    fakeCallState.elapsed = 0;
    if (fakeCallState.timer) clearInterval(fakeCallState.timer);
    fakeCallState.timer = setInterval(() => {
      fakeCallState.elapsed += 1;
      renderFakeCallOverlay();
    }, 1000);
    renderFakeCallOverlay();
  }

  function endFakeCall() {
    stopRingtone();
    if (fakeCallState.timer) clearInterval(fakeCallState.timer);
    fakeCallState.open = false;
    fakeCallState.answered = false;
    renderFakeCallOverlay();
  }

  function renderFakeCallOverlay() {
    const el = document.getElementById("fake-call-overlay");
    if (!el) return;
    if (!fakeCallState.open) {
      el.classList.add("hidden");
      return;
    }
    el.classList.remove("hidden");
    el.innerHTML = `
      <div style="text-align:center;">
        <p style="opacity:0.78;font-size:1rem;margin-bottom:22px;">
          ${fakeCallState.answered ? fmtTime(fakeCallState.elapsed) : "Incoming voice call..."}
        </p>
        <div class="call-avatar">👤</div>
        <h2 style="font-size:2.2rem;font-weight:700;">${esc(fakeCallState.callerName)}</h2>
        <p style="opacity:0.68;font-size:1rem;">${esc(fakeCallState.callerNumber)}</p>
      </div>
      ${
        fakeCallState.answered
          ? `<div class="stack" style="align-items:center;gap:34px;width:100%;max-width:340px;">
               <div class="row" style="width:100%;justify-content:space-around;opacity:0.86;font-size:0.85rem;">
                 <div style="text-align:center;">🔇<br/>Mute</div>
                 <div style="text-align:center;">🔊<br/>Speaker</div>
                 <div style="text-align:center;">⌨️<br/>Keypad</div>
               </div>
               <button class="call-circle" style="background:#e11d48;" onclick="App.endFakeCall()">📵</button>
             </div>`
          : `<div class="row" style="width:100%;max-width:320px;justify-content:space-around;">
               <div style="text-align:center;">
                 <button class="call-circle" style="background:#e11d48;" onclick="App.endFakeCall()">📵</button>
                 <div style="margin-top:8px;font-size:0.85rem;opacity:0.85;">Decline</div>
               </div>
               <div style="text-align:center;">
                 <button class="call-circle" style="background:#10b981;" onclick="App.acceptFakeCall()">📞</button>
                 <div style="margin-top:8px;font-size:0.85rem;opacity:0.85;">Accept</div>
               </div>
             </div>`
      }
    `;
  }

  // PIN Lock
  function renderPinOverlay() {
    const el = document.getElementById("pin-overlay");
    if (!el) return;
    if (pinUnlocked || !state.pinHash) {
      el.classList.add("hidden");
      return;
    }
    el.classList.remove("hidden");
    const dots = [0, 1, 2, 3].map((i) => `<span class="pin-dot ${i < pinBuffer.length ? "filled" : ""}"></span>`).join("");
    el.innerHTML = `
      <div style="text-align:center;margin-top:32px;">
        <img src="icon.svg" style="width:58px;height:58px;border-radius:16px;margin-bottom:14px;" />
        <h2>SafeCircle Locked</h2>
        <p style="opacity:0.7;font-size:0.9rem;">Enter your 4-digit privacy PIN</p>
        <div class="pin-dots">${dots}</div>
      </div>
      <div class="pin-pad">
        ${[1, 2, 3, 4, 5, 6, 7, 8, 9, "C", 0, "⌫"]
          .map((k) => `<button class="pin-key" onclick="App.pinPress('${k}')">${k}</button>`)
          .join("")}
      </div>
      <button class="btn btn-primary btn-sm" onclick="App.emergencyBypassPin()">🚨 Emergency SOS Without PIN</button>
    `;
  }

  async function pinPress(k) {
    if (k === "C") pinBuffer = "";
    else if (k === "⌫") pinBuffer = pinBuffer.slice(0, -1);
    else if (pinBuffer.length < 4) pinBuffer += String(k);
    renderPinOverlay();
    if (pinBuffer.length === 4) {
      const h = await SafeCrypto.sha256Hex(pinBuffer);
      if (h === state.pinHash) {
        pinUnlocked = true;
        pinBuffer = "";
        renderPinOverlay();
        toast("App unlocked.");
      } else {
        pinBuffer = "";
        renderPinOverlay();
        toast("Incorrect PIN.", "error");
      }
    }
  }

  function emergencyBypassPin() {
    pinUnlocked = true;
    renderPinOverlay();
    triggerSosImmediate("Emergency PIN Bypass");
  }

  // First-time Onboarding Modal
  function maybeShowOnboarding() {
    if (state.profile.onboarded) return;
    const bd = document.getElementById("modal-backdrop");
    const card = document.getElementById("modal-card");
    if (!bd || !card) return;
    bd.classList.remove("hidden");
    card.innerHTML = `
      <div class="stack">
        <div class="row-wrap">
          <img src="icon.svg" style="width:42px;height:42px;border-radius:12px;" />
          <div>
            <h2>Welcome to SafeCircle</h2>
            <p class="muted">Set up your safety profile in 10 seconds</p>
          </div>
        </div>
        <div>
          <label class="field-label">Your Name</label>
          <input id="ob-name" class="input" placeholder="e.g., Ananya Sharma" />
        </div>
        <div>
          <label class="field-label">First Emergency Contact Name (Optional)</label>
          <input id="ob-cname" class="input" placeholder="e.g., Mom" />
        </div>
        <div>
          <label class="field-label">Contact Phone Number (Encrypted locally)</label>
          <input id="ob-cphone" class="input" type="tel" placeholder="e.g., +91 98765 43210" />
        </div>
        <button class="btn btn-primary btn-block" onclick="App.finishOnboarding()">Start Using SafeCircle</button>
        <button class="btn btn-secondary btn-sm btn-block" onclick="App.skipOnboarding()">Skip for now</button>
      </div>
    `;
  }

  async function finishOnboarding() {
    const name = document.getElementById("ob-name")?.value.trim() || "SafeCircle User";
    const cname = document.getElementById("ob-cname")?.value.trim() || "";
    const cphone = document.getElementById("ob-cphone")?.value.trim() || "";
    state.profile = { name, phone: "", onboarded: true };
    if (cname && cphone.length >= 6) {
      const encPhone = await SafeCrypto.encryptLocal(cphone);
      state.contacts.push({
        id: uid("ct"),
        name: cname,
        relationship: "Trusted Contact",
        encPhone,
        isPrimary: true,
        enableAutoCall: true,
      });
      await loadDecryptedContacts();
    }
    if (state.groups[0]) {
      state.groups[0].members = [{ uid: "self", name, role: "ADMIN", joinedAt: Date.now() }];
    }
    saveState();
    document.getElementById("modal-backdrop").classList.add("hidden");
    updateStatusBar();
    renderCurrentView();
    startTracking(true);
    toast("SafeCircle is ready!");
  }

  function skipOnboarding() {
    state.profile.onboarded = true;
    saveState();
    document.getElementById("modal-backdrop").classList.add("hidden");
    startTracking(true);
    renderCurrentView();
  }

  // Contacts CRUD
  async function addContact() {
    const name = document.getElementById("ct-name")?.value.trim();
    const phone = document.getElementById("ct-phone")?.value.trim();
    const rel = document.getElementById("ct-rel")?.value.trim() || "Trusted Contact";
    const isPrimary = !!document.getElementById("ct-primary")?.checked;
    if (!name || !phone || phone.length < 7) {
      toast("Enter a valid contact name and phone number.", "warn");
      return;
    }
    if (isPrimary) state.contacts.forEach((c) => (c.isPrimary = false));
    const encPhone = await SafeCrypto.encryptLocal(phone);
    state.contacts.push({
      id: uid("ct"),
      name,
      relationship: rel,
      encPhone,
      isPrimary: isPrimary || state.contacts.length === 0,
      enableAutoCall: isPrimary || state.contacts.length === 0,
    });
    saveState();
    await loadDecryptedContacts();
    logAudit("CONTACT_ADDED", `${name} saved (AES-256-GCM encrypted)`);
    toast(`${name} saved securely!`);
    renderCurrentView();
  }

  async function deleteContact(id) {
    state.contacts = state.contacts.filter((c) => c.id !== id);
    saveState();
    await loadDecryptedContacts();
    toast("Contact removed.");
    renderCurrentView();
  }

  // Status Bar & Navigation
  function updateStatusBar() {
    const netPill = document.getElementById("pill-network");
    const gpsPill = document.getElementById("pill-gps");
    const batPill = document.getElementById("pill-battery");
    const sideUser = document.getElementById("side-user-label");

    if (netPill) {
      netPill.textContent = isOnline ? "● Online" : "● Offline Mode";
      netPill.className = `pill ${isOnline ? "pill-emerald" : "pill-amber"}`;
    }
    if (gpsPill) {
      if (locationState.lat != null) {
        gpsPill.textContent = `GPS ±${locationState.accuracy || 10}m`;
        gpsPill.className = "pill pill-emerald";
      } else if (locationState.watching) {
        gpsPill.textContent = "GPS Locating...";
        gpsPill.className = "pill pill-amber";
      } else {
        gpsPill.textContent = "GPS Off";
        gpsPill.className = "pill pill-indigo";
      }
    }
    if (batPill) {
      const tag = batteryInfo.supported ? `${batteryInfo.level}%${batteryInfo.charging ? "⚡" : ""}` : "Ready";
      batPill.textContent = `🔋 ${tag}`;
      batPill.className = `pill ${batteryInfo.level <= state.preferences.lowBatteryThreshold ? "pill-amber" : "pill-emerald"}`;
    }
    if (sideUser) sideUser.textContent = state.profile.name || "Personal Safety";
  }

  function switchTab(tab) {
    currentTab = tab;
    const titles = {
      home: "Safety & SOS",
      circles: "Private Circles (RBAC)",
      map: "Nearby Help Map",
      timer: "Safe-Arrival Timer",
      vault: "Evidence Vault",
      fakecall: "Fake Call",
      settings: "Contacts & Settings",
    };
    document.getElementById("topbar-title").textContent = titles[tab] || "SafeCircle";
    document.querySelectorAll("#side-nav button, #bottom-nav button").forEach((b) => {
      b.classList.toggle("active", b.dataset.tab === tab);
    });
    renderCurrentView();
    if (tab === "map") {
      setTimeout(() => initOrRefreshMap(), 30);
    }
  }

  // Renderers
  function renderCurrentView() {
    const root = document.getElementById("view-root");
    if (!root) return;
    if (currentTab === "home") renderHome(root);
    else if (currentTab === "circles") renderCircles(root);
    else if (currentTab === "map") renderMap(root);
    else if (currentTab === "timer") renderTimer(root);
    else if (currentTab === "vault") renderVault(root);
    else if (currentTab === "fakecall") renderFakeCallPage(root);
    else renderSettings(root);
  }

  function renderHome(root) {
    const policy = computeBatteryPolicy();
    const isSos = !!state.activeSos;
    const primary = decryptedContacts.find((c) => c.isPrimary) || decryptedContacts[0];
    const allPhones = decryptedContacts.map((c) => c.phone);
    const activeTimerRem = state.safeTimer ? Math.max(0, Math.round((state.safeTimer.expiresAtMs - Date.now()) / 1000)) : 0;

    root.innerHTML = `
      ${
        state.safeTimer
          ? `<div class="banner banner-amber">
               <div><strong>⏱ Safe-Arrival Timer active:</strong> Heading to ${esc(state.safeTimer.destination)} — <strong id="home-timer-rem">${fmtTime(activeTimerRem)}</strong> left</div>
               <div class="row-wrap">
                 <button class="btn btn-emerald btn-sm" onclick="App.checkInSafe()">✓ I'm Safe</button>
                 <button class="btn btn-secondary btn-sm" onclick="App.switchTab('timer')">Open Timer</button>
               </div>
             </div>`
          : ""
      }

      ${
        !isOnline
          ? `<div class="banner banner-amber">
               <div><strong>Offline Mode Active:</strong> App shell cached via Service Worker. SOS SMS & Call still work directly over cellular network.</div>
             </div>`
          : ""
      }

      ${
        decryptedContacts.length === 0
          ? `<div class="banner banner-emerald">
               <div><strong>Quick Setup:</strong> Add at least 1 emergency contact so SOS SMS & auto-call work instantly.</div>
               <button class="btn btn-emerald btn-sm" onclick="App.switchTab('settings')">Add Contact</button>
             </div>`
          : ""
      }

      <!-- Hero SOS Panel -->
      <section class="card sos-hero ${isSos ? "is-active" : ""}">
        <div class="sos-center">
          <div class="sos-ring ${isSos || countdownSec !== null ? "pulse" : ""}">
            <button class="sos-button ${isSos ? "active" : ""}" onclick="App.triggerSosCountdown('SOS Button')">
              <span class="big">${isSos ? "SAFE" : countdownSec !== null ? countdownSec : "SOS"}</span>
              <span class="sub">${isSos ? "Tap to end alert" : countdownSec !== null ? "Tap to cancel" : "Tap for 3s alert"}</span>
            </button>
          </div>
          ${
            countdownSec !== null
              ? `<button class="btn btn-primary btn-sm" onclick="App.triggerSosImmediate('Immediate SOS Tap')">Send Immediately</button>`
              : ""
          }
        </div>

        <div class="stack">
          <div>
            <h2>${isSos ? "🚨 EMERGENCY ALERT ACTIVE" : "Instant Emergency Command"}</h2>
            <p class="muted">
              ${
                isSos
                  ? `Triggered via <strong>${esc(state.activeSos.source)}</strong>. Tap SMS, WhatsApp, or Call below to notify your trusted contacts immediately.`
                  : "Press <strong>SOS</strong>, shake your phone (mobile), press <strong>Shift / Esc 5×</strong> rapidly, or use the home-screen shortcut."
              }
            </p>
          </div>

          ${
            isSos
              ? `<div class="mono">${esc(state.activeSos.smsBody)}</div>
                 <div class="row-wrap">
                   ${
                     allPhones.length
                       ? `<a class="btn btn-primary" href="${buildSmsHref(allPhones, state.activeSos.smsBody)}">💬 Send SMS (${allPhones.length})</a>`
                       : `<button class="btn btn-primary" onclick="App.shareSosLocation()">📤 Share SOS Alert</button>`
                   }
                   ${
                     primary
                       ? `<a class="btn btn-emerald" href="tel:${esc(primary.phone)}">📞 Call ${esc(primary.name)}</a>
                          <a class="btn btn-secondary" target="_blank" rel="noopener" href="${buildWhatsAppHref(primary.phone, state.activeSos.smsBody)}">WhatsApp</a>`
                       : `<a class="btn btn-emerald" href="tel:112">📞 Call 112</a>`
                   }
                   <button class="btn btn-secondary" onclick="App.shareSosLocation()">Copy / Share</button>
                 </div>
                 <button class="btn btn-emerald btn-block" onclick="App.resolveSos()">✓ I'm Safe — Stop Siren & End SOS</button>`
              : `<div class="row-wrap">
                   <button class="btn btn-secondary btn-sm" onclick="App.enableShakePermission()">${motionActive ? "✓ Shake Enabled" : "📱 Enable Shake SOS"}</button>
                   <button class="btn btn-secondary btn-sm" onclick="App.triggerFakeCall(null, null, 0)">📞 Instant Fake Call</button>
                   <button class="btn btn-secondary btn-sm" onclick="${recordingMode ? "App.stopRecording()" : "App.startRecording('AUDIO', 'Quick SOS Audio')"}">
                     ${recordingMode ? "■ Stop Recording" : "🎙 Quick Audio"}
                   </button>
                 </div>
                 <div class="small">
                   Live GPS: ${
                     locationState.lat != null
                       ? `<strong>${locationState.lat.toFixed(5)}, ${locationState.lng.toFixed(5)}</strong> (±${locationState.accuracy}m)`
                       : "Tap Enable GPS below to lock your location"
                   }
                 </div>`
          }
        </div>
      </section>

      <!-- Live Tracking Card -->
      <section class="card card-flat row" style="flex-wrap:wrap;">
        <div>
          <h3>Live GPS Tracking • ${policy.label}</h3>
          <p class="muted">Adaptive interval: <strong>${policy.interval}</strong> • Battery: <strong>${batteryInfo.level}%</strong> ${policy.warn ? "⚠ Low-Battery Mode" : ""}</p>
        </div>
        <div class="row-wrap">
          <button class="btn btn-secondary btn-sm" onclick="App.shareEncryptedLocationLink()">🔒 Share Encrypted Link</button>
          <button class="btn ${locationState.watching ? "btn-emerald" : "btn-indigo"} btn-sm" onclick="${locationState.watching ? "App.stopTracking()" : "App.startTracking()"}">
            ${locationState.watching ? "GPS ON" : "Enable GPS"}
          </button>
        </div>
      </section>

      <!-- Quick Tools Grid -->
      <div class="grid-4">
        <button class="action-tile" onclick="App.switchTab('circles')">
          <div class="tile-ico" style="background:var(--indigo-soft);color:#818cf8;">👥</div>
          <strong>Private Circles</strong>
          <span>${state.groups.length} group${state.groups.length === 1 ? "" : "s"} • Join code</span>
        </button>
        <button class="action-tile" onclick="App.switchTab('map')">
          <div class="tile-ico" style="background:var(--emerald-soft);color:var(--emerald);">🗺</div>
          <strong>Nearby Help</strong>
          <span>Live police & hospitals</span>
        </button>
        <button class="action-tile" onclick="App.switchTab('timer')">
          <div class="tile-ico" style="background:var(--amber-soft);color:var(--amber);">⏱</div>
          <strong>Safe Timer</strong>
          <span>Auto-alert if overdue</span>
        </button>
        <button class="action-tile" onclick="App.switchTab('vault')">
          <div class="tile-ico" style="background:var(--crimson-soft);color:#fb7185;">🎙</div>
          <strong>Evidence Vault</strong>
          <span>${state.evidenceMeta.length} saved clip${state.evidenceMeta.length === 1 ? "" : "s"}</span>
        </button>
      </div>

      <!-- Emergency Helplines -->
      <section class="card card-flat stack">
        <h3>One-Tap Emergency Helplines (India)</h3>
        <div class="grid-4">
          <a class="helpline-card" href="tel:112"><strong>112</strong><span>All-in-One</span></a>
          <a class="helpline-card" href="tel:1091"><strong>1091</strong><span>Women Help</span></a>
          <a class="helpline-card" href="tel:100"><strong>100</strong><span>Police</span></a>
          <a class="helpline-card" href="tel:108"><strong>108</strong><span>Ambulance</span></a>
        </div>
      </section>
    `;
  }

  function renderCircles(root) {
    const g = getActiveGroup();
    const isAdmin = g?.role === "ADMIN";
    const inviteUrl = g ? `${location.origin}${location.pathname}?join=${g.joinCode}` : "";

    root.innerHTML = `
      <div class="grid-2">
        <section class="card card-flat stack">
          <h3>Create Private Circle</h3>
          <p class="muted">Generates an unambiguous 6-char join code and group-scoped AES-256-GCM encryption key.</p>
          <div class="row">
            <input id="grp-create-name" class="input" placeholder="e.g., Family, Hostel Friends" />
            <button class="btn btn-indigo" onclick="App.createGroup(document.getElementById('grp-create-name').value)">Create</button>
          </div>
        </section>

        <section class="card card-flat stack">
          <h3>Join via 6-Char Code</h3>
          <p class="muted">Enter a circle code shared by a trusted friend or family member.</p>
          <div class="row">
            <input id="grp-join-code" class="input" maxlength="6" placeholder="e.g., SF7K9M" style="text-transform:uppercase;letter-spacing:0.1em;font-weight:700;" />
            <button class="btn btn-emerald" onclick="App.joinGroupByCode(document.getElementById('grp-join-code').value)">Join</button>
          </div>
        </section>
      </div>

      <div class="filter-row">
        ${state.groups
          .map(
            (grp) => `<button class="chip-btn ${grp.id === g?.id ? "active" : ""}" onclick="App.selectGroup('${grp.id}')">${esc(grp.name)} (${grp.joinCode})</button>`
          )
          .join("")}
      </div>

      ${
        g
          ? `<section class="card stack">
               <div class="row" style="flex-wrap:wrap;">
                 <div>
                   <div class="row-wrap" style="gap:8px;">
                     <h2>${esc(g.name)}</h2>
                     <span class="pill ${isAdmin ? "pill-indigo" : "pill-emerald"}">Your role: ${g.role}</span>
                     <span class="pill pill-emerald">🔒 AES-256-GCM</span>
                   </div>
                   <p class="muted">Join Code: <strong style="color:#818cf8;font-size:1rem;letter-spacing:0.1em;">${g.joinCode}</strong></p>
                 </div>
                 <div class="row-wrap">
                   <button class="btn btn-secondary btn-sm" onclick="App.copyText('${inviteUrl}', 'Circle invite link copied!')">Copy Invite Link</button>
                   <button class="btn btn-indigo btn-sm" onclick="App.shareEncryptedLocationLink()">Share My Encrypted Location</button>
                 </div>
               </div>

               ${
                 isAdmin
                   ? `<div class="row" style="padding-top:6px;">
                        <input id="mbr-add-name" class="input" placeholder="Add trusted member name (e.g., Mom, Sister)..." />
                        <button class="btn btn-secondary" onclick="App.addMemberToActiveGroup(document.getElementById('mbr-add-name').value)">Add</button>
                      </div>`
                   : ""
               }

               <div class="stack">
                 ${
                   g.members.length === 0
                     ? `<div class="muted">No members listed yet. Share your code <strong>${g.joinCode}</strong> or add family members above.</div>`
                     : g.members
                         .map(
                           (m) => `
                       <div class="card card-flat row" style="padding:12px 14px;">
                         <div>
                           <strong>${esc(m.name)}</strong>
                           <span class="pill ${m.role === "ADMIN" ? "pill-indigo" : "pill-emerald"}" style="margin-left:6px;">${m.role}</span>
                         </div>
                         ${
                           isAdmin
                             ? `<div class="row-wrap">
                                  <button class="btn btn-secondary btn-sm" onclick="App.toggleMemberRole('${m.uid}')">${m.role === "ADMIN" ? "Make Member" : "Make Admin"}</button>
                                  ${m.uid !== "self" ? `<button class="btn btn-danger-outline btn-sm" onclick="App.removeMember('${m.uid}')">Remove</button>` : ""}
                                </div>`
                             : m.uid === "self"
                             ? `<button class="btn btn-danger-outline btn-sm" onclick="App.removeMember('self')">Leave</button>`
                             : ""
                         }
                       </div>`
                         )
                         .join("")
                 }
               </div>
             </section>`
          : ""
      }

      <section class="card card-flat stack">
        <h3>Decrypt Member's Live Location Link</h3>
        <p class="muted">Paste an encrypted <code>#loc=...</code> link sent by a member in this circle — it decrypts locally in your browser using the group join code.</p>
        <input id="dec-link-input" class="input" placeholder="Paste SafeCircle encrypted link or v1:... ciphertext" />
        <div class="row">
          <input id="dec-code-input" class="input" maxlength="6" value="${g?.joinCode || ""}" placeholder="6-char join code" style="max-width:170px;text-transform:uppercase;" />
          <button class="btn btn-indigo" onclick="App.decryptIncomingLocationLink(document.getElementById('dec-link-input').value, document.getElementById('dec-code-input').value)">Decrypt & View on Map</button>
        </div>
      </section>

      <section class="card card-flat stack">
        <h3>Security & RBAC Audit Log</h3>
        ${
          state.auditLogs.length === 0
            ? `<div class="muted">No security events recorded yet.</div>`
            : state.auditLogs
                .slice(0, 8)
                .map(
                  (l) => `<div class="row small" style="padding:4px 0;border-bottom:1px solid var(--border);">
                            <span><strong>${esc(l.event)}</strong> — ${esc(l.detail)}</span>
                            <span>${fmtDate(l.at)}</span>
                          </div>`
                )
                .join("")
        }
      </section>
    `;
  }

  function renderMap(root) {
    root.innerHTML = `
      <section class="card card-flat stack">
        <div class="row" style="flex-wrap:wrap;">
          <div>
            <h2>Live Safety Map & Nearby Help</h2>
            <p class="muted">Real OpenStreetMap + Overpass API search for Police Stations & Hospitals around your GPS coordinates.</p>
          </div>
          <div class="row-wrap">
            <button class="btn btn-emerald btn-sm" onclick="App.startTracking(); App.refreshNearby();">📍 Locate Me & Refresh</button>
          </div>
        </div>
        <div class="filter-row">
          ${["ALL", "POLICE", "HOSPITAL"]
            .map((c) => `<button class="chip-btn ${mapCategory === c ? "active" : ""}" onclick="App.setMapCategory('${c}')">${c === "ALL" ? "All Places" : c === "POLICE" ? "Police Stations" : "Hospitals"}</button>`)
            .join("")}
        </div>
        <div id="leaflet-map"></div>
        ${
          sharedMemberLocations.length
            ? `<div class="banner banner-emerald"><strong>${sharedMemberLocations.length} decrypted circle member pin(s)</strong> shown on map in amber/red.</div>`
            : ""
        }
      </section>

      <section class="card card-flat stack">
        <h3>Nearest Police Stations & Hospitals</h3>
        <div id="places-list" class="stack"></div>
      </section>
    `;
    renderPlacesListOnly();
  }

  function renderTimer(root) {
    const t = state.safeTimer;
    const rem = t ? Math.max(0, Math.round((t.expiresAtMs - Date.now()) / 1000)) : 0;
    const circ = 2 * Math.PI * 92;
    const offset = t && t.durationMin > 0 ? circ * (1 - rem / (t.durationMin * 60)) : 0;

    root.innerHTML = t
      ? `<section class="card stack" style="text-align:center;max-width:540px;margin:0 auto;width:100%;">
           <h2>Safe-Arrival Timer Running</h2>
           <p class="muted">Heading to <strong>${esc(t.destination)}</strong>. If you don't tap <strong>I'm Safe</strong> before 00:00, SOS triggers automatically.</p>
           <div class="timer-ring-wrap">
             <svg viewBox="0 0 210 210">
               <circle cx="105" cy="105" r="92" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="12" />
               <circle id="timer-progress-ring" cx="105" cy="105" r="92" fill="none" stroke="#f59e0b" stroke-width="12" stroke-linecap="round" stroke-dasharray="${circ}" stroke-dashoffset="${offset}" />
             </svg>
             <div class="timer-ring-center">
               <div class="clock" id="timer-clock">${fmtTime(rem)}</div>
               <span class="small">remaining</span>
             </div>
           </div>
           <button class="btn btn-emerald btn-block" onclick="App.checkInSafe()">✓ I'm Safe — Check In</button>
           <div class="grid-2">
             <button class="btn btn-secondary" onclick="App.extendSafeTimer(10)">+10 min</button>
             <button class="btn btn-danger-outline" onclick="App.cancelSafeTimer()">Cancel Timer</button>
           </div>
         </section>`
      : `<section class="card stack" style="max-width:560px;margin:0 auto;width:100%;">
           <h2>Start Safe-Arrival Timer</h2>
           <p class="muted">Keep this tab open or installed as a PWA. Persists across refreshes and automatically alerts you + triggers SOS if overdue.</p>
           <div>
             <label class="field-label">Destination</label>
             <input id="tmr-dest" class="input" placeholder="e.g., Home, Hostel Gate, Metro Station" value="Home" />
           </div>
           <div>
             <label class="field-label">Preset Duration</label>
             <div class="filter-row">
               ${[5, 10, 20, 30, 60]
                 .map((m) => `<button class="chip-btn" onclick="App.startSafeTimer(document.getElementById('tmr-dest').value, ${m})">${m} min</button>`)
                 .join("")}
             </div>
           </div>
           <div class="row">
             <input id="tmr-custom" class="input" type="number" min="1" max="720" value="15" />
             <button class="btn btn-amber" onclick="App.startSafeTimer(document.getElementById('tmr-dest').value, document.getElementById('tmr-custom').value)">Start Timer</button>
           </div>
         </section>`;
  }

  function renderVault(root) {
    root.innerHTML = `
      <section class="card stack">
        <div class="row" style="flex-wrap:wrap;">
          <div>
            <h2>Audio & Video Evidence Vault</h2>
            <p class="muted">Real browser <code>MediaRecorder</code> captures stored strictly on your device in <strong>IndexedDB</strong> (never uploaded to any server).</p>
          </div>
          ${recordingMode ? `<span class="pill pill-crimson">● REC ${recordingMode} <span id="rec-elapsed">${fmtTime(recordingElapsed)}</span></span>` : `<span class="pill pill-emerald">🔒 Device-Private Storage</span>`}
        </div>
        <video id="video-preview" muted playsinline></video>
        <div class="row-wrap">
          ${
            recordingMode
              ? `<button class="btn btn-primary" onclick="App.stopRecording()">■ Stop & Save Recording</button>`
              : `<button class="btn btn-indigo" onclick="App.startRecording('AUDIO', 'Manual Audio')">🎙 Record Audio Evidence</button>
                 <button class="btn btn-primary" onclick="App.startRecording('VIDEO', 'Manual Video')">🎥 Record Video Evidence</button>`
          }
        </div>
      </section>

      <section class="card card-flat stack">
        <h3>Saved Recordings (${state.evidenceMeta.length})</h3>
        ${
          state.evidenceMeta.length === 0
            ? `<div class="muted">No evidence clips saved yet. Audio is automatically captured when SOS triggers (if enabled in Settings).</div>`
            : state.evidenceMeta
                .map(
                  (ev) => `
              <div class="card card-flat stack" style="padding:14px;">
                <div class="row" style="flex-wrap:wrap;">
                  <div>
                    <strong>${ev.type === "VIDEO" ? "🎥" : "🎙"} ${ev.type} • ${fmtTime(ev.durationSec)}</strong>
                    <div class="small">${esc(ev.source)} • ${fmtDate(ev.createdAt)} • ${Math.max(1, Math.round(ev.sizeBytes / 1024))} KB</div>
                    ${ev.lat != null ? `<div class="small">GPS: <a target="_blank" style="color:#818cf8;" href="${mapsUrl(ev.lat, ev.lng)}">${ev.lat.toFixed(4)}, ${ev.lng.toFixed(4)}</a></div>` : ""}
                  </div>
                  <div class="row-wrap">
                    <button class="btn btn-secondary btn-sm" onclick="App.playEvidence('${ev.id}', '${ev.type}')">▶ Play</button>
                    <button class="btn btn-emerald btn-sm" onclick="App.downloadEvidence('${ev.id}', '${ev.type}')">⬇ Download</button>
                    <button class="btn btn-danger-outline btn-sm" onclick="App.deleteEvidence('${ev.id}')">Delete</button>
                  </div>
                </div>
                <div id="player-${ev.id}"></div>
              </div>`
                )
                .join("")
        }
      </section>
    `;
  }

  async function playEvidence(id, type) {
    const holder = document.getElementById(`player-${id}`);
    if (!holder) return;
    const blob = await SafeCrypto.getBlob(id);
    if (!blob) {
      toast("Recording blob missing.", "error");
      return;
    }
    let url = activeBlobUrls.get(id);
    if (!url) {
      url = URL.createObjectURL(blob);
      activeBlobUrls.set(id, url);
    }
    holder.innerHTML =
      type === "VIDEO"
        ? `<video controls autoplay src="${url}" style="width:100%;max-height:260px;border-radius:10px;background:#000;"></video>`
        : `<audio controls autoplay src="${url}" style="width:100%;"></audio>`;
  }

  async function downloadEvidence(id, type) {
    const blob = await SafeCrypto.getBlob(id);
    if (!blob) return toast("Recording not found.", "error");
    const ext = (blob.type || "").includes("mp4") ? "mp4" : "webm";
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `SafeCircle-${id}.${ext}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  }

  async function deleteEvidence(id) {
    await SafeCrypto.deleteBlob(id);
    state.evidenceMeta = state.evidenceMeta.filter((e) => e.id !== id);
    saveState();
    toast("Recording deleted.");
    renderCurrentView();
  }

  function renderFakeCallPage(root) {
    root.innerHTML = `
      <section class="card stack" style="max-width:560px;margin:0 auto;width:100%;">
        <h2>Incoming Fake Call</h2>
        <p class="muted">Trigger a realistic full-screen incoming call with synthesized ringtone & vibration to discreetly leave uncomfortable situations.</p>
        <div>
          <label class="field-label">Quick Caller Presets</label>
          <div class="filter-row">
            <button class="chip-btn" onclick="document.getElementById('fc-name').value='Mom';document.getElementById('fc-num').value='+91 98765 43210';">Mom</button>
            <button class="chip-btn" onclick="document.getElementById('fc-name').value='Dad';document.getElementById('fc-num').value='+91 98111 22334';">Dad</button>
            <button class="chip-btn" onclick="document.getElementById('fc-name').value='Police Help Desk';document.getElementById('fc-num').value='1091';">Police Desk</button>
            <button class="chip-btn" onclick="document.getElementById('fc-name').value='Office Cab Driver';document.getElementById('fc-num').value='+91 99887 76655';">Cab Driver</button>
          </div>
        </div>
        <div class="grid-2">
          <div>
            <label class="field-label">Caller Name</label>
            <input id="fc-name" class="input" value="${esc(state.preferences.fakeCallerName)}" />
          </div>
          <div>
            <label class="field-label">Caller Number</label>
            <input id="fc-num" class="input" value="${esc(state.preferences.fakeCallerNumber)}" />
          </div>
        </div>
        <div class="grid-4">
          <button class="btn btn-emerald" onclick="App.triggerFakeCall(document.getElementById('fc-name').value, document.getElementById('fc-num').value, 0)">Ring Now</button>
          <button class="btn btn-secondary" onclick="App.triggerFakeCall(document.getElementById('fc-name').value, document.getElementById('fc-num').value, 5)">In 5s</button>
          <button class="btn btn-secondary" onclick="App.triggerFakeCall(document.getElementById('fc-name').value, document.getElementById('fc-num').value, 15)">In 15s</button>
          <button class="btn btn-secondary" onclick="App.triggerFakeCall(document.getElementById('fc-name').value, document.getElementById('fc-num').value, 30)">In 30s</button>
        </div>
      </section>
    `;
  }

  function renderSettings(root) {
    const p = state.preferences;
    root.innerHTML = `
      <section class="card stack">
        <h2>Emergency Contacts (AES-256-GCM Encrypted)</h2>
        <p class="muted">Phone numbers are encrypted locally with Web Crypto API before saving to device storage.</p>
        <div class="grid-3">
          <input id="ct-name" class="input" placeholder="Name (e.g., Mom)" />
          <input id="ct-phone" class="input" type="tel" placeholder="Phone (+91...)" />
          <input id="ct-rel" class="input" placeholder="Relationship" value="Family" />
        </div>
        <div class="row" style="flex-wrap:wrap;">
          <label class="row-wrap small" style="cursor:pointer;">
            <input id="ct-primary" type="checkbox" checked /> Primary (Auto-call target)
          </label>
          <button class="btn btn-primary btn-sm" onclick="App.addContact()">+ Add Trusted Contact</button>
        </div>
        <div class="stack">
          ${
            decryptedContacts.length === 0
              ? `<div class="muted">No emergency contacts added yet.</div>`
              : decryptedContacts
                  .map(
                    (c) => `<div class="card card-flat row" style="padding:12px 14px;">
                              <div>
                                <strong>${esc(c.name)}</strong> ${c.isPrimary ? `<span class="pill pill-crimson">PRIMARY</span>` : ""}
                                <div class="small">${esc(c.relationship)} • ${esc(c.phone)} • 🔒 Encrypted</div>
                              </div>
                              <div class="row-wrap">
                                <a class="btn btn-emerald btn-sm" href="tel:${esc(c.phone)}">Call</a>
                                <button class="btn btn-danger-outline btn-sm" onclick="App.deleteContact('${c.id}')">Delete</button>
                              </div>
                            </div>`
                  )
                  .join("")
          }
        </div>
      </section>

      <section class="card card-flat stack">
        <h3>Safety Triggers & Preferences</h3>
        ${toggleRow("Shake-to-SOS Gesture", "Trigger SOS when phone is shaken rapidly 3 times", p.shakeSos, "shakeSos")}
        ${toggleRow("5× Rapid Key / Screen Trigger", "Press Shift or Escape 5× quickly (or lock/unlock tab 5×)", p.rapidKeySos, "rapidKeySos")}
        ${toggleRow("Auto-Record Audio on SOS", "Automatically starts microphone recording to Evidence Vault", p.autoRecordOnSos, "autoRecordOnSos")}
        ${toggleRow("Loud Emergency Siren on SOS", "Plays synthesized alarm tone to draw attention nearby", p.sirenOnSos, "sirenOnSos")}
        <div class="row" style="padding-top:8px;">
          <div>
            <strong>Appearance</strong>
            <div class="small">Switch between Dark (night-safe) and Light mode</div>
          </div>
          <button class="btn btn-secondary btn-sm" onclick="App.toggleTheme()">${state.theme === "dark" ? "☀ Light Mode" : "🌙 Dark Mode"}</button>
        </div>
      </section>

      <section class="card card-flat stack">
        <h3>Privacy PIN Lock & App Data</h3>
        <div class="row" style="flex-wrap:wrap;">
          <input id="pin-new" class="input" maxlength="4" type="password" placeholder="4-digit PIN (e.g., 2580)" style="max-width:200px;" />
          <div class="row-wrap">
            <button class="btn btn-indigo btn-sm" onclick="App.setPin(document.getElementById('pin-new').value)">${state.pinHash ? "Update PIN" : "Enable PIN Lock"}</button>
            ${state.pinHash ? `<button class="btn btn-secondary btn-sm" onclick="App.clearPin()">Disable PIN</button>` : ""}
          </div>
        </div>
        <div class="row-wrap" style="padding-top:8px;">
          <button class="btn btn-secondary btn-sm" onclick="App.enableShakePermission()">📱 Grant Shake Sensor</button>
          <button class="btn btn-secondary btn-sm" onclick="App.requestNotifications()">🔔 Enable Notifications</button>
          <button class="btn btn-danger-outline btn-sm" onclick="App.resetAllData()">Reset All Local Data</button>
        </div>
      </section>
    `;
  }

  function toggleRow(title, subtitle, checked, key) {
    return `
      <div class="row" style="padding:6px 0;border-bottom:1px solid var(--border);">
        <div style="padding-right:10px;">
          <strong>${title}</strong>
          <div class="small">${subtitle}</div>
        </div>
        <label class="switch">
          <input type="checkbox" ${checked ? "checked" : ""} onchange="App.setPref('${key}', this.checked)" />
          <span class="slider"></span>
        </label>
      </div>
    `;
  }

  function setPref(key, value) {
    state.preferences[key] = value;
    saveState();
    toast("Preference updated.");
  }

  function toggleTheme() {
    state.theme = state.theme === "dark" ? "light" : "dark";
    document.documentElement.setAttribute("data-theme", state.theme);
    saveState();
    renderCurrentView();
  }

  async function setPin(pin) {
    if (!/^\d{4}$/.test(pin || "")) {
      toast("PIN must be exactly 4 digits.", "warn");
      return;
    }
    state.pinHash = await SafeCrypto.sha256Hex(pin);
    pinUnlocked = true;
    saveState();
    logAudit("PIN_ENABLED", "4-digit privacy lock configured");
    toast("Privacy PIN enabled!");
    renderCurrentView();
  }

  function clearPin() {
    state.pinHash = null;
    pinUnlocked = true;
    saveState();
    toast("Privacy PIN disabled.");
    renderCurrentView();
  }

  async function requestNotifications() {
    if (!("Notification" in window)) return toast("Notifications unsupported.", "warn");
    const res = await Notification.requestPermission();
    toast(`Notification permission: ${res}`);
  }

  async function resetAllData() {
    if (!confirm("Delete all local contacts, circles, logs, and saved evidence recordings?")) return;
    await SafeCrypto.clearAllBlobs();
    localStorage.removeItem(STORAGE_KEY);
    state = structuredClone(DEFAULT_STATE);
    decryptedContacts = [];
    sharedMemberLocations = [];
    toast("All local data cleared.");
    renderCurrentView();
    maybeShowOnboarding();
  }

  async function copyText(text, okMsg = "Copied!") {
    try {
      await navigator.clipboard.writeText(text);
      toast(okMsg);
    } catch {
      prompt("Copy text:", text);
    }
  }

  function selectGroup(id) {
    state.activeGroupId = id;
    saveState();
    renderCurrentView();
  }

  function setMapCategory(cat) {
    mapCategory = cat;
    renderMap(document.getElementById("view-root"));
    setTimeout(() => initOrRefreshMap(), 20);
  }

  function refreshNearby() {
    mapFetchedFor = null;
    if (locationState.lat != null) {
      fetchNearbyPlaces(locationState.lat, locationState.lng);
    } else {
      fetchNearbyPlaces(28.6139, 77.2090);
    }
  }

  // Init
  async function init() {
    document.documentElement.setAttribute("data-theme", state.theme);
    await loadDecryptedContacts();
    initBattery();
    registerRapidTriggerListeners();
    ensureTimerLoop();

    // Register Service Worker for true offline support
    if ("serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => {});
    }

    // PWA Install prompt
    window.addEventListener("beforeinstallprompt", (e) => {
      e.preventDefault();
      deferredInstallPrompt = e;
      const btn = document.getElementById("install-pwa-btn");
      if (btn) {
        btn.style.display = "inline-flex";
        btn.onclick = async () => {
          deferredInstallPrompt.prompt();
          await deferredInstallPrompt.userChoice;
          deferredInstallPrompt = null;
          btn.style.display = "none";
        };
      }
    });

    window.addEventListener("online", () => {
      isOnline = true;
      updateStatusBar();
      toast("Back online.");
    });
    window.addEventListener("offline", () => {
      isOnline = false;
      updateStatusBar();
      toast("Offline — cellular SMS & cached app shell active.", "warn");
    });

    document.querySelectorAll("#side-nav button, #bottom-nav button").forEach((btn) => {
      btn.addEventListener("click", () => switchTab(btn.dataset.tab));
    });

    // URL actions & deep links (?action=sos / ?join=CODE#loc=...)
    const params = new URLSearchParams(location.search);
    const joinParam = params.get("join");
    const actionParam = params.get("action");

    if (joinParam) {
      joinGroupByCode(joinParam);
      if (location.hash.startsWith("#loc=")) {
        await decryptIncomingLocationLink(location.hash, joinParam);
      }
    }

    if (actionParam === "sos") {
      state.profile.onboarded = true;
      saveState();
      triggerSosCountdown("Shortcut SOS");
    } else if (actionParam === "fakecall") {
      state.profile.onboarded = true;
      saveState();
      showFakeCallNow();
    } else if (actionParam === "timer") {
      switchTab("timer");
    } else {
      renderCurrentView();
    }

    updateStatusBar();
    renderPinOverlay();
    if (!state.pinHash && !actionParam && !joinParam) {
      maybeShowOnboarding();
    } else if (state.profile.onboarded) {
      startTracking(true);
    }
  }

  document.addEventListener("DOMContentLoaded", init);

  return {
    switchTab,
    triggerSosCountdown,
    cancelSosCountdown,
    triggerSosImmediate,
    resolveSos,
    shareSosLocation,
    startTracking,
    stopTracking,
    enableShakePermission,
    startRecording,
    stopRecording,
    playEvidence,
    downloadEvidence,
    deleteEvidence,
    startSafeTimer,
    extendSafeTimer,
    checkInSafe,
    cancelSafeTimer,
    createGroup,
    joinGroupByCode,
    selectGroup,
    addMemberToActiveGroup,
    toggleMemberRole,
    removeMember,
    shareEncryptedLocationLink,
    decryptIncomingLocationLink,
    setMapCategory,
    refreshNearby,
    triggerFakeCall,
    acceptFakeCall,
    endFakeCall,
    addContact,
    deleteContact,
    setPref,
    toggleTheme,
    setPin,
    clearPin,
    pinPress,
    emergencyBypassPin,
    requestNotifications,
    resetAllData,
    copyText,
    finishOnboarding,
    skipOnboarding,
  };
})();
