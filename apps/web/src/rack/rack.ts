import { encodeMark } from "@crossbleed/core";
import * as THREE from "three";
import { SHOPS } from "@/lib/shops";
import * as S from "./shaders";
import { forTallScreen, type Pose, poseAt } from "./story";

const GAP = 1.15;
const PIPE_Y = -1.0;
const LEVEL = 0.95;
const X = (i: number) => (i - 2) * GAP;
const rgb = (hex: string) => {
  const n = Number.parseInt(hex.slice(1), 16);
  return new THREE.Vector3((n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};
/** Tileable noise with three independent channels, built slice by slice so the page never freezes. */
async function noiseVolume(size: number) {
  const data = new Uint8Array(size ** 3 * 4);
  const hash = (x: number, y: number, z: number, c: number) => {
    let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(z, 2147483647) ^ Math.imul(c + 1, 1274126177);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
  };
  const lattice = new Map<string, Float32Array>();
  const grid = (n: number, c: number) => {
    const k = `${n}:${c}`;
    let g = lattice.get(k);
    if (!g) {
      g = new Float32Array(n ** 3);
      for (let z = 0; z < n; z++)
        for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) g[(z * n + y) * n + x] = hash(x, y, z, c * 31 + n);
      lattice.set(k, g);
    }
    return g;
  };
  const sample = (u: number, v: number, w: number, n: number, c: number) => {
    const g = grid(n, c);
    const px = u * n,
      py = v * n,
      pz = w * n;
    const x0 = px | 0,
      y0 = py | 0,
      z0 = pz | 0;
    const f = (t: number) => t * t * t * (t * (t * 6 - 15) + 10);
    const fx = f(px - x0),
      fy = f(py - y0),
      fz = f(pz - z0);
    const x1 = (x0 + 1) % n,
      y1 = (y0 + 1) % n,
      z1 = (z0 + 1) % n;
    const at = (x: number, y: number, z: number) => g[(z * n + y) * n + x];
    const l = (a: number, b: number, t: number) => a + (b - a) * t;
    return l(
      l(l(at(x0, y0, z0), at(x1, y0, z0), fx), l(at(x0, y1, z0), at(x1, y1, z0), fx), fy),
      l(l(at(x0, y0, z1), at(x1, y0, z1), fx), l(at(x0, y1, z1), at(x1, y1, z1), fx), fy),
      fz,
    );
  };
  let i = 0;
  let mark = performance.now();
  for (let z = 0; z < size; z++) {
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const u = x / size,
          v = y / size,
          w = z / size;
        for (let c = 0; c < 3; c++) {
          const n = sample(u, v, w, 5, c) * 0.55 + sample(u, v, w, 11, c) * 0.29 + sample(u, v, w, 23, c) * 0.16;
          data[i++] = Math.max(0, Math.min(255, ((n - 0.5) * 1.75 + 0.5) * 255));
        }
        data[i++] = 255;
      }
    if (performance.now() - mark > 10) {
      await new Promise((r) => setTimeout(r));
      mark = performance.now();
    }
  }
  const t = new THREE.Data3DTexture(data, size, size, size);
  t.format = THREE.RGBAFormat;
  t.minFilter = t.magFilter = THREE.LinearFilter;
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping;
  t.unpackAlignment = 1;
  t.needsUpdate = true;
  return t;
}

function canvasTexture(w: number, h: number, draw: (c: CanvasRenderingContext2D) => void, mips = false) {
  const el = document.createElement("canvas");
  el.width = w;
  el.height = h;
  const c = el.getContext("2d")!;
  c.fillStyle = "#000";
  c.fillRect(0, 0, w, h);
  c.fillStyle = c.strokeStyle = "#fff";
  c.textAlign = "center";
  c.textBaseline = "middle";
  draw(c);
  const t = new THREE.CanvasTexture(el);
  t.generateMipmaps = mips;
  t.minFilter = mips ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  return t;
}

