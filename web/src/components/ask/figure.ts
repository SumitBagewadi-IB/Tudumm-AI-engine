// The Tudumm character in real 3D, built from shapes in code: no model file to download and every part can move.
import * as T from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Mood, Mouth, View } from "./look";

const V = (x: number, y: number, z: number) => new T.Vector3(x, y, z);
const mix = T.MathUtils.lerp;
/** The same hair every time. */
const dice = (seed: number) => () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;

/** Round on top, full cheeks, a small chin. */
function shape(x: number, y: number, z: number): T.Vector3 {
  const low = Math.max(0, -y);
  const cheek = Math.exp(-((y + 0.34) ** 2) / 0.1) * 0.055;
  const k = 1 + cheek - low ** 3 * 0.1;
  return V(x * k * 1.02, y * 0.95, z * (1 + cheek * 0.5 - low ** 2 * 0.06) * 0.94);
}
/** How far forward the face is at a point. */
function faceZ(x: number, y: number): number {
  let z = 0.9;
  for (let i = 0; i < 12; i++) {
    // walk along the ball until its shaped point sits over (x, y)
    const d = V(x, y, z).normalize();
    const p = shape(d.x, d.y, d.z);
    const fix = V(x + (x - p.x), y + (y - p.y), p.z);
    const q = shape(...(fix.normalize().toArray() as [number, number, number]));
    z = q.z;
    if (Math.hypot(q.x - x, q.y - y) < 0.004) break;
  }
  return z;
}

function headShape(): T.BufferGeometry {
  const g = new T.SphereGeometry(1, 96, 72);
  const p = g.attributes.position as T.BufferAttribute;
  const c = new Float32Array(p.count * 3);
  const base = new T.Color("#cd8a62"), warm = new T.Color("#d9523a"), t = new T.Color();
  for (let i = 0; i < p.count; i++) {
    const [x, y, z] = [p.getX(i), p.getY(i), p.getZ(i)];
    const s = shape(x, y, z);
    p.setXYZ(i, s.x, s.y, s.z);
    const near = (a: number, b: number, r: number) => (z > 0 ? Math.exp(-((x - a) ** 2 + (y - b) ** 2) / r) : 0);
    t.copy(base).lerp(warm, Math.min(0.62, 0.55 * (near(0.56, -0.36, 0.035) + near(-0.56, -0.36, 0.035)) + 0.3 * near(0, -0.2, 0.012)));
    c.set([t.r, t.g, t.b], i * 3);
  }
  g.setAttribute("color", new T.BufferAttribute(c, 3));
  g.computeVertexNormals();
  return g;
}

