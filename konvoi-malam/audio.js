window.SoundEngine = (function () {
  let ctx = null;
  let enabled = false;
  let masterGain = null;
  let rainNode = null;
  let engineOsc = null;
  let engineGain = null;
  let chimeTimer = null;
  let currentTheme = "borneo";

  function init() {
    if (ctx) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ctx = new AC();
    masterGain = ctx.createGain();
    masterGain.gain.value = 0.0;
    masterGain.connect(ctx.destination);

    // Filtered pink-ish rain noise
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
    rainGain.gain.value = 0.22;

    rainNode.connect(rainFilter);
    rainFilter.connect(rainGain);
    rainGain.connect(masterGain);
    rainNode.start();

    // Subtle low engine hum
    engineOsc = ctx.createOscillator();
    engineOsc.type = "triangle";
    engineOsc.frequency.value = 54;
    engineGain = ctx.createGain();
    engineGain.gain.value = 0.06;
    const engFilter = ctx.createBiquadFilter();
    engFilter.type = "lowpass";
    engFilter.frequency.value = 140;
    engineOsc.connect(engFilter);
    engFilter.connect(engineGain);
    engineGain.connect(masterGain);
    engineOsc.start();
  }

  function scheduleAmbientChime() {
    clearTimeout(chimeTimer);
    if (!enabled || !ctx) return;
    const delay = 4800 + Math.random() * 5200;
    chimeTimer = setTimeout(() => {
      if (!enabled || !ctx) return;
      // Borneo pentatonic vs Karak moody minor
      const notes = currentTheme === "borneo"
        ? [293.66, 329.63, 392.0, 440.0, 523.25]
        : [220.0, 261.63, 293.66, 329.63, 349.23];
      const freq = notes[Math.floor(Math.random() * notes.length)];
      playTone(freq, 1.8, 0.045, "sine");
      scheduleAmbientChime();
    }, delay);
  }

  function playTone(freq, duration, vol, type) {
    if (!enabled || !ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type || "sine";
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(vol || 0.08, now + 0.03);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (duration || 0.3));
    osc.connect(gain);
    gain.connect(masterGain);
    osc.start(now);
    osc.stop(now + (duration || 0.3) + 0.05);
  }

  return {
    toggle() {
      init();
      if (!ctx) return false;
      if (ctx.state === "suspended") ctx.resume();
      enabled = !enabled;
      masterGain.gain.setTargetAtTime(enabled ? 0.55 : 0.0, ctx.currentTime, 0.15);
      if (enabled) {
        this.click();
        scheduleAmbientChime();
      } else {
        clearTimeout(chimeTimer);
      }
      return enabled;
    },
    isEnabled() {
      return enabled;
    },
    setTheme(theme) {
      currentTheme = theme;
    },
    setPace(pace) {
      if (!engineOsc || !ctx) return;
      const target = pace === "fast" ? 72 : pace === "slow" ? 44 : 56;
      engineOsc.frequency.setTargetAtTime(target, ctx.currentTime, 0.25);
    },
    click() {
      playTone(540, 0.08, 0.05, "triangle");
    },
    good() {
      playTone(440, 0.18, 0.06, "sine");
      setTimeout(() => playTone(587.33, 0.24, 0.06, "sine"), 90);
    },
    warn() {
      playTone(196, 0.28, 0.08, "sawtooth");
    },
    radioTick(locked) {
      playTone(locked ? 680 : 280 + Math.random() * 140, 0.05, 0.03, locked ? "sine" : "square");
    }
  };
})();
