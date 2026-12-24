window.SceneRenderer = (function () {
  const canvas = document.getElementById("sceneCanvas");
  const ctx = canvas.getContext("2d");

  let theme = "borneo";
  let pace = "steady";
  let lights = "low";
  let t = 0;
  let w = 800;
  let h = 225;

  const rain = Array.from({ length: 65 }, () => ({
    x: Math.random(),
    y: Math.random(),
    len: 8 + Math.random() * 14,
    speed: 0.45 + Math.random() * 0.5
  }));

  const fireflies = Array.from({ length: 24 }, () => ({
    x: Math.random(),
    y: 0.25 + Math.random() * 0.52,
    phase: Math.random() * Math.PI * 2,
    size: 1.5 + Math.random() * 2.2
  }));

  const trees = Array.from({ length: 18 }, (_, i) => ({
    x: i / 18,
    h: 34 + (i % 5) * 14,
    w: 18 + (i % 3) * 9
  }));

  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    w = Math.max(320, rect.width);
    h = Math.max(160, rect.height);
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function speedFactor() {
    return pace === "fast" ? 1.85 : pace === "slow" ? 0.55 : 1.05;
  }

  function drawSky() {
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    if (theme === "borneo") {
      grad.addColorStop(0, "#051412");
      grad.addColorStop(0.55, "#0c2823");
      grad.addColorStop(1, "#071513");
    } else {
      grad.addColorStop(0, "#0a0811");
      grad.addColorStop(0.55, "#1d1424");
      grad.addColorStop(1, "#0e0b12");
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Moon + atmospheric halo
    const mx = w * 0.78;
    const my = h * 0.24;
    const halo = ctx.createRadialGradient(mx, my, 4, mx, my, 76);
    if (theme === "borneo") {
      halo.addColorStop(0, "rgba(218, 248, 232, 0.35)");
      halo.addColorStop(1, "rgba(75, 227, 181, 0)");
    } else {
      halo.addColorStop(0, "rgba(251, 191, 36, 0.28)");
      halo.addColorStop(1, "rgba(245, 158, 11, 0)");
    }
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(mx, my, 76, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = theme === "borneo" ? "#e8f8ef" : "#fde68a";
    ctx.beginPath();
    ctx.arc(mx, my, 13, 0, Math.PI * 2);
    ctx.fill();
  }

  function drawMountains() {
    const baseY = h * 0.62;
    const shift = (t * 6 * speedFactor()) % w;

    // Distant iconic silhouette: Mount Kinabalu peaks vs Genting/Karak ridges
    ctx.fillStyle = theme === "borneo" ? "#0b201c" : "#15101c";
    ctx.beginPath();
    ctx.moveTo(0, baseY);
    if (theme === "borneo") {
      const pts = [
        [0, 0.62], [0.14, 0.48], [0.28, 0.54], [0.42, 0.26],
        [0.47, 0.19], [0.51, 0.24], [0.55, 0.18], [0.61, 0.28],
        [0.74, 0.47], [0.88, 0.42], [1.0, 0.56]
      ];
      pts.forEach(([px, py]) => ctx.lineTo(px * w, py * h));
    } else {
      const pts = [
        [0, 0.58], [0.18, 0.44], [0.35, 0.5], [0.52, 0.38],
        [0.7, 0.46], [0.86, 0.39], [1.0, 0.52]
      ];
      pts.forEach(([px, py]) => ctx.lineTo(px * w, py * h));
    }
    ctx.lineTo(w, baseY);
    ctx.closePath();
    ctx.fill();

    // Rolling mist band
    const mist = ctx.createLinearGradient(0, baseY - 38, 0, baseY + 18);
    mist.addColorStop(0, "rgba(255,255,255,0)");
    mist.addColorStop(0.55, theme === "borneo" ? "rgba(155, 224, 200, 0.13)" : "rgba(245, 198, 130, 0.1)");
    mist.addColorStop(1, "rgba(255,255,255,0)");
    ctx.fillStyle = mist;
    ctx.fillRect(0, baseY - 38, w, 56);

    // Mid-ground parallax forest / highway poles
    const spd = speedFactor();
    if (theme === "borneo") {
      ctx.fillStyle = "#071714";
      trees.forEach((tr) => {
        const px = ((tr.x * w - t * 38 * spd) % (w + 60) + (w + 60)) % (w + 60) - 30;
        ctx.beginPath();
        ctx.moveTo(px, baseY);
        ctx.lineTo(px + tr.w * 0.5, baseY - tr.h);
        ctx.lineTo(px + tr.w, baseY);
        ctx.closePath();
        ctx.fill();
      });
    } else {
      // Vintage Karak sodium-vapor highway poles
      const spacing = 170;
      const offset = (t * 70 * spd) % spacing;
      for (let x = w + spacing - offset; x > -40; x -= spacing) {
        ctx.strokeStyle = "rgba(120, 108, 132, 0.45)";
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.moveTo(x, baseY);
        ctx.lineTo(x, baseY - 56);
        ctx.lineTo(x + 12, baseY - 56);
        ctx.stroke();

        const lamp = ctx.createRadialGradient(x + 12, baseY - 54, 1, x + 12, baseY - 54, 34);
        lamp.addColorStop(0, "rgba(251, 191, 36, 0.72)");
        lamp.addColorStop(1, "rgba(245, 158, 11, 0)");
        ctx.fillStyle = lamp;
        ctx.beginPath();
        ctx.arc(x + 12, baseY - 54, 34, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    void shift;
  }

  function drawRoadAndVehicle() {
    const roadY = h * 0.62;
    ctx.fillStyle = theme === "borneo" ? "#0b1312" : "#121015";
    ctx.fillRect(0, roadY, w, h - roadY);

    // Road edge highlight
    ctx.fillStyle = theme === "borneo" ? "rgba(75, 227, 181, 0.25)" : "rgba(245, 158, 11, 0.35)";
    ctx.fillRect(0, roadY, w, 2);

    // Scrolling dashed road markers
    const spd = speedFactor();
    const dashStep = 64;
    const dashOff = (t * 145 * spd) % dashStep;
    ctx.fillStyle = theme === "borneo" ? "rgba(229, 169, 76, 0.55)" : "rgba(245, 158, 11, 0.75)";
    for (let x = -dashOff; x < w + dashStep; x += dashStep) {
      ctx.fillRect(x, roadY + 26, 28, 3);
    }

    // Vehicle (Borneo 4x4 Expedition Rig vs 1977 Karak Express Van)
    const vx = w * 0.22;
    const bob = Math.sin(t * 10 * spd) * 1.1;
    const vy = roadY + 4 + bob;

    // Headlight beam cone
    const beamLen = lights === "fog" ? 240 : 185;
    const beamGrad = ctx.createLinearGradient(vx + 72, vy + 10, vx + 72 + beamLen, vy + 18);
    if (lights === "fog") {
      beamGrad.addColorStop(0, "rgba(255, 196, 61, 0.52)");
      beamGrad.addColorStop(1, "rgba(255, 196, 61, 0)");
    } else {
      beamGrad.addColorStop(0, "rgba(230, 245, 255, 0.42)");
      beamGrad.addColorStop(1, "rgba(230, 245, 255, 0)");
    }
    ctx.fillStyle = beamGrad;
    ctx.beginPath();
    ctx.moveTo(vx + 70, vy + 8);
    ctx.lineTo(vx + 70 + beamLen, vy - 24);
    ctx.lineTo(vx + 70 + beamLen, vy + 36);
    ctx.lineTo(vx + 70, vy + 18);
    ctx.closePath();
    ctx.fill();

    // Taillight glow
    const tail = ctx.createRadialGradient(vx - 2, vy + 12, 1, vx - 2, vy + 12, 16);
    tail.addColorStop(0, "rgba(239, 68, 68, 0.85)");
    tail.addColorStop(1, "rgba(239, 68, 68, 0)");
    ctx.fillStyle = tail;
    ctx.beginPath();
    ctx.arc(vx - 2, vy + 12, 16, 0, Math.PI * 2);
    ctx.fill();

    // Chassis silhouette
    ctx.fillStyle = theme === "borneo" ? "#1d3d35" : "#2d2438";
    ctx.strokeStyle = theme === "borneo" ? "#4be3b5" : "#f59e0b";
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    if (theme === "borneo") {
      // Rugged 4x4 Expedition SUV with roof rack
      ctx.roundRect(vx, vy - 8, 72, 26, 5);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "#0e221e";
      ctx.fillRect(vx + 10, vy - 13, 38, 4); // roof rack
      // Windows
      ctx.fillStyle = "rgba(229, 169, 76, 0.35)";
      ctx.fillRect(vx + 44, vy - 4, 18, 9);
      ctx.fillRect(vx + 22, vy - 4, 18, 9);
    } else {
      // Classic 1977 Mini-Bus / Express Van
      ctx.roundRect(vx, vy - 11, 76, 29, 4);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = "rgba(245, 158, 11, 0.38)";
      ctx.fillRect(vx + 48, vy - 6, 20, 10);
      ctx.fillRect(vx + 26, vy - 6, 18, 10);
      ctx.fillRect(vx + 8, vy - 6, 14, 10);
    }

    // Wheels
    ctx.fillStyle = "#070909";
    ctx.strokeStyle = "#8ca39c";
    ctx.lineWidth = 1.5;
    [vx + 16, vx + 56].forEach((wx) => {
      ctx.beginPath();
      ctx.arc(wx, vy + 19, 7.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    });
  }

  function drawAtmosphere() {
    const spd = speedFactor();
    // Borneo bioluminescent fireflies
    if (theme === "borneo") {
      fireflies.forEach((f) => {
        const alpha = 0.25 + 0.65 * (0.5 + 0.5 * Math.sin(t * 2.6 + f.phase));
        const fx = ((f.x * w - t * 18 * spd) % w + w) % w;
        const fy = f.y * h + Math.sin(t * 1.4 + f.phase) * 6;
        ctx.fillStyle = `rgba(116, 245, 198, ${alpha.toFixed(2)})`;
        ctx.beginPath();
        ctx.arc(fx, fy, f.size, 0, Math.PI * 2);
        ctx.fill();
      });
    }

    // Rain streaks
    ctx.strokeStyle = theme === "borneo" ? "rgba(180, 235, 220, 0.22)" : "rgba(245, 210, 160, 0.2)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    rain.forEach((r) => {
      r.y += 0.018 * r.speed * spd;
      r.x -= 0.004 * spd;
      if (r.y > 1) { r.y = -0.05; r.x = Math.random(); }
      if (r.x < 0) r.x = 1;
      const rx = r.x * w;
      const ry = r.y * h;
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx - 3, ry + r.len);
    });
    ctx.stroke();
  }

  function frame() {
    t += 0.016;
    drawSky();
    drawMountains();
    drawRoadAndVehicle();
    drawAtmosphere();
    requestAnimationFrame(frame);
  }

  window.addEventListener("resize", resize);
  resize();
  requestAnimationFrame(frame);

  return {
    setTheme(next) { theme = next; },
    setPace(next) { pace = next; },
    setLights(next) { lights = next; }
  };
})();
