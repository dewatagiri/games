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
  let carX = 0;         // -1.05..1.05 lane offset
  let roadCurve = 0;    // current bend curvature
  let distancePx = 0;
  let passengerCount = 0;
  let shake = 0;
  let t = 0;
  let w = 960;
  let h = 340;

  let obstacles = [];
  let onObstacleHit = null;

  // Pre-rendered procedural asphalt & film-grain noise texture for realism
  const grainCanvas = document.createElement("canvas");
  grainCanvas.width = 256;
  grainCanvas.height = 256;
  const gctx = grainCanvas.getContext("2d");
  const gImg = gctx.createImageData(256, 256);
  for (let i = 0; i < gImg.data.length; i += 4) {
    const v = 110 + Math.floor(Math.random() * 50);
    gImg.data[i] = v;
    gImg.data[i + 1] = v;
    gImg.data[i + 2] = v;
    gImg.data[i + 3] = 22;
  }
  gctx.putImageData(gImg, 0, 0);
  let grainPattern = null;

  // Volumetric mist puffs
  const fogPuffs = Array.from({ length: 14 }, (_, i) => ({
    x: (i / 14) + Math.random() * 0.1,
    y: 0.34 + Math.random() * 0.22,
    r: 75 + Math.random() * 95,
    spd: 0.008 + Math.random() * 0.014,
    alpha: 0.05 + Math.random() * 0.06
  }));

  // Falling night rain streaks
  const rain = Array.from({ length: 120 }, () => ({
    x: Math.random(),
    y: Math.random(),
    len: 12 + Math.random() * 18,
    spd: 0.65 + Math.random() * 0.75,
    alpha: 0.14 + Math.random() * 0.24
  }));

  // Glass raindrops clinging to windshield
  const glassDrops = Array.from({ length: 42 }, () => ({
    x: Math.random(),
    y: 0.08 + Math.random() * 0.85,
    r: 1.1 + Math.random() * 2.1,
    alpha: 0.2 + Math.random() * 0.35
  }));

  // Organic foliage cluster seed per roadside segment
  const foliageSeeds = Array.from({ length: 32 }, (_, i) => ({
    h1: 0.7 + ((i * 37) % 10) * 0.06,
    h2: 0.5 + ((i * 53) % 10) * 0.07,
    spread: 0.8 + ((i * 19) % 10) * 0.05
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
    const lane = (Math.random() * 1.25 - 0.625);
    const kind = theme === "borneo"
      ? (Math.random() < 0.55 ? "pothole" : "branch")
      : (Math.random() < 0.55 ? "pothole" : "cone");
    obstacles.push({ z: 1.0, x: lane, kind, hit: false });
  }

  function drawNightSkyAndHills(horizonY) {
    // Deep realistic overcast Malaysian night sky
    const sky = ctx.createLinearGradient(0, 0, 0, horizonY);
    if (theme === "borneo") {
      sky.addColorStop(0, "#020807");
      sky.addColorStop(0.5, "#061513");
      sky.addColorStop(0.85, "#0d2520");
      sky.addColorStop(1, "#143028");
    } else {
      sky.addColorStop(0, "#050408");
      sky.addColorStop(0.5, "#110d17");
      sky.addColorStop(0.85, "#1e1622");
      sky.addColorStop(1, "#2b1d1c");
    }
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, horizonY + 4);

    // Cloud-diffused moonlight glow (realistic soft atmospheric scatter)
    const mx = w * 0.74 - roadCurve * 38;
    const my = horizonY * 0.34;
    const cloudGlow = ctx.createRadialGradient(mx, my, 6, mx, my, w * 0.24);
    if (theme === "borneo") {
      cloudGlow.addColorStop(0, "rgba(210, 238, 228, 0.22)");
      cloudGlow.addColorStop(0.35, "rgba(110, 170, 155, 0.09)");
      cloudGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
    } else {
      cloudGlow.addColorStop(0, "rgba(245, 198, 130, 0.18)");
      cloudGlow.addColorStop(0.35, "rgba(180, 115, 70, 0.07)");
      cloudGlow.addColorStop(1, "rgba(0, 0, 0, 0)");
    }
    ctx.fillStyle = cloudGlow;
    ctx.fillRect(0, 0, w, horizonY);

    // Distant ridge layer 1 (Mount Kinabalu granite silhouette vs Titiwangsa ridge)
    ctx.fillStyle = theme === "borneo" ? "#061210" : "#0d0a12";
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    const farRidge = theme === "borneo"
      ? [[0, 0.88], [0.12, 0.68], [0.24, 0.74], [0.38, 0.44], [0.44, 0.28], [0.49, 0.36], [0.54, 0.25], [0.60, 0.35], [0.72, 0.62], [0.86, 0.56], [1, 0.80]]
      : [[0, 0.84], [0.16, 0.60], [0.34, 0.68], [0.52, 0.48], [0.70, 0.58], [0.88, 0.50], [1, 0.74]];
    farRidge.forEach(([px, py]) => ctx.lineTo(px * w - roadCurve * 20, horizonY * py));
    ctx.lineTo(w, horizonY);
    ctx.closePath();
    ctx.fill();

    // Closer jungle hillside silhouette framing the highway pass
    ctx.fillStyle = theme === "borneo" ? "#040c0a" : "#08060a";
    ctx.beginPath();
    ctx.moveTo(0, horizonY + 2);
    ctx.lineTo(0, horizonY * 0.42);
    ctx.quadraticCurveTo(w * 0.18, horizonY * 0.48, w * 0.36 - roadCurve * 26, horizonY);
    ctx.lineTo(w * 0.64 - roadCurve * 26, horizonY);
    ctx.quadraticCurveTo(w * 0.82, horizonY * 0.46, w, horizonY * 0.38);
    ctx.lineTo(w, horizonY + 2);
    ctx.closePath();
    ctx.fill();

    // Dark forested valley ground below horizon
    const ground = ctx.createLinearGradient(0, horizonY, 0, h);
    ground.addColorStop(0, theme === "borneo" ? "#050d0b" : "#09070b");
    ground.addColorStop(1, "#030505");
    ctx.fillStyle = ground;
    ctx.fillRect(0, horizonY, w, h - horizonY);
  }

  function drawOrganicCanopy(x, y, scale, side, litAmount, seed) {
    // Organic overlapping tropical rainforest foliage cluster (not triangles!)
    const baseR = 26 * scale * seed.spread;
    const hShift = 44 * scale * seed.h1;
    const darkCol = theme === "borneo" ? "#06110e" : "#0a090d";
    ctx.fillStyle = darkCol;
    ctx.beginPath();
    ctx.arc(x, y - hShift * 0.45, baseR, 0, Math.PI * 2);
    ctx.arc(x + side * baseR * 0.75, y - hShift * 0.85, baseR * 1.05, 0, Math.PI * 2);
    ctx.arc(x - side * baseR * 0.3, y - hShift * 0.95, baseR * 0.78, 0, Math.PI * 2);
    ctx.fill();

    // Realistic headlight spill illuminating wet tropical leaves on the inner edge!
    if (litAmount > 0.05) {
      const spillColor = lights === "fog"
        ? `rgba(215, 195, 95, ${(litAmount * 0.48).toFixed(3)})`
        : `rgba(175, 208, 145, ${(litAmount * 0.42).toFixed(3)})`;
      ctx.fillStyle = spillColor;
      ctx.beginPath();
      ctx.arc(x - side * baseR * 0.35, y - hShift * 0.35, baseR * 0.62, 0, Math.PI * 2);
      ctx.arc(x - side * baseR * 0.12, y - hShift * 0.7, baseR * 0.45, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  function drawPerspectiveHighway(horizonY) {
    const roadH = h - horizonY;
    const slices = 56;
    const vanishX = w * 0.5 + roadCurve * (w * 0.24) - carX * (w * 0.14);

    // Store edge points for continuous 3D corrugated steel guardrails
    const leftRail = [];
    const rightRail = [];

    for (let i = 0; i < slices; i++) {
      const p1 = i / slices;
      const p2 = (i + 1) / slices;
      const y1 = horizonY + Math.pow(p1, 1.65) * roadH;
      const y2 = horizonY + Math.pow(p2, 1.65) * roadH;

      const curve1 = Math.pow(1 - p1, 2.1) * roadCurve * w * 0.23;
      const curve2 = Math.pow(1 - p2, 2.1) * roadCurve * w * 0.23;

      const cx1 = w * 0.5 + curve1 - carX * p1 * (w * 0.35);
      const cx2 = w * 0.5 + curve2 - carX * p2 * (w * 0.35);

      const rw1 = w * (0.035 + p1 * 0.58);
      const rw2 = w * (0.035 + p2 * 0.58);

      // Depth-based headlight illumination on wet asphalt
      const headLit = Math.pow(p2, 1.25) * (lights === "fog" ? 1.1 : 1.0);
      const baseTone = Math.floor(14 + headLit * 34);
      const stripeVal = Math.floor((distancePx * 0.048) + (1 / (p1 + 0.055)) * 2.4);
      const stripePhase = stripeVal % 2;

      // Wet asphalt slice with realistic warm/cool specular tint
      const rTone = lights === "fog" ? baseTone + 10 : baseTone + 2;
      const gTone = lights === "fog" ? baseTone + 7 : baseTone + 5;
      const bTone = lights === "fog" ? baseTone - 2 : baseTone + 6;
      const alt = stripePhase === 0 ? 4 : 0;

      ctx.fillStyle = `rgb(${rTone + alt}, ${gTone + alt}, ${bTone + alt})`;
      ctx.beginPath();
      ctx.moveTo(cx1 - rw1, y1);
      ctx.lineTo(cx1 + rw1, y1);
      ctx.lineTo(cx2 + rw2, y2);
      ctx.lineTo(cx2 - rw2, y2);
      ctx.closePath();
      ctx.fill();

      // Crisp white painted Malaysian highway edge lines
      ctx.strokeStyle = `rgba(225, 232, 226, ${(0.18 + p2 * 0.65).toFixed(2)})`;
      ctx.lineWidth = Math.max(1, p2 * 3.8);
      ctx.beginPath();
      ctx.moveTo(cx1 - rw1 * 0.9, y1);
      ctx.lineTo(cx2 - rw2 * 0.9, y2);
      ctx.moveTo(cx1 + rw1 * 0.9, y1);
      ctx.lineTo(cx2 + rw2 * 0.9, y2);
      ctx.stroke();

      // Center dashed divider + glowing Malaysian cat's-eye road studs!
      if (stripePhase === 0) {
        ctx.fillStyle = `rgba(235, 224, 190, ${(0.22 + p2 * 0.62).toFixed(2)})`;
        const dw1 = Math.max(0.8, p1 * 3.5);
        const dw2 = Math.max(1.2, p2 * 5.2);
        ctx.beginPath();
        ctx.moveTo(cx1 - dw1, y1);
        ctx.lineTo(cx1 + dw1, y1);
        ctx.lineTo(cx2 + dw2, y2);
        ctx.lineTo(cx2 - dw2, y2);
        ctx.closePath();
        ctx.fill();
      }

      // Glowing Cat's-Eye reflector studs along center line
      if (i % 6 === 3 && stripePhase === 0) {
        const studR = 2 + p2 * 8;
        const sg = ctx.createRadialGradient(cx2, y2, 0.5, cx2, y2, studR * 2.2);
        sg.addColorStop(0, "rgba(255, 240, 175, 0.95)");
        sg.addColorStop(0.45, "rgba(245, 185, 66, 0.45)");
        sg.addColorStop(1, "rgba(245, 185, 66, 0)");
        ctx.fillStyle = sg;
        ctx.beginPath();
        ctx.arc(cx2, y2, studR * 2.2, 0, Math.PI * 2);
        ctx.fill();
      }

      // Collect guardrail geometry
      const railOff = rw2 * 1.07;
      const railH = 5 + p2 * 24;
      leftRail.push({ x: cx2 - railOff, y: y2, h: railH, p: p2, stripePhase, idx: i });
      rightRail.push({ x: cx2 + railOff, y: y2, h: railH, p: p2, stripePhase, idx: i });

      // Lush organic roadside jungle canopy & distant highway sodium lamps
      if (i % 5 === 1 && stripePhase === 0) {
        const scale = 0.2 + p2 * 1.25;
        const lit = Math.pow(p2, 1.4);
        const seed = foliageSeeds[Math.abs(stripeVal) % foliageSeeds.length];
        drawOrganicCanopy(cx2 - rw2 * 1.24, y2 + 4, scale, -1, lit, seed);
        drawOrganicCanopy(cx2 + rw2 * 1.24, y2 + 4, scale, 1, lit, foliageSeeds[(Math.abs(stripeVal) + 7) % foliageSeeds.length]);

        // Warm distant Malaysian highway sodium-vapor lamp orbs
        if (i % 10 === 1) {
          const lx = cx2 + (theme === "borneo" ? -1 : 1) * (rw2 * 1.15);
          const ly = y2 - (28 + p2 * 96);
          ctx.strokeStyle = `rgba(95, 102, 100, ${(0.25 + p2 * 0.4).toFixed(2)})`;
          ctx.lineWidth = Math.max(1, p2 * 3.5);
          ctx.beginPath();
          ctx.moveTo(lx, y2);
          ctx.lineTo(lx, ly);
          ctx.stroke();

          const lampR = 14 + p2 * 38;
          const lg = ctx.createRadialGradient(lx, ly, 1, lx, ly, lampR);
          lg.addColorStop(0, "rgba(255, 224, 150, 0.92)");
          lg.addColorStop(0.28, "rgba(245, 168, 52, 0.36)");
          lg.addColorStop(1, "rgba(245, 150, 30, 0)");
          ctx.fillStyle = lg;
          ctx.beginPath();
          ctx.arc(lx, ly, lampR, 0, Math.PI * 2);
          ctx.fill();
        }
      }
    }

    // Draw continuous 3D metallic W-beam highway guardrails + vertical posts!
    [leftRail, rightRail].forEach((rail) => {
      // Posts
      rail.forEach((pt) => {
        if (pt.idx % 4 === 0 && pt.stripePhase === 0) {
          ctx.strokeStyle = `rgba(70, 76, 74, ${(0.35 + pt.p * 0.55).toFixed(2)})`;
          ctx.lineWidth = Math.max(1, pt.p * 4.5);
          ctx.beginPath();
          ctx.moveTo(pt.x, pt.y + 2);
          ctx.lineTo(pt.x, pt.y - pt.h);
          ctx.stroke();
        }
      });
      // Corrugated steel horizontal beam
      ctx.strokeStyle = "rgba(135, 146, 140, 0.52)";
      ctx.lineWidth = 3.5;
      ctx.beginPath();
      rail.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.x, pt.y - pt.h * 0.72);
        else ctx.lineTo(pt.x, pt.y - pt.h * 0.72);
      });
      ctx.stroke();
    });

    // Apply subtle asphalt grain texture over road surface
    if (grainPattern) {
      ctx.save();
      ctx.globalCompositeOperation = "overlay";
      ctx.fillStyle = grainPattern;
      ctx.fillRect(0, horizonY, w, roadH);
      ctx.restore();
    }

    // Dual Realistic Headlight Beams + Wet Asphalt Specular Sheen
    const beamColor = lights === "fog" ? "255, 206, 86" : "228, 242, 255";
    [w * 0.32, w * 0.68].forEach((bx) => {
      const g = ctx.createRadialGradient(bx, h * 1.02, 16, vanishX, horizonY + roadH * 0.38, w * 0.44);
      g.addColorStop(0, `rgba(${beamColor}, 0.28)`);
      g.addColorStop(0.5, `rgba(${beamColor}, 0.11)`);
      g.addColorStop(1, `rgba(${beamColor}, 0)`);
      ctx.fillStyle = g;
      ctx.fillRect(0, horizonY, w, roadH);
    });

    // Road hazards (potholes with wet rim sheen, fallen timber branches, cones)
    obstacles.forEach((ob) => {
      const p = 1 - ob.z;
      if (p < 0.05 || p > 1.05) return;
      const y = horizonY + Math.pow(p, 1.65) * roadH;
      const curveShift = Math.pow(1 - p, 2.1) * roadCurve * w * 0.23;
      const cx = w * 0.5 + curveShift - carX * p * (w * 0.35);
      const rw = w * (0.035 + p * 0.58);
      const ox = cx + ob.x * rw * 0.72;
      const size = 10 + p * 44;

      if (ob.kind === "pothole") {
        ctx.fillStyle = "rgba(4, 6, 8, 0.92)";
        ctx.strokeStyle = "rgba(215, 225, 220, 0.38)";
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.ellipse(ox, y, size * 0.85, size * 0.3, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (ob.kind === "branch") {
        ctx.strokeStyle = "#4d3522";
        ctx.lineWidth = Math.max(2.5, p * 9);
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(ox - size * 0.95, y + 3);
        ctx.lineTo(ox + size * 0.95, y - 4);
        ctx.stroke();
      } else {
        ctx.fillStyle = "#ea580c";
        ctx.beginPath();
        ctx.moveTo(ox, y - size * 0.68);
        ctx.lineTo(ox - size * 0.32, y + 2);
        ctx.lineTo(ox + size * 0.32, y + 2);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = "#f8fafc";
        ctx.fillRect(ox - size * 0.16, y - size * 0.36, size * 0.32, size * 0.11);
      }
    });
  }

  function drawVolumetricFogAndWindshield() {
    // Drifting volumetric highland mist layers
    fogPuffs.forEach((f) => {
      const fx = ((f.x + t * f.spd) % 1.25 - 0.12) * w;
      const fy = f.y * h;
      const fg = ctx.createRadialGradient(fx, fy, 4, fx, fy, f.r);
      const col = theme === "borneo" ? "175, 218, 205" : "220, 196, 165";
      fg.addColorStop(0, `rgba(${col}, ${f.alpha.toFixed(3)})`);
      fg.addColorStop(1, `rgba(${col}, 0)`);
      ctx.fillStyle = fg;
      ctx.beginPath();
      ctx.arc(fx, fy, f.r, 0, Math.PI * 2);
      ctx.fill();
    });

    // Fast rain streaks outside windshield
    const rainSpd = 0.8 + speed / 55;
    ctx.lineWidth = 1.1;
    rain.forEach((r) => {
      r.y += 0.022 * r.spd * rainSpd;
      r.x -= 0.004 * rainSpd;
      if (r.y > 1) { r.y = -0.05; r.x = Math.random(); }
      if (r.x < 0) r.x = 1;
      ctx.strokeStyle = `rgba(215, 232, 228, ${r.alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.moveTo(r.x * w, r.y * h);
      ctx.lineTo(r.x * w - 3.5, r.y * h + r.len);
      ctx.stroke();
    });

    // Subtle glass droplets on outer windshield edges
    glassDrops.forEach((d) => {
      if (wipersOn && d.x > 0.18 && d.x < 0.84 && d.y > 0.32) return; // Wiped clear zone!
      ctx.fillStyle = `rgba(210, 235, 230, ${d.alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(d.x * w, d.y * h, d.r, 0, Math.PI * 2);
      ctx.fill();
    });

    // Sweeping rubber windshield wipers
    if (wipersOn) {
      const sweep = Math.sin(t * 3.1) * 0.62 - 0.14;
      ctx.strokeStyle = "rgba(8, 10, 10, 0.92)";
      ctx.lineWidth = 4.5;
      ctx.lineCap = "round";
      [w * 0.28, w * 0.72].forEach((px) => {
        const len = Math.min(w * 0.25, h * 0.64);
        ctx.beginPath();
        ctx.moveTo(px, h + 6);
        ctx.lineTo(px + Math.sin(sweep) * len, h - Math.cos(sweep) * len);
        ctx.stroke();
      });
    }

    // Hazard flash reflection on upper glass
    if (hazardOn && Math.floor(t * 2.5) % 2 === 0) {
      ctx.fillStyle = "rgba(245, 158, 11, 0.14)";
      ctx.fillRect(0, 0, w, 12);
    }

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
    ctx.moveTo(0, 0); ctx.lineTo(28, 0); ctx.lineTo(12, h); ctx.lineTo(0, h); ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(w, 0); ctx.lineTo(w - 28, 0); ctx.lineTo(w - 12, h); ctx.lineTo(w, h); ctx.closePath();
    ctx.fill();
  }

  function stepPhysics(dt) {
    roadCurve = Math.sin(distancePx * 0.00055) * 0.85 + Math.sin(distancePx * 0.0013) * 0.35;

    if (speed > 1) {
      distancePx += speed * dt * 6.5;
      carX += (steer * 1.45 - roadCurve * (speed / 120) * 0.42) * dt;
      carX = Math.max(-1.05, Math.min(1.05, carX));

      for (let i = obstacles.length - 1; i >= 0; i--) {
        const ob = obstacles[i];
        ob.z -= (speed / 115) * dt * 0.95;
        if (!ob.hit && ob.z <= 0.14 && ob.z >= 0.02) {
          if (Math.abs(carX - ob.x) < 0.34) {
            ob.hit = true;
            shake = 0.35;
            if (typeof onObstacleHit === "function") onObstacleHit(ob.kind);
          }
        }
        if (ob.z < -0.05) obstacles.splice(i, 1);
      }

      if (obstacles.length < 2 && Math.random() < dt * 0.45) {
        spawnObstacle();
      }
    }

    if (shake > 0) shake = Math.max(0, shake - dt * 1.5);
  }

  let lastTs = performance.now();
  function frame(now) {
    const dt = Math.min(0.05, (now - lastTs) / 1000);
    lastTs = now;
    t += dt;
    stepPhysics(dt);

    ctx.save();
    if (shake > 0) {
      ctx.translate((Math.random() - 0.5) * shake * 12, (Math.random() - 0.5) * shake * 8);
    }
    const horizonY = h * 0.43;
    drawNightSkyAndHills(horizonY);
    drawPerspectiveHighway(horizonY);
    drawVolumetricFogAndWindshield();
    ctx.restore();

    requestAnimationFrame(frame);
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
    resetRoad() { carX = 0; obstacles = []; }
  };
})();
