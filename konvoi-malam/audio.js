window.SoundEngine = (function () {
  let ctx = null;
  let ambientEnabled = false;
  let masterGain = null;
  let ambientGain = null;
  let radioGain = null;
  let rainNode = null;
  let engineOsc = null;
  let chimeTimer = null;
  let currentTheme = "borneo";

  // 5 Malaysian FM Radio Stations (3 Malay, 2 English)
  let radioOn = false;
  let radioVol = 0.65;
  let currentStationId = "era";
  let radioTimer = null;
  let radioStep = 0;

  const STATIONS = {
    era: {
      // 103.3 ERA (BM · Modern Pop Hits, 116 BPM)
      bpm: 116,
      bass: [130.81, 130.81, 174.61, 174.61, 196.0, 196.0, 164.81, 146.83],
      chords: [
        [261.63, 329.63, 392.0],
        [349.23, 440.0, 523.25],
        [392.0, 493.88, 587.33],
        [329.63, 392.0, 493.88]
      ],
      lead: [523.25, 0, 587.33, 659.25, 523.25, 0, 440.0, 392.0],
      wave: "triangle",
      kick: true
    },
    sinar: {
      // 105.7 SINAR (BM · Retro Klasik / Rock Kapak Ballad, 88 BPM)
      bpm: 88,
      bass: [110.0, 110.0, 146.83, 146.83, 130.81, 130.81, 164.81, 164.81],
      chords: [
        [220.0, 261.63, 329.63],
        [293.66, 349.23, 440.0],
        [261.63, 329.63, 392.0],
        [329.63, 415.3, 493.88]
      ],
      lead: [440.0, 493.88, 523.25, 0, 587.33, 523.25, 493.88, 392.0],
      wave: "sawtooth",
      kick: true
    },
    suria: {
      // 105.3 SURIA (BM · Santai Malam / Acoustic Chill, 78 BPM)
      bpm: 78,
      bass: [146.83, 146.83, 110.0, 110.0, 123.47, 123.47, 98.0, 98.0],
      chords: [
        [293.66, 369.99, 440.0],
        [220.0, 277.18, 329.63],
        [246.94, 293.66, 369.99],
        [196.0, 246.94, 293.66]
      ],
      lead: [369.99, 0, 440.0, 493.88, 440.0, 0, 369.99, 293.66],
      wave: "sine",
      kick: false
    },
    hitz: {
      // 92.9 HITZ (EN · Top 40 Upbeat Dance-Pop, 122 BPM)
      bpm: 122,
      bass: [146.83, 146.83, 116.54, 116.54, 130.81, 130.81, 164.81, 164.81],
      chords: [
        [293.66, 349.23, 440.0],
        [233.08, 293.66, 349.23],
        [261.63, 329.63, 392.0],
        [329.63, 392.0, 493.88]
      ],
      lead: [587.33, 659.25, 587.33, 523.25, 440.0, 0, 523.25, 587.33],
      wave: "square",
      kick: true
    },
    mix: {
      // 94.5 MIX (EN · Smooth Late-Night Lo-Fi & R&B, 84 BPM)
      bpm: 84,
      bass: [130.81, 130.81, 110.0, 110.0, 174.61, 174.61, 196.0, 196.0],
      chords: [
        [261.63, 329.63, 392.0, 493.88],
        [220.0, 261.63, 329.63, 392.0],
        [349.23, 440.0, 523.25, 659.25],
        [392.0, 493.88, 587.33, 698.46]
      ],
      lead: [392.0, 0, 493.88, 523.25, 440.0, 0, 392.0, 329.63],
      wave: "sine",
      kick: false
    }
  };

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

    radioGain = ctx.createGain();
    radioGain.gain.value = 0.0;
    radioGain.connect(masterGain);

    // Filtered rain & forest wind noise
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
    rainGain.gain.value = 0.2;

    rainNode.connect(rainFilter);
    rainFilter.connect(rainGain);
    rainGain.connect(ambientGain);
    rainNode.start();

    // Subtle low engine hum
    engineOsc = ctx.createOscillator();
    engineOsc.type = "triangle";
    engineOsc.frequency.value = 54;
    const engineGain = ctx.createGain();
    engineGain.gain.value = 0.055;
    const engFilter = ctx.createBiquadFilter();
    engFilter.type = "lowpass";
    engFilter.frequency.value = 140;
    engineOsc.connect(engFilter);
    engFilter.connect(engineGain);
    engineGain.connect(ambientGain);
    engineOsc.start();
  }

  function playNote(dest, freq, duration, vol, type, filterHz) {
    if (!ctx || !freq) return;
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

  function playKick(dest) {
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(118, now);
    osc.frequency.exponentialRampToValueAtTime(42, now + 0.11);
    gain.gain.setValueAtTime(0.22, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    osc.connect(gain);
    gain.connect(dest);
    osc.start(now);
    osc.stop(now + 0.16);
  }

  function playStaticBurst(durationSec) {
    if (!ctx || !radioGain) return;
    const len = Math.floor(ctx.sampleRate * (durationSec || 0.16));
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      ch[i] = (Math.random() * 2 - 1) * 0.28;
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    const flt = ctx.createBiquadFilter();
    flt.type = "bandpass";
    flt.frequency.value = 1800;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.28, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + (durationSec || 0.16));
    src.connect(flt);
    flt.connect(g);
    g.connect(radioGain);
    src.start();
  }

  function stepRadio() {
    if (!radioOn || !ctx) return;
    const st = STATIONS[currentStationId] || STATIONS.era;
    const stepMs = Math.round((60000 / st.bpm) / 2); // 8th note grid
    const idx = radioStep % 8;

    // Warm bass on each step
    const bassFreq = st.bass[idx];
    if (idx % 2 === 0) {
      playNote(radioGain, bassFreq, (stepMs / 1000) * 1.7, 0.14, "triangle", 340);
    }

    // Chord pad on beats 0 and 4
    if (idx % 2 === 0) {
      const chord = st.chords[Math.floor(idx / 2) % st.chords.length];
      chord.forEach((f) => {
        playNote(radioGain, f, (stepMs / 1000) * 2.1, 0.045, "sine", 1600);
      });
    }

    // Lead melody
    const leadFreq = st.lead[idx];
    if (leadFreq) {
      playNote(radioGain, leadFreq, (stepMs / 1000) * 1.25, 0.055, st.wave, 1900);
    }

    // Soft rhythmic pulse
    if (st.kick && idx % 2 === 0) {
      playKick(radioGain);
    }

    radioStep += 1;
    radioTimer = setTimeout(stepRadio, stepMs);
  }

  function startRadioLoop() {
    clearTimeout(radioTimer);
    if (!radioOn) return;
    stepRadio();
  }

  function scheduleAmbientChime() {
    clearTimeout(chimeTimer);
    if (!ambientEnabled || !ctx) return;
    const delay = 3600 + Math.random() * 4000;
    chimeTimer = setTimeout(() => {
      if (!ambientEnabled || !ctx) return;
      // Eerie brooding minor / mist suspense motif (low drone + haunting bell)
      const eerieNotes = currentTheme === "borneo"
        ? [146.83, 174.61, 220.0, 233.08, 311.13, 440.0] // D minor / Phrygian mist
        : [130.81, 155.56, 185.0, 207.65, 293.66, 392.0]; // C diminished / dark highway
      const root = eerieNotes[Math.floor(Math.random() * 3)];
      const high = eerieNotes[3 + Math.floor(Math.random() * 3)];
      // Brooding sub-drone pad
      playNote(ambientGain, root * 0.5, 3.8, 0.085, "sawtooth", 240);
      // Haunting high bell / gong overtone
      playNote(ambientGain, high, 2.6, 0.055, "sine", 1400);
      setTimeout(() => {
        if (ambientEnabled && ctx) playNote(ambientGain, high * 0.943, 2.2, 0.035, "triangle", 1100);
      }, 420);
      scheduleAmbientChime();
    }, delay);
  }

  return {
    toggle() {
      init();
      if (!ctx) return false;
      ambientEnabled = !ambientEnabled;
      ambientGain.gain.setTargetAtTime(ambientEnabled ? 0.55 : 0.0, ctx.currentTime, 0.15);
      if (ambientEnabled) {
        this.click();
        scheduleAmbientChime();
      } else {
        clearTimeout(chimeTimer);
      }
      return ambientEnabled;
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
    // FM Radio API
    setRadioStation(stationId, forceOn) {
      init();
      if (!ctx) return false;
      const changed = currentStationId !== stationId;
      currentStationId = STATIONS[stationId] ? stationId : "era";
      if (forceOn) radioOn = true;
      if (radioOn) {
        radioGain.gain.setTargetAtTime(radioVol * 0.65, ctx.currentTime, 0.08);
        if (changed || forceOn) playStaticBurst(0.16);
        radioStep = 0;
        startRadioLoop();
      }
      return radioOn;
    },
    toggleRadio() {
      init();
      if (!ctx) return false;
      radioOn = !radioOn;
      radioGain.gain.setTargetAtTime(radioOn ? radioVol * 0.65 : 0.0, ctx.currentTime, 0.08);
      if (radioOn) {
        playStaticBurst(0.18);
        startRadioLoop();
      } else {
        clearTimeout(radioTimer);
      }
      return radioOn;
    },
    setRadioVolume(v) {
      radioVol = Math.max(0, Math.min(1, Number(v)));
      if (ctx && radioGain && radioOn) {
        radioGain.gain.setTargetAtTime(radioVol * 0.65, ctx.currentTime, 0.06);
      }
    },
    isRadioOn() {
      return radioOn;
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
      // Dual-tone Malaysian car horn (F4 + A4)
      playNote(masterGain, 349.23, 0.32, 0.14, "sawtooth", 1400);
      playNote(masterGain, 440.0, 0.32, 0.12, "sawtooth", 1400);
    }
  };
})();
