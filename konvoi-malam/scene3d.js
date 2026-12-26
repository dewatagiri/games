// Konvoi Malam 3D world (three.js). Draws the road view and the boarding scene.
// canvas.js owns the driving state and the windscreen overlay; it calls Scene3D.render() each frame.
// Units are metres. The van faces -z, the kerb (Malaysian passenger side) is -x.
import * as THREE from "./vendor/three.module.min.js";

const LAT = 5;          // metres per unit of carX / obstacle.x
const CHUNK = 60;       // scenery repeats in CHUNK-long pieces
const CHUNKS = 4;
const RAIL_X = 6.9;

let seed = 20261227;
function rnd() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
const rr = (a, b) => a + rnd() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const smooth = (a, b, v) => { const k = clamp((v - a) / (b - a), 0, 1); return k * k * (3 - 2 * k); };

/* ---------- Shared material helper: bends the whole world along the road curve ---------- */
const uBend = { value: new THREE.Vector2(0, 0) };
const PROJECT = THREE.ShaderChunk.project_vertex.replace(
  "gl_Position = projectionMatrix * mvPosition;",
  "float bz = -mvPosition.z; mvPosition.xy += uBend * bz * bz; gl_Position = projectionMatrix * mvPosition;"
);
const NORMAL_NOFLIP = THREE.ShaderChunk.normal_fragment_begin.replace("gl_FrontFacing ? 1.0 : - 1.0", "1.0");

function bend(mat, noFlip) {
  mat.onBeforeCompile = (s) => {
    s.uniforms.uBend = uBend;
    s.vertexShader = "uniform vec2 uBend;\n" + s.vertexShader.replace("#include <project_vertex>", PROJECT);
    if (noFlip) s.fragmentShader = s.fragmentShader.replace("#include <normal_fragment_begin>", NORMAL_NOFLIP);
  };
  mat.customProgramCacheKey = () => (noFlip ? "bendN" : "bend");
  return mat;
}
const std = (o) => bend(new THREE.MeshStandardMaterial(o));
const lam = (o, nf) => bend(new THREE.MeshLambertMaterial(o), nf);
const basic = (o) => bend(new THREE.MeshBasicMaterial(o));

/* ---------- Procedural textures ---------- */
function canvasTex(w, h, draw, srgb = true) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const tx = new THREE.CanvasTexture(c);
  if (srgb) tx.colorSpace = THREE.SRGBColorSpace;
  tx.wrapS = tx.wrapT = THREE.RepeatWrapping;
  return tx;
}

function speckle(g, w, h, n, tones, rMax) {
  for (let i = 0; i < n; i++) {
    g.fillStyle = tones[(rnd() * tones.length) | 0];
    const r = rr(0.5, rMax);
    g.fillRect(rnd() * w, rnd() * h, r, r);
  }
}