export interface Rack {
  /** position in the story, in sections */
  goTo(s: number, now?: boolean): void;
  /** pointer in CSS pixels, or null to let the lamp drift */
  point(at: { x: number; y: number } | null): void;
  /** Demo mode: the rack shows a real result instead of the story. */
  setLab(state: LabState | null): void;
  setUv(on: boolean): void;
  setCalm(on: boolean): void;
  pause(on: boolean): void;
  dispose(): void;
}
export interface LabState {
  /** 0 to 1, how much dye has gone in */
  fill: number;
  /** light the whole rack */
  lit: boolean;
  /** shop -> the shop whose data it can reach, both 1 to 5 */
  leaks: Record<number, number>;
}
export interface RackOptions {
  canvas: HTMLCanvasElement;
  monoFont: string;
  /** called every frame with the lamp's circle in CSS pixels, so text can light up with the scene */
  onLamp(x: number, y: number, r: number): void;
  /** the device cannot draw this fast enough, even at the lowest resolution */
  onTooSlow?(): void;
}

export async function createRack({ canvas, monoFont, onLamp, onTooSlow }: RackOptions): Promise<Rack> {
  const phone = matchMedia("(max-width: 720px)").matches || matchMedia("(pointer: coarse)").matches;
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    alpha: false,
    powerPreference: "high-performance",
  });
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace; // shaders already write screen colours
  renderer.sortObjects = true;
  const maxRatio = Math.min(devicePixelRatio, phone ? 1.5 : 2);
  let ratio = Math.min(maxRatio, phone ? 1.25 : 1.75);

  const noise = await noiseVolume(phone ? 40 : 56);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 60);
  const day = SHOPS.map((s) => rgb(s.uv));
  const PINK = day[1];

  const shared = {
    uRes: { value: new THREE.Vector2(1, 1) },
    uLamp: { value: new THREE.Vector2() },
    uLampR: { value: 1 },
    uSoft: { value: 10 },
    uTime: { value: 0 },
    uVeil: { value: new THREE.Vector4(0, 1, 0, 0) },
    uBlue: { value: 0 },
    uNoise: { value: noise },
    uPower: { value: 1 },
    uGap: { value: GAP },
  };
  type U = Record<string, { value: unknown }>;
  const material = (vert: string, frag: string, u: U = {}, more: THREE.ShaderMaterialParameters = {}) =>
    new THREE.ShaderMaterial({
      vertexShader: vert,
      fragmentShader: frag,
      uniforms: { ...shared, ...u },
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
      ...more,
    });
  const add = (
    g: THREE.BufferGeometry,
    m: THREE.Material,
    order: number,
    x = 0,
    y = 0,
    z = 0,
    parent: THREE.Object3D = scene,
  ) => {
    const mesh = new THREE.Mesh(g, m);
    mesh.position.set(x, y, z);
    mesh.renderOrder = order;
    mesh.frustumCulled = false;
    parent.add(mesh);
    return mesh;
  };

  // --- backdrop
  const glow = { value: new THREE.Vector2() };
  const full = { value: 0 };
  add(
    new THREE.PlaneGeometry(2, 2),
    material(S.BACKDROP_VERT, S.BACKDROP_FRAG, { uGlow: glow, uFull: full }, { transparent: false, depthTest: false }),
    -10,
  );

  // --- vessels
  const outline = new THREE.CatmullRomCurve3(
    [
      [0, -1.75],
      [0.2, -1.74],
      [0.36, -1.64],
      [0.43, -1.42],
      [0.43, -0.4],
      [0.43, 0.9],
      [0.41, 1.25],
      [0.3, 1.52],
      [0.185, 1.7],
      [0.17, 1.9],
      [0.19, 1.98],
      [0.225, 2.02],
    ].map(([x, y]) => new THREE.Vector3(x, y, 0)),
  );
  const glassShape = new THREE.LatheGeometry(
    outline.getPoints(80).map((p) => new THREE.Vector2(Math.max(p.x, 0.0001), p.y)),
    80,
  );
  const waterProfile = [new THREE.Vector2(0.0001, -1.69)];
  for (let i = 1; i <= 14; i++) {
    const a = (i / 14) * (Math.PI / 2);
    waterProfile.push(new THREE.Vector2(0.395 * Math.sin(a), -1.42 - 0.27 * Math.cos(a)));
  }
  waterProfile.push(new THREE.Vector2(0.395, 1.6));
  const waterShape = new THREE.LatheGeometry(waterProfile, 64);
  const surfaceShape = new THREE.CircleGeometry(0.395, 56).rotateX(-Math.PI / 2);
  const haloShape = new THREE.PlaneGeometry(3.4, 5.6);
  const back = material(
    S.SOLID_VERT,
    S.GLASS_FRAG,
    { uBack: { value: 1 }, uRings: { value: 1 } },
    { side: THREE.BackSide },
  );
  const front = material(S.SOLID_VERT, S.GLASS_FRAG, { uBack: { value: 0 }, uRings: { value: 1 } });

  const vessels = SHOPS.map((_, i) => {
    const u = {
      uCam: { value: new THREE.Vector3() },
      uSeed: { value: i * 3.71 + 0.3 },
      uLevel: { value: LEVEL + [0.1, -0.12, 0.04, -0.2, 0.12][i] },
      uDye: { value: day[i].clone() },
      uForeign: { value: i ? day[i - 1].clone() : day[0].clone() },
      uLeak: { value: 0 },
      uFill: { value: 1 },
      uSide: { value: 1 },
      uAgitate: { value: 0 },
    };
    add(haloShape, material(S.SOLID_VERT, S.HALO_FRAG, { uDye: u.uDye }), 0, X(i), -0.2, -0.9);
    add(glassShape, back, 1, X(i));
    add(waterShape, material(S.SOLID_VERT, S.WATER_FRAG, u), 3, X(i));
    const surface = add(
      surfaceShape,
      material(S.SOLID_VERT, S.SURFACE_FRAG, { uDye: u.uDye, uFill: u.uFill }, { side: THREE.DoubleSide }),
      4,
      X(i),
    );
    add(glassShape, front, 6, X(i));
    return { u, surface, rest: u.uLevel.value };
  });

  // --- pipes and valves
  const metal = (base: string, rough = 0.3) => {
    const u = {
      uBase: { value: rgb(base) },
      uEmit: { value: PINK.clone() },
      uEmitOn: { value: 0 },
      uRough: { value: rough },
    };
    return { u, m: material(S.SOLID_VERT, S.METAL_FRAG, u, { depthWrite: true }) };
  };
  const steel = metal("#AEBBC2");
  const dark = metal("#55636D", 0.7);
  const pipeLength = GAP - 0.8;
  const pipeShape = new THREE.CylinderGeometry(0.088, 0.088, pipeLength, 40, 1, true);
  const flowShape = new THREE.CylinderGeometry(0.064, 0.064, pipeLength + 0.06, 32, 1, true);
  const collar = new THREE.CylinderGeometry(0.115, 0.115, 0.045, 48);
  const bolt = new THREE.CylinderGeometry(0.013, 0.013, 0.07, 6);
  const drum = new THREE.CylinderGeometry(0.168, 0.168, 0.15, 64).rotateX(Math.PI / 2);
  const ring = new THREE.TorusGeometry(0.168, 0.022, 20, 72);
  const bar = new THREE.CapsuleGeometry(0.026, 0.245, 8, 20).rotateZ(Math.PI / 2);
  const hub = new THREE.CylinderGeometry(0.05, 0.05, 0.05, 40).rotateX(Math.PI / 2);
  const valves = [0, 1, 2, 3].map((i) => {
    const x = X(i) + GAP / 2;
    const u = { uDye: { value: day[i].clone() }, uFlow: { value: 0 }, uSpeed: { value: 0 }, uSeed: { value: i * 1.3 } };
    add(pipeShape, back, 1, x, PIPE_Y).rotation.z = -Math.PI / 2;
    add(flowShape, material(S.SOLID_VERT, S.FLOW_FRAG, u), 2, x, PIPE_Y).rotation.z = -Math.PI / 2;
    add(pipeShape, front, 6, x, PIPE_Y).rotation.z = -Math.PI / 2;
    for (const side of [-1, 1]) {
      add(collar, steel.m, 5, x + side * (pipeLength / 2 - 0.02), PIPE_Y).rotation.z = Math.PI / 2;
      for (let b = 0; b < 6; b++) {
        const a = (b / 6) * Math.PI * 2;
        add(
          bolt,
          dark.m,
          5,
          x + side * (pipeLength / 2 - 0.02),
          PIPE_Y + Math.cos(a) * 0.095,
          Math.sin(a) * 0.095,
        ).rotation.z = Math.PI / 2;
      }
    }
    const group = new THREE.Group();
    group.position.set(x, PIPE_Y, 0.03);
    scene.add(group);
    add(drum, dark.m, 7, 0, 0, 0, group);
    add(ring, steel.m, 7, 0, 0, 0.075, group);
    const lit = metal("#E9EEF0", 0.15);
    lit.u.uEmit.value = day[i].clone();
    const handle = new THREE.Group();
    handle.position.z = 0.1;
    group.add(handle);
    add(bar, lit.m, 8, 0, 0, 0, handle);
    add(hub, steel.m, 8, 0, 0, 0.02, handle);
    return { u, handle, lit: lit.u };
  });

  // --- grains: visible depth in the water, and the few that crossed
  const N = phone ? 1000 : 2300;
  const rand = new Float32Array(N * 4).map(() => Math.random());
  const home = new Float32Array(N * 2);
  for (let i = 0; i < N; i++) {
    home[i * 2] = i % 5;
    home[i * 2 + 1] = i % 5 < 4 && Math.random() < 0.2 ? 1 : 0;
  }
  const grainShape = new THREE.BufferGeometry();
  grainShape.setAttribute("position", new THREE.BufferAttribute(new Float32Array(N * 3), 3));
  grainShape.setAttribute("aRand", new THREE.BufferAttribute(rand, 4));
  grainShape.setAttribute("aHome", new THREE.BufferAttribute(home, 2));
  const grainU = {
    uPixel: { value: 1 },
    uStrayA: { value: new THREE.Vector4() },
    uFillAll: { value: 1 },
    uDyes: { value: day.map((d) => d.clone()) },
    uRush: { value: 0 },
  };
  const grains = new THREE.Points(grainShape, material(S.GRAIN_VERT, S.GRAIN_FRAG, grainU));
  grains.renderOrder = 5;
  grains.frustumCulled = false;
  scene.add(grains);

  // --- the hologram: a real mark for shop 2, column 7 (customer.email)
  const LETTERS = "abcdefghijklmnopqrstuvwxyz234567";
  const atlas = canvasTexture(
    1024,
    512,
    (c) => {
      c.font = `700 92px ${monoFont}, monospace`;
      [...LETTERS].forEach((l, i) => {
        c.fillText(l.toUpperCase(), (i % 8) * 128 + 64, Math.floor(i / 8) * 128 + 68);
      });
    },
    true,
  );
  const glyphShape = new THREE.InstancedBufferGeometry();
  const quad = new THREE.PlaneGeometry(1, 1);
  glyphShape.index = quad.index;
  glyphShape.setAttribute("position", quad.getAttribute("position"));
  glyphShape.setAttribute("uv", quad.getAttribute("uv"));
  const marks = [encodeMark(2, 7), encodeMark(2, 8), encodeMark(2, 9)];
  const glyphs = new Float32Array(
    marks.flatMap((m, copy) => [...m].flatMap((l, slot) => [LETTERS.indexOf(l), slot, copy, Math.random()])),
  );
  glyphShape.setAttribute("aGlyph", new THREE.InstancedBufferAttribute(glyphs, 4));
  glyphShape.instanceCount = 36;
  const glyphU = {
    uAtlas: { value: atlas },
    uDye: { value: PINK.clone() },
    uStream: { value: 0 },
    uShow: { value: 0 },
    uScroll: { value: 0 },
  };
  const holo = add(glyphShape, material(S.GLYPH_VERT, S.GLYPH_FRAG, glyphU, { side: THREE.DoubleSide }), 9);

  // --- the gauge
  const face = canvasTexture(512, 512, (c) => {
    c.translate(256, 256);
    for (let i = 0; i <= 20; i++) {
      const a = Math.PI / 2 + 2.2 - (i / 20) * 4.4,
        big = i % 5 === 0;
      c.lineWidth = big ? 7 : 3;
      c.beginPath();
      c.moveTo(Math.cos(a) * 200, -Math.sin(a) * 200);
      c.lineTo(Math.cos(a) * (big ? 162 : 180), -Math.sin(a) * (big ? 162 : 180));
      c.stroke();
      if (big) {
        c.font = `700 34px ${monoFont}, monospace`;
        c.fillText(String(i / 5), Math.cos(a) * 128, -Math.sin(a) * 128);
      }
    }
    c.font = `400 25px ${monoFont}, monospace`;
    c.fillText("ROWS CHANGED", 0, 118);
  });
  const dialU = { uFace: { value: face }, uNeedle: { value: 0 }, uEmit: { value: PINK.clone() } };
  const dial = new THREE.Group();
  dial.position.set(X(1) + GAP / 2, -0.12, 0.62);
  scene.add(dial);
  add(
    new THREE.CircleGeometry(0.4, 72),
    material(S.SOLID_VERT, S.DIAL_FRAG, dialU, { depthWrite: true }),
    10,
    0,
    0,
    0.02,
    dial,
  );
  add(new THREE.TorusGeometry(0.415, 0.035, 24, 96), steel.m, 10, 0, 0, 0.02, dial);
  add(new THREE.CylinderGeometry(0.42, 0.42, 0.1, 72).rotateX(Math.PI / 2), dark.m, 10, 0, 0, -0.05, dial);
  add(new THREE.CylinderGeometry(0.03, 0.03, 0.72, 24), steel.m, 9, 0, -0.62, -0.06, dial);

  // --- the seal
  const sealU = { uTilt: { value: new THREE.Vector2() }, uShow: { value: 0 } };
  const seal = add(
    new THREE.PlaneGeometry(1.25, 1.25),
    material(S.SOLID_VERT, S.SEAL_FRAG, sealU, { side: THREE.DoubleSide }),
    12,
    X(2) + 0.18,
    0.05,
    0.72,
  );

  // --- state
  let target = 0,
    at = 0,
    uv = false,
    calm = false,
    paused = false,
    raf = 0,
    last = performance.now(),
    clock = 0;
  let pointer: { x: number; y: number } | null = null;
  const lamp = { x: innerWidth * 0.5, y: innerHeight * 0.34 };
  const tilt = new THREE.Vector2();
  let lab: LabState | null = null;
  const labNow = { fill: 0, lit: 0, into: [0, 0, 0, 0, 0] };
  let uvOn = 0,
    width = 0,
    height = 0;
  const v = new THREE.Vector3();
  const swapDye = new THREE.Vector3(0.96, 0.93, 1);

  const resize = () => {
    width = canvas.clientWidth;
    height = canvas.clientHeight;
    renderer.setPixelRatio(ratio);
    renderer.setSize(width, height, false);
    renderer.getDrawingBufferSize(shared.uRes.value);
    camera.aspect = width / height;
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  resize();

  // Quality follows the device: measure, then lower or raise the resolution one step at a time.
  let slow = 0,
    fast = 0;
  let crawling = 0;
  const adapt = (dt: number) => {
    crawling = dt > 0.09 ? crawling + 1 : 0;
    if (crawling > 14) return onTooSlow?.();
    slow = dt > 0.024 ? slow + 1 : Math.max(0, slow - 1);
    fast = dt < 0.0175 ? fast + 1 : 0;
    if (slow > 24 && ratio > 0.7) {
      ratio = Math.max(0.7, ratio * 0.82);
      slow = 0;
      resize();
    } else if (fast > 400 && ratio < maxRatio) {
      ratio = Math.min(maxRatio, ratio * 1.12);
      fast = 0;
      resize();
    }
  };

  /** A valve is open when any leak has to pass through it. */
  const labFlow = (valve: number) =>
    Math.max(
      0,
      ...labNow.into.map((v, i) => {
        const from = lab?.leaks[i + 1];
        return from && Math.min(from - 1, i) <= valve && valve < Math.max(from - 1, i) ? v : 0;
      }),
    );
  const labPose = (dt: number): Pose => {
    const k = calm ? 1 : 1 - Math.exp(-dt * 2.2);
    labNow.fill += (lab!.fill - labNow.fill) * k;
    labNow.lit += ((lab!.lit ? 1 : 0) - labNow.lit) * k * 1.6;
    labNow.into = labNow.into.map((v, i) => v + ((lab!.leaks[i + 1] ? 1 : 0) - v) * k);
    const half = Math.tan((24 * Math.PI) / 360);
    const z = Math.max(1.98 / half, 2.72 / (half * (width / height)));
    return {
      ...poseAt(0),
      cam: [0, 0.25, z],
      look: [0, 0.08, 0],
      fov: 24,
      veil: [0, 1, 0, 1],
      fill: labNow.fill,
      leak: 0,
    };
  };
  const apply = (pose: Pose, dt: number) => {
    const tall = width / height < 0.95;
    const p = tall && !lab ? forTallScreen(pose, at) : pose;
    const t = clock;
    camera.fov = p.fov;
    camera.position.set(p.cam[0] + tilt.x * 0.16, p.cam[1] + tilt.y * 0.09, p.cam[2]);
    camera.lookAt(p.look[0], p.look[1], p.look[2]);
    camera.updateProjectionMatrix();

    const scale = shared.uRes.value.x / width;
    const r0 =
      (lab ? Math.min(width * 0.21, 150) : Math.min(Math.max(width * 0.165, 130), 290)) +
      (calm ? 0 : Math.sin(t * 1.3) * 2);
    const cover = Math.hypot(width, height) * 1.15;
    const open = Math.max(p.full, uvOn, labNow.lit);
    const r = r0 + (cover - r0) * open ** 1.6;
    shared.uLamp.value.set(lamp.x * scale, (height - lamp.y) * scale);
    shared.uLampR.value = r * scale;
    shared.uSoft.value = Math.max(2.5, r0 * 0.035) * scale;
    full.value = Math.min(1, open * 1.5);
    onLamp(lamp.x, lamp.y, r);

    shared.uTime.value = t;
    shared.uBlue.value = p.blue;
    shared.uPower.value = p.power;
    shared.uVeil.value.set(...p.veil);
    v.set(X(1.5), -0.3, 0).project(camera);
    glow.value.set((v.x * 0.5 + 0.5) * shared.uRes.value.x, (v.y * 0.5 + 0.5) * shared.uRes.value.y);

    vessels.forEach((q, i) => {
      // only the second valve leaks, until the rush opens all of them
      const mine = i === 2 ? p.leak : i > 0 ? p.rush * 0.8 : 0;
      q.u.uLeak.value = mine;
      q.u.uFill.value = Math.min(1, Math.max(0, p.fill * 1.6 - i * 0.12));
      q.u.uAgitate.value = p.rush;
      q.u.uLevel.value = q.rest + (i === 2 ? p.level - p.level * 0.45 : 0) + (calm ? 0 : Math.sin(t * 0.9 + i) * 0.006);
      if (lab) {
        const from = lab.leaks[i + 1];
        if (from) {
          q.u.uForeign.value.copy(day[from - 1]);
          q.u.uSide.value = from > i + 1 ? -1 : 1;
        }
        q.u.uLeak.value = labNow.into[i];
      }
      q.surface.position.y = q.u.uLevel.value;
      q.u.uCam.value.set(camera.position.x - X(i), camera.position.y, camera.position.z);
    });
    vessels[1].u.uDye.value.copy(PINK).lerp(swapDye, p.swap);
    valves.forEach((q, i) => {
      const flow = lab ? labFlow(i) : i === 1 ? p.leak : p.rush;
      const flutter = p.rush > 0.02 && !calm ? Math.sin(t * 21 + i * 2) * 0.3 * p.rush : 0;
      q.handle.rotation.z = lab
        ? (Math.PI / 2) * (1 - flow)
        : (i === 1 ? p.valve * (1 - p.rush) : (Math.PI / 2) * (1 - p.rush)) + flutter;
      q.u.uFlow.value = flow;
      q.u.uSpeed.value -= dt * (0.12 + p.rush * 0.7);
      q.lit.uEmitOn.value = flow * 0.85;
    });
    grainU.uPixel.value = shared.uRes.value.y;
    if (lab) grainU.uStrayA.value.set(0, 0, 0, 0);
    else grainU.uStrayA.value.set(p.rush, p.leak, p.rush, p.rush);
    grainU.uFillAll.value = p.fill;
    grainU.uRush.value = p.rush;
    glyphU.uShow.value = p.glyph;
    glyphU.uStream.value = p.stream;
    glyphU.uScroll.value = at * 1.4;
    holo.visible = p.glyph > 0.01;
    dial.visible = p.dial > 0.01;
    dial.scale.setScalar(Math.max(0.001, p.dial));
    dial.rotation.y = tilt.x * 0.25 + (1 - p.dial) * 1.2;
    dialU.uNeedle.value = p.needle + (p.dial > 0.5 && !calm ? Math.sin(t * 9) * 0.006 : 0);
    seal.visible = p.seal > 0.01;
    sealU.uShow.value = Math.min(1, p.seal * 1.8);
    seal.scale.setScalar(2.1 - 1.1 * p.seal);
    seal.rotation.set(-tilt.y * 0.35, tilt.x * 0.45 + (1 - p.seal) * 1.6, -0.12 + (1 - p.seal) * 0.6);
    sealU.uTilt.value.set(tilt.x * 0.8 + (calm ? 0 : Math.sin(t * 0.4) * 0.18), tilt.y * 0.8);
  };

  const frame = () => {
    raf = requestAnimationFrame(frame);
    const now = performance.now();
    const gap = now - last;
    const dt = Math.min(0.12, gap / 1000);
    last = now;
    if (paused || document.hidden || !width) return;
    if (gap < 1500) adapt(dt); // a longer gap means the tab was asleep
    if (!calm) clock += dt;
    at += (target - at) * (calm ? 1 : 1 - Math.exp(-dt * 7));
    uvOn += ((uv ? 1 : 0) - uvOn) * (calm ? 1 : 1 - Math.exp(-dt * 4.5));
    // the lamp drifts across the leak until somebody takes it
    const tall = width / height < 0.95;
    const rest = { x: width * (tall ? 0.5 : 0.505), y: height * (tall ? 0.3 : 0.33) };
    const goal =
      pointer ??
      (calm
        ? rest
        : {
            x: rest.x + Math.sin(clock * 0.45) * width * (tall ? 0.16 : 0.09),
            y: rest.y + Math.sin(clock * 0.7) * height * 0.035,
          });
    const k = 1 - Math.exp(-dt * (pointer ? 13 : 2));
    lamp.x += (goal.x - lamp.x) * k;
    lamp.y += (goal.y - lamp.y) * k;
    tilt.x += ((lamp.x / width) * 2 - 1 - tilt.x) * 0.05;
    tilt.y += (1 - (lamp.y / height) * 2 - tilt.y) * 0.05;
    apply(lab ? labPose(dt) : poseAt(at), dt);
    renderer.render(scene, camera);
  };
  apply(poseAt(0), 0);
  await renderer.compileAsync(scene, camera);
  frame();

  return {
    goTo(s, now) {
      target = s;
      if (now) at = s;
    },
    point(p) {
      pointer = p;
    },
    setLab(state) {
      lab = state;
    },
    setUv(on) {
      uv = on;
    },
    setCalm(on) {
      calm = on;
    },
    pause(on) {
      paused = on;
    },
    dispose() {
      cancelAnimationFrame(raf);
      observer.disconnect();
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh || o instanceof THREE.Points) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
      noise.dispose();
      atlas.dispose();
      face.dispose();
      renderer.dispose();
    },
  };
}

/** Browsers without a graphics chip still claim WebGL and then draw a frame a second. */
export function canDraw3d(): boolean {
  const gl = document.createElement("canvas").getContext("webgl2", { failIfMajorPerformanceCaveat: true });
  if (!gl) return false;
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const name = String(gl.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER));
  gl.getExtension("WEBGL_lose_context")?.loseContext();
  return !/swiftshader|llvmpipe|software|basic render/i.test(name);
}
