window.SceneRenderer = (function () {
  const canvas = document.getElementById("sceneCanvas");
  const ctx = canvas.getContext("2d");

  let theme = "borneo";
  let lights = "low"; // low | fog
  let wipersOn = true;
  let cabinLight = false;
  let mirrorFocus = false;
  let hazardOn = false;

  // Live driving physics state controlled by game.js
  let speed = 0;        // 0..110 km/h
  let steer = 0;        // -1..1
  let carX = -0.22;     // -1.05..1.05 lane offset (Malaysia RHD: slight left lane bias)
  let roadCurve = 0;    // current bend curvature
  let distancePx = 0;
  let passengerCount = 0;
  let shake = 0;
  let t = 0;
  let w = 960;
  let h = 380;

  let obstacles = [];
  let traffic = [];
  let trafficCooldown = 2.5;
  let onObstacleHit = null;

  // Visible embarking / disembarking roadside animation queue
  // In 3D mode distances are real metres; z (0..1) is kept for the older 2D view
  const VIEW_M = 130;
  let stopAhead = null; // metres to the next bus stop, set by game.js
  let mode3d = false;
  const is3d = () => Boolean(window.Scene3D);
  let boardingAnim = null; // { type: 'embark'|'disembark'|'refuse', names: [], stopName, age, duration }

  // Pre-rendered procedural asphalt & film-grain noise texture for realism
  const grainCanvas = document.createElement("canvas");
  grainCanvas.width = 256;
  grainCanvas.height = 256;
  const gctx = grainCanvas.getContext("2d");
  const gImg = gctx.createImageData(256, 256);
  for (let i = 0; i < gImg.data.length; i += 4) {
    const v = 96 + Math.floor(Math.random() * 54);
    gImg.data[i] = v;
    gImg.data[i + 1] = v;
    gImg.data[i + 2] = v;
    gImg.data[i + 3] = 20;
  }
  gctx.putImageData(gImg, 0, 0);
  let grainPattern = null;

  // Subtle high-altitude stars peeking through night clouds
  const stars = Array.from({ length: 34 }, () => ({
    x: Math.random(),
    y: Math.random() * 0.65,
    r: 0.5 + Math.random() * 1.1,
    twinkle: Math.random() * Math.PI * 2
  }));

  // Soft drifting night clouds
  const clouds = Array.from({ length: 8 }, (_, i) => ({
    x: (i / 8) + Math.random() * 0.12,
    y: 0.12 + Math.random() * 0.42,
    rx: 0.14 + Math.random() * 0.16,
    ry: 0.04 + Math.random() * 0.04,
    spd: 0.002 + Math.random() * 0.004,
    alpha: 0.04 + Math.random() * 0.05
  }));

  // Volumetric mist puffs drifting across the valley & road
  const fogPuffs = Array.from({ length: 16 }, (_, i) => ({
    x: (i / 16) + Math.random() * 0.1,
    y: 0.30 + Math.random() * 0.34,
    r: 85 + Math.random() * 120,
    spd: 0.006 + Math.random() * 0.012,
    alpha: 0.045 + Math.random() * 0.065
  }));

  // Natural night rain streaks (varied depth & slant)
  const rain = Array.from({ length: 135 }, () => {
    const depth = 0.4 + Math.random() * 0.9;
    return {
      x: Math.random(),
      y: Math.random(),
      len: 10 + depth * 18,
      spd: 0.55 + depth * 0.85,
      alpha: 0.08 + depth * 0.18,
      w: 0.6 + depth * 0.7
    };
  });

  // Glass raindrops clinging to windshield edges
  const glassDrops = Array.from({ length: 52 }, () => ({
    x: Math.random(),
    y: 0.06 + Math.random() * 0.88,
    r: 0.9 + Math.random() * 2.2,
    alpha: 0.14 + Math.random() * 0.28
  }));

  // Organic rainforest tree cluster seeds per roadside segment
  const foliageSeeds = Array.from({ length: 40 }, (_, i) => ({
    h1: 0.72 + ((i * 37) % 10) * 0.065,
    h2: 0.48 + ((i * 53) % 10) * 0.07,
    spread: 0.75 + ((i * 19) % 10) * 0.055,
    isPalm: i % 5 === 0,
    hasTrunk: i % 3 === 0
  }));

  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = Math.max(320, rect.width);
    h = Math.max(240, rect.height);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    grainPattern = ctx.createPattern(grainCanvas, "repeat");
  }

  function spawnObstacle() {
    // Keep road obstacles mostly in our left/center driving path
    const lane = (Math.random() * 0.95 - 0.62);
    const kind = theme === "borneo"
      ? (Math.random() < 0.58 ? "pothole" : "branch")
      : (Math.random() < 0.58 ? "pothole" : "cone");
    obstacles.push({ z: 1.0, d: VIEW_M, x: lane, kind, hit: false });
  }

  function spawnTraffic() {
    // Random oncoming traffic (right lane in Malaysian RHD) or passing/overtaking cars!
    const roll = Math.random();
    if (roll < 0.58) {
      // Oncoming vehicle approaching on the right lane
      const isLorry = Math.random() < 0.3;
      const isWarm = Math.random() < 0.6;
      traffic.push({
        type: "oncoming",
        isLorry,
        isWarm,
        z: 1.02,
        x: 0.44 + (Math.random() * 0.08 - 0.04),
        speedRel: isLorry ? 0.58 : (0.72 + Math.random() * 0.22),
        hit: false
      });
    } else if (roll < 0.84) {
      // Faster car overtaking us from behind on the right lane, pulling ahead with red taillights
      traffic.push({
        type: "overtaking",
        isLorry: false,
        isYellow: false,
        z: 0.02,
        x: 0.42,
        speedRel: 0.34 + Math.random() * 0.16,
        hit: false
      });
    } else {
      // Slower vehicle ahead in our lane/shoulder that we catch up to (or Karak yellow Beetle!)
      const isYellow = theme === "karak" && Math.random() < 0.45;
      traffic.push({
        type: "ahead",
        isLorry: !isYellow && Math.random() < 0.35,
        isYellow,
        z: 0.98,
        x: -0.36,
        speedRel: 0.22,
        hit: false
      });
    }
  }

  function drawNightSkyAndHills(horizonY) {
    // Natural deep overcast tropical night sky
    const sky = ctx.createLinearGradient(0, 0, 0, horizonY);
    if (theme === "borneo") {
      sky.addColorStop(0, "#020608");
      sky.addColorStop(0.42, "#061215");
      sky.addColorStop(0.78, "#0e2220");
      sky.addColorStop(1, "#1a332d");
    } else {
      sky.addColorStop(0, "#050408");
      sky.addColorStop(0.45, "#100c18");
      sky.addColorStop(0.78, "#1c1522");
      sky.addColorStop(1, "#2a1e1d");
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, horizonY + 6);

    // Subtle stars near upper zenith
    stars.forEach((s) => {
      const a = 0.12 + 0.14 * Math.sin(t * 1.1 + s.twinkle);
      ctx.fillStyle = `rgba(220, 238, 240, ${a.toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(s.x * w, s.y * horizonY, s.r, 0, Math.PI * 2);
      ctx.fill();
    });

    // Cloud-diffused moonlight glow (soft atmospheric scatter)
    const mx = w * 0.72 - roadCurve * 34;
    const my = horizonY * 0.32;
    const cloudGlow = ctx.createRadialGradient(mx, my, 4, mx, my, w * 0.3);
    if (theme === "borneo") {
      cloudGlow.addColorStop(0, "rgba(205, 236, 228, 0.2)");
      cloudGlow.addColorStop(0.32, "rgba(105, 165, 152, 0.08)");
      cloudGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
    } else {
      cloudGlow.addColorStop(0, "rgba(240, 195, 130, 0.16)");
      cloudGlow.addColorStop(0.35, "rgba(170, 110, 68, 0.06)");
      cloudGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
    }
    ctx.fillStyle = cloudGlow;
    ctx.fillRect(0, 0, w, horizonY);

    // Soft drifting nocturnal cloud wisps
    clouds.forEach((c) => {
      const cx = ((c.x + t * c.spd) % 1.3 - 0.15) * w;
      const cy = c.y * horizonY;
      ctx.fillStyle = theme === "borneo"
        ? `rgba(140, 185, 175, ${c.alpha.toFixed(3)})`
        : `rgba(175, 145, 125, ${c.alpha.toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(cx, cy, c.rx * w, c.ry * horizonY, 0, 0, Math.PI * 2);
      ctx.fill();
    });

    // Layer 1: Far highland granite mountain silhouette (Kinabalu / Titiwangsa)
    ctx.fillStyle = theme === "borneo" ? "#081715" : "#110d16";
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    const farRidge = theme === "borneo"
      ? [[0, 0.86], [0.08, 0.74], [0.18, 0.66], [0.27, 0.72], [0.36, 0.48], [0.43, 0.28], [0.48, 0.34], [0.53, 0.22], [0.59, 0.33], [0.68, 0.56], [0.79, 0.60], [0.91, 0.54], [1, 0.76]]
      : [[0, 0.82], [0.14, 0.58], [0.28, 0.66], [0.44, 0.44], [0.58, 0.52], [0.74, 0.42], [0.88, 0.54], [1, 0.72]];
    farRidge.forEach(([px, py]) => ctx.lineTo(px * w - roadCurve * 14, horizonY * py));
    ctx.lineTo(w, horizonY);
    ctx.closePath();
    ctx.fill();

    // Soft mist band between far and mid ridges
    const midMist = ctx.createLinearGradient(0, horizonY * 0.52, 0, horizonY);
    midMist.addColorStop(0, "rgba(140, 188, 175, 0)");
    midMist.addColorStop(1, theme === "borneo" ? "rgba(95, 148, 136, 0.18)" : "rgba(140, 108, 86, 0.14)");
    ctx.fillStyle = midMist;
    ctx.fillRect(0, horizonY * 0.52, w, horizonY * 0.48);

    // Layer 2: Mid-distance forested jungle ridges
    ctx.fillStyle = theme === "borneo" ? "#05100d" : "#0b080e";
    ctx.beginPath();
    ctx.moveTo(0, horizonY + 2);
    ctx.lineTo(0, horizonY * 0.56);
    ctx.bezierCurveTo(w * 0.14, horizonY * 0.44, w * 0.26, horizonY * 0.58, w * 0.40 - roadCurve * 24, horizonY);
    ctx.lineTo(w * 0.60 - roadCurve * 24, horizonY);
    ctx.bezierCurveTo(w * 0.74, horizonY * 0.54, w * 0.86, horizonY * 0.42, w, horizonY * 0.52);
    ctx.lineTo(w, horizonY + 2);
    ctx.closePath();
    ctx.fill();

    // Layer 3: Close dark valley slopes framing the highway pass
    ctx.fillStyle = theme === "borneo" ? "#030908" : "#070508";
    ctx.beginPath();
    ctx.moveTo(0, horizonY + 2);
    ctx.lineTo(0, horizonY * 0.70);
    ctx.quadraticCurveTo(w * 0.18, horizonY * 0.76, w * 0.34 - roadCurve * 28, horizonY + 2);
    ctx.lineTo(w * 0.66 - roadCurve * 28, horizonY + 2);
    ctx.quadraticCurveTo(w * 0.82, horizonY * 0.74, w, horizonY * 0.68);
    ctx.lineTo(w, horizonY + 2);
    ctx.closePath();
    ctx.fill();

    // Dark forested ground below horizon
    const ground = ctx.createLinearGradient(0, horizonY, 0, h);
    ground.addColorStop(0, theme === "borneo" ? "#06100e" : "#0a080c");
    ground.addColorStop(0.35, "#040807");
    ground.addColorStop(1, "#020404");
    ctx.fillStyle = ground;
    ctx.fillRect(0, horizonY, w, h - horizonY);
  }

  function drawOrganicCanopy(x, y, scale, side, litAmount, seed, oncomingBoost) {
    // Natural rainforest tree silhouettes (trunks, layered jagged crowns, occasional tropical palm)
    const baseR = 24 * scale * seed.spread;
    const hShift = 52 * scale * seed.h1;
    const depthFade = Math.min(1, scale * 1.15);

    if (seed.hasTrunk && scale > 0.32) {
      ctx.strokeStyle = `rgba(12, 18, 15, ${(0.65 * depthFade).toFixed(2)})`;
      ctx.lineWidth = Math.max(1.5, 4.2 * scale);
      ctx.beginPath();
      ctx.moveTo(x + side * baseR * 0.3, y + 4);
      ctx.lineTo(x + side * baseR * 0.25, y - hShift * 0.85);
      ctx.stroke();
    }

    // Main multi-lobed rainforest crown (darker natural forest tones)
    const darkCol = theme === "borneo"
      ? `rgba(6, 17, 13, ${(0.88 * depthFade).toFixed(2)})`
      : `rgba(11, 10, 14, ${(0.88 * depthFade).toFixed(2)})`;
    ctx.fillStyle = darkCol;
    ctx.beginPath();
    ctx.ellipse(x, y - hShift * 0.38, baseR * 1.15, baseR * 0.78, side * 0.2, 0, Math.PI * 2);
    ctx.ellipse(x + side * baseR * 0.68, y - hShift * 0.82, baseR * 1.2, baseR * 0.88, -side * 0.15, 0, Math.PI * 2);
    ctx.ellipse(x - side * baseR * 0.22, y - hShift * 0.96, baseR * 0.72, baseR * 0.64, 0, 0, Math.PI * 2);
    ctx.fill();

    // Occasional tropical palm frond silhouettes sticking above canopy
    if (seed.isPalm && scale > 0.28) {
      const px = x + side * baseR * 0.35;
      const py = y - hShift * 1.15;
      ctx.strokeStyle = `rgba(8, 22, 16, ${(0.82 * depthFade).toFixed(2)})`;
      ctx.lineWidth = Math.max(1, 2.2 * scale);
      for (let f = -2; f <= 2; f++) {
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.quadraticCurveTo(px + f * baseR * 0.45, py - baseR * 0.35, px + f * baseR * 0.85, py + baseR * 0.12);
        ctx.stroke();
      }
    }

    // Subtle natural headlight & oncoming headlight rim-spill on wet roadside leaves
    const totalLit = Math.min(1, litAmount + oncomingBoost * 0.55);
    if (totalLit > 0.06) {
      const spillColor = lights === "fog"
        ? `rgba(218, 190, 92, ${(totalLit * 0.28).toFixed(3)})`
        : `rgba(155, 196, 150, ${(totalLit * 0.24).toFixed(3)})`;
      ctx.fillStyle = spillColor;
      ctx.beginPath();
      ctx.ellipse(x - side * baseR * 0.32, y - hShift * 0.32, baseR * 0.58, baseR * 0.42, 0, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function projectRoadPoint(p, horizonY, roadH) {
    const pc = Math.max(0, Math.min(1, Number.isFinite(p) ? p : 0));
    const y = horizonY + Math.pow(pc, 1.65) * roadH;
    const curveShift = Math.pow(Math.max(0, 1 - pc), 2.1) * roadCurve * w * 0.23;
    const cx = w * 0.5 + curveShift - carX * pc * (w * 0.34);
    const rw = w * (0.032 + pc * 0.58);
    return { cx, y, rw };
  }

  function drawTrafficVehicles(horizonY, roadH) {
    // Sort far-to-near so closer vehicles naturally occlude farther ones
    const sorted = [...traffic].sort((a, b) => b.z - a.z);
    let oncomingGlare = 0;

    sorted.forEach((v) => {
      const p = 1 - v.z;
      if (p < 0.02 || p > 0.995) return;
      const { cx, y, rw } = projectRoadPoint(p, horizonY, roadH);
      const vx = cx + v.x * rw * 0.82;
      if (!Number.isFinite(vx) || !Number.isFinite(y)) return;
      const vw = (v.isLorry ? 28 : 22) * (0.14 + p * 2.45);
      const vh = (v.isLorry ? 34 : 16) * (0.14 + p * 2.45);
      const fogAlpha = Math.min(1, Math.pow(p, 0.55) * 1.25);

      if (v.type === "oncoming") {
        // Dark oncoming vehicle silhouette
        ctx.fillStyle = `rgba(6, 10, 12, ${(0.88 * fogAlpha).toFixed(2)})`;
        ctx.beginPath();
        ctx.roundRect(vx - vw * 0.5, y - vh, vw, vh * 0.88, Math.max(2, vw * 0.08));
        ctx.fill();

        // Lorry cab amber roof marker lights
        if (v.isLorry && p > 0.12) {
          ctx.fillStyle = `rgba(255, 175, 45, ${(0.85 * fogAlpha).toFixed(2)})`;
          [-0.25, 0, 0.25].forEach((off) => {
            ctx.beginPath();
            ctx.arc(vx + off * vw, y - vh * 0.92, Math.max(1.2, p * 3.5), 0, Math.PI * 2);
            ctx.fill();
          });
        }

        // Twin realistic oncoming headlights with radial fog bloom + wet road reflection!
        const hlCol = v.isWarm ? "255, 232, 180" : "220, 240, 255";
        const hlY = y - vh * 0.28;
        const hlR = 8 + p * 54;
        [-0.32, 0.32].forEach((off) => {
          const hx = vx + off * vw;
          // Wet asphalt vertical reflection streak
          const refG = ctx.createLinearGradient(hx, y, hx, y + vh * 1.4);
          refG.addColorStop(0, `rgba(${hlCol}, ${(0.28 * fogAlpha).toFixed(3)})`);
          refG.addColorStop(1, `rgba(${hlCol}, 0)`);
          ctx.fillStyle = refG;
          ctx.fillRect(hx - vw * 0.12, y - 2, vw * 0.24, vh * 1.35);

          // Headlight bloom
          const hg = ctx.createRadialGradient(hx, hlY, 1, hx, hlY, hlR);
          hg.addColorStop(0, `rgba(255, 255, 250, ${(0.98 * fogAlpha).toFixed(3)})`);
          hg.addColorStop(0.22, `rgba(${hlCol}, ${(0.52 * fogAlpha).toFixed(3)})`);
          hg.addColorStop(1, `rgba(${hlCol}, 0)`);
          ctx.fillStyle = hg;
          ctx.beginPath();
          ctx.arc(hx, hlY, hlR, 0, Math.PI * 2);
          ctx.fill();
        });

        if (v.z < 0.34 && v.z > 0.02) {
          oncomingGlare = Math.max(oncomingGlare, (1 - v.z / 0.34));
        }
      } else {
        // Overtaking or ahead vehicle: rear body + glowing red taillights + wet red reflection
        ctx.fillStyle = v.isYellow
          ? `rgba(218, 178, 38, ${(0.88 * fogAlpha).toFixed(2)})`
          : `rgba(10, 14, 16, ${(0.9 * fogAlpha).toFixed(2)})`;
        ctx.beginPath();
        ctx.roundRect(vx - vw * 0.5, y - vh, vw, vh * 0.88, Math.max(2, vw * 0.12));
        ctx.fill();

        // Rear windshield glass highlight
        ctx.fillStyle = `rgba(38, 52, 56, ${(0.55 * fogAlpha).toFixed(2)})`;
        ctx.fillRect(vx - vw * 0.34, y - vh * 0.84, vw * 0.68, vh * 0.28);

        // Twin red taillights + wet road reflection
        const tlY = y - vh * 0.32;
        const tlR = 6 + p * 32;
        [-0.34, 0.34].forEach((off) => {
          const tx = vx + off * vw;
          const refG = ctx.createLinearGradient(tx, y, tx, y + vh * 1.1);
          refG.addColorStop(0, `rgba(255, 55, 45, ${(0.26 * fogAlpha).toFixed(3)})`);
          refG.addColorStop(1, "rgba(255, 55, 45, 0)");
          ctx.fillStyle = refG;
          ctx.fillRect(tx - vw * 0.1, y - 1, vw * 0.2, vh * 1.1);

          const tg = ctx.createRadialGradient(tx, tlY, 0.8, tx, tlY, tlR);
          tg.addColorStop(0, `rgba(255, 190, 175, ${(0.95 * fogAlpha).toFixed(3)})`);
          tg.addColorStop(0.28, `rgba(240, 48, 38, ${(0.55 * fogAlpha).toFixed(3)})`);
          tg.addColorStop(1, "rgba(240, 48, 38, 0)");
          ctx.fillStyle = tg;
          ctx.beginPath();
          ctx.arc(tx, tlY, tlR, 0, Math.PI * 2);
          ctx.fill();
        });
      }
    });

    return oncomingGlare;
  }

  function drawBoardingAnimation(horizonY, roadH) {
    if (!boardingAnim) return;
    const prog = Math.min(1, boardingAnim.age / boardingAnim.duration);
    const fade = prog < 0.15 ? prog / 0.15 : prog > 0.82 ? (1 - prog) / 0.18 : 1;
    if (fade <= 0.01) return;

    // Warm misty roadside shelter glow on the LEFT (Malaysian passenger door side)
    const shelterX = w * 0.14;
    const shelterY = horizonY + roadH * 0.42;
    const lampGlow = ctx.createRadialGradient(shelterX, shelterY - 46, 4, shelterX, shelterY - 26, 95);
    lampGlow.addColorStop(0, `rgba(255, 214, 130, ${(0.42 * fade).toFixed(3)})`);
    lampGlow.addColorStop(0.5, `rgba(245, 168, 60, ${(0.14 * fade).toFixed(3)})`);
    lampGlow.addColorStop(1, "rgba(245, 168, 60, 0)");
    ctx.fillStyle = lampGlow;
    ctx.beginPath();
    ctx.arc(shelterX, shelterY - 26, 95, 0, Math.PI * 2);
    ctx.fill();

    // Simple wooden roadside bus-stop shelter silhouette
    ctx.strokeStyle = `rgba(180, 165, 135, ${(0.45 * fade).toFixed(2)})`;
    ctx.lineWidth = 2.5;
    ctx.beginPath();
    ctx.moveTo(shelterX - 28, shelterY + 26);
    ctx.lineTo(shelterX - 28, shelterY - 42);
    ctx.lineTo(shelterX + 34, shelterY - 48);
    ctx.lineTo(shelterX + 34, shelterY + 26);
    ctx.stroke();

    // Animated passenger silhouettes walking to/from the left vehicle door!
    const count = Math.min(3, Math.max(1, boardingAnim.names.length));
    for (let i = 0; i < count; i++) {
      let px, py, sc;
      const walkBob = Math.abs(Math.sin(t * 7.5 + i * 1.4)) * 4;
      if (boardingAnim.type === "disembark") {
        // Walk from our left door (near bottom-left) out to the roadside shelter
        px = w * 0.24 - prog * (w * 0.12) + i * 18;
        py = h * 0.86 - prog * (h * 0.24) - walkBob;
        sc = 1.15 - prog * 0.42;
      } else if (boardingAnim.type === "embark") {
        // Walk from the roadside shelter toward our left door and board!
        px = shelterX + prog * (w * 0.14) + i * 12;
        py = shelterY + 20 + prog * (h * 0.26) - walkBob;
        sc = 0.72 + prog * 0.48;
      } else {
        // Anomaly refused: stands eerie & still by shelter, dissolving in cold mist
        px = shelterX + 8;
        py = shelterY + 18;
        sc = 0.88;
      }

      const bodyAlpha = (boardingAnim.type === "refuse" ? (1 - prog * 0.85) : fade) * 0.92;
      ctx.fillStyle = boardingAnim.type === "refuse"
        ? `rgba(165, 225, 220, ${(bodyAlpha * 0.72).toFixed(2)})`
        : `rgba(18, 28, 26, ${bodyAlpha.toFixed(2)})`;
      ctx.strokeStyle = boardingAnim.type === "refuse"
        ? `rgba(190, 245, 240, ${(bodyAlpha * 0.85).toFixed(2)})`
        : `rgba(245, 200, 125, ${(bodyAlpha * 0.55).toFixed(2)})`;
      ctx.lineWidth = 1.4;

      // Head
      ctx.beginPath();
      ctx.arc(px, py - 28 * sc, 6.5 * sc, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();

      // Coat / Torso
      ctx.beginPath();
      ctx.roundRect(px - 8 * sc, py - 20 * sc, 16 * sc, 24 * sc, 5 * sc);
      ctx.fill();
      ctx.stroke();

      // Striding legs
      const stride = boardingAnim.type === "refuse" ? 0 : Math.sin(t * 7.5 + i * 1.4) * 6 * sc;
      ctx.beginPath();
      ctx.moveTo(px - 3 * sc, py + 4 * sc);
      ctx.lineTo(px - 3 * sc - stride, py + 18 * sc);
      ctx.moveTo(px + 3 * sc, py + 4 * sc);
      ctx.lineTo(px + 3 * sc + stride, py + 18 * sc);
      ctx.stroke();
    }

    // Crisp floating status badge above the shelter
    const label = boardingAnim.label || "";
    if (label) {
      ctx.save();
      ctx.font = "600 12px 'Plus Jakarta Sans', sans-serif";
      const tw = ctx.measureText(label).width;
      const bx = Math.max(18, shelterX - 18);
      const by = Math.max(54, shelterY - 76);
      ctx.fillStyle = `rgba(6, 12, 12, ${(0.82 * fade).toFixed(2)})`;
      ctx.strokeStyle = boardingAnim.type === "refuse"
        ? `rgba(140, 220, 215, ${(0.6 * fade).toFixed(2)})`
        : `rgba(229, 169, 76, ${(0.65 * fade).toFixed(2)})`;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(bx, by, tw + 20, 26, 8);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = `rgba(240, 245, 242, ${(0.95 * fade).toFixed(2)})`;
      ctx.fillText(label, bx + 10, by + 17);
      ctx.restore();
    }
  }

  function drawPerspectiveHighway(horizonY) {
    const roadH = h - horizonY;
    const slices = 58;
    const vanishX = w * 0.5 + roadCurve * (w * 0.24) - carX * (w * 0.14);

    // Check if an oncoming vehicle is close so roadside foliage catches its light
    let oncomingBoost = 0;
    traffic.forEach((v) => {
      if (v.type === "oncoming" && v.z < 0.45 && v.z > 0.02) {
        oncomingBoost = Math.max(oncomingBoost, 1 - v.z / 0.45);
      }
    });

    const leftRail = [];
    const rightRail = [];

    for (let i = 0; i < slices; i++) {
      const p1 = i / slices;
      const p2 = (i + 1) / slices;
      const r1 = projectRoadPoint(p1, horizonY, roadH);
      const r2 = projectRoadPoint(p2, horizonY, roadH);

      // Natural unpaved wet gravel / shoulder verge outside asphalt
      const verge1 = r1.rw * 1.24;
      const verge2 = r2.rw * 1.24;
      ctx.fillStyle = theme === "borneo" ? "#08120e" : "#0e0c0d";
      ctx.beginPath();
      ctx.moveTo(r1.cx - verge1, r1.y);
      ctx.lineTo(r1.cx + verge1, r1.y);
      ctx.lineTo(r2.cx + verge2, r2.y);
      ctx.lineTo(r2.cx - verge2, r2.y);
      ctx.closePath();
      ctx.fill();

      // Depth-based wet asphalt illumination (smooth, dark, natural — no harsh banding)
      const headLit = Math.pow(p2, 1.35) * (lights === "fog" ? 1.08 : 0.96);
      const baseTone = Math.floor(11 + headLit * 26 + oncomingBoost * p2 * 14);
      const stripeVal = Math.floor((distancePx * 0.048) + (1 / (p1 + 0.055)) * 2.4);
      const stripePhase = stripeVal % 2;

      const rTone = lights === "fog" ? baseTone + 8 : baseTone + 1;
      const gTone = lights === "fog" ? baseTone + 6 : baseTone + 4;
      const bTone = lights === "fog" ? baseTone - 2 : baseTone + 6;
      const alt = stripePhase === 0 ? 2 : 0;

      ctx.fillStyle = `rgb(${rTone + alt}, ${gTone + alt}, ${bTone + alt})`;
      ctx.beginPath();
      ctx.moveTo(r1.cx - r1.rw, r1.y);
      ctx.lineTo(r1.cx + r1.rw, r1.y);
      ctx.lineTo(r2.cx + r2.rw, r2.y);
      ctx.lineTo(r2.cx - r2.rw, r2.y);
      ctx.closePath();
      ctx.fill();

      // Weathered white highway edge lines (fade into horizon fog)
      const fogVis = Math.pow(p2, 0.75);
      ctx.strokeStyle = `rgba(210, 222, 218, ${(0.06 + fogVis * 0.56).toFixed(2)})`;
      ctx.lineWidth = Math.max(0.8, p2 * 3.4);
      ctx.beginPath();
      ctx.moveTo(r1.cx - r1.rw * 0.9, r1.y);
      ctx.lineTo(r2.cx - r2.rw * 0.9, r2.y);
      ctx.moveTo(r1.cx + r1.rw * 0.9, r1.y);
      ctx.lineTo(r2.cx + r2.rw * 0.9, r2.y);
      ctx.stroke();

      // Center dashed divider
      if (stripePhase === 0) {
        ctx.fillStyle = `rgba(225, 214, 178, ${(0.08 + fogVis * 0.54).toFixed(2)})`;
        const dw1 = Math.max(0.7, p1 * 3.0);
        const dw2 = Math.max(1.0, p2 * 4.6);
        ctx.beginPath();
        ctx.moveTo(r1.cx - dw1, r1.y);
        ctx.lineTo(r1.cx + dw1, r1.y);
        ctx.lineTo(r2.cx + dw2, r2.y);
        ctx.lineTo(r2.cx - dw2, r2.y);
        ctx.closePath();
        ctx.fill();
      }

      // Glowing Cat's-Eye reflector studs along center line
      if (i % 6 === 3 && stripePhase === 0 && p2 > 0.08) {
        const studR = 1.6 + p2 * 7;
        const sg = ctx.createRadialGradient(r2.cx, r2.y, 0.5, r2.cx, r2.y, studR * 2.1);
        sg.addColorStop(0, `rgba(255, 240, 175, ${(0.85 * fogVis).toFixed(2)})`);
        sg.addColorStop(0.45, `rgba(245, 185, 66, ${(0.38 * fogVis).toFixed(2)})`);
        sg.addColorStop(1, "rgba(245, 185, 66, 0)");
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.arc(r2.cx, r2.y, studR * 2.1, 0, Math.PI * 2);
        ctx.fill();
      }

      // Guardrail geometry
      const railOff = r2.rw * 1.09;
      const railH = 4 + p2 * 22;
      leftRail.push({ x: r2.cx - railOff, y: r2.y, h: railH, p: p2, stripePhase, idx: i });
      rightRail.push({ x: r2.cx + railOff, y: r2.y, h: railH, p: p2, stripePhase, idx: i });

      // Lush organic roadside jungle canopy & distant highway sodium lamps
      if (i % 5 === 1 && stripePhase === 0) {
        const scale = 0.16 + p2 * 1.32;
        const lit = Math.pow(p2, 1.45);
        const seed = foliageSeeds[Math.abs(stripeVal) % foliageSeeds.length];
        drawOrganicCanopy(r2.cx - r2.rw * 1.24, r2.y + 4, scale, -1, lit, seed, oncomingBoost);
        drawOrganicCanopy(r2.cx + r2.rw * 1.24, r2.y + 4, scale, 1, lit, foliageSeeds[(Math.abs(stripeVal) + 9) % foliageSeeds.length], oncomingBoost);

        // Warm distant Malaysian highway sodium-vapor lamps with misty halo
        if (i % 10 === 1 && p2 > 0.07) {
          const lx = r2.cx + (theme === "borneo" ? -1 : 1) * (r2.rw * 1.15);
          const ly = r2.y - (26 + p2 * 96);
          ctx.strokeStyle = `rgba(82, 92, 88, ${(0.18 + p2 * 0.35).toFixed(2)})`;
          ctx.lineWidth = Math.max(0.8, p2 * 3.0);
          ctx.beginPath();
          ctx.moveTo(lx, r2.y);
          ctx.lineTo(lx, ly);
          ctx.stroke();

          const lampR = 14 + p2 * 44;
          const lg = ctx.createRadialGradient(lx, ly, 1, lx, ly, lampR);
          lg.addColorStop(0, `rgba(255, 224, 150, ${(0.82 * fogVis).toFixed(2)})`);
          lg.addColorStop(0.28, `rgba(245, 168, 52, ${(0.28 * fogVis).toFixed(2)})`);
          lg.addColorStop(1, "rgba(245, 150, 30, 0)");
          ctx.fillStyle = lg;
          ctx.beginPath();
          ctx.arc(lx, ly, lampR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Metallic W-beam highway guardrails + vertical posts
    [leftRail, rightRail].forEach((rail) => {
      rail.forEach((pt) => {
        if (pt.idx % 4 === 0 && pt.stripePhase === 0) {
          ctx.strokeStyle = `rgba(62, 68, 66, ${(0.22 + pt.p * 0.5).toFixed(2)})`;
          ctx.lineWidth = Math.max(0.8, pt.p * 4.0);
          ctx.beginPath();
          ctx.moveTo(pt.x, pt.y + 2);
          ctx.lineTo(pt.x, pt.y - pt.h);
          ctx.stroke();
        }
      });
      ctx.strokeStyle = "rgba(124, 136, 130, 0.42)";
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      rail.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x, pt.y - pt.h * 0.72);
        else ctx.lineTo(pt.x, pt.y - pt.h * 0.72);
      });
      ctx.stroke();
    });

    // Subtle wet asphalt grain & specular sheen
    if (grainPattern) {
      ctx.save();
      ctx.globalCompositeOperation = "overlay";
      ctx.fillStyle = grainPattern;
      ctx.fillRect(0, horizonY, w, roadH);
      ctx.restore();
    }

    // Horizon atmospheric mist curtain (naturally dissolves road into highland fog!)
    const hFog = ctx.createLinearGradient(0, horizonY - 12, 0, horizonY + roadH * 0.36);
    if (theme === "borneo") {
      hFog.addColorStop(0, "rgba(24, 48, 42, 0.85)");
      hFog.addColorStop(0.45, "rgba(20, 42, 37, 0.42)");
      hFog.addColorStop(1, "rgba(20, 42, 37, 0)");
    } else {
      hFog.addColorStop(0, "rgba(38, 28, 28, 0.82)");
      hFog.addColorStop(0.45, "rgba(32, 24, 26, 0.38)");
      hFog.addColorStop(1, "rgba(32, 24, 26, 0)");
    }
    ctx.fillStyle = hFog;
    ctx.fillRect(0, horizonY - 12, w, roadH * 0.38 + 12);

    // Dual Realistic Volumetric Headlight Beams + Wet Asphalt Specular Sheen
    const beamColor = lights === "fog" ? "255, 206, 86" : "220, 238, 255";
    [w * 0.30, w * 0.66].forEach((bx) => {
      const g = ctx.createRadialGradient(bx, h * 1.04, 14, vanishX, horizonY + roadH * 0.36, w * 0.46);
      g.addColorStop(0, `rgba(${beamColor}, 0.24)`);
      g.addColorStop(0.48, `rgba(${beamColor}, 0.09)`);
      g.addColorStop(1, `rgba(${beamColor}, 0)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, horizonY, w, roadH);
    });

    // Road hazards (potholes, fallen branches, cones)
    obstacles.forEach((ob) => {
      const p = 1 - ob.z;
      if (p < 0.05 || p > 0.995) return;
      const { cx, y, rw } = projectRoadPoint(p, horizonY, roadH);
      const ox = cx + ob.x * rw * 0.72;
      const size = 9 + p * 42;

      if (ob.kind === "pothole") {
        ctx.fillStyle = "rgba(4, 6, 8, 0.9)";
        ctx.strokeStyle = "rgba(195, 212, 208, 0.34)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(ox, y, size * 0.85, size * 0.28, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (ob.kind === "branch") {
        ctx.strokeStyle = "#4d3522";
        ctx.lineWidth = Math.max(2.2, p * 8.5);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(ox - size * 0.92, y + 3);
        ctx.lineTo(ox + size * 0.92, y - 4);
        ctx.stroke();
      } else {
        ctx.fillStyle = "#ea580c";
        ctx.beginPath();
        ctx.moveTo(ox, y - size * 0.68);
        ctx.lineTo(ox - size * 0.3, y + 2);
        ctx.lineTo(ox + size * 0.3, y + 2);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "#f8fafc";
        ctx.fillRect(ox - size * 0.15, y - size * 0.36, size * 0.3, size * 0.11);
      }
    });

    // Oncoming & Passing Traffic Vehicles
    const oncomingGlare = drawTrafficVehicles(horizonY, roadH);

    // Visible Passenger Embarking / Disembarking Animation
    drawBoardingAnimation(horizonY, roadH);

    // Passing oncoming headlight sweep across right windshield glass
    if (oncomingGlare > 0.05) {
      const sweepG = ctx.createRadialGradient(w * 0.85, h * 0.56, 10, w * 0.85, h * 0.56, w * 0.42);
      sweepG.addColorStop(0, `rgba(255, 240, 205, ${(0.22 * oncomingGlare).toFixed(3)})`);
      sweepG.addColorStop(1, "rgba(255, 240, 205, 0)");
      ctx.fillStyle = sweepG;
      ctx.fillRect(0, 0, w, h);
    }
  }

  function drawVolumetricFogAndWindshield() {
    // Drifting volumetric highland mist layers
    fogPuffs.forEach((f) => {
      const fx = ((f.x + t * f.spd) % 1.25 - 0.12) * w;
      const fy = f.y * h;
      const fg = ctx.createRadialGradient(fx, fy, 4, fx, fy, f.r);
      const col = theme === "borneo" ? "168, 212, 198" : "215, 190, 160";
      fg.addColorStop(0, `rgba(${col}, ${f.alpha.toFixed(3)})`);
      fg.addColorStop(1, `rgba(${col}, 0)`);
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.arc(fx, fy, f.r, 0, Math.PI * 2);
      ctx.fill();
    });

    // Natural rain streaks outside windshield
    const rainSpd = 0.72 + speed / 52;
    rain.forEach((r) => {
      r.y += 0.021 * r.spd * rainSpd;
      r.x -= (0.0035 + steer * 0.002) * rainSpd;
      if (r.y > 1) { r.y = -0.05; r.x = Math.random(); }
      if (r.x < 0) r.x = 1;
      if (r.x > 1) r.x = 0;
      ctx.lineWidth = r.w;
      ctx.strokeStyle = `rgba(210, 230, 228, ${r.alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.moveTo(r.x * w, r.y * h);
      ctx.lineTo(r.x * w - 4.2, r.y * h + r.len);
      ctx.stroke();
    });

    // Glass droplets on outer windshield edges
    glassDrops.forEach((d) => {
      if (wipersOn && d.x > 0.16 && d.x < 0.84 && d.y > 0.28) return;
      ctx.fillStyle = `rgba(210, 235, 230, ${d.alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(d.x * w, d.y * h, d.r, 0, Math.PI * 2);
      ctx.fill();
    });

    // Realistic dual-arm rubber windshield wipers
    if (wipersOn) {
      const sweep = Math.sin(t * 2.8) * 0.64 - 0.16;
      ctx.lineCap = "round";
      [w * 0.26, w * 0.68].forEach((px) => {
        const len = Math.min(w * 0.26, h * 0.62);
        const ex = px + Math.sin(sweep) * len;
        const ey = h - Math.cos(sweep) * len;
        // Wiper arm
        ctx.strokeStyle = "rgba(10, 14, 14, 0.92)";
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(px, h + 6);
        ctx.lineTo(ex, ey);
        ctx.stroke();
        // Secondary rubber blade highlight
        ctx.strokeStyle = "rgba(95, 110, 108, 0.35)";
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(px + Math.sin(sweep) * len * 0.35, h - Math.cos(sweep) * len * 0.35);
        ctx.lineTo(ex, ey);
        ctx.stroke();
      });
    }

    // Soft ambient amber hazard blink effect on left & right sides (no bulb, pure ambient spill)
    if (hazardOn) {
      const cycle = (t * 1.45) % 1;
      const pulse = cycle < 0.46 ? Math.sin((cycle / 0.46) * Math.PI) : 0;
      if (pulse > 0.01) {
        const edgeRadius = Math.max(w * 0.34, 180);

        const leftGlow = ctx.createRadialGradient(0, h * 0.68, 8, 0, h * 0.68, edgeRadius);
        leftGlow.addColorStop(0, `rgba(255, 162, 24, ${(0.26 * pulse).toFixed(3)})`);
        leftGlow.addColorStop(0.45, `rgba(245, 138, 14, ${(0.11 * pulse).toFixed(3)})`);
        leftGlow.addColorStop(1, "rgba(245, 138, 14, 0)");
        ctx.fillStyle = leftGlow;
        ctx.fillRect(0, 0, edgeRadius, h);

        const rightGlow = ctx.createRadialGradient(w, h * 0.68, 8, w, h * 0.68, edgeRadius);
        rightGlow.addColorStop(0, `rgba(255, 162, 24, ${(0.26 * pulse).toFixed(3)})`);
        rightGlow.addColorStop(0.45, `rgba(245, 138, 14, ${(0.11 * pulse).toFixed(3)})`);
        rightGlow.addColorStop(1, "rgba(245, 138, 14, 0)");
        ctx.fillStyle = rightGlow;
        ctx.fillRect(w - edgeRadius, 0, edgeRadius, h);

        const sideBand = Math.max(w * 0.14, 70);
        const leftEdge = ctx.createLinearGradient(0, 0, sideBand, 0);
        leftEdge.addColorStop(0, `rgba(255, 156, 20, ${(0.16 * pulse).toFixed(3)})`);
        leftEdge.addColorStop(1, "rgba(255, 156, 20, 0)");
        ctx.fillStyle = leftEdge;
        ctx.fillRect(0, 0, sideBand, h);

        const rightEdge = ctx.createLinearGradient(w, 0, w - sideBand, 0);
        rightEdge.addColorStop(0, `rgba(255, 156, 20, ${(0.16 * pulse).toFixed(3)})`);
        rightEdge.addColorStop(1, "rgba(255, 156, 20, 0)");
        ctx.fillStyle = rightEdge;
        ctx.fillRect(w - sideBand, 0, sideBand, h);
      }
    }

    // Subtle dark vehicle dashboard cowl / hood lip along bottom of windshield
    const dashLip = ctx.createLinearGradient(0, h - 28, 0, h);
    dashLip.addColorStop(0, "rgba(3, 6, 6, 0)");
    dashLip.addColorStop(0.6, "rgba(4, 8, 8, 0.72)");
    dashLip.addColorStop(1, "rgba(3, 6, 6, 0.96)");
    ctx.fillStyle = dashLip;
    ctx.fillRect(0, h - 28, w, 28);

    // Overhead Rearview Mirror (shows back cabin + passengers!)
    const mw = mirrorFocus ? Math.min(245, w * 0.42) : Math.min(162, w * 0.27);
    const mh = mirrorFocus ? 72 : 46;
    const mx = (w - mw) * 0.5;
    const my = 12;

    ctx.fillStyle = "#070b0b";
    ctx.strokeStyle = mirrorFocus ? "#e5a94c" : "rgba(180, 210, 200, 0.38)";
    ctx.lineWidth = mirrorFocus ? 2.5 : 1.5;
    ctx.beginPath();
    ctx.roundRect(mx, my, mw, mh, 10);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = cabinLight ? "rgba(255, 214, 136, 0.26)" : "rgba(10, 20, 18, 0.88)";
    ctx.beginPath();
    ctx.roundRect(mx + 3, my + 3, mw - 6, mh - 6, 7);
    ctx.fill();

    const shown = Math.min(8, passengerCount);
    for (let i = 0; i < shown; i++) {
      const px = mx + 18 + (shown === 1 ? (mw - 36) * 0.5 : i * ((mw - 36) / (shown - 1)));
      const py = my + mh - 10;
      ctx.fillStyle = cabinLight ? "rgba(240, 248, 244, 0.78)" : "rgba(130, 165, 155, 0.36)";
      ctx.beginPath();
      ctx.arc(px, py - 11, mirrorFocus ? 7 : 4.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(px, py, mirrorFocus ? 11 : 7.5, mirrorFocus ? 8 : 5.2, 0, Math.PI, 0);
      ctx.fill();
    }

    // Swaying Tasbih / Borneo Rattan Charm hanging from mirror
    const swayAngle = Math.sin(t * 2.2) * 0.08 - steer * 0.42;
    const cordX = w * 0.5;
    const cordY = my + mh;
    const charmLen = 34;
    const endX = cordX + Math.sin(swayAngle) * charmLen;
    const endY = cordY + Math.cos(swayAngle) * charmLen;
    ctx.strokeStyle = theme === "borneo" ? "#e5a94c" : "#c0392b";
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cordX, cordY);
    ctx.lineTo(endX, endY);
    ctx.stroke();
    for (let b = 1; b <= 3; b++) {
      const bx = cordX + Math.sin(swayAngle) * (b * 8);
      const by = cordY + Math.cos(swayAngle) * (b * 8);
      ctx.fillStyle = theme === "borneo" ? "#e5a94c" : "#e74c3c";
      ctx.beginPath();
      ctx.arc(bx, by, 2.8, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = theme === "borneo" ? "#4be3b5" : "#f59e0b";
    ctx.beginPath();
    ctx.arc(endX, endY, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Realistic Car A-pillars & top visor framing the windshield
    ctx.fillStyle = "#040707";
    ctx.fillRect(0, 0, w, 6);
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(30, 0); ctx.lineTo(12, h); ctx.lineTo(0, h); ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(w, 0); ctx.lineTo(w - 30, 0); ctx.lineTo(w - 12, h); ctx.lineTo(w, h); ctx.closePath();
    ctx.fill();
  }

  // Traffic and hazards for the 3D view: everything moves at a real road speed
  function step3dRoad(dt) {
    const own = speed / 3.6;
    const moving = speed > 1;
    for (let i = obstacles.length - 1; i >= 0; i--) {
      const ob = obstacles[i];
      ob.d -= own * dt;
      ob.z = ob.d / VIEW_M;
      if (moving && !ob.hit && ob.d <= 3 && ob.d >= -1 && Math.abs(carX - ob.x) < 0.26) {
        ob.hit = true;
        shake = 0.35;
        if (typeof onObstacleHit === "function") onObstacleHit(ob.kind);
      }
      if (ob.d < -8) obstacles.splice(i, 1);
    }
    if (moving && obstacles.length < 3 && Math.random() < dt * 0.42) {
      const last = obstacles[obstacles.length - 1];
      if (!last || last.d < VIEW_M - 32) spawnObstacle();
    }

    trafficCooldown -= dt;
    if (moving && trafficCooldown <= 0 && traffic.length < 4) {
      spawnTraffic();
      const v = traffic[traffic.length - 1];
      v.d = v.type === "overtaking" ? -9 : 150;
      v.mps = v.type === "oncoming" ? 13 + v.speedRel * 8 : v.type === "overtaking" ? own + 7 + Math.random() * 4 : 6;
      if (v.type === "ahead") v.x = -0.98; // slow vehicle keeps to the left shoulder
      trafficCooldown = 3.2 + Math.random() * 4.8;
    }
    for (let i = traffic.length - 1; i >= 0; i--) {
      const v = traffic[i];
      v.d += (v.type === "oncoming" ? -v.mps - own : v.mps - own) * dt;
      v.z = v.d / VIEW_M;
      if (moving && v.type === "oncoming" && !v.hit && v.d <= 4.5 && v.d >= -3 && Math.abs(carX - v.x) < 0.34) {
        v.hit = true;
        shake = 0.55;
        if (typeof onObstacleHit === "function") onObstacleHit("traffic");
      }
      if (v.d < -14 || v.d > 170) traffic.splice(i, 1);
    }
  }

  function endBoarding() {
    boardingAnim = null;
    if (window.Scene3D) window.Scene3D.endCine();
    document.body.classList.remove("cine-on");
  }

  // Rain, fade and caption over the boarding scene
  function drawCineOverlay(c) {
    ctx.strokeStyle = "rgba(205, 226, 230, 0.2)";
    ctx.lineWidth = 0.9;
    rain.forEach((r) => {
      r.y += 0.021 * r.spd;
      if (r.y > 1) { r.y = -0.05; r.x = Math.random(); }
      ctx.beginPath();
      ctx.moveTo(r.x * w, r.y * h);
      ctx.lineTo(r.x * w - 2, r.y * h + r.len * 0.8);
      ctx.stroke();
    });
    if (c.label) {
      ctx.font = "600 13px 'Plus Jakarta Sans', sans-serif";
      const lines = [];
      let line = "";
      c.label.split(" ").forEach((word) => {
        const next = line ? line + " " + word : word;
        if (ctx.measureText(next).width > w - 72 && line) { lines.push(line); line = word; } else line = next;
      });
      lines.push(line);
      const bw = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 28;
      const bh = lines.length * 18 + 14;
      const by = h - bh - 16;
      ctx.fillStyle = "rgba(6, 12, 12, 0.82)";
      ctx.beginPath();
      ctx.roundRect((w - bw) / 2, by, bw, bh, 10);
      ctx.fill();
      ctx.fillStyle = "#f0f5f2";
      ctx.textAlign = "center";
      lines.forEach((l, i) => ctx.fillText(l, w / 2, by + 21 + i * 18));
      ctx.textAlign = "start";
    }
    const dark = Math.max(1 - c.age / 0.35, 1 - (c.duration - c.age) / 0.35, 0);
    if (dark > 0) {
      ctx.fillStyle = `rgba(2, 5, 5, ${Math.min(1, dark).toFixed(3)})`;
      ctx.fillRect(0, 0, w, h);
    }
  }

  function stepPhysics(dt) {
    if (mode3d !== is3d()) { mode3d = is3d(); obstacles = []; traffic = []; }
    roadCurve = Math.sin(distancePx * 0.00055) * 0.85 + Math.sin(distancePx * 0.0013) * 0.35;

    if (boardingAnim) {
      boardingAnim.age += dt;
      if (boardingAnim.age >= boardingAnim.duration) endBoarding();
    }

    if (speed > 1) {
      distancePx += speed * dt * 6.5;
      carX += (steer * 1.45 - roadCurve * (speed / 120) * 0.42) * dt;
      carX = Math.max(-1.05, Math.min(1.05, carX));
    }

    if (mode3d) {
      step3dRoad(dt);
    } else if (speed > 1) {
      // Step road obstacles
      for (let i = obstacles.length - 1; i >= 0; i--) {
        const ob = obstacles[i];
        ob.z -= (speed / 115) * dt * 0.95;
        if (!ob.hit && ob.z <= 0.14 && ob.z >= 0.02) {
          if (Math.abs(carX - ob.x) < 0.32) {
            ob.hit = true;
            shake = 0.35;
            if (typeof onObstacleHit === "function") onObstacleHit(ob.kind);
          }
        }
        if (ob.z < -0.05) obstacles.splice(i, 1);
      }

      if (obstacles.length < 2 && Math.random() < dt * 0.42) {
        spawnObstacle();
      }

      // Step random oncoming & passing traffic
      trafficCooldown -= dt;
      if (trafficCooldown <= 0 && traffic.length < 3) {
        spawnTraffic();
        trafficCooldown = 3.2 + Math.random() * 4.8;
      }

      for (let i = traffic.length - 1; i >= 0; i--) {
        const v = traffic[i];
        if (v.type === "oncoming") {
          v.z -= (v.speedRel + speed / 150) * dt * 0.72;
          if (!v.hit && v.z <= 0.14 && v.z >= 0.02) {
            if (Math.abs(carX - v.x) < 0.34) {
              v.hit = true;
              shake = 0.55;
              if (typeof onObstacleHit === "function") onObstacleHit("traffic");
            }
          }
          if (v.z < -0.08) traffic.splice(i, 1);
        } else if (v.type === "overtaking") {
          v.z += v.speedRel * dt;
          if (v.z > 1.06) traffic.splice(i, 1);
        } else {
          // Ahead vehicle that we slowly catch up to
          v.z -= Math.max(0.05, (speed / 130 - v.speedRel)) * dt * 0.55;
          if (v.z < -0.06 || v.z > 1.1) traffic.splice(i, 1);
        }
      }
    }

    if (shake > 0) shake = Math.max(0, shake - dt * 1.5);
  }

  // Returns nearest upcoming hazard (obstacle or oncoming vehicle) for Semi-Auto / Full-Auto avoidance
  function getNearestHazard() {
    let closest = null;
    const obFar = mode3d ? 0.3 : 0.55, carFar = mode3d ? 0.5 : 0.65, near = mode3d ? -0.02 : 0.04;
    obstacles.forEach((ob) => {
      if (!ob.hit && ob.z > near && ob.z < obFar) {
        if (!closest || ob.z < closest.z) closest = { x: ob.x, z: ob.z, kind: ob.kind };
      }
    });
    traffic.forEach((v) => {
      if (!v.hit && v.type === "oncoming" && v.z > near && v.z < carFar) {
        if (!closest || v.z < closest.z) closest = { x: v.x, z: v.z, kind: "traffic" };
      }
    });
    return closest;
  }

  let lastTs = performance.now();
  function frame(now) {
    requestAnimationFrame(frame);
    try {
      const dt = Math.min(0.05, (now - lastTs) / 1000);
      lastTs = now;
      t += dt;
      stepPhysics(dt);

      ctx.save();
      if (shake > 0) {
        ctx.translate((Math.random() - 0.5) * shake * 12, (Math.random() - 0.5) * shake * 8);
      }
      if (mode3d) {
        ctx.clearRect(-20, -20, w + 40, h + 40);
        const cine = boardingAnim && boardingAnim.cine ? boardingAnim : null;
        window.Scene3D.size(w, h);
        window.Scene3D.render({
          t, dt, theme, lights, speed, steer, carX, roadCurve, shake, traffic, obstacles, cine, stopAhead,
          metres: distancePx / 23.4, passengers: passengerCount
        });
        if (cine) drawCineOverlay(cine);
        else drawVolumetricFogAndWindshield();
      } else {
        const horizonY = h * 0.41;
        drawNightSkyAndHills(horizonY);
        drawPerspectiveHighway(horizonY);
        drawVolumetricFogAndWindshield();
      }
      ctx.restore();
    } catch (err) {
      if (mode3d) {
        console.warn("3D view stopped, using 2D", err);
        window.Scene3D = null;
        document.body.classList.remove("has-3d");
        endBoarding();
      }
      try { ctx.restore(); } catch {}
    }
  }

  window.addEventListener("resize", resize);
  resize();
  requestAnimationFrame(frame);

  return {
    setTheme(next) { theme = next; },
    setLights(next) { lights = next; },
    setWipers(on) { wipersOn = on; },
    setCabinLight(on) { cabinLight = on; },
    setMirrorFocus(on) { mirrorFocus = on; },
    setHazard(on) { hazardOn = on; },
    setPassengers(n) { passengerCount = n; },
    setDriveInput(spd, str) { speed = spd; steer = str; },
    setObstacleHandler(fn) { onObstacleHit = fn; },
    getCarX() { return carX; },
    getRoadCurve() { return roadCurve; },
    getNearestHazard,
    triggerBoardingAnim(type, names, label) {
      boardingAnim = {
        type,
        names: Array.isArray(names) ? names : [names || "Penumpang"],
        label: label || "",
        age: 0,
        duration: type === "disembark" ? 4.0 : 3.4
      };
      if (is3d()) {
        boardingAnim.duration = window.Scene3D.startCine(type, boardingAnim.names);
        boardingAnim.cine = true;
        // The event card waits (see .cine-on in styles.css) until the scene ends or is tapped
        document.body.classList.add("cine-on");
        window.scrollTo({ top: 0, behavior: "smooth" });
      } else if (type === "vanish") {
        boardingAnim = null;
      }
    },
    skipBoardingAnim() { if (boardingAnim) endBoarding(); },
    setStopAhead(m) { stopAhead = m; },
    resetRoad() { carX = -0.22; obstacles = []; traffic = []; if (boardingAnim) endBoarding(); }
  };
})();