const ROAD_W = 13.2, ROAD_TILE = 36;
function drawRoad(g, w, h) {
  const px = w / ROAD_W, py = h / ROAD_TILE;
  const X = (m) => (m + ROAD_W / 2) * px;
  g.fillStyle = "#3b3d40"; g.fillRect(0, 0, w, h);
  // Gravel edges beyond the paved shoulder
  g.fillStyle = "#4a443a"; g.fillRect(0, 0, X(-5.9), h); g.fillRect(X(5.9), 0, w, h);
  speckle(g, w, h, 52000, ["rgba(20,21,23,.55)", "rgba(110,112,114,.4)", "rgba(64,66,69,.6)", "rgba(150,148,140,.25)"], 2.4);
  // Worn, darker wheel tracks
  [-2.6, -1.0, 1.0, 2.6].forEach((m) => {
    const gr = g.createLinearGradient(X(m - 0.45), 0, X(m + 0.45), 0);
    gr.addColorStop(0, "rgba(14,15,17,0)"); gr.addColorStop(0.5, "rgba(14,15,17,.42)"); gr.addColorStop(1, "rgba(14,15,17,0)");
    g.fillStyle = gr; g.fillRect(X(m - 0.45), 0, 0.9 * px, h);
  });
  // Repair patches
  for (let i = 0; i < 7; i++) {
    g.fillStyle = `rgba(24,25,28,${rr(0.3, 0.6)})`;
    g.fillRect(X(rr(-3.3, 2)), rnd() * h * 0.9, rr(0.7, 1.7) * px, rr(1, 3.4) * py);
  }
  // Cracks
  g.lineCap = "round";
  for (let i = 0; i < 26; i++) {
    let x = X(rr(-3.6, 3.6)), y = rnd() * h;
    g.strokeStyle = "rgba(10,10,12,.7)"; g.lineWidth = rr(0.6, 1.6);
    g.beginPath(); g.moveTo(x, y);
    for (let k = 0; k < 9; k++) { x += rr(-7, 7); y += rr(3, 20); g.lineTo(x, y); }
    g.stroke();
  }
  // Painted lines: edges, then 3 m dashes every 9 m
  g.fillStyle = "rgba(214,214,204,.9)";
  g.fillRect(X(-3.72), 0, 0.14 * px, h); g.fillRect(X(3.58), 0, 0.14 * px, h);
  for (let k = 0; k < 4; k++) g.fillRect(X(-0.07), (k * 9 + 3) * py, 0.14 * px, 3 * py);
  // Wear on the paint
  speckle(g, w, h, 9000, ["rgba(46,48,51,.75)"], 2.6);
}
function drawWet(g, w, h) {
  // Roughness map (green channel): dark means wet and shiny
  g.fillStyle = "#b4b4b4"; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 44; i++) {
    const x = rnd() * w, y = rnd() * h, r = rr(8, 46);
    [-h, 0, h].forEach((o) => {
      const gr = g.createRadialGradient(x, y + o, 1, x, y + o, r);
      gr.addColorStop(0, "rgba(40,40,40,.85)"); gr.addColorStop(0.6, "rgba(60,60,60,.55)"); gr.addColorStop(1, "rgba(60,60,60,0)");
      g.fillStyle = gr; g.fillRect(x - r, y + o - r, r * 2, r * 2);
    });
  }
  speckle(g, w, h, 16000, ["rgba(210,210,210,.4)", "rgba(70,70,70,.35)"], 2.2);
}
function drawGrass(g, w, h) {
  g.fillStyle = "#26331d"; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 9000; i++) {
    const x = rnd() * w, y = rnd() * h;
    g.strokeStyle = `hsl(${rr(72, 118)},${rr(22, 44)}%,${rr(9, 27)}%)`;
    g.lineWidth = rr(0.6, 1.8);
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + rr(-4, 4), y - rr(3, 12)); g.stroke();
  }
}
function drawLeaves(g, w, h) {
  g.clearRect(0, 0, w, h);
  for (let i = 0; i < 230; i++) {
    const a = rnd() * 6.283, d = Math.sqrt(rnd()) * w * 0.41;
    g.save();
    g.translate(w / 2 + Math.cos(a) * d, h / 2 + Math.sin(a) * d);
    g.rotate(rnd() * 6.283);
    g.fillStyle = `hsl(${rr(82, 128)},${rr(28, 48)}%,${rr(17, 40)}%)`;
    const l = rr(9, 19);
    g.beginPath(); g.moveTo(-l, 0);
    g.quadraticCurveTo(0, -l * 0.55, l, 0); g.quadraticCurveTo(0, l * 0.55, -l, 0);
    g.fill();
    g.restore();
  }
}
function drawFrond(g, w, h) {
  g.clearRect(0, 0, w, h);
  g.strokeStyle = "#5c6b36"; g.lineWidth = 5;
  g.beginPath(); g.moveTo(0, h / 2); g.lineTo(w, h / 2); g.stroke();
  for (let x = 6; x < w; x += 5) {
    const len = h * 0.47 * Math.sin(Math.PI * clamp(0.12 + 0.86 * (x / w), 0, 1)) + 5;
    g.strokeStyle = `hsl(${rr(78, 112)},${rr(30, 46)}%,${rr(20, 36)}%)`; g.lineWidth = 3.2;
    g.beginPath();
    g.moveTo(x, h / 2); g.lineTo(x + 15, h / 2 - len);
    g.moveTo(x, h / 2); g.lineTo(x + 15, h / 2 + len);
    g.stroke();
  }
}
function drawBark(g, w, h) {
  g.fillStyle = "#574b3d"; g.fillRect(0, 0, w, h);
  for (let i = 0; i < 700; i++) {
    g.strokeStyle = `rgba(${rnd() < 0.5 ? "26,22,18" : "128,116,98"},${rr(0.15, 0.5)})`;
    g.lineWidth = rr(0.6, 2.4);
    const x = rnd() * w, y = rnd() * h;
    g.beginPath(); g.moveTo(x, y); g.lineTo(x + rr(-3, 3), y + rr(8, 34)); g.stroke();
  }
}
function drawGlow(g, w) {
  const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
  gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(0.12, "rgba(255,255,255,.6)");
  gr.addColorStop(0.4, "rgba(255,255,255,.14)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, w, w);
}
function drawSky(borneo) {
  return (g, w, h) => {
    const hz = h * 0.5;
    const sky = g.createLinearGradient(0, 0, 0, hz);
    (borneo ? ["#02070c", "#07151b", "#142b2c", "#24403c"] : ["#06050c", "#110e1b", "#241c29", "#3b2c2b"])
      .forEach((c, i) => sky.addColorStop(i / 3, c));
    g.fillStyle = sky; g.fillRect(0, 0, w, h);
    for (let i = 0; i < 420; i++) {
      g.fillStyle = `rgba(222,234,242,${rr(0.1, 0.6)})`;
      const s = rr(0.5, 1.6); g.fillRect(rnd() * w, rnd() * hz * 0.75, s, s);
    }
    // Ridges are sums of whole sine periods so the panorama wraps cleanly
    const ridge = (base, amp, col, k) => {
      g.fillStyle = col; g.beginPath(); g.moveTo(0, h);
      for (let x = 0; x <= w; x += 4) {
        const a = (x / w) * 6.28318;
        const n = Math.sin(a * 3 + k) * 0.5 + Math.sin(a * 7 + k * 2.1) * 0.28 + Math.sin(a * 17 + k * 3.7) * 0.13 + Math.sin(a * 41 + k) * 0.05;
        g.lineTo(x, hz - base - n * amp);
      }
      g.lineTo(w, h); g.fill();
    };
    ridge(52, 34, borneo ? "#14292b" : "#241c27", 1.3);
    ridge(28, 24, borneo ? "#0d1d1d" : "#18121b", 4.1);
    ridge(12, 13, borneo ? "#081312" : "#0e0a10", 2.6);
  };
}

const TEX = {};
function makeTextures(aniso) {
  TEX.road = canvasTex(768, 2048, drawRoad);
  TEX.wet = canvasTex(384, 1024, drawWet, false);
  TEX.grass = canvasTex(512, 512, drawGrass);
  TEX.leaf = canvasTex(256, 256, drawLeaves);
  TEX.frond = canvasTex(256, 96, drawFrond);
  TEX.bark = canvasTex(128, 256, drawBark);
  TEX.glow = canvasTex(128, 128, drawGlow);
  TEX.road.repeat.y = TEX.wet.repeat.y = 252 / ROAD_TILE;
  [TEX.road, TEX.wet, TEX.grass].forEach((x) => { x.anisotropy = aniso; });
}

/* ---------- Geometry helpers ---------- */
function merge(list) {
  // Joins geometries that carry position / normal / uv
  const parts = list.map((g) => (g.index ? g.toNonIndexed() : g));
  const out = new THREE.BufferGeometry();
  ["position", "normal", "uv"].forEach((n) => {
    const size = n === "uv" ? 2 : 3;
    const arr = new Float32Array(parts.reduce((s, g) => s + g.attributes[n].count * size, 0));
    let o = 0;
    parts.forEach((g) => { arr.set(g.attributes[n].array, o); o += g.attributes[n].count * size; });
    out.setAttribute(n, new THREE.BufferAttribute(arr, size));
  });
  return out;
}
const box = (w, h, d, x = 0, y = 0, z = 0) => new THREE.BoxGeometry(w, h, d).translate(x, y, z);
function mesh(geo, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  return m;
}
function glow(color, size, opacity = 1) {
  return mesh(new THREE.PlaneGeometry(size, size), basic({
    map: TEX.glow, color, transparent: true, opacity, depthWrite: false, blending: THREE.AdditiveBlending, fog: false
  }));
}

/* ---------- Trees ---------- */
function leafCards(centres, perClump, cardMin, cardMax) {
  const geos = [];
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler();
  centres.forEach(([cx, cy, cz, r]) => {
    for (let i = 0; i < perClump; i++) {
      const u = rnd() * 2 - 1, a = rnd() * 6.283, s = Math.sqrt(1 - u * u), d = r * (0.55 + 0.45 * rnd());
      const n = new THREE.Vector3(s * Math.cos(a), u * 0.8, s * Math.sin(a));
      const size = rr(cardMin, cardMax);
      const g = new THREE.PlaneGeometry(size, size);
      q.setFromEuler(e.set(rr(-0.9, 0.9), rnd() * 6.283, rnd() * 6.283));
      g.applyMatrix4(m.compose(new THREE.Vector3(cx + n.x * d, cy + n.y * d, cz + n.z * d), q, new THREE.Vector3(1, 1, 1)));
      // Normals point out of the crown, so it is lit like a volume and not like flat cards
      n.y += 0.35; n.normalize();
      for (let k = 0; k < 4; k++) g.attributes.normal.setXYZ(k, n.x, n.y, n.z);
      geos.push(g);
    }
  });
  return merge(geos);
}
function limb(a, b, r1, r2) {
  const d = new THREE.Vector3().subVectors(b, a);
  const g = new THREE.CylinderGeometry(r2, r1, d.length(), 7, 1, true);
  g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.clone().normalize()));
  return g.translate((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2);
}
function broadleaf(h, spread, clumps, cards) {
  const wood = [], cs = [];
  const top = new THREE.Vector3(rr(-0.4, 0.4), h * 0.62, rr(-0.4, 0.4));
  wood.push(limb(new THREE.Vector3(0, -0.5, 0), top, h * 0.034, h * 0.018));
  for (let i = 0; i < clumps; i++) {
    const a = (i / clumps) * 6.283 + rr(-0.4, 0.4), d = i === 0 ? 0 : spread * rr(0.5, 1);
    const c = new THREE.Vector3(Math.cos(a) * d, h * rr(0.62, 0.92) + (i === 0 ? h * 0.08 : 0), Math.sin(a) * d);
    wood.push(limb(new THREE.Vector3(top.x, h * rr(0.38, 0.6), top.z), c, h * 0.012, h * 0.005));
    cs.push([c.x, c.y, c.z, spread * rr(0.45, 0.66)]);
  }
  return { wood: merge(wood), leaf: leafCards(cs, cards, spread * 0.45, spread * 0.8) };
}
function palm(h) {
  const wood = [], leaves = [];
  let p = new THREE.Vector3(0, -0.4, 0);
  const lean = rr(0.4, 1);
  for (let i = 1; i <= 5; i++) {
    const n = new THREE.Vector3(lean * (i / 5) ** 2, h * (i / 5), 0);
    wood.push(limb(p, n, 0.2 - i * 0.013, 0.187 - i * 0.013));
    p = n;
  }
  for (let i = 0; i < 17; i++) {
    const L = rr(2.5, 3.3), g = new THREE.PlaneGeometry(L, 0.95, 5, 2);
    g.translate(L / 2, 0, 0).rotateX(-Math.PI / 2);
    const rise = rr(0.1, 0.95), pos = g.attributes.position;
    for (let k = 0; k < pos.count; k++) {
      const t = pos.getX(k) / L;
      pos.setY(k, L * (rise * t - (0.75 + rise * 0.5) * t * t) - Math.abs(pos.getZ(k)) * 0.42);
    }
    g.rotateY((i / 17) * 6.283 + rr(-0.15, 0.15));
    g.computeVertexNormals();
    g.translate(p.x, p.y, p.z);
    leaves.push(g);
  }
  return { wood: merge(wood), leaf: merge(leaves) };
}

/* ---------- People: jointed, 1.2 to 1.76 m tall ---------- */
const SKIN = ["#a9744f", "#c08a62", "#8a5a3c", "#d3a27c"];
const G = {};
function personGeo() {
  const cap = (r, l) => new THREE.CapsuleGeometry(r, l, 5, 12);
  const lathe = (pts, sz) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 20).scale(1, 1, sz);
  G.thigh = cap(0.086, 0.31).translate(0, -0.21, 0);
  G.shin = cap(0.066, 0.32).translate(0, -0.21, 0);
  G.shoe = new THREE.BoxGeometry(0.095, 0.075, 0.25, 2, 2, 2).translate(0, -0.435, 0.055);
  G.upper = cap(0.057, 0.2).translate(0, -0.13, 0);
  G.fore = cap(0.046, 0.19).translate(0, -0.12, 0);
  G.hand = new THREE.SphereGeometry(0.044, 10, 8).scale(0.8, 1.25, 0.6).translate(0, -0.29, 0);
  G.torso = lathe([[0.001, -0.06], [0.15, -0.05], [0.158, 0.05], [0.15, 0.2], [0.178, 0.38], [0.182, 0.47], [0.13, 0.54], [0.055, 0.575], [0.001, 0.58]], 0.66);
  G.tunic = lathe([[0.001, -0.42], [0.225, -0.42], [0.2, -0.2], [0.168, 0.05], [0.155, 0.2], [0.172, 0.38], [0.172, 0.47], [0.12, 0.54], [0.05, 0.575], [0.001, 0.58]], 0.72);
  G.skirt = lathe([[0.25, -0.87], [0.225, -0.6], [0.19, -0.3], [0.165, 0]], 0.95);
  G.neck = new THREE.CylinderGeometry(0.048, 0.056, 0.12, 10).translate(0, 0.6, 0);
  G.head = new THREE.SphereGeometry(0.1, 20, 16).scale(0.9, 1.22, 1.02);
  G.nose = new THREE.SphereGeometry(0.016, 8, 6).scale(0.9, 1.2, 1).translate(0, -0.012, 0.102);
  G.eye = new THREE.SphereGeometry(0.0105, 8, 6);
  G.mouth = new THREE.BoxGeometry(0.036, 0.007, 0.01).translate(0, -0.055, 0.09);
  G.hair = new THREE.SphereGeometry(0.108, 20, 12, 0, 6.2832, 0, 1.55).scale(0.93, 1.2, 1.05).rotateX(-0.42);
  G.bun = new THREE.SphereGeometry(0.05, 10, 8).translate(0, 0.02, -0.125);
  G.songkok = new THREE.CylinderGeometry(0.098, 0.103, 0.09, 20).scale(0.94, 1, 1.1).translate(0, 0.105, -0.005);
  // Headscarf: a wrap with an opening for the face, plus the drape over the shoulders
  G.scarf = merge([
    new THREE.SphereGeometry(0.125, 20, 14, Math.PI / 2 + 0.78, 6.2832 - 1.56, 0.4, 2.3).scale(0.94, 1.18, 1.02),
    new THREE.SphereGeometry(0.125, 20, 8, 0, 6.2832, 0, 0.95).scale(0.94, 1.18, 1.02),
    new THREE.LatheGeometry([[0.2, -0.33], [0.185, -0.25], [0.12, -0.15], [0.098, -0.1]].map((p) => new THREE.Vector2(...p)), 20).scale(1, 1, 0.82)
  ]);
  G.pack = new THREE.CapsuleGeometry(0.13, 0.2, 5, 12).scale(1, 1, 0.62).translate(0, 0.3, -0.18);
  G.bag = merge([box(0.3, 0.22, 0.14, 0, -0.45, 0), box(0.16, 0.02, 0.02, 0, -0.32, 0)]);
}