/** One lock of hair: a curved, flattened strand that ends in a point. */
function lock(a: T.Vector3, b: T.Vector3, c: T.Vector3, out: T.Vector3, w: number, tone: number): T.BufferGeometry {
  const curve = new T.QuadraticBezierCurve3(a, b, c);
  const N = 12, M = 8;
  const pos: number[] = [], col: number[] = [], idx: number[] = [];
  const dark = new T.Color("#22130e"), light = new T.Color("#58351f"), k = new T.Color();
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    const p = curve.getPoint(t), along = curve.getTangent(t);
    const side = V(0, 0, 0).crossVectors(along, out).normalize();
    const up = V(0, 0, 0).crossVectors(side, along).normalize();
    const r = w * Math.min(1, 0.62 + t * 2) * Math.pow(1 - t, 0.72);
    for (let j = 0; j < M; j++) {
      const f = (j / M) * Math.PI * 2;
      const q = p.clone().addScaledVector(side, Math.cos(f) * r).addScaledVector(up, Math.sin(f) * r * 0.5);
      pos.push(q.x, q.y, q.z);
      k.copy(dark).lerp(light, Math.max(0, Math.min(1, tone + t * 0.38 + Math.sin(f) * 0.12)));
      col.push(k.r, k.g, k.b);
      if (i < N) {
        const [o, n] = [i * M + j, i * M + ((j + 1) % M)];
        idx.push(o, n, o + M, n, n + M, o + M);
      }
    }
  }
  const g = new T.BufferGeometry();
  g.setAttribute("position", new T.Float32BufferAttribute(pos, 3));
  g.setAttribute("color", new T.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

function hair(): T.BufferGeometry {
  const r = dice(4242);
  const all: T.BufferGeometry[] = [];
  const crown = V(0.12, 1, -0.12).normalize();
  const N = 230;
  for (let i = 0; i < N; i++) {
    const y = 1 - (2 * (i + 0.5)) / N, a = i * 2.399963;
    const s = Math.sqrt(1 - y * y);
    const n = V(Math.cos(a) * s, y, Math.sin(a) * s);
    const front = n.z > 0.1;
    // hairline: high in front, down to the neck at the back
    if (front ? n.y < 0.6 : n.y < (n.z > -0.25 ? 0.12 : -0.42)) continue;
    const root = shape(n.x, n.y, n.z).multiplyScalar(1.0);
    const away = n.clone().sub(crown).projectOnPlane(n);
    if (away.length() < 0.08) away.set(r() - 0.5, 0, 0.6);
    away.normalize().applyAxisAngle(n, 0.55 + (r() - 0.5) * 0.9);
    const top = Math.max(0, n.y - 0.55);
    const len = 0.42 + r() * 0.2;
    const lift = 0.1 + top * 0.5 * (0.5 + r() * 0.9);
    const mid = root.clone().addScaledVector(away, len * 0.5).addScaledVector(n, lift + 0.07);
    const tip = root.clone().addScaledVector(away, len).addScaledVector(n, lift * (0.5 + r() * 1.1) + (n.y < 0.4 ? 0.04 + r() * 0.1 : 0));
    all.push(lock(root.clone().multiplyScalar(0.985), mid, tip, n, 0.15 + r() * 0.05, 0.08 + r() * 0.22));
  }
  // the fringe, swept to one side
  for (let i = 0; i < 15; i++) {
    const u = i / 14;
    const x = mix(-0.8, 0.84, u);
    const n = V(x * 0.9, 0.74 - Math.abs(x) * 0.12, Math.sqrt(Math.max(0.05, 1 - x * x * 0.81 - 0.45))).normalize();
    const root = shape(n.x, n.y, n.z);
    const tx = x * 1.02 + 0.13 + (r() - 0.5) * 0.1, ty = 0.33 + Math.abs(x) * -0.16 + (r() - 0.5) * 0.14;
    const e = V(tx, ty, Math.sqrt(Math.max(0.04, 1 - tx * tx * 0.9 - ty * ty)) * 0.94);
    const o = e.clone().normalize();
    all.push(lock(root, root.clone().lerp(e, 0.5).addScaledVector(o, 0.2), e.addScaledVector(o, 0.06 + r() * 0.05), o, 0.15 + r() * 0.04, 0.14 + r() * 0.2));
  }
  // tufts that won't lie down
  for (const [x, z, tx, ty, tz] of [[0.02, 0.15, 0.26, 1.4, 0.3], [-0.2, 0.1, -0.1, 1.33, 0.34], [0.2, 0, 0.5, 1.28, 0.16], [-0.36, 0, -0.5, 1.22, 0.14]] as const)
    all.push(lock(V(x, 0.88, z), V((x + tx) / 2 - 0.06, (0.95 + ty) / 2 + 0.06, (z + tz) / 2), V(tx, ty, tz), V(0, 0.3, 1), 0.16, 0.2));
  return mergeGeometries(all)!;
}

/** Soft round light, used for glows and sparkles. */
function dot(stops: [number, string][], star = false): T.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = c.height = 128;
  const g = c.getContext("2d")!;
  const r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  stops.forEach(([a, s]) => r.addColorStop(a, s));
  g.fillStyle = r;
  if (star) {
    g.beginPath();
    g.moveTo(64, 0);
    for (const [cx, cy, x, y] of [[68, 60, 128, 64], [68, 68, 64, 128], [60, 68, 0, 64], [60, 60, 64, 0]] as const) g.quadraticCurveTo(cx, cy, x, y);
    g.fill();
  } else g.fillRect(0, 0, 128, 128);
  const t = new T.CanvasTexture(c);
  t.colorSpace = T.SRGBColorSpace;
  return t;
}

/** How open, how wide and how round the lips are, and how much they smile. */
type Lips = [open: number, wide: number, round: number, smile: number];
const LIPS: Record<Mouth, Lips> = { 0: [0, 0.62, 0, 0.55], 1: [0.34, 0.6, 0.2, 0.4], 2: [0.92, 0.72, 0.1, 0.7], 3: [0.6, 0.3, 1, 0.1], 4: [0.4, 0.86, 0, 0.75] };
const SMILE: Lips = [0.62, 0.9, 0, 1];

