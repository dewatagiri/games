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
  let carX = 0;         // -1.2..1.2 lane offset (0 = center)
  let roadCurve = 0;    // current bend curvature
  let distancePx = 0;
  let passengerCount = 0;
  let shake = 0;
  let t = 0;
  let w = 960;
  let h = 340;

  // Road obstacles / hazards to steer around
  let obstacles = [];
  let onObstacleHit = null;

  const rain = Array.from({ length: 85 }, () => ({
    x: Math.random(),
    y: Math.random(),
    len: 10 + Math.random() * 16,
    spd: 0.6 + Math.random() * 0.6
  }));

  const fireflies = Array.from({ length: 20 }, () => ({
    x: Math.random(),
    y: 0.14 + Math.random() * 0.36,
    phase: Math.random() * Math.PI * 2,
    size: 1.5 + Math.random() * 2.2
  }));

  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = Math.max(320, rect.width);
    h = Math.max(220, rect.height);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function spawnObstacle() {
    const lane = (Math.random() * 1.3 - 0.65);
    const kind = theme === "borneo"
      ? (Math.random() < 0.5 ? "pothole" : "branch")
      : (Math.random() < 0.55 ? "pothole" : "cone");
    obstacles.push({ z: 1.0, x: lane, kind, hit: false });
  }

  function drawSkyAndHorizon(horizonY) {
    const grad = ctx.createLinearGradient(0, 0, 0, horizonY);
    if (theme === "borneo") {
      grad.addColorStop(0, "#04110f");
      grad.addColorStop(0.65, "#0b2621");
      grad.addColorStop(1, "#12342c");
    } else {
      grad.addColorStop(0, "#090710");
      grad.addColorStop(0.65, "#1c1324");
      grad.addColorStop(1, "#2a1b24");
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, horizonY + 4);

    // Moon
    const mx = w * 0.78 - roadCurve * 45;
    const my = horizonY * 0.34;
    const halo = ctx.createRadialGradient(mx, my, 4, mx, my, 70);
    halo.addColorStop(0, theme === "borneo" ? "rgba(215, 250, 232, 0.32)" : "rgba(251, 191, 36, 0.28)");
    halo.addColorStop(1, "rgba(0,0,0,0)");
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(mx, my, 70, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = theme === "borneo" ? "#e8f8ef" : "#fde68a";
    ctx.beginPath();
    ctx.arc(mx, my, 12, 0, Math.PI * 2);
    ctx.fill();

    // Distant mountains (Kinabalu vs Genting/Karak)
    ctx.fillStyle = theme === "borneo" ? "#081c18" : "#140f1b";
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    const pts = theme === "borneo"
      ? [[0, 0.9], [0.15, 0.65], [0.3, 0.72], [0.44, 0.36], [0.49, 0.25], [0.54, 0.34], [0.58, 0.24], [0.65, 0.45], [0.8, 0.68], [1, 0.84]]
      : [[0, 0.85], [0.2, 0.58], [0.38, 0.68], [0.55, 0.48], [0.74, 0.62], [0.9, 0.52], [1, 0.75]];
    pts.forEach(([px, py]) => ctx.lineTo(px * w - roadCurve * 28, horizonY * py));
    ctx.lineTo(w, horizonY);
    ctx.closePath();
    ctx.fill();

    // Ground shoulder
    ctx.fillStyle = theme === "borneo" ? "#061411" : "#0e0b12";
    ctx.fillRect(0, horizonY, w, h - horizonY);
  }

  function drawPerspectiveRoad(horizonY) {
    const roadH = h - horizonY;
    const slices = 44;
    const vanishX = w * 0.5 + roadCurve * (w * 0.24) - carX * (w * 0.14);

    for (let i = 0; i < slices; i++) {
      const p1 = i / slices;
      const p2 = (i + 1) / slices;
      const y1 = horizonY + Math.pow(p1, 1.55) * roadH;
      const y2 = horizonY + Math.pow(p2, 1.55) * roadH;

      const curveShift1 = Math.pow(1 - p1, 2) * roadCurve * w * 0.22;
      const curveShift2 = Math.pow(1 - p2, 2) * roadCurve * w * 0.22;

      const cx1 = w * 0.5 + curveShift1 - carX * p1 * (w * 0.34);
      const cx2 = w * 0.5 + curveShift2 - carX * p2 * (w * 0.34);

      const rw1 = w * (0.04 + p1 * 0.56);
      const rw2 = w * (0.04 + p2 * 0.56);

      const stripePhase = Math.floor((distancePx * 0.045) + (1 / (p1 + 0.06)) * 2.2) % 2;

      // Asphalt slice
      ctx.fillStyle = stripePhase === 0
        ? (theme === "borneo" ? "#111b19" : "#18151d")
        : (theme === "borneo" ? "#0d1614" : "#131018");
      ctx.beginPath();
      ctx.moveTo(cx1 - rw1, y1);
      ctx.lineTo(cx1 + rw1, y1);
      ctx.lineTo(cx2 + rw2, y2);
      ctx.lineTo(cx2 - rw2, y2);
      ctx.closePath();
      ctx.fill();

      // Road edge lines
      ctx.strokeStyle = theme === "borneo" ? "rgba(75, 227, 181, 0.35)" : "rgba(245, 158, 11, 0.48)";
      ctx.lineWidth = Math.max(1, p2 * 3);
      ctx.beginPath();
      ctx.moveTo(cx1 - rw1 * 0.94, y1);
      ctx.lineTo(cx2 - rw2 * 0.94, y2);
      ctx.moveTo(cx1 + rw1 * 0.94, y1);
      ctx.lineTo(cx2 + rw2 * 0.94, y2);
      ctx.stroke();

      // Center dashed line
      if (stripePhase === 0) {
        ctx.fillStyle = theme === "borneo" ? "rgba(229, 169, 76, 0.72)" : "rgba(245, 158, 11, 0.85)";
        const dw1 = Math.max(1, p1 * 4);
        const dw2 = Math.max(1.5, p2 * 6);
        ctx.beginPath();
        ctx.moveTo(cx1 - dw1, y1);
        ctx.lineTo(cx1 + dw1, y1);
        ctx.lineTo(cx2 + dw2, y2);
        ctx.lineTo(cx2 - dw2, y2);
        ctx.closePath();
        ctx.fill();
      }

      // Roadside trees (Borneo) or Sodium streetlamps (Karak)
      if (i % 7 === 2 && stripePhase === 0) {
        const treeScale = 0.25 + p2 * 1.1;
        [-1, 1].forEach((side) => {
          const sx = cx2 + side * (rw2 + 18 * treeScale);
          if (theme === "borneo") {
            ctx.fillStyle = "#081c17";
            ctx.beginPath();
            ctx.moveTo(sx, y2);
            ctx.lineTo(sx - 18 * treeScale, y2);
            ctx.lineTo(sx - 4 * treeScale, y2 - 58 * treeScale);
            ctx.lineTo(sx + 16 * treeScale, y2);
            ctx.closePath();
            ctx.fill();
          } else {
            ctx.strokeStyle = "rgba(150, 140, 165, 0.42)";
            ctx.lineWidth = Math.max(1, 2 * treeScale);
            ctx.beginPath();
            ctx.moveTo(sx, y2);
            ctx.lineTo(sx, y2 - 64 * treeScale);
            ctx.stroke();
            const g = ctx.createRadialGradient(sx, y2 - 64 * treeScale, 1, sx, y2 - 64 * treeScale, 26 * treeScale);
            g.addColorStop(0, "rgba(251, 191, 36, 0.75)");
            g.addColorStop(1, "rgba(251, 191, 36, 0)");
            ctx.fillStyle = g;
            ctx.beginPath();
            ctx.arc(sx, y2 - 64 * treeScale, 26 * treeScale, 0, Math.PI * 2);
            ctx.fill();
          }
        });
      }
    }

    // Headlight beam wash onto the road ahead
    const beam = ctx.createRadialGradient(w * 0.5, h * 0.96, 20, vanishX, horizonY + roadH * 0.42, w * 0.45);
    if (lights === "fog") {
      beam.addColorStop(0, "rgba(255, 198, 68, 0.34)");
      beam.addColorStop(0.55, "rgba(255, 185, 50, 0.14)");
      beam.addColorStop(1, "rgba(255, 185, 50, 0)");
    } else {
      beam.addColorStop(0, "rgba(220, 242, 255, 0.28)");
      beam.addColorStop(0.55, "rgba(200, 232, 255, 0.1)");
      beam.addColorStop(1, "rgba(200, 232, 255, 0)");
    }
    ctx.fillStyle = beam;
    ctx.fillRect(0, horizonY, w, roadH);

    // Draw road obstacles
    obstacles.forEach((ob) => {
      const p = 1 - ob.z; // 0 at horizon -> 1 at bumper
      if (p < 0.04 || p > 1.05) return;
      const y = horizonY + Math.pow(p, 1.55) * roadH;
      const curveShift = Math.pow(1 - p, 2) * roadCurve * w * 0.22;
      const cx = w * 0.5 + curveShift - carX * p * (w * 0.34);
      const rw = w * (0.04 + p * 0.56);
      const ox = cx + ob.x * rw * 0.75;
      const size = 10 + p * 42;

      if (ob.kind === "pothole") {
        ctx.fillStyle = "rgba(5, 8, 10, 0.88)";
        ctx.strokeStyle = "rgba(245, 185, 66, 0.55)";
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.ellipse(ox, y, size * 0.8, size * 0.32, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      } else if (ob.kind === "branch") {
        ctx.strokeStyle = "#5a3d28";
        ctx.lineWidth = Math.max(2, p * 8);
        ctx.beginPath();
        ctx.moveTo(ox - size * 0.9, y + 3);
        ctx.lineTo(ox + size * 0.9, y - 4);
        ctx.stroke();
      } else {
        ctx.fillStyle = "#f97316";
        ctx.beginPath();
        ctx.moveTo(ox, y - size * 0.65);
        ctx.lineTo(ox - size * 0.35, y + 2);
        ctx.lineTo(ox + size * 0.35, y + 2);
        ctx.closePath();
        ctx.fill();
      }
    });

    // Subtle mist layer over horizon
    const mist = ctx.createLinearGradient(0, horizonY - 26, 0, horizonY + 34);
    mist.addColorStop(0, "rgba(255,255,255,0)");
    mist.addColorStop(0.5, theme === "borneo" ? "rgba(165, 232, 208, 0.16)" : "rgba(245, 200, 140, 0.13)");
    mist.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = mist;
    ctx.fillRect(0, horizonY - 26, w, 60);
  }

  function drawAtmosphereAndWipers() {
    // Borneo fireflies
    if (theme === "borneo") {
      fireflies.forEach((f) => {
        const a = 0.25 + 0.65 * (0.5 + 0.5 * Math.sin(t * 2.7 + f.phase));
        ctx.fillStyle = `rgba(116, 245, 198, ${a.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(f.x * w, f.y * h + Math.sin(t * 1.5 + f.phase) * 5, f.size, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Rain on windshield
    const rainSpd = 0.7 + speed / 60;
    ctx.strokeStyle = theme === "borneo" ? "rgba(185, 238, 224, 0.24)" : "rgba(245, 215, 175, 0.22)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    rain.forEach((r) => {
      r.y += 0.02 * r.spd * rainSpd;
      r.x -= 0.003 * rainSpd;
      if (r.y > 1) { r.y = -0.05; r.x = Math.random(); }
      if (r.x < 0) r.x = 1;
      ctx.moveTo(r.x * w, r.y * h);
      ctx.lineTo(r.x * w - 3, r.y * h + r.len);
    });
    ctx.stroke();

    // Sweeping windshield wipers
    if (wipersOn) {
      const sweep = Math.sin(t * 3.1) * 0.58 - 0.15;
      ctx.strokeStyle = "rgba(12, 16, 16, 0.85)";
      ctx.lineWidth = 4;
      ctx.lineCap = "round";
      [w * 0.3, w * 0.72].forEach((px) => {
        const len = Math.min(w * 0.24, h * 0.62);
        ctx.beginPath();
        ctx.moveTo(px, h + 4);
        ctx.lineTo(px + Math.sin(sweep) * len, h - Math.cos(sweep) * len);
        ctx.stroke();
      });
    }

    // Hazard flash tint on windshield corners
    if (hazardOn && Math.floor(t * 2.5) % 2 === 0) {
      ctx.fillStyle = "rgba(245, 158, 11, 0.12)";
      ctx.fillRect(0, 0, w, 10);
    }

    // Overhead Rearview Mirror (shows passengers in back cabin!)
    const mw = mirrorFocus ? Math.min(240, w * 0.42) : Math.min(156, w * 0.26);
    const mh = mirrorFocus ? 70 : 44;
    const mx = (w - mw) * 0.5;
    const my = 12;

    ctx.fillStyle = "#080d0d";
    ctx.strokeStyle = mirrorFocus ? "#e5a94c" : "rgba(180, 210, 200, 0.35)";
    ctx.lineWidth = mirrorFocus ? 2.5 : 1.5;
    ctx.beginPath();
    ctx.roundRect(mx, my, mw, mh, 10);
    ctx.fill();
    ctx.stroke();

    // Mirror interior tint (lit if cabinLight is ON)
    ctx.fillStyle = cabinLight ? "rgba(255, 212, 130, 0.22)" : "rgba(12, 24, 22, 0.85)";
    ctx.beginPath();
    ctx.roundRect(mx + 3, my + 3, mw - 6, mh - 6, 7);
    ctx.fill();

    // Passenger silhouettes in rearview mirror
    for (let i = 0; i < Math.min(4, passengerCount); i++) {
      const px = mx + 22 + i * ((mw - 44) / Math.max(1, passengerCount - 1 || 1));
      const py = my + mh - 10;
      ctx.fillStyle = cabinLight ? "rgba(235, 245, 240, 0.72)" : "rgba(120, 155, 145, 0.35)";
      ctx.beginPath();
      ctx.arc(px, py - 12, mirrorFocus ? 8 : 5.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.beginPath();
      ctx.ellipse(px, py, mirrorFocus ? 13 : 9, mirrorFocus ? 9 : 6, 0, Math.PI, 0);
      ctx.fill();
    }

    // Hanging Rattan Charm / Tasbih swaying from rearview mirror with steering inertia!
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
    // Prayer beads / rattan pendant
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

    // Car A-pillars framing the windshield
    ctx.fillStyle = "#050909";
    ctx.beginPath();
    ctx.moveTo(0, 0); ctx.lineTo(24, 0); ctx.lineTo(10, h); ctx.lineTo(0, h); ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(w, 0); ctx.lineTo(w - 24, 0); ctx.lineTo(w - 10, h); ctx.lineTo(w, h); ctx.closePath();
    ctx.fill();
  }

  function stepPhysics(dt) {
    // Gentle winding road curve
    roadCurve = Math.sin(distancePx * 0.00055) * 0.85 + Math.sin(distancePx * 0.0013) * 0.35;

    if (speed > 1) {
      distancePx += speed * dt * 6.5;
      // Curve pushes car slightly outward; steering counters it
      carX += (steer * 1.45 - roadCurve * (speed / 120) * 0.42) * dt;
      carX = Math.max(-1.05, Math.min(1.05, carX));

      // Move obstacles closer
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
    const horizonY = h * 0.44;
    drawSkyAndHorizon(horizonY);
    drawPerspectiveRoad(horizonY);
    drawAtmosphereAndWipers();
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