function lookFor(name) {
  let n = 0;
  for (const ch of name) n = (n * 31 + ch.charCodeAt(0)) >>> 0;
  const pickN = (a, s = 0) => a[(n >>> s) % a.length];
  const elder = /Pak Cik|Mak Cik|Uncle/i.test(name);
  const female = /Dayang|Clarissa|Beatrice|Mak Cik|Siti|Nurul|Kakak|Priya|Wanita|Woman|Puteri|Gadis|Nenek/i.test(name);
  return {
    female, elder,
    scarf: female && !/Clarissa|Beatrice|Priya/i.test(name),
    songkok: /Pak Cik/i.test(name),
    height: /Adik/i.test(name) ? 1.38 : female ? 1.52 + (n % 7) * 0.012 : 1.64 + (n % 9) * 0.013,
    skin: pickN(SKIN, 3),
    top: female ? pickN(["#9d3f57", "#2f6f73", "#7a4d8f", "#b5713a"], 5) : pickN(["#35577d", "#8b3a32", "#4d6b43", "#a08a5a", "#5a5f68"], 5),
    leg: female ? pickN(["#5f2a3b", "#1f4a4f", "#4c325a"], 5) : pickN(["#23272f", "#3b3a36", "#2c3a50"], 7),
    cloth: pickN(["#d8c7a5", "#c98b9a", "#8fb0b5", "#e3e0d6"], 9),
    pack: n % 3 === 0
  };
}

function makePerson(name, ghost) {
  const k = lookFor(name);
  const mats = [];
  const M = (c, rough = 0.85) => {
    const m = std({ color: ghost ? new THREE.Color(c).lerp(new THREE.Color("#9fd8d2"), 0.72) : c, roughness: rough });
    if (ghost) { m.transparent = true; m.opacity = 0.62; m.emissive.set("#4f9c96"); m.emissiveIntensity = 0.32; }
    mats.push(m);
    return m;
  };
  const skin = M(k.skin, 0.62), top = M(k.top), leg = M(k.leg), dark = M("#17130f", 0.55);
  const hair = M(k.elder ? "#8d8a86" : "#15110e", 0.6);
  const root = new THREE.Group(), body = new THREE.Group();
  root.add(body);
  body.position.y = 0.92;
  const chest = new THREE.Group(); body.add(chest);
  chest.add(mesh(k.scarf ? G.tunic : G.torso, top), mesh(G.neck, skin));
  const head = new THREE.Group(); head.position.y = 0.735; chest.add(head);
  head.add(mesh(G.head, skin), mesh(G.nose, skin), mesh(G.eye, dark, 0.034, 0.018, 0.088), mesh(G.eye, dark, -0.034, 0.018, 0.088));
  head.add(mesh(G.mouth, M("#7a4033")));
  if (k.scarf) { const s = M(k.cloth); s.side = THREE.DoubleSide; head.add(mesh(G.scarf, s)); }
  else {
    head.add(mesh(G.hair, hair));
    if (k.female) head.add(mesh(G.bun, hair));
    if (k.songkok) head.add(mesh(G.songkok, M("#101012", 0.95)));
  }
  const J = { hip: [], knee: [], sh: [], el: [] };
  [-1, 1].forEach((s) => {
    const hip = new THREE.Group(); hip.position.set(s * 0.088, 0, 0); body.add(hip);
    const knee = new THREE.Group(); knee.position.y = -0.44; hip.add(knee);
    hip.add(mesh(G.thigh, leg)); knee.add(mesh(G.shin, leg), mesh(G.shoe, dark));
    const sh = new THREE.Group(); sh.position.set(s * 0.198, 0.48, 0); sh.rotation.z = s * 0.1; chest.add(sh);
    const el = new THREE.Group(); el.position.y = -0.27; sh.add(el);
    sh.add(mesh(G.upper, top)); el.add(mesh(G.fore, k.scarf ? top : skin), mesh(G.hand, skin));
    J.hip.push(hip); J.knee.push(knee); J.sh.push(sh); J.el.push(el);
  });
  let skirt = null;
  if (k.scarf) { const sm = leg.clone(); bend(sm); sm.side = THREE.DoubleSide; mats.push(sm); skirt = mesh(G.skirt, sm); body.add(skirt); }
  if (k.pack) chest.add(mesh(G.pack, M("#4b4f3a")));
  else J.el[1].add(mesh(G.bag, M("#5d4630")));
  root.scale.setScalar(k.height / 1.79);
  root.traverse((o) => { if (o.isMesh) o.castShadow = !ghost; });

  return {
    root, height: k.height,
    fade(a) { mats.forEach((m) => { m.transparent = true; m.opacity = a; }); },
    walk(ph, amt) {
      const A = (k.scarf ? 0.2 : 0.46) * amt;
      [0, 1].forEach((i) => {
        const p = ph + i * Math.PI;
        J.hip[i].rotation.x = -Math.sin(p) * A;
        J.knee[i].rotation.x = (0.06 + Math.max(0, Math.cos(p)) * 1.15 * A) * amt;
        J.sh[i].rotation.x = Math.sin(p) * A * 0.75;
        J.el[i].rotation.x = -0.12 - 0.3 * amt;
      });
      body.position.y = 0.92 - Math.abs(Math.sin(ph)) * 0.022 * amt;
      chest.rotation.set(0.05 * amt, Math.sin(ph) * 0.07 * amt, 0);
      if (skirt) skirt.rotation.x = -Math.sin(ph) * 0.05 * amt;
    },
    crouch(c) {
      // Ducks under the door frame while stepping up
      if (c <= 0) return;
      body.position.y -= 0.24 * c;
      chest.rotation.x += 0.6 * c;
      head.rotation.x = -0.35 * c;
      [0, 1].forEach((i) => { J.hip[i].rotation.x -= 0.75 * c; J.knee[i].rotation.x += 1.25 * c; });
    },
    sit() {
      [0, 1].forEach((i) => {
        J.hip[i].rotation.x = -1.5; J.knee[i].rotation.x = 1.5; J.sh[i].rotation.x = -0.5; J.el[i].rotation.x = -0.7;
      });
      if (skirt) skirt.visible = false;
    },
    idle(t) { chest.rotation.x = Math.sin(t * 1.3) * 0.012; head.rotation.y = Math.sin(t * 0.5) * 0.35; },
    dispose() { mats.forEach((m) => m.dispose()); root.removeFromParent(); }
  };
}