function paintLips(g: CanvasRenderingContext2D, [open, wide, round, smile]: Lips) {
  const [W, H] = [512, 320];
  g.clearRect(0, 0, W, H);
  const w = mix(70, 200, wide), cx = W / 2, cy = 120;
  const corner = cy - smile * 30 * (1 - round), top = cy + smile * 16 * (1 - round) - round * 26 * open, low = cy + 14 + open * 128 + smile * 14;
  const path = () => {
    g.beginPath();
    g.moveTo(cx - w, corner);
    g.bezierCurveTo(cx - w * 0.55, top, cx + w * 0.55, top, cx + w, corner);
    g.bezierCurveTo(cx + w * mix(0.72, 1, round), low, cx - w * mix(0.72, 1, round), low, cx - w, corner);
    g.closePath();
  };
  if (open > 0.08) {
    g.save();
    path();
    g.clip();
    const d = g.createLinearGradient(0, corner, 0, low);
    d.addColorStop(0, "#2a0a10");
    d.addColorStop(1, "#7a2230");
    g.fillStyle = d;
    g.fillRect(0, 0, W, H);
    // tongue, then the upper teeth
    g.fillStyle = "#e27a7c";
    g.beginPath();
    g.ellipse(cx, low - 6, w * 0.55, 34 * open + 8, 0, 0, 7);
    g.fill();
    if (round < 0.6) {
      g.fillStyle = "#fffaf2";
      g.beginPath();
      g.moveTo(cx - w, corner - 30);
      g.lineTo(cx + w, corner - 30);
      g.lineTo(cx + w * 0.86, corner + 14);
      g.quadraticCurveTo(cx, top + 30 + 22 * Math.min(1, open * 2), cx - w * 0.86, corner + 14);
      g.fill();
    }
    g.restore();
    g.lineWidth = 9;
    g.strokeStyle = "#a8513f";
    path();
    g.stroke();
  } else {
    g.lineWidth = 12;
    g.lineCap = "round";
    g.strokeStyle = "#8a3b2e";
    g.beginPath();
    g.moveTo(cx - w, corner);
    g.quadraticCurveTo(cx, cy + smile * 62, cx + w, corner);
    g.stroke();
  }
}

export interface Figure {
  set(x: { mood?: Mood; mouth?: Mouth | null; wave?: boolean; view?: View }): void;
  size(w: number, h: number): void;
  look(x: number, y: number): void;
  /** Draws the moment `t` seconds in. */
  draw(t: number, dt: number): void;
  end(): void;
}

