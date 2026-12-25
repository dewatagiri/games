window.SoundEngine = (function () {
  let ctx = null;
  let ambientEnabled = false;
  let ambientVol = 0.55; // 0..1 independent of FM Radio!
  let masterGain = null;
  let ambientGain = null;
  let rainNode = null;
  let engineOsc = null;
  let chimeTimer = null;
  let currentTheme = "borneo";

  // REAL LIVE MALAYSIAN FM RADIO STREAM PLAYER (DOM-mounted HTML5 Audio for Android S23 / iOS / Desktop)
  const radioAudio = document.createElement("audio");
  radioAudio.id = "fmRadioStreamEl";
  radioAudio.preload = "none";
  radioAudio.playsInline = true;
  radioAudio.setAttribute("playsinline", "");
  radioAudio.setAttribute("webkit-playsinline", "");
  radioAudio.style.display = "none";
  if (document.body) {
    document.body.appendChild(radioAudio);
  } else {
    document.addEventListener("DOMContentLoaded", () => {
      if (!radioAudio.parentNode) document.body.appendChild(radioAudio);
    });
  }

  let radioOn = false;
  let radioVol = 0.7;
  let currentStationId = "suria";
  let radioStatus = "off"; // off | connecting | live | error
  let onRadioStatusChange = null;
  let streamFallbackIdx = 0;
  let connectWatchdog = null;
  let playAttemptId = 0;

  const isAndroid = /Android/i.test(navigator.userAgent || "");

  // Primary + verified HTTPS audio/mpeg (MP3) fallback URLs
  // On Android, start directly with verified MP3 so play() succeeds inside the initial tap gesture!
  const LIVE_STREAMS = {
    era: isAndroid
      ? ["https://playerservices.streamtheworld.com/api/livestream-redirect/SURIA_FM.mp3", "https://stream.rcs.revma.com/gs7xxfmbv4uvv"]
      : ["https://stream.rcs.revma.com/gs7xxfmbv4uvv", "https://playerservices.streamtheworld.com/api/livestream-redirect/SURIA_FM.mp3"],
    suria: [
      "https://playerservices.streamtheworld.com/api/livestream-redirect/SURIA_FM.mp3",
      "https://27223.live.streamtheworld.com/SURIA_FM.mp3"
    ],
    gegar: isAndroid
      ? ["https://stream.zeno.fm/hiut6cwfoneuv", "https://stream.rcs.revma.com/5k0z5ssbv4uvv"]
      : ["https://stream.rcs.revma.com/5k0z5ssbv4uvv", "https://stream.zeno.fm/hiut6cwfoneuv"],
    hitz: isAndroid
      ? ["https://playerservices.streamtheworld.com/api/livestream-redirect/8FM.mp3", "https://stream.rcs.revma.com/488kt4sbv4uvv"]
      : ["https://stream.rcs.revma.com/488kt4sbv4uvv", "https://playerservices.streamtheworld.com/api/livestream-redirect/8FM.mp3"],
    fly: isAndroid
      ? ["https://playerservices.streamtheworld.com/api/livestream-redirect/8FM.mp3", "https://stream.rcs.revma.com/q17aka9mtd3vv"]
      : ["https://stream.rcs.revma.com/q17aka9mtd3vv", "https://playerservices.streamtheworld.com/api/livestream-redirect/8FM.mp3"]
  };

  function setStatus(next) {
    radioStatus = next;
    if (typeof onRadioStatusChange === "function") onRadioStatusChange(next);
  }

  function tryFallbackOrError(attemptId) {
    if (attemptId !== undefined && attemptId !== playAttemptId) return;
    clearTimeout(connectWatchdog);
    if (!radioOn) return;
    const list = LIVE_STREAMS[currentStationId] || LIVE_STREAMS.suria;
    if (streamFallbackIdx + 1 < list.length) {
      streamFallbackIdx += 1;
      launchAudioUrl(list[streamFallbackIdx]);
    } else {
      setStatus("error");
    }
  }

  radioAudio.addEventListener("playing", () => {
    clearTimeout(connectWatchdog);
    setStatus("live");
  });
  radioAudio.addEventListener("timeupdate", () => {
    if (radioOn && radioStatus !== "live" && radioAudio.currentTime > 0.1) {
      clearTimeout(connectWatchdog);
      setStatus("live");
    }
  });
  radioAudio.addEventListener("waiting", () => { if (radioOn) setStatus("connecting"); });
  radioAudio.addEventListener("error", () => {
    if (!radioOn || !radioAudio.getAttribute("src")) return;
    tryFallbackOrError(playAttemptId);
  });

  function init() {
    if (ctx) {
      if (ctx.state === "suspended") ctx.resume();
      return;
    }
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();

    masterGain = ctx.createGain();
    masterGain.gain.value = 0.85;
    masterGain.connect(ctx.destination);

    ambientGain = ctx.createGain();
    ambientGain.gain.value = 0.0;
    ambientGain.connect(masterGain);

    // Filtered night rain & highland wind noise
    const bufSize = ctx.sampleRate * 2;
    const buffer = ctx.createBuffer(1, bufSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let last = 0;
    for (let i = 0; i < bufSize; i++) {
      const white = Math.random() * 2 - 1;
      last = (last + 0.04 * white) / 1.04;
      data[i] = last * 1.8;
    }
    rainNode = ctx.createBufferSource();
    rainNode.buffer = buffer;
    rainNode.loop = true;

    const rainFilter = ctx.createBiquadFilter();
    rainFilter.type = "bandpass";
    rainFilter.frequency.value = 950;
    rainFilter.Q.value = 0.7;

    const rainGain = ctx.createGain();
    rainGain.gain.value = 0.18;

    rainNode.connect(rainFilter);
    rainFilter.connect(rainGain);
    rainGain.connect(ambientGain);
    rainNode.start();

    // Subtle low diesel engine purr
    engineOsc = ctx.createOscillator();
    engineOsc.type = "triangle";
    engineOsc.frequency.value = 54;
    const engineGain = ctx.createGain();
    engineGain.gain.value = 0.05;
    const engFilter = ctx.createBiquadFilter();
    engFilter.type = "lowpass";
    engFilter.frequency.value = 140;
    engineOsc.connect(engFilter);
    engFilter.connect(engineGain);
    engineGain.connect(ambientGain);
    engineOsc.start();
  }

  function playNote(dest, freq, duration, vol, type, filterHz) {
    if (!ctx || !freq || !dest) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || "sine";
    osc.frequency.setValueAtTime(freq, now);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(vol, now + 0.025);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    if (filterHz) {
      const flt = ctx.createBiquadFilter();
      flt.type = "lowpass";
      flt.frequency.value = filterHz;
      osc.connect(flt);
      flt.connect(gain);
    } else {
      osc.connect(gain);
    }
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + duration + 0.04);
  }

  function playStaticBurst(durationSec) {
    init();
    if (!ctx || !masterGain) return;
    const len = Math.floor(ctx.sampleRate * (durationSec || 0.18));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      ch[i] = (Math.random() * 2 - 1) * 0.25;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const flt = ctx.createBiquadFilter();
    flt.type = "bandpass";
    flt.frequency.value = 1900;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.24, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (durationSec || 0.18));
    src.connect(flt);
    flt.connect(g);
    g.connect(masterGain);
    src.start();
  }

  function scheduleAmbientChime() {
    clearTimeout(chimeTimer);
    if (!ambientEnabled || !ctx) return;
    const delay = 3800 + Math.random() * 4200;
    chimeTimer = setTimeout(() => {
      if (!ambientEnabled || !ctx) return;
      // Eerie brooding minor / mist suspense motif (low drone + haunting bell)
      const eerieNotes = currentTheme === "borneo"
        ? [146.83, 174.61, 220.0, 233.08, 311.13, 440.0]
        : [130.81, 155.56, 185.0, 207.65, 293.66, 392.0];
      const root = eerieNotes[Math.floor(Math.random() * 3)];
      const high = eerieNotes[3 + Math.floor(Math.random() * 3)];
      playNote(ambientGain, root * 0.5, 3.8, 0.075, "sawtooth", 240);
      playNote(ambientGain, high, 2.5, 0.048, "sine", 1400);
      setTimeout(() => {
        if (ambientEnabled && ctx) playNote(ambientGain, high * 0.943, 2.1, 0.032, "triangle", 1100);
      }, 420);
      scheduleAmbientChime();
    }, delay);
  }

  function launchAudioUrl(url) {
    clearTimeout(connectWatchdog);
    const myAttempt = ++playAttemptId;
    radioAudio.muted = false;
    radioAudio.volume = radioVol;
    // Set src and call play() directly inside user gesture (do NOT call load() before play() on Android Chrome — causes AbortError!)
    radioAudio.src = url;
    const p = radioAudio.play();
    if (p && typeof p.catch === "function") {
      p.catch((err) => {
        if (err && err.name === "AbortError") return;
        if (radioOn) tryFallbackOrError(myAttempt);
      });
    }
    // If stream stalls > 14s on mobile data, automatically switch to verified MP3 fallback
    connectWatchdog = setTimeout(() => {
      if (radioOn && radioStatus === "connecting") tryFallbackOrError(myAttempt);
    }, 14000);
  }

  function startStream(stationId) {
    const list = LIVE_STREAMS[stationId] || LIVE_STREAMS.suria;
    streamFallbackIdx = 0;
    setStatus("connecting");
    launchAudioUrl(list[0]);
  }

  function stopStream() {
    playAttemptId += 1;
    clearTimeout(connectWatchdog);
    radioAudio.pause();
    radioAudio.removeAttribute("src");
    setStatus("off");
  }

  return {
    toggle() {
      init();
      if (!ctx) return false;
      ambientEnabled = !ambientEnabled;
      if (ambientEnabled && ambientVol <= 0) ambientVol = 0.55;
      const target = ambientEnabled ? ambientVol : 0.0;
      ambientGain.gain.setTargetAtTime(target, ctx.currentTime, 0.12);
      if (ambientEnabled && ambientVol > 0) {
        this.click();
        scheduleAmbientChime();
      } else {
        clearTimeout(chimeTimer);
      }
      return ambientEnabled;
    },
    setAmbientVolume(v) {
      ambientVol = Math.max(0, Math.min(1, Number(v)));
      ambientEnabled = ambientVol > 0;
      if (ambientEnabled) init();
      if (ctx && ambientGain) {
        ambientGain.gain.setTargetAtTime(ambientVol, ctx.currentTime, 0.08);
      }
      if (ambientEnabled) {
        scheduleAmbientChime();
      } else {
        clearTimeout(chimeTimer);
      }
      return ambientVol;
    },
    getAmbientVolume() {
      return ambientEnabled ? ambientVol : 0;
    },
    isEnabled() {
      return ambientEnabled;
    },
    setTheme(theme) {
      currentTheme = theme;
    },
    setPace(pace) {
      if (!engineOsc || !ctx) return;
      const target = pace === "fast" ? 72 : pace === "slow" ? 44 : 56;
      engineOsc.frequency.setTargetAtTime(target, ctx.currentTime, 0.25);
    },
    // Real Live Malaysian FM Radio API
    setRadioStation(stationId, forceOn) {
      currentStationId = LIVE_STREAMS[stationId] ? stationId : "era";
      if (forceOn) radioOn = true;
      if (radioOn) {
        startStream(currentStationId);
      }
      return radioOn;
    },
    toggleRadio() {
      radioOn = !radioOn;
      if (radioOn) {
        startStream(currentStationId);
      } else {
        stopStream();
      }
      return radioOn;
    },
    setRadioVolume(v) {
      radioVol = Math.max(0, Math.min(1, Number(v)));
      radioAudio.volume = radioVol;
    },
    isRadioOn() {
      return radioOn;
    },
    getRadioStatus() {
      return radioStatus;
    },
    setRadioStatusHandler(fn) {
      onRadioStatusChange = fn;
    },
    getStationId() {
      return currentStationId;
    },
    click() {
      if (!ambientEnabled && !radioOn) return;
      playNote(masterGain, 540, 0.07, 0.04, "triangle");
    },
    good() {
      if (!ambientEnabled && !radioOn) return;
      playNote(masterGain, 440, 0.16, 0.05, "sine");
      setTimeout(() => playNote(masterGain, 587.33, 0.22, 0.05, "sine"), 85);
    },
    warn() {
      if (!ambientEnabled && !radioOn) return;
      playNote(masterGain, 196, 0.25, 0.07, "sawtooth", 700);
    },
    horn() {
      init();
      if (!ctx || !masterGain) return;
      playNote(masterGain, 349.23, 0.32, 0.14, "sawtooth", 1400);
      playNote(masterGain, 440.0, 0.32, 0.12, "sawtooth", 1400);
    }
  };
})();