/* ---------- Vehicles ---------- */
const VM = {};
function vehicleMats() {
  VM.glass = std({ color: "#0c1418", roughness: 0.08, metalness: 0.4 });
  VM.clear = std({ color: "#26363a", roughness: 0.06, metalness: 0.2, transparent: true, opacity: 0.3, depthWrite: false });
  VM.tyre = std({ color: "#101012", roughness: 0.95 });
  VM.rim = std({ color: "#9a9fa3", roughness: 0.35, metalness: 0.8 });
  VM.trim = std({ color: "#17191b", roughness: 0.7 });
  VM.head = basic({ color: "#fff6dc", fog: false });
  VM.tail = basic({ color: "#ff2a1c", fog: false });
  VM.amber = basic({ color: "#ffa21f", fog: false });
  VM.plate = std({ color: "#0a0a0a", roughness: 0.6 });
}
function wheel(r, w) {
  const g = new THREE.Group();
  g.add(mesh(new THREE.CylinderGeometry(r, r, w, 22).rotateZ(Math.PI / 2), VM.tyre));
  g.add(mesh(new THREE.CylinderGeometry(r * 0.6, r * 0.6, w + 0.02, 16).rotateZ(Math.PI / 2), VM.rim));
  g.add(mesh(new THREE.CylinderGeometry(r * 0.2, r * 0.2, w + 0.05, 10).rotateZ(Math.PI / 2), VM.trim));
  return g;
}
const shapeOf = (pts) => new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], p[1])));
// Side profile in (forward, up), extruded across the car. Result faces -z.
function slab(shape, width, bevel) {
  const g = new THREE.ExtrudeGeometry(shape, {
    depth: width - bevel * 2, bevelEnabled: bevel > 0, bevelSize: bevel, bevelThickness: bevel, bevelSegments: 3, curveSegments: 10
  });
  return g.translate(0, 0, -(width - bevel * 2) / 2).rotateY(Math.PI / 2);
}
const CARS = {
  sedan: {
    w: 1.72, len: 4.4, wheels: [1.35, -1.3], r: 0.31, hy: 0.68, ty: 0.82,
    body: [[-2.1, 0.32], [-2.15, 0.9], [-1.6, 0.98], [0.9, 0.95], [1.95, 0.8], [2.15, 0.6], [2.1, 0.3]],
    top: [[-1.65, 0.95], [-1.0, 1.4], [0.15, 1.42], [1.0, 0.93]]
  },
  hatch: {
    w: 1.66, len: 3.8, wheels: [1.2, -1.15], r: 0.3, hy: 0.74, ty: 0.98,
    body: [[-1.8, 0.32], [-1.86, 0.98], [0.95, 0.98], [1.65, 0.86], [1.86, 0.6], [1.82, 0.3]],
    top: [[-1.8, 0.96], [-1.55, 1.46], [0.1, 1.5], [1.05, 0.95]]
  },
  beetle: {
    w: 1.52, len: 4, wheels: [1.2, -1.2], r: 0.32, hy: 0.72, ty: 0.62,
    body: [[-1.95, 0.38], [-1.9, 0.62], [-1.6, 0.92], [-1.1, 1.05], [0.75, 1.0], [1.4, 0.92], [1.8, 0.68], [1.92, 0.36]],
    top: [[-1.35, 0.98], [-0.95, 1.32], [-0.3, 1.49], [0.3, 1.45], [0.78, 0.98]]
  }
};
function makeCar(kind, color) {
  const c = CARS[kind], g = new THREE.Group();
  const paint = std({ color, roughness: 0.28, metalness: 0.45 });
  g.add(mesh(slab(shapeOf(c.body), c.w, 0.07), paint));
  g.add(mesh(slab(shapeOf(c.top), c.w - 0.22, 0.05), VM.glass));
  const [a, b] = [c.top[c.top.length - 3], c.top[c.top.length - 2]];
  g.add(mesh(box(c.w - 0.3, 0.05, b[0] - a[0] + 0.12, 0, (a[1] + b[1]) / 2 + 0.04, -(a[0] + b[0]) / 2), paint));
  g.add(mesh(box(c.w - 0.2, 0.48, 0.07, 0, 1.18, 0.2), paint)); // centre pillar
  c.wheels.forEach((u) => [-1, 1].forEach((s) => { const w = wheel(c.r, 0.2); w.position.set(s * (c.w / 2 - 0.06), c.r, -u); g.add(w); }));
  g.add(mesh(box(c.w - 0.1, 0.14, 0.1, 0, 0.42, -c.len / 2 + 0.03), VM.trim), mesh(box(c.w - 0.1, 0.14, 0.1, 0, 0.42, c.len / 2 - 0.03), VM.trim));
  g.add(mesh(box(0.5, 0.12, 0.03, 0, 0.62, c.len / 2 + 0.01), VM.plate));
  addLights(g, c.w / 2 - 0.27, c.hy, c.ty, c.len / 2);
  return g;
}
function makeLorry() {
  const g = new THREE.Group();
  const cab = std({ color: "#2f5f8f", roughness: 0.4, metalness: 0.3 });
  const cargo = std({ color: "#7d7a70", roughness: 0.85 });
  g.add(mesh(slab(shapeOf([[1.7, 0.55], [1.7, 2.55], [3.05, 2.55], [3.42, 1.6], [3.45, 0.55]]), 2.2, 0.06), cab));
  g.add(mesh(slab(shapeOf([[2.0, 1.62], [2.0, 2.35], [3.12, 2.35], [3.44, 1.62]]), 2.24, 0.02), VM.glass));
  g.add(mesh(box(2.35, 2.3, 5, 0, 2.0, 0.95), cargo));
  for (let i = 0; i < 9; i++) g.add(mesh(box(2.42, 2.3, 0.06, 0, 2.0, -1.45 + i * 0.6), VM.trim));
  g.add(mesh(box(1.1, 0.22, 6.6, 0, 0.72, 0.1), VM.trim));
  [2.6, -1.6, -2.7].forEach((u) => [-1, 1].forEach((s) => { const w = wheel(0.47, 0.3); w.position.set(s * 1.0, 0.47, -u); g.add(w); }));
  [-0.7, 0, 0.7].forEach((x) => g.add(mesh(box(0.12, 0.06, 0.06, x, 2.66, -3.0), VM.amber)));
  addLights(g, 0.9, 0.85, 0.8, 3.5);
  return g;
}
function addLights(g, x, hy, ty, z) {
  [-1, 1].forEach((s) => {
    g.add(mesh(box(0.32, 0.13, 0.05, s * x, hy, -z + 0.03), VM.head));
    g.add(mesh(box(0.26, 0.15, 0.05, s * x, ty, z - 0.02), VM.tail));
  });
  // Oncoming traffic is turned round, so the head glow plane has to face the vehicle's own front
  const hg = new THREE.Group(), tg = new THREE.Group();
  [-1, 1].forEach((s) => {
    const a = glow("#ffeccb", 2.3, 0.95); a.position.set(s * x, hy, -z - 0.12); a.rotation.y = Math.PI; hg.add(a);
    const b = glow("#ff3020", 1.0, 0.85); b.position.set(s * x, ty, z + 0.1); tg.add(b);
    // Reflection streaks on the wet road
    const r = glow("#ffe2b0", 1, 0.4); r.scale.set(0.9, 7, 1); r.rotation.x = Math.PI / 2; r.rotation.y = 0; r.material.side = THREE.DoubleSide;
    r.position.set(s * x, 0.05, -z - 3.4); hg.add(r);
    const q = glow("#ff2a1c", 1, 0.32); q.scale.set(0.7, 4, 1); q.rotation.x = -Math.PI / 2; q.position.set(s * x, 0.05, z + 2); tg.add(q);
  });
  g.add(hg, tg);
  g.userData = { hg, tg };
}