export function makeFigure(canvas: HTMLCanvasElement): Figure {
  const gl = new T.WebGLRenderer({ canvas, alpha: true, antialias: true, powerPreference: "low-power" });
  gl.toneMapping = T.ACESFilmicToneMapping;
  gl.toneMappingExposure = 0.86;
  gl.shadowMap.enabled = true;
  const scene = new T.Scene();
  const pm = new T.PMREMGenerator(gl);
  const room = new RoomEnvironment();
  const env = pm.fromScene(room, 0.04);
  scene.environment = env.texture;
  scene.environmentIntensity = 0.34;
  const cam = new T.PerspectiveCamera(24, 1, 1, 40);

  const key = new T.DirectionalLight("#fff0dc", 2.3);
  key.position.set(2.6, 4.2, 6);
  key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024);
  Object.assign(key.shadow.camera, { left: -2.6, right: 2.6, top: 2, bottom: -3.6, near: 1, far: 16 });
  key.shadow.radius = 5;
  key.shadow.normalBias = 0.03;
  const rim = new T.DirectionalLight("#58b4ff", 2.6);
  rim.position.set(4, 2.5, -4.5);
  const rim2 = new T.DirectionalLight("#ffb648", 2.2);
  rim2.position.set(-4.5, 1.5, -3);
  const glow = new T.PointLight("#ffc35a", 5, 4.5, 1.6);
  glow.position.set(-1.75, 0.0, 1.1);
  scene.add(key, rim, rim2, glow);

  const mat = (color: string, roughness = 0.6, more: T.MeshPhysicalMaterialParameters = {}) => new T.MeshPhysicalMaterial({ color, roughness, ...more });
  const skin = mat("#cd8a62", 0.52, { sheen: 0.3, sheenColor: new T.Color("#ffb08c"), sheenRoughness: 0.5 });
  const face = mat("#ffffff", 0.52, { vertexColors: true, sheen: 0.3, sheenColor: new T.Color("#ffb08c"), sheenRoughness: 0.5 });
  const cloth = mat("#0f6a66", 0.86, { sheen: 1, sheenColor: new T.Color("#7fe0d4"), sheenRoughness: 0.45 });
  const trim = mat("#1f968b", 0.85, { sheen: 1, sheenColor: new T.Color("#b6fff4"), sheenRoughness: 0.5 });
  const jean = mat("#2c3c63", 0.9, { sheen: 0.6, sheenColor: new T.Color("#8fa8e0") });
  const white = mat("#f4f5f8", 0.45, { clearcoat: 0.3 });
  const gold = mat("#f5b021", 0.28, { metalness: 0.55, emissive: new T.Color("#b36a00"), emissiveIntensity: 0.35 });
  const dark = mat("#3a4356", 0.35, { metalness: 0.5, clearcoat: 0.6 });
  const hairy = mat("#ffffff", 0.46, { vertexColors: true, sheen: 0.7, sheenColor: new T.Color("#c98a5a"), sheenRoughness: 0.35, side: T.DoubleSide });
  const lash = mat("#1b0f0b", 0.6);

  const put = (parent: T.Object3D, g: T.BufferGeometry, m: T.Material, x = 0, y = 0, z = 0) => {
    const o = new T.Mesh(g, m);
    o.position.set(x, y, z);
    o.castShadow = o.receiveShadow = true;
    parent.add(o);
    return o;
  };
  const group = (parent: T.Object3D, x = 0, y = 0, z = 0) => {
    const o = new T.Group();
    o.position.set(x, y, z);
    parent.add(o);
    return o;
  };
  const tube = (pts: T.Vector3[], r: number, n = 24) => new T.TubeGeometry(new T.CatmullRomCurve3(pts), n, r, 12);

  const root = group(scene);
  /* ---------- body ---------- */
  const body = group(root);
  const coat = put(body, new T.LatheGeometry([[0, -2.16], [0.5, -2.17], [0.62, -2.12], [0.66, -1.98], [0.65, -1.7], [0.58, -1.35], [0.48, -1.1], [0.36, -0.96], [0.2, -0.88]].map(([x, y]) => new T.Vector2(x, y)), 48), cloth);
  coat.scale.z = 0.78;
  const hem = put(body, new T.TorusGeometry(0.6, 0.075, 14, 48), trim, 0, -2.13, 0);
  hem.rotation.x = Math.PI / 2;
  hem.scale.y = 0.78;
  const hood = put(body, new T.TorusGeometry(0.42, 0.15, 16, 48), trim, 0, -1.02, -0.03);
  hood.rotation.x = Math.PI / 2 + 0.16;
  hood.scale.set(1.08, 0.94, 0.9);
  put(body, new T.CylinderGeometry(0.2, 0.24, 0.4, 24), skin, 0, -0.98, 0);
  const pocket = put(body, new RoundedBoxGeometry(0.66, 0.34, 0.1, 5, 0.05), cloth, 0, -1.86, 0.475);
  pocket.rotation.x = -0.03;
  for (const s of [-1, 1]) {
    put(body, tube([V(s * 0.15, -1.1, 0.42), V(s * 0.17, -1.25, 0.49), V(s * 0.155, -1.42, 0.5)], 0.02), gold);
    put(body, new T.CapsuleGeometry(0.03, 0.05, 4, 10), gold, s * 0.155, -1.45, 0.5);
    // legs and shoes
    put(body, new T.CapsuleGeometry(0.235, 0.34, 8, 24), jean, s * 0.285, -2.36, 0);
    const cuff = put(body, new T.TorusGeometry(0.205, 0.05, 10, 28), jean, s * 0.285, -2.68, 0);
    cuff.rotation.x = Math.PI / 2;
    const shoe = group(body, s * 0.3, -2.84, 0.1);
    shoe.rotation.y = s * 0.2;
    put(shoe, new T.SphereGeometry(0.27, 32, 24), white).scale.set(0.92, 0.72, 1.45);
    put(shoe, new T.SphereGeometry(0.2, 24, 18), trim, 0, 0.12, -0.12).scale.set(1, 0.7, 1);
    put(shoe, new T.CylinderGeometry(0.262, 0.27, 0.09, 40), gold, 0, -0.17, 0).scale.z = 1.5;
    for (const i of [0, 1, 2]) put(shoe, new T.CapsuleGeometry(0.018, 0.16, 4, 8), trim, 0, 0.175 - i * 0.035, 0.07 + i * 0.085).rotation.z = Math.PI / 2;
  }
  const mark = group(body, 0, -1.68, 0.525);
  put(mark, new T.SphereGeometry(0.06, 24, 18), gold, 0.06, 0.02, 0).scale.z = 0.35;
  put(mark, new T.SphereGeometry(0.036, 24, 18), gold, -0.06, -0.03, 0).scale.z = 0.35;

  /* ---------- arms: shoulder, elbow, hand ---------- */
  const arm = (s: 1 | -1) => {
    const shoulder = group(body, s * 0.45, -1.2, 0.02);
    put(shoulder, new T.SphereGeometry(0.2, 24, 18), cloth);
    put(shoulder, new T.CapsuleGeometry(0.17, 0.3, 8, 24), cloth, 0, -0.24, 0);
    const elbow = group(shoulder, 0, -0.46, 0);
    put(elbow, new T.SphereGeometry(0.17, 24, 18), cloth);
    put(elbow, new T.CapsuleGeometry(0.155, 0.2, 8, 24), cloth, 0, -0.19, 0);
    put(elbow, new T.TorusGeometry(0.125, 0.05, 12, 28), trim, 0, -0.36, 0).rotation.x = Math.PI / 2;
    const hand = group(elbow, 0, -0.47, 0);
    put(hand, new T.SphereGeometry(0.135, 24, 18), skin, 0, -0.02, 0).scale.set(1, 1.05, 0.62);
    const fingers = [0, 1, 2, 3].map((i) => {
      const f = group(hand, (i - 1.5) * 0.066, -0.12, 0);
      put(f, new T.CapsuleGeometry(0.036, i === 1 || i === 2 ? 0.11 : 0.08, 6, 14), skin, 0, -0.05, 0);
      f.rotation.z = (i - 1.5) * 0.14;
      return f;
    });
    const thumb = put(hand, new T.CapsuleGeometry(0.042, 0.09, 6, 14), skin, -s * 0.135, -0.02, 0.03);
    thumb.rotation.z = -s * 0.85;
    return { shoulder, elbow, hand, fingers };
  };
  const show = arm(-1), free = arm(1);
  show.shoulder.rotation.set(-0.42, 0, -0.88);
  show.elbow.rotation.set(-0.5, 0, -0.42);
  show.hand.rotation.set(-0.2, 1.35, -0.35);

  /* ---------- head ---------- */
  const head = group(root, 0, -0.86, 0);
  const skull = group(head, 0, 0.9, 0);
  put(skull, headShape(), face);
  const nose = put(skull, new T.SphereGeometry(0.1, 24, 18), mat("#d27d55", 0.45), 0, -0.2, faceZ(0, -0.2) + 0.015);
  nose.scale.set(1.05, 0.8, 0.8);
  put(skull, hair(), hairy);
  put(skull, new T.SphereGeometry(1.005, 48, 32, 0, Math.PI * 2, 0, 1.0), mat("#22130e", 0.8)).rotation.x = -0.32;

  const irisShape = new T.SphereGeometry(1, 40, 44, 0, Math.PI * 2, 0, 0.66);
  {
    const p = irisShape.attributes.uv as T.BufferAttribute;
    const c = new Float32Array(p.count * 3);
    const [a, b, d, k] = [new T.Color("#8a4a1c"), new T.Color("#c98238"), new T.Color("#2c1409"), new T.Color()];
    for (let i = 0; i < p.count; i++) {
      const r = 1 - p.getY(i), low = 0.5 - 0.5 * Math.cos((p.getX(i) - 0.0) * Math.PI * 2);
      if (r < 0.5) k.set("#070404");
      else if (r > 0.9) k.copy(d);
      else k.copy(a).lerp(b, low * (1 - Math.abs(r - 0.7) * 2.5));
      c.set([k.r, k.g, k.b], i * 3);
    }
    irisShape.setAttribute("color", new T.BufferAttribute(c, 3));
  }
  const wet = mat("#fbf8f4", 0.12, { clearcoat: 1, clearcoatRoughness: 0.04 });
  const irisM = mat("#ffffff", 0.2, { vertexColors: true, clearcoat: 1, clearcoatRoughness: 0.03, polygonOffset: true, polygonOffsetFactor: -2 });
  const shine = new T.MeshBasicMaterial({ color: "#ffffff" });
  const eyes = [-1, 1].map((s) => {
    const e = group(skull, s * 0.37, 0.02, 0.66);
    e.rotation.y = s * 0.13;
    e.scale.set(0.98, 1.16, 1);
    const R = 0.27;
    put(e, new T.SphereGeometry(R, 40, 32), wet).castShadow = false;
    const ball = group(e);
    const iris = put(ball, irisShape, irisM);
    iris.scale.setScalar(R * 1.006);
    iris.rotation.x = Math.PI / 2;
    iris.castShadow = false;
    const lights = group(e);
    for (const [x, y, r] of [[0.065, 0.085, 0.042], [-0.06, -0.07, 0.019]] as const) {
      const h = put(lights, new T.SphereGeometry(r, 16, 12), shine, x, y, Math.sqrt(R * R - x * x - y * y) + 0.006);
      h.castShadow = h.receiveShadow = false;
      h.scale.z = 0.3;
    }
    const lid = group(e);
    put(lid, new T.SphereGeometry(R * 1.055, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2), face.clone()).material.vertexColors = false;
    (lid.children[0] as T.Mesh<T.BufferGeometry, T.MeshPhysicalMaterial>).material.color.set("#bd7446");
    const line = put(lid, new T.TorusGeometry(R * 1.06, 0.02, 8, 40, Math.PI), lash);
    line.rotation.x = Math.PI / 2;
    const under = put(e, new T.SphereGeometry(R * 1.04, 40, 20, 0, Math.PI * 2, 0, Math.PI / 2), skin);
    under.rotation.x = Math.PI + 0.95;
    const brow = group(skull, s * 0.38, 0.42, faceZ(0.38, 0.42) + 0.035);
    brow.rotation.y = s * 0.36;
    put(brow, tube([V(-s * 0.2, -0.02, 0.01), V(0, 0.045, 0.03), V(s * 0.19, -0.015, -0.02)], 0.036), lash).scale.y = 1.15;
    return { ball, lights, lid, brow, s };
  });

  const lipsC = document.createElement("canvas");
  lipsC.width = 512;
  lipsC.height = 320;
  const lipsG = lipsC.getContext("2d")!;
  const lipsT = new T.CanvasTexture(lipsC);
  lipsT.colorSpace = T.SRGBColorSpace;
  lipsT.anisotropy = 4;
  const lipsP = new T.PlaneGeometry(0.84, 0.525, 28, 18);
  {
    const p = lipsP.attributes.position as T.BufferAttribute;
    for (let i = 0; i < p.count; i++) p.setZ(i, faceZ(p.getX(i), p.getY(i) - 0.52) + 0.006);
    lipsP.computeVertexNormals();
  }
  const lips = put(skull, lipsP, mat("#ffffff", 0.35, { map: lipsT, transparent: true, polygonOffset: true, polygonOffsetFactor: -3 }), 0, -0.52, 0);
  lips.castShadow = false;

  /* ---------- headphones ---------- */
  const band = put(skull, new T.TorusGeometry(1.17, 0.055, 14, 64, Math.PI), dark, 0, 0.02, -0.02);
  band.scale.set(1, 1.02, 1.5);
  const beats = [-1, 1].map((s) => {
    const cup = group(skull, s * 1.08, -0.06, -0.02);
    cup.rotation.z = Math.PI / 2;
    put(cup, new T.CylinderGeometry(0.27, 0.29, 0.16, 40), dark);
    put(cup, new T.TorusGeometry(0.22, 0.085, 14, 40), mat("#252b38", 0.9), 0, s * 0.1, 0).rotation.x = Math.PI / 2;
    put(cup, new T.TorusGeometry(0.255, 0.028, 10, 40), gold, 0, -s * 0.085, 0).rotation.x = Math.PI / 2;
    const d = put(cup, new T.SphereGeometry(0.14, 28, 20), gold, 0, -s * 0.09, 0);
    d.scale.y = 0.45;
    return d;
  });

  /* ---------- the chart over the hand ---------- */
  const chart = group(root, -1.78, -0.5, 0.62);
  chart.rotation.y = 0.24;
  const add = (map: T.Texture, color: string, size: number, opacity: number) => {
    const s = new T.Sprite(new T.SpriteMaterial({ map, color, transparent: true, opacity, blending: T.AdditiveBlending, depthWrite: false }));
    s.scale.setScalar(size);
    return s;
  };
  const soft = dot([[0, "rgba(255,255,255,.9)"], [0.3, "rgba(255,255,255,.35)"], [1, "rgba(255,255,255,0)"]]);
  const starT = dot([[0, "#ffffff"], [1, "#ffffff"]], true);
  const halo = add(soft, "#e89a2c", 1.9, 0.4), halo2 = add(soft, "#2f86d8", 2.3, 0.28);
  halo.position.set(0.1, 0, -0.3);
  halo2.position.set(-0.15, 0.15, -0.4);
  chart.add(halo2, halo);
  const green = mat("#12c474", 0.3, { emissive: new T.Color("#12b866"), emissiveIntensity: 0.4, clearcoat: 1 });
  const red = mat("#f0402f", 0.3, { emissive: new T.Color("#e03a2a"), emissiveIntensity: 0.35, clearcoat: 1 });
  const candles = ([[-0.44, -0.26, 0.22, 1], [-0.22, -0.08, 0.28, 1], [0, -0.12, 0.2, 0], [0.22, 0.1, 0.32, 1], [0.44, 0.16, 0.22, 0]] as const).map(([x, y, h, up]) => {
    const c = group(chart, x, y, 0);
    put(c, new RoundedBoxGeometry(0.12, h, 0.12, 4, 0.03), up ? green : red).castShadow = false;
    put(c, new T.CylinderGeometry(0.012, 0.012, h + 0.2, 8), up ? green : red).castShadow = false;
    return { c, y };
  });
  const lineM = new T.MeshBasicMaterial({ color: "#ffd873" });
  const lineG = tube([V(-0.58, -0.38, 0.12), V(-0.3, -0.06, 0.12), V(-0.06, 0.02, 0.12), V(0.2, 0.32, 0.12), V(0.56, 0.44, 0.12)], 0.018, 60);
  const line = put(chart, lineG, lineM);
  line.castShadow = line.receiveShadow = false;
  const sparks = Array.from({ length: 26 }, (_, i) => {
    const s = add(i % 3 ? soft : starT, i % 2 ? "#ffc14d" : "#6cc4ff", 0.1, 1);
    chart.add(s);
    return { s, a: i * 2.4, r: 0.35 + ((i * 7) % 11) / 18, v: 0.35 + ((i * 5) % 7) / 16, o: (i * 0.137) % 1 };
  });

  const floor = new T.Mesh(new T.PlaneGeometry(3, 1.5), new T.MeshBasicMaterial({ map: dot([[0, "rgba(0,0,0,.75)"], [0.5, "rgba(0,0,0,.32)"], [1, "rgba(0,0,0,0)"]]), transparent: true, depthWrite: false }));
  floor.rotation.x = -Math.PI / 2;
  floor.position.y = -3.06;
  root.add(floor);

  /* ---------- movement ---------- */
  let mood: Mood = "idle", mouth: Mouth | null = null, waving = false, view: View = "full";
  let [gx, gy, hx, hy] = [0, 0, 0, 0];
  let w = 0, nextBlink = 1.6, blink = 0, waveTill = 0, clock = 0, listenK = 0, thinkK = 0, joy = 0;
  const now: Lips = [...SMILE] as Lips;
  let painted = "";
  const aim = () => {
    const a = cam.aspect;
    const [cx, cy, tall, wide] = view === "full" ? [-0.5, -0.82, 4.9, 4.7] : view === "half" ? [-0.56, -0.3, 3.5, 4.3] : [0, 0.14, 2.9, 2.9];
    const h = Math.max(tall, wide / a);
    const d = h / 2 / Math.tan((cam.fov * Math.PI) / 360);
    cam.position.set(cx + 0.25, cy + 0.25, d);
    cam.lookAt(cx, cy, 0);
    chart.visible = view !== "head";
  };
  aim();

  return {
    set(x) {
      if (x.mood && x.mood !== mood) mood = x.mood;
      if (x.mouth !== undefined) mouth = x.mouth;
      if (x.wave !== undefined && x.wave !== waving) {
        waving = x.wave;
        if (waving) waveTill = clock + 3.4;
      }
      if (x.view && x.view !== view) {
        view = x.view;
        aim();
      }
    },
    size(wide, high) {
      gl.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
      gl.setSize(wide, high, false);
      cam.aspect = wide / high;
      cam.updateProjectionMatrix();
      aim();
    },
    look(x, y) {
      gx = x;
      gy = y;
    },
    draw(t, dt) {
      clock = t;
      const ease = (k: number) => 1 - Math.exp(-dt * k);
      const talking = mood === "talking";
      listenK = mix(listenK, mood === "listening" ? 1 : 0, ease(6));
      thinkK = mix(thinkK, mood === "thinking" ? 1 : 0, ease(6));
      joy = mix(joy, mood === "happy" ? 1 : 0, ease(5));
      hx = mix(hx, gx * (1 - thinkK), ease(5));
      hy = mix(hy, gy * (1 - thinkK), ease(5));
      const beat = talking ? Math.sin(t * 5.1) * 0.5 + Math.sin(t * 3.3) * 0.5 : 0;
      // breathing, a little sway, and nods while talking
      body.scale.set(1 + Math.sin(t * 1.7) * 0.006, 1 + Math.sin(t * 1.7) * 0.008, 1 + Math.sin(t * 1.7) * 0.014);
      root.rotation.y = Math.sin(t * 0.6) * 0.045 + hx * 0.1;
      root.position.y = Math.abs(Math.sin(t * 6)) * 0.1 * joy;
      head.position.y = -0.86 + Math.sin(t * 1.7 - 0.4) * 0.014;
      head.rotation.set(-hy * 0.22 + beat * 0.035 - thinkK * 0.12 + listenK * 0.06, hx * 0.42 - thinkK * 0.22 + (talking ? Math.sin(t * 1.3) * 0.07 : 0), Math.sin(t * 0.8) * 0.02 - listenK * 0.14 + thinkK * 0.1 + beat * 0.014);
      // eyes, lids, brows
      if (t > nextBlink) {
        blink = 1;
        nextBlink = t + (Math.random() < 0.18 ? 0.28 : 2.2 + Math.random() * 3);
      }
      blink = Math.max(0, blink - dt * 6.5);
      const shut = Math.sin(Math.min(1, blink) * Math.PI);
      for (const e of eyes) {
        e.ball.rotation.set(-hy * 0.3 - thinkK * 0.3, hx * 0.38 - thinkK * 0.34 + Math.sin(t * 0.37) * 0.02, 0);
        e.lid.rotation.x = mix(-0.98 + joy * 0.2 + hy * -0.1, 0.62, shut);
        e.lights.visible = shut < 0.55;
        e.brow.position.y = 0.42 + listenK * 0.06 + joy * 0.04 + (talking ? Math.max(0, beat) * 0.04 : 0) + (e.s > 0 ? thinkK * 0.1 : -thinkK * 0.02);
        e.brow.rotation.z = e.s * (-0.04 - thinkK * 0.06);
      }
      // lips follow the letters, smoothly
      const want = mouth !== null ? LIPS[mouth] : mood === "thinking" ? ([0.1, 0.3, 0.5, 0.1] as Lips) : mood === "listening" ? LIPS[0] : SMILE;
      for (let i = 0; i < 4; i++) now[i] = mix(now[i]!, want[i]!, ease(mouth !== null ? 22 : 9));
      const sig = now.map((n) => n.toFixed(2)).join();
      if (sig !== painted) {
        painted = sig;
        paintLips(lipsG, now);
        lipsT.needsUpdate = true;
      }
      // the free arm: waves hello, and talks with its hand
      w = mix(w, t < waveTill ? 1 : 0, ease(7));
      const g = talking ? 0.5 + 0.5 * Math.sin(t * 2.3) : 0;
      free.shoulder.rotation.set(mix(-0.06 - g * 0.3, -0.25, w), 0, mix(0.3 + g * 0.14, 2.05, w));
      free.elbow.rotation.set(mix(-0.28 - g * 1.0, -0.15, w), 0, mix(-0.12, 0.55 + Math.sin(t * 9) * 0.34, w));
      free.hand.rotation.set(0, mix(0.9, 0, w), 0);
      free.fingers.forEach((f) => (f.rotation.x = mix(-0.5, 0, w)));
      show.shoulder.rotation.z = -0.88 + Math.sin(t * 1.5) * 0.025;
      // the chart lives
      chart.position.y = -0.5 + Math.sin(t * 1.5) * 0.045;
      chart.rotation.y = 0.24 + Math.sin(t * 0.9) * 0.2;
      const busy = 1.3 + thinkK * 4;
      candles.forEach(({ c, y }, i) => {
        c.scale.y = 1 + Math.sin(t * busy + i * 1.3) * 0.22;
        c.position.y = y + Math.sin(t * busy * 0.7 + i) * 0.03;
      });
      lineG.setDrawRange(0, Math.floor(Math.min(1, ((t * 0.28) % 1.6) * 1.5) * (lineG.index!.count / 36)) * 36);
      for (const s of sparks) {
        const k = (t * s.v * (0.6 + thinkK) + s.o) % 1;
        const a = s.a + k * 4.2;
        s.s.position.set(Math.cos(a) * s.r * (1 - k * 0.35), -0.55 + k * 1.45, Math.sin(a) * s.r * 0.7);
        s.s.material.opacity = Math.sin(k * Math.PI);
        s.s.scale.setScalar(0.05 + Math.sin(k * Math.PI) * 0.11);
      }
      halo.material.opacity = 0.36 + Math.sin(t * 2.1) * 0.07 + thinkK * 0.15;
      beats.forEach((b) => b.scale.setScalar(1 + (talking || listenK > 0.5 ? Math.abs(Math.sin(t * 5)) * 0.16 : 0)));
      beats.forEach((b) => (b.scale.y *= 0.45));
      gl.render(scene, cam);
    },
    end() {
      scene.traverse((o) => {
        const m = o as T.Mesh;
        m.geometry?.dispose();
        for (const x of Array.isArray(m.material) ? m.material : m.material ? [m.material] : []) {
          (x as T.MeshBasicMaterial).map?.dispose();
          x.dispose();
        }
      });
      env.dispose();
      pm.dispose();
      room.dispose();
      gl.dispose();
    },
  };
}