/* The player's van: open cabin, sliding kerb-side door, visible seats */
const DOOR = { u0: -0.62, u1: 0.62, y0: 0.44, y1: 1.88 };
function makeVan() {
  const g = new THREE.Group();
  const paint = std({ color: "#d9dcd6", roughness: 0.3, metalness: 0.25, side: THREE.DoubleSide });
  const stripe = std({ color: "#1f8f73", roughness: 0.4, side: THREE.DoubleSide });
  const inner = std({ color: "#6f6a60", roughness: 0.9, side: THREE.DoubleSide });
  const HW = 0.88;
  const tuck = (y) => HW - 0.13 * smooth(1.05, 2.1, y);
  const lean = (geo, s) => { // follow the inward slope of the upper body
    const p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) p.setX(i, p.getX(i) + s * tuck(p.getY(i)));
    geo.computeVertexNormals();
    return geo;
  };
  const outline = () => {
    const s = new THREE.Shape();
    s.moveTo(-2.42, 0.4); s.lineTo(-2.47, 1.1); s.lineTo(-2.4, 1.93); s.quadraticCurveTo(-2.36, 2.08, -2.2, 2.09);
    s.lineTo(1.0, 2.1); s.quadraticCurveTo(1.25, 2.09, 1.36, 1.97); s.lineTo(2.02, 1.2);
    s.quadraticCurveTo(2.4, 1.08, 2.46, 0.82); s.lineTo(2.48, 0.4); s.lineTo(2.08, 0.4);
    s.absarc(1.66, 0.4, 0.42, 0, Math.PI, false); s.lineTo(-1.14, 0.4);
    s.absarc(-1.56, 0.4, 0.42, 0, Math.PI, false); s.lineTo(-2.42, 0.4);
    return s;
  };
  const hole = (pts) => new THREE.Path(pts.map((p) => new THREE.Vector2(p[0], p[1])));
  const rearWin = [[-2.25, 1.2], [-0.78, 1.2], [-0.78, 1.85], [-2.2, 1.85]];
  const cabWin = [[0.76, 1.18], [1.82, 1.18], [1.3, 1.85], [0.76, 1.85]];
  const midWin = [[-0.52, 1.2], [0.52, 1.2], [0.52, 1.8], [-0.52, 1.8]];
  const panel = (shape) => new THREE.ExtrudeGeometry(shape, { depth: 0.04, bevelEnabled: false, curveSegments: 12 }).translate(0, 0, -0.02).rotateY(Math.PI / 2);
  [-1, 1].forEach((s) => {
    const sh = outline();
    sh.holes.push(hole(rearWin), hole(cabWin));
    sh.holes.push(s < 0 ? hole([[DOOR.u0, DOOR.y0], [DOOR.u1, DOOR.y0], [DOOR.u1, DOOR.y1], [DOOR.u0, DOOR.y1]]) : hole(midWin));
    g.add(mesh(lean(panel(sh), s), paint));
    [rearWin, cabWin].concat(s > 0 ? [midWin] : []).forEach((w) => g.add(mesh(lean(panel(shapeOf(w)).scale(0.3, 1, 1), s * 0.995), VM.clear)));
    const bandParts = s < 0 ? [[-2.44, -0.66], [0.66, 2.3]] : [[-2.44, 2.3]];
    bandParts.forEach(([a, b]) => g.add(mesh(box(0.012, 0.13, b - a, s * (HW + 0.026), 0.98, -(a + b) / 2), stripe)));
  });
  // Skin across the vehicle: rear, roof, windscreen, bonnet, nose
  const skinStrip = (pts, mat) => {
    const pos = [], idx = [];
    pts.forEach(([u, y]) => { const x = tuck(y); pos.push(-x, y, -u, x, y, -u); });
    for (let i = 0; i < pts.length - 1; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(idx); geo.computeVertexNormals();
    g.add(mesh(geo, mat));
  };
  skinStrip([[-2.42, 0.4], [-2.47, 1.1], [-2.4, 1.93], [-2.32, 2.06], [-2.2, 2.09], [1.0, 2.1], [1.2, 2.07], [1.36, 1.97]], paint);
  skinStrip([[1.36, 1.97], [2.02, 1.2]], VM.clear);
  skinStrip([[2.02, 1.2], [2.3, 1.08], [2.43, 0.95], [2.46, 0.82], [2.48, 0.4]], paint);
  g.add(mesh(box(1.7, 0.06, 4.8, 0, 0.42, 0), inner));
  g.add(mesh(box(1.72, 0.2, 0.14, 0, 0.45, -2.5), VM.trim), mesh(box(1.72, 0.2, 0.14, 0, 0.45, 2.48), VM.trim));
  g.add(mesh(box(0.8, 0.12, 0.04, 0, 0.72, -2.5), VM.trim), mesh(box(0.52, 0.12, 0.03, 0, 0.5, -2.59), VM.plate));
  [1.66, -1.56].forEach((u) => [-1, 1].forEach((s) => { const w = wheel(0.34, 0.22); w.position.set(s * 0.77, 0.34, -u); g.add(w); }));
  [-1, 1].forEach((s) => {
    g.add(mesh(box(0.34, 0.2, 0.06, s * 0.62, 0.84, -2.46), VM.head), mesh(box(0.12, 0.34, 0.05, s * 0.76, 1.0, 2.47), VM.tail));
    g.add(mesh(box(0.2, 0.26, 0.09, s * 1.02, 1.3, -1.72), VM.trim));
  });
  const blink = [-1, 1].map((s) => { const b = mesh(box(0.1, 0.14, 0.05, s * 0.83, 0.84, -2.44), VM.amber); g.add(b); const q = glow("#ffa21f", 0.9, 0.7); q.position.set(s * 0.86, 0.84, -2.6); q.rotation.y = Math.PI; g.add(q); return q; });
  // Lit roof sign
  const sign = canvasTex(512, 96, (c, w, h) => {
    c.fillStyle = "#0a1a16"; c.fillRect(0, 0, w, h); c.fillStyle = "#ffc557"; c.font = "bold 58px sans-serif";
    c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("KONVOI MALAM", w / 2, h / 2 + 3);
  });
  g.add(mesh(box(1.2, 0.24, 0.16, 0, 2.24, -0.95), VM.trim));
  const face = mesh(new THREE.PlaneGeometry(1.14, 0.2), basic({ map: sign }), 0, 2.24, -1.035); face.rotation.y = Math.PI; g.add(face);
  const seat = std({ color: "#2d4a52", roughness: 0.9 });
  [[0.4, -1.05], [-0.4, -1.05], [0.4, 0.55], [0.4, 1.5], [-0.4, 1.5]].forEach(([x, z]) => {
    g.add(mesh(box(0.5, 0.12, 0.48, x, 0.84, z), seat), mesh(box(0.5, 0.66, 0.1, x, 1.2, z + 0.27), seat));
  });
  // Sliding door
  const door = new THREE.Group();
  const ds = shapeOf([[DOOR.u0, DOOR.y0], [DOOR.u1, DOOR.y0], [DOOR.u1, DOOR.y1], [DOOR.u0, DOOR.y1]]);
  ds.holes.push(hole(midWin));
  door.add(mesh(lean(panel(ds), -1.0), paint), mesh(lean(panel(shapeOf(midWin)).scale(0.3, 1, 1), -0.995), VM.clear));
  door.add(mesh(box(0.012, 0.13, 1.22, -HW - 0.026, 0.98, 0), stripe), mesh(box(0.04, 0.05, 0.2, -HW - 0.04, 1.08, -0.42), VM.trim));
  g.add(door);
  g.traverse((o) => { if (o.isMesh && !o.material.transparent) o.castShadow = o.receiveShadow = true; });
  return { g, setDoor(k) { door.position.set(-0.09 * smooth(0, 0.18, k), 0, 1.24 * smooth(0.1, 1, k)); }, blink };
}

/* ---------- Bus stop ---------- */
function makeShelter() {
  // Origin at the kerb-facing centre; opens toward +x
  const g = new THREE.Group();
  const wood = std({ color: "#7a5b3c", roughness: 0.9, map: TEX.bark });
  const conc = std({ color: "#87857d", roughness: 0.95 });
  const roof = std({ color: "#8c3c2c", roughness: 0.55, metalness: 0.3 });
  g.add(mesh(box(2.3, 0.14, 3.8, -0.4, 0.07, 0), conc));
  [[-1.3, -1.6], [-1.3, 1.6], [0.5, -1.6], [0.5, 1.6]].forEach(([x, z]) => g.add(mesh(box(0.12, 2.5, 0.12, x, 1.3, z), wood)));
  for (let i = 0; i < 6; i++) g.add(mesh(box(0.05, 0.2, 3.3, -1.3, 0.55 + i * 0.25, 0), wood));
  g.add(mesh(box(0.45, 0.07, 2.9, -0.95, 0.58, 0), wood), mesh(box(0.08, 0.45, 0.3, -0.95, 0.35, -1.1), wood), mesh(box(0.08, 0.45, 0.3, -0.95, 0.35, 1.1), wood));
  const r = mesh(box(2.8, 0.07, 4.3, -0.4, 2.68, 0), roof); r.rotation.z = 0.09; g.add(r);
  for (let i = 0; i < 9; i++) { const b = mesh(box(2.8, 0.05, 0.06, -0.4, 2.73, -1.95 + i * 0.488), roof); b.rotation.z = 0.09; g.add(b); }
  const board = canvasTex(256, 64, (c, w, h) => {
    c.fillStyle = "#0c4da2"; c.fillRect(0, 0, w, h); c.strokeStyle = "#fff"; c.lineWidth = 4; c.strokeRect(5, 5, w - 10, h - 10);
    c.fillStyle = "#fff"; c.font = "bold 34px sans-serif"; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText("HENTIAN BAS", w / 2, h / 2 + 2);
  });
  const sg = mesh(new THREE.PlaneGeometry(1.5, 0.38), std({ map: board, emissive: "#ffffff", emissiveMap: board, emissiveIntensity: 0.35 }), 0.3, 2.42, -1.75);
  sg.rotation.y = Math.PI; g.add(sg);
  const sg2 = mesh(sg.geometry, sg.material, 0.3, 2.42, 1.75); g.add(sg2);
  g.add(mesh(box(0.1, 0.05, 0.9, -0.3, 2.52, 0), basic({ color: "#ffe9b8", fog: false })));
  g.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
  const gl = glow("#ffd48a", 2.6, 0.45); gl.position.set(-0.3, 2.45, 0.1); g.add(gl);
  return g;
}

/* ---------- Terrain ---------- */
function bank(x, flat) { // ground height beside the road; flat = lay-by at the bus stop
  const a = Math.abs(x);
  if (flat && x < 0) return a < 12 ? -0.04 : Math.min(9, (a - 12) * 0.42) - 0.04;
  if (a < 7.4) return -0.04;
  return x < 0 ? Math.min(10, (a - 7.4) * 0.42) - 0.04 : -0.35 * smooth(7.4, 9, a) + Math.max(0, a - 13) * 0.2 - 0.04;
}
function groundStrip(side, len, flat) {
  const cols = [6.4, 7.4, 8.6, 10.5, 12, 14, 17, 24, 36, 60], pos = [], uv = [], idx = [], rows = Math.round(len / 3);
  for (let r = 0; r <= rows; r++) cols.forEach((c) => {
    const z = 12 - (r / rows) * len;
    pos.push(side * c, bank(side * c, flat), z); uv.push(c / 5, -z / 5);
  });
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols.length - 1; c++) {
    const a = r * cols.length + c, b = a + cols.length;
    if (side > 0) idx.push(a, a + 1, b, a + 1, b + 1, b); else idx.push(a, b, a + 1, a + 1, b, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}

/* ---------- The scenes ---------- */
function build(canvas) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: "high-performance" });
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.25;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  makeTextures(Math.min(8, renderer.capabilities.getMaxAnisotropy()));
  personGeo(); vehicleMats();

  const mats = {
    road: std({ map: TEX.road, roughnessMap: TEX.wet, roughness: 1, metalness: 0.05, bumpMap: TEX.road, bumpScale: 0.6 }),
    grass: lam({ map: TEX.grass }),
    leaf: lam({ map: TEX.leaf, alphaTest: 0.45, side: THREE.DoubleSide }, true),
    frond: lam({ map: TEX.frond, alphaTest: 0.4, side: THREE.DoubleSide }),
    bark: lam({ map: TEX.bark }),
    steel: std({ color: "#a3aaa8", roughness: 0.42, metalness: 0.65 }),
    post: std({ color: "#5e6462", roughness: 0.7 }),
    refl: basic({ color: "#ff7a2a" })
  };
  const kinds = [
    { ...broadleaf(11, 3.2, 7, 13), lm: mats.leaf }, { ...broadleaf(15, 3.9, 8, 13), lm: mats.leaf },
    { ...broadleaf(7.5, 2.6, 5, 13), lm: mats.leaf }, { ...palm(8), lm: mats.frond }, { ...palm(6), lm: mats.frond }
  ];
  const bushGeo = leafCards([[0, 0.45, 0, 0.8], [0.7, 0.35, 0.3, 0.6]], 9, 0.7, 1.2);

  const plant = (target, spots, flat) => { // spots: [kind, x, z, scale]
    const d = new THREE.Object3D();
    kinds.forEach((k, i) => {
      const list = spots.filter((s) => s[0] === i);
      if (!list.length) return;
      [[k.wood, mats.bark], [k.leaf, k.lm]].forEach(([geo, mat], part) => {
        const im = new THREE.InstancedMesh(geo, mat, list.length);
        list.forEach(([, x, z, s, ry], n) => {
          d.position.set(x, bank(x, flat), z); d.rotation.set(0, ry, 0); d.scale.setScalar(s); d.updateMatrix(); im.setMatrixAt(n, d.matrix);
          if (part) im.setColorAt(n, new THREE.Color().setHSL(0.25 + (ry % 1) * 0.06, 0.25, 0.62 + (s % 0.2)));
        });
        im.frustumCulled = false; target.add(im);
      });
    });
    const bushes = spots.filter((s) => s[0] === 9);
    const im = new THREE.InstancedMesh(bushGeo, mats.leaf, bushes.length);
    bushes.forEach(([, x, z, s, ry], n) => { d.position.set(x, bank(x, flat), z); d.rotation.set(0, ry, 0); d.scale.setScalar(s); d.updateMatrix(); im.setMatrixAt(n, d.matrix); });
    im.frustumCulled = false; target.add(im);
  };

  const lampPost = () => {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.06, 0.1, 8, 8).translate(0, 4, 0), mats.post));
    const arm = mesh(new THREE.CylinderGeometry(0.045, 0.045, 2.4, 6).rotateZ(Math.PI / 2 - 0.12), mats.post, 1.15, 8.05, 0); g.add(arm);
    g.add(mesh(box(0.75, 0.12, 0.26, 2.5, 8.18, 0), mats.post), mesh(box(0.6, 0.04, 0.2, 2.5, 8.1, 0), basic({ color: "#ffd694", fog: false })));
    const q = glow("#ffb551", 6, 0.75); q.position.set(2.5, 8.05, 0.1); g.add(q);
    const pool = glow("#ff9d38", 15, 0.2); pool.rotation.x = -Math.PI / 2; pool.position.set(3.2, 0.06, 0); g.add(pool);
    return g;
  };
  const chevron = canvasTex(128, 128, (c, w) => {
    c.fillStyle = "#f2b705"; c.fillRect(0, 0, w, w); c.strokeStyle = "#111"; c.lineWidth = 26;
    c.beginPath(); c.moveTo(40, 6); c.lineTo(88, 64); c.lineTo(40, 122); c.stroke();
  });
  const kmTex = canvasTex(128, 160, (c, w, h) => {
    c.fillStyle = "#0b6b3a"; c.fillRect(0, 0, w, h); c.fillStyle = "#fff"; c.textAlign = "center"; c.font = "bold 40px sans-serif"; c.fillText("KM", 64, 58); c.font = "bold 58px sans-serif"; c.fillText("214", 64, 122);
  });
  const signOn = (tx, w, h, x, y, z) => {
    const g = new THREE.Group();
    g.add(mesh(new THREE.CylinderGeometry(0.035, 0.035, y, 6).translate(0, y / 2, -0.03), mats.post));
    g.add(mesh(new THREE.PlaneGeometry(w, h), std({ map: tx, roughness: 0.5, emissive: "#fff", emissiveMap: tx, emissiveIntensity: 0.16 }), 0, y, 0));
    g.position.set(x, 0, z); return g;
  };

  /* Road view */
  const world = new THREE.Scene();
  world.fog = new THREE.FogExp2("#1c3431", 0.0165);
  const cam = new THREE.PerspectiveCamera(58, 2, 0.1, 900);
  const roadGeo = new THREE.PlaneGeometry(ROAD_W, 252, 6, 126).rotateX(-Math.PI / 2).translate(0, 0, -114);
  const roadMesh = mesh(roadGeo, mats.road); roadMesh.frustumCulled = false; world.add(roadMesh);
  [-1, 1].forEach((s) => { const m = mesh(groundStrip(s, 252), mats.grass); m.frustumCulled = false; world.add(m); });

  // W-beam guardrail profile
  const railGeo = (() => {
    const prof = [[0, 0.5], [0.07, 0.55], [0.07, 0.61], [0.01, 0.65], [0.07, 0.69], [0.07, 0.75], [0, 0.8]], pos = [], idx = [], uv = [], n = prof.length, rows = 20;
    for (let r = 0; r <= rows; r++) prof.forEach(([x, y]) => { pos.push(x, y, -r * (CHUNK / rows)); uv.push(0, 0); });
    for (let r = 0; r < rows; r++) for (let c = 0; c < n - 1; c++) { const a = r * n + c, b = a + n; idx.push(a, b, a + 1, a + 1, b, b + 1); }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
    g.setIndex(idx); g.computeVertexNormals(); return g;
  })();
  mats.steel.side = THREE.DoubleSide;
  const lampSpots = [];
  const chunks = [];
  for (let i = 0; i < CHUNKS; i++) {
    const c = new THREE.Group(), spots = [];
    for (let n = 0; n < 26; n++) {
      const left = n % 2 === 0, x = (left ? -1 : 1) * (9.2 + Math.pow(rnd(), 1.5) * 24);
      const k = rnd() < 0.22 ? 3 + (rnd() < 0.5 ? 0 : 1) : (rnd() * 3) | 0;
      spots.push([k, x, -rnd() * CHUNK, rr(0.8, 1.25), rnd() * 6.283]);
    }
    for (let n = 0; n < 46; n++) spots.push([9, (n % 2 ? 1 : -1) * rr(8, 14), -rnd() * CHUNK, rr(0.6, 1.35), rnd() * 6.283]);
    plant(c, spots);
    [-1, 1].forEach((s) => {
      const r = mesh(railGeo, mats.steel, s * RAIL_X, 0, 0); r.scale.x = -s; r.frustumCulled = false; c.add(r);
      const posts = new THREE.InstancedMesh(box(0.1, 0.8, 0.12, s * 0.06, 0.4, 0), mats.post, 15);
      const refl = new THREE.InstancedMesh(box(0.05, 0.09, 0.03, 0, 0.86, 0), mats.refl, 15);
      const m = new THREE.Matrix4();
      for (let k = 0; k < 15; k++) { m.makeTranslation(s * RAIL_X, 0, -2 - k * 4); posts.setMatrixAt(k, m); refl.setMatrixAt(k, m); }
      posts.frustumCulled = refl.frustumCulled = false; c.add(posts, refl);
    });
    // Cat's eyes between the dashes
    const eyes = new THREE.InstancedMesh(box(0.1, 0.03, 0.06, 0, 0.02, 0), basic({ color: "#ffe39a" }), 7);
    for (let k = 0; k < 7; k++) eyes.setMatrixAt(k, new THREE.Matrix4().makeTranslation(0, 0, -4 - k * 9));
    eyes.frustumCulled = false; c.add(eyes);
    if (i % 2 === 0) { const l = lampPost(); l.position.set(-7.7, 0, -30); c.add(l); lampSpots.push([c, -30]); }
    if (i === 1) [10, 20, 30].forEach((z) => c.add(signOn(chevron, 0.7, 0.7, 7.5, 1.5, -z)));
    if (i === 3) c.add(signOn(kmTex, 0.6, 0.75, -7.5, 1.4, -22));
    c.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
    chunks.push(c); world.add(c);
  }
  const hemi = new THREE.HemisphereLight("#a3c4c8", "#2c3a28", 1.5); world.add(hemi);
  const moon = new THREE.DirectionalLight("#a9c8dc", 0.9); moon.position.set(30, 50, -40); world.add(moon);
  const beams = [-0.65, 0.65].map((x) => {
    const s = new THREE.SpotLight("#f3f1e4", 170, 130, 0.62, 0.95, 1.02);
    cam.add(s, s.target); s.position.set(x, -0.9, -1.2); s.target.position.set(x * 1.6 - 0.4, -1.5, -26);
    return s;
  });
  world.add(cam);
  const lampLight = new THREE.PointLight("#ffb050", 90, 26, 1.6); world.add(lampLight);

  const skies = {};
  const skyFor = (theme) => (skies[theme] = skies[theme] || canvasTex(2048, 1024, drawSky(theme === "borneo")));
  const skyMesh = mesh(new THREE.SphereGeometry(600, 32, 24), new THREE.MeshBasicMaterial({ side: THREE.BackSide, fog: false, depthWrite: false }));
  skyMesh.renderOrder = -10; world.add(skyMesh);

  // Traffic pool: one model per look, made on first use
  const pool = {};
  const COLORS = ["#7d1f22", "#c9ccce", "#26435e", "#2b2d2f", "#a8a39a"];
  const vehicleFor = (v) => {
    if (!v.look) v.look = v.isLorry ? "lorry" : v.isYellow ? "beetle" : (Math.random() < 0.5 ? "sedan" : "hatch") + ((Math.random() * COLORS.length) | 0);
    const list = (pool[v.look] = pool[v.look] || []);
    let m = list.find((o) => !o.visible);
    if (!m) {
      m = v.isLorry ? makeLorry() : v.isYellow ? makeCar("beetle", "#e2b21a") : makeCar(v.look.slice(0, 5) === "sedan" ? "sedan" : "hatch", COLORS[+v.look.slice(5)]);
      m.traverse((o) => { o.frustumCulled = false; });
      list.push(m); world.add(m);
    }
    m.visible = true;
    return m;
  };

  // Hazards
  const hole = mesh(new THREE.PlaneGeometry(1.5, 1.15).rotateX(-Math.PI / 2), std({
    transparent: true, roughness: 0.25, depthWrite: false,
    map: canvasTex(256, 200, (c, w, h) => {
      c.translate(w / 2, h / 2);
      [[1, "rgba(92,90,84,.75)"], [0.86, "rgba(22,22,24,.95)"], [0.62, "rgba(6,8,10,1)"]].forEach(([s, col], q) => {
        c.fillStyle = col; c.beginPath();
        for (let a = 0; a < 6.28; a += 0.2) { const r = s * (0.86 + 0.13 * Math.sin(a * 5 + q) * Math.cos(a * 3)); c.lineTo(Math.cos(a) * r * w * 0.48, Math.sin(a) * r * h * 0.48); }
        c.fill();
      });
    })
  }));
  const log = new THREE.Group();
  log.add(mesh(new THREE.CylinderGeometry(0.09, 0.15, 2.3, 9).rotateZ(Math.PI / 2 + 0.06), mats.bark, 0, 0.14, 0));
  log.add(mesh(leafCards([[1.0, 0.35, 0, 0.42]], 9, 0.45, 0.7), mats.leaf));
  const cone = new THREE.Group();
  cone.add(mesh(new THREE.ConeGeometry(0.17, 0.72, 18).translate(0, 0.4, 0), std({ color: "#f0540f", roughness: 0.6 })));
  cone.add(mesh(new THREE.CylinderGeometry(0.083, 0.115, 0.14, 18).translate(0, 0.44, 0), std({ color: "#f4f4f0", emissive: "#fff", emissiveIntensity: 0.25 })), mesh(box(0.42, 0.05, 0.42, 0, 0.03, 0), VM.trim));
  const hazards = { pothole: [], branch: [], cone: [] }, proto = { pothole: hole, branch: log, cone };
  const hazardFor = (kind) => {
    const list = hazards[kind] || hazards.cone;
    let m = list.find((o) => !o.visible);
    if (!m) { m = (proto[kind] || cone).clone(); m.traverse((o) => { o.frustumCulled = false; }); list.push(m); world.add(m); }
    m.visible = true; return m;
  };

  // The next bus stop, seen while driving up to it
  const stop = makeShelter(); stop.traverse((o) => { o.frustumCulled = false; }); stop.visible = false; world.add(stop);
  const waiting = makePerson("Abang Zaki"); waiting.root.position.set(0.35, 0.14, -0.4); waiting.root.rotation.y = 0.5; waiting.walk(0, 0); stop.add(waiting.root);

  /* Boarding view */
  const cine = new THREE.Scene();
  cine.fog = new THREE.FogExp2("#1c3431", 0.02);
  const cam2 = new THREE.PerspectiveCamera(40, 2, 0.1, 900);
  const cineGrass = lam({ map: TEX.grass, color: "#8f9488" });
  const cRoad = mesh(roadGeo, mats.road, 0, 0, 60); cRoad.receiveShadow = true; cine.add(cRoad);
  [-1, 1].forEach((s) => { const m = mesh(groundStrip(s, 252, true), cineGrass, 0, 0, 60); m.receiveShadow = true; cine.add(m); });
  cine.add(mesh(box(4.6, 0.05, 14, -8.4, 0.0, 1.5), std({ color: "#504e49", roughness: 0.95 })));
  cine.children[cine.children.length - 1].receiveShadow = true;
  const cs = [];
  for (let n = 0; n < 44; n++) { const left = n % 5 !== 0; cs.push([rnd() < 0.25 ? 3 : (rnd() * 3) | 0, left ? -rr(12.5, 30) : rr(10, 26), rr(-1, 46), rr(0.8, 1.25), rnd() * 6.283]); }
  for (let n = 0; n < 46; n++) cs.push([9, n % 4 ? -rr(11.3, 14) : rr(8.5, 13), rr(-2, 32), rr(0.6, 1.3), rnd() * 6.283]);
  plant(cine, cs, true);
  const van = makeVan(); van.g.position.set(-4.75, 0, 0); cine.add(van.g);
  const shelter2 = makeShelter(); shelter2.position.set(-9.3, 0.02, 3.1); cine.add(shelter2);
  const cSky = mesh(skyMesh.geometry, skyMesh.material); cSky.renderOrder = -10; cine.add(cSky);
  cine.add(new THREE.HemisphereLight("#9dbcc4", "#2a2a1e", 0.95));
  const key = new THREE.SpotLight("#ffd9a0", 190, 26, 0.95, 0.7, 1.5);
  key.position.set(-8.6, 6.2, -3.6); key.target.position.set(-6.6, 0.6, 1.6);
  key.castShadow = true; key.shadow.mapSize.set(1024, 1024); key.shadow.bias = -0.0006; key.shadow.normalBias = 0.03; key.shadow.camera.near = 1;
  cine.add(key, key.target);
  const sLight = new THREE.PointLight("#ffdf9f", 11, 9, 1.6); sLight.position.set(-9.4, 2.35, 3.1); cine.add(sLight);
  const cabin = new THREE.PointLight("#ffe3b0", 5, 5, 1.5); cabin.position.set(-4.75, 1.85, 0.4); cine.add(cabin);
  const rim = new THREE.DirectionalLight("#7fb0d0", 0.8); rim.position.set(6, 9, 14); cine.add(rim);
  const front = new THREE.PointLight("#fff1cf", 9, 12, 1.5); front.position.set(-4.75, 0.8, -4.2); cine.add(front);

  const driver = makePerson("Abang Pemandu"); driver.walk(0, 0); driver.sit();
  driver.root.position.set(0.4, 0.1, -1.05); driver.root.rotation.y = Math.PI; van.g.add(driver.root);
  const wheelRing = mesh(new THREE.TorusGeometry(0.19, 0.018, 8, 24), VM.trim, 0.4, 1.12, -1.55); wheelRing.rotation.x = -0.6; van.g.add(wheelRing);
  let riders = [], cast = [], act = null;
  const setRiders = (n) => {
    if (riders.length === n) return;
    riders.forEach((r) => r.dispose());
    const seats = [[0.4, 0.55], [0.4, 1.5], [-0.4, 1.5], [-0.4, -1.05]];
    const who = ["Cikgu Azhar", "Dayang Nurul", "En. Hafiz", "Siti Rohaya"];
    riders = seats.slice(0, n).map(([x, z], i) => {
      const p = makePerson(who[i]); p.walk(0, 0); p.sit();
      p.root.position.set(x, 0.1, z); p.root.rotation.y = Math.PI; van.g.add(p.root); return p;
    });
  };

  /* Paths. The door sits at world x -5.63, z 0; the van floor is 0.45 m up. */
  const KERB = 0.03, FLOOR = 0.45;
  const inPath = (i) => [[-8.75, 2.6 + i * 0.7], [-7.3, 1.0 + i * 0.2], [-6.15, 0.05], [-5.2, 0], [-4.6, 0]];
  const outPath = (i) => [[-4.6, 0], [-5.2, 0], [-6.15, 0.05], [-7.2, 0.9 + i * 0.25], [-8.6 + (i % 2) * 0.6, 2.2 + i * 0.75]];
  const SPEED = 1.15, GAP = 1.5;
  const lenOf = (p) => p.reduce((s, a, i) => (i ? s + Math.hypot(a[0] - p[i - 1][0], a[1] - p[i - 1][1]) : 0), 0);
  function place(actor, d, t) {
    const p = actor.path, total = lenOf(p);
    const at = clamp(d, 0, total);
    let left = at, k = 1;
    while (k < p.length - 1 && left > Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1])) { left -= Math.hypot(p[k][0] - p[k - 1][0], p[k][1] - p[k - 1][1]); k++; }
    const a = p[k - 1], b = p[k], L = Math.hypot(b[0] - a[0], b[1] - a[1]), f = clamp(left / L, 0, 1);
    const x = a[0] + (b[0] - a[0]) * f, z = a[1] + (b[1] - a[1]) * f;
    const moving = d > 0 && d < total ? 1 : 0;
    const want = moving ? Math.atan2(b[0] - a[0], b[1] - a[1]) : d <= 0 ? actor.rest : actor.end;
    let dy = want - actor.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
    actor.yaw += dy * 0.14;
    const inside = smooth(-5.95, -5.35, x);
    const slab14 = z > 1.35 && x < -8.1 ? 0.14 : 0;
    actor.p.root.position.set(x, Math.max(KERB, slab14) + (FLOOR - KERB) * inside, z);
    actor.p.root.rotation.y = actor.yaw;
    actor.p.walk((at / actor.p.height) * 4.4, moving);
    if (!moving) actor.p.idle(t + actor.i);
    actor.p.crouch(smooth(-6.0, -5.5, x));
    return at >= total;
  }
  const endCine = () => { cast.forEach((c) => c.p.dispose()); cast = []; act = null; };

  let bw = 0, bh = 0, dpr = Math.min(window.devicePixelRatio || 1, 1.75), slow = 0, heading = 0, lastM = null, themeNow = "";
  function setTheme(theme) {
    if (theme === themeNow) return;
    themeNow = theme;
    const b = theme === "borneo";
    skyMesh.material.map = skyFor(theme); skyMesh.material.needsUpdate = true;
    [world, cine].forEach((s) => s.fog.color.set(b ? "#1b3431" : "#2b2224"));
    hemi.color.set(b ? "#8fb3b8" : "#a793a4");
  }
  function size(w, h) {
    if (w === bw && h === bh) return;
    bw = w; bh = h;
    renderer.setPixelRatio(dpr); renderer.setSize(w, h, false);
    cam.aspect = cam2.aspect = w / h;
    cam.fov = w / h < 1.3 ? 66 : 52; cam.updateProjectionMatrix();
  }

  function renderDrive(s) {
    const m = s.metres;
    const step = lastM === null ? 0 : m - lastM; lastM = m;
    heading += s.roadCurve * step * 0.0021;
    skyMesh.rotation.y = heading + 1.2;
    uBend.value.set(s.roadCurve * 0.0021, Math.sin(m * 0.006) * 0.00042);
    const cx = s.carX * LAT;
    const bob = s.speed > 1 ? Math.sin(s.t * 11) * 0.006 + Math.sin(s.t * 6.3) * 0.008 : 0;
    cam.position.set(cx + 0.36, 1.92 + bob + (s.shake ? (Math.random() - 0.5) * s.shake * 0.25 : 0), 0);
    cam.rotation.set(-0.075, -s.steer * 0.05, -s.steer * 0.018);
    skyMesh.position.copy(cam.position);
    const off = ((m / ROAD_TILE) % 1 + 1) % 1;
    TEX.road.offset.y = off; TEX.wet.offset.y = off;
    TEX.grass.offset.y = ((m / 5) % 1 + 1) % 1;
    const loop = CHUNK * CHUNKS;
    let lampZ = null;
    chunks.forEach((c, i) => {
      const ahead = (((i * CHUNK - m) % loop) + loop) % loop; // 0..loop metres to the chunk's near edge
      const start = ahead > loop - CHUNK ? ahead - loop : ahead;
      c.position.z = -start; c.visible = start < 190;
      if (i % 2 === 0) { const z = -start - 30; if (z < 6 && (lampZ === null || z > lampZ)) lampZ = z; }
    });
    // A single real light stands in for whichever street lamp is nearest
    if (lampZ !== null) { lampLight.position.set(-5.2 + uBend.value.x * lampZ * lampZ, 7.6, lampZ); }
    const foggy = s.lights === "fog";
    beams.forEach((b) => { b.color.set(foggy ? "#ffc95e" : "#f3f1e4"); b.angle = foggy ? 0.8 : 0.62; b.intensity = foggy ? 135 : 170; });

    Object.values(pool).forEach((l) => l.forEach((o) => { o.visible = false; }));
    s.traffic.forEach((v) => {
      const o = vehicleFor(v), on = v.type === "oncoming";
      o.position.set(v.x * LAT, 0, -v.d); o.rotation.y = on ? Math.PI : 0;
      o.userData.hg.visible = on; o.userData.tg.visible = !on;
    });
    Object.values(hazards).forEach((l) => l.forEach((o) => { o.visible = false; }));
    s.obstacles.forEach((ob) => { const o = hazardFor(ob.kind); o.position.set(ob.x * LAT, ob.kind === "pothole" ? 0.02 : 0, -ob.d); });
    stop.visible = s.stopAhead !== null && s.stopAhead < 170;
    if (stop.visible) { stop.position.set(-8.6, 0, -s.stopAhead - 11); waiting.idle(s.t); }
    renderer.shadowMap.autoUpdate = false;
    renderer.render(world, cam);
  }

  function renderCine(s) {
    const T = s.cine.age, t = s.t;
    uBend.value.set(0, 0);
    TEX.road.offset.y = TEX.wet.offset.y = 0; TEX.grass.offset.y = 0;
    setRiders(Math.min(4, s.passengers));
    const type = act.type, all = act.duration;
    van.setDoor(type === "refuse" ? 0 : smooth(0.35, 1.15, T) * (1 - smooth(all - 1.5, all - 0.75, T)));
    const on = (t * 1.45) % 1 < 0.5; van.blink.forEach((b) => { b.visible = on; });
    cast.forEach((c, i) => {
      const d = (T - 1.15 - i * GAP) * SPEED;
      if (type === "disembark") { c.p.root.visible = d > -0.2; place(c, d, t); }
      else if (type === "embark") { if (place(c, d, t)) c.p.root.visible = false; }
      else if (type === "vanish") { place(c, d, t); c.p.fade(0.8 * (1 - smooth(2.6, 4.3, d))); }
      else { place(c, 0, t); c.p.fade(0.7 * (1 - smooth(1.2, all - 0.9, T))); }
    });
    const wide = bw / bh > 1.3, k = T / all;
    if (type === "refuse") { cam2.fov = wide ? 32 : 42; cam2.position.set(-5.6 - k * 0.5, 1.7, -4.4 + k * 0.7); cam2.lookAt(-8.7, 1.15, 2.7); }
    else { cam2.fov = wide ? 36 : 46; cam2.position.set(-9.6 + k * 0.7, 1.75, -6.7 + k * 0.5); cam2.lookAt(-6.35, 1.08, 0.9); }
    cam2.updateProjectionMatrix();
    cSky.position.copy(cam2.position);
    renderer.shadowMap.autoUpdate = true;
    renderer.render(cine, cam2);
  }

  return {
    LAT,
    size,
    // Starts a boarding scene and returns how long it runs, in seconds
    startCine(type, names) {
      endCine();
      const list = names.slice(0, type === "disembark" ? 4 : 1), spooky = type === "refuse" || type === "vanish";
      cast = list.map((n, i) => {
        const p = makePerson(n, spooky), path = type === "disembark" ? outPath(i) : inPath(i);
        cine.add(p.root);
        const rest = type === "disembark" ? -Math.PI / 2 : 2.1, a = { p, path, i, rest, end: type === "disembark" ? 2.4 : Math.PI / 2, yaw: rest };
        return a;
      });
      const walk = cast.reduce((m, c, i) => Math.max(m, i * GAP + lenOf(c.path) / SPEED), 0);
      act = { type, duration: type === "refuse" ? 4.6 : type === "vanish" ? 6 : 1.15 + walk + (type === "embark" ? 1.6 : 1.7) };
      return act.duration;
    },
    endCine,
    render(s) {
      setTheme(s.theme);
      if (s.cine && act) renderCine(s); else renderDrive(s);
      // Slow phones: lower the resolution rather than the frame rate
      if (s.dt > 0.034) slow += 1; else slow = Math.max(0, slow - 0.5);
      if (slow > 45 && dpr > 0.8) { dpr = Math.max(0.8, dpr * 0.8); slow = 0; const w = bw, h = bh; bw = 0; size(w, h); }
    }
  };
}

try {
  const canvas = document.getElementById("glCanvas");
  window.Scene3D = build(canvas);
  canvas.addEventListener("webglcontextlost", () => { window.Scene3D = null; });
  document.body.classList.add("has-3d");
} catch (err) {
  // No WebGL: canvas.js keeps drawing the 2D view
  console.warn("3D view unavailable, using 2D", err);
}
