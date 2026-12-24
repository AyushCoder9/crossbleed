// Throwaway: glass vessels of dyed water. Daylight hides the dye; the pointer is a UV lamp that reveals it.
import * as THREE from "three/webgpu";
import { Fn, uniform, instancedArray, instanceIndex, vec2, vec3, vec4, float, hash, time, mx_noise_vec3, smoothstep, length, sin, cos, uv, mix, select, pass, normalView, positionViewDirection } from "three/tsl";
import { bloom } from "three/addons/tsl/display/BloomNode.js";

const params = new URLSearchParams(location.search);
const N = +(params.get("n") ?? 90000), TUBES = 5, GAP = 1.15, RADIUS = 0.36;
const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: params.has("webgl") });
renderer.setPixelRatio(2);
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
document.body.append(renderer.domElement);
await renderer.init();

const scene = new THREE.Scene();
const night = +(params.get("night") ?? 1);
scene.background = new THREE.Color(night ? "#0a0814" : "#dfe8e8");
const camera = new THREE.PerspectiveCamera(32, innerWidth / innerHeight, 0.1, 50);
const narrow = innerWidth < innerHeight, aimX = narrow ? -0.5 * GAP : 0;
camera.position.set(aimX, 0.35, 8.4);
camera.lookAt(aimX, 0.1, 0);

// studio light made from a few glowing panels, so the glass has something to reflect
const env = new THREE.Scene(); env.background = new THREE.Color(night ? "#1a1626" : "#c9d6d8");
for (const [x, y, z, w, ht, c, k] of [[0, 6, 0, 8, 8, "#ffffff", night ? 0.6 : 5], [-6, 1, 3, 2, 7, "#cfe6ff", night ? 1.4 : 6], [6, 1, 2, 2, 7, night ? "#7a5cff" : "#fff3e0", night ? 2.2 : 5]]) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(w, ht), new THREE.MeshBasicMaterial({ color: new THREE.Color(c).multiplyScalar(k), side: THREE.DoubleSide }));
  m.position.set(x, y, z);
  m.lookAt(0, 0, 0);
  env.add(m);
}
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(env, 0.04).texture;

const rim = float(1).sub(normalView.dot(positionViewDirection).abs()).pow(2.2);
const glass = new THREE.MeshPhysicalNodeMaterial({ color: night ? "#0d1020" : "#f4fbfb", roughness: 0.05, metalness: 0, envMapIntensity: night ? 1.6 : 1.2, transparent: true, depthWrite: false, side: THREE.DoubleSide });
glass.opacityNode = rim.mul(night ? 0.75 : 0.85).add(0.05);
if (night) glass.emissiveNode = vec3(0.32, 0.36, 0.75).mul(rim.pow(2.0)).mul(0.55);
const curve = new THREE.CatmullRomCurve3([[0, -1.74], [0.2, -1.73], [0.37, -1.62], [0.43, -1.4], [0.43, -0.4], [0.43, 0.9], [0.41, 1.25], [0.3, 1.52], [0.185, 1.7], [0.17, 1.9], [0.19, 1.98], [0.225, 2.02]].map(p => new THREE.Vector3(p[0], p[1], 0)));
const profile = curve.getPoints(90).map(p => new THREE.Vector2(Math.max(p.x, 0), p.y));
for (let i = 0; i < TUBES; i++) {
  const m = new THREE.Mesh(new THREE.LatheGeometry(profile, 96), glass);
  m.position.x = (i - 2) * GAP;
  scene.add(m);
}
const pipe = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([-2, -1, 0, 1, 2].map(i => new THREE.Vector3(i * GAP, -1.05 + 0.12 * (i % 2), 0))), 80, 0.07, 16), glass);
scene.add(pipe);

const brass = new THREE.MeshStandardNodeMaterial({ color: night ? "#d8b06a" : "#b8924a", metalness: 0.55, roughness: 0.35, emissive: new THREE.Color(night ? "#6b4d1c" : "#000000") });
const valve = new THREE.Group(); valve.position.set(-0.5 * GAP, -0.99, 0);
const body = new THREE.Mesh(new THREE.CylinderGeometry(0.13, 0.13, 0.16, 48), brass); body.rotation.x = Math.PI / 2;
const handle = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.07, 0.06), brass); handle.position.z = 0.12;
valve.add(body, handle); scene.add(valve);
const key = new THREE.DirectionalLight("#ffffff", night ? 1.2 : 2.5); key.position.set(-3, 4, 5); scene.add(key);

const pos = instancedArray(N, "vec3");
const lamp = uniform(new THREE.Vector3(+(params.get("lx") ?? -0.55), -0.35, 0.35));
const lampOn = uniform(+(params.get("lamp") ?? 1));
const tubeOf = float(instanceIndex).mod(TUBES).toVar();
// one grain in 25 from vessel 1 has bled into vessel 2
const homeX = Fn(() => {
  const t = float(instanceIndex).mod(TUBES), strayed = float(instanceIndex).div(TUBES).floor().mod(25).lessThan(1).and(t.equal(1));
  return select(strayed, float(2), t).sub(2).mul(GAP);
});
const seed = Fn(() => {
  const a = hash(instanceIndex).mul(6.2832), r = hash(instanceIndex.add(7919)).sqrt().mul(RADIUS), y = hash(instanceIndex.add(104729)).mul(2.9).sub(1.55);
  pos.element(instanceIndex).assign(vec3(homeX().add(cos(a).mul(r)), y, sin(a).mul(r)));
})().compute(N);
const step = Fn(() => {
  const p = pos.element(instanceIndex), cx = homeX();
  // curl of noise: a swirl that never squeezes grains together
  const q = p.mul(1.5).add(vec3(0, time.mul(0.12), 0)), e = 0.12, N3 = v => mx_noise_vec3(v);
  const dx = N3(q.add(vec3(e, 0, 0))).sub(N3(q.sub(vec3(e, 0, 0)))), dy = N3(q.add(vec3(0, e, 0))).sub(N3(q.sub(vec3(0, e, 0)))), dz = N3(q.add(vec3(0, 0, e))).sub(N3(q.sub(vec3(0, 0, e))));
  const n = vec3(dy.z.sub(dz.y), dz.x.sub(dx.z), dx.y.sub(dy.x)).div(2 * e);
  const moved = p.add(n.mul(0.0035)).toVar();
  const d = vec2(moved.x.sub(cx), moved.z), k = float(RADIUS).div(length(d).max(RADIUS));
  p.assign(vec3(cx.add(d.x.mul(k)), moved.y.clamp(-1.6, 1.35), d.y.mul(k)));
})().compute(N);

const DYES = ["#2f6bff", "#ff2d8a", "#c8ff1a", "#ff8a1f", "#a855ff"].map(c => new THREE.Color(c));
const dye = Fn(() => {
  const t = float(instanceIndex).mod(TUBES);
  const c = i => vec3(DYES[i].r, DYES[i].g, DYES[i].b);
  return select(t.lessThan(0.5), c(0), select(t.lessThan(1.5), c(1), select(t.lessThan(2.5), c(2), select(t.lessThan(3.5), c(3), c(4)))));
});
const ink = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: night ? THREE.AdditiveBlending : THREE.NormalBlending });
const at = pos.toAttribute();
ink.positionNode = at;
ink.scaleNode = float(night ? 0.03 : 0.034);
const lit = smoothstep(1.75, 0.2, length(at.sub(lamp))).mul(lampOn);
const soft = smoothstep(0.5, 0.0, length(uv().sub(0.5)));
ink.colorNode = vec4(dye().mul(mix(float(1), float(2.2), lit)), soft.mul(night ? mix(float(0.035), float(0.5), lit) : mix(float(0.012), float(0.62), lit)));
const sprites = new THREE.Sprite(ink);
sprites.count = N;
sprites.frustumCulled = false;
scene.add(sprites);

await renderer.computeAsync(seed);
for (let i = 0; i < 40; i++) await renderer.computeAsync(step);
const scenePass = pass(scene, camera), color = scenePass.getTextureNode();
const post = new THREE.RenderPipeline(renderer);
post.outputNode = night ? color.add(bloom(color, 0.55, 0.5, 0.55)) : color;
post.render();

const gpuDone = async () => {
  const d = renderer.backend.device;
  if (d) return d.queue.onSubmittedWorkDone();
  const gl = renderer.backend.gl;
  gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
};
window.measure = async frames => {
  const t = [];
  for (let i = 0; i < frames; i++) {
    const s = performance.now();
    lamp.value.x += Math.sin(i / 20) * 0.001;
    renderer.compute(step);
    post.render();
    await gpuDone();
    t.push(performance.now() - s);
  }
  t.sort((a, b) => a - b);
  return { backend: renderer.backend.isWebGPUBackend ? "WebGPU" : "WebGL2", grains: N, size: `${innerWidth}x${innerHeight} @2x`, medianMs: +t[t.length >> 1].toFixed(1), p95Ms: +t[Math.floor(t.length * 0.95)].toFixed(1) };
};
window.throughput = async frames => {                      // total time for many frames, so per-frame timer quirks cancel out
  await gpuDone(); const s = performance.now();
  for (let i = 0; i < frames; i++) { renderer.compute(step); post.render(); if (i % 8 === 7) await gpuDone(); }
  await gpuDone(); return { backend: renderer.backend.isWebGPUBackend ? "WebGPU" : "WebGL2", grains: N, size: `${innerWidth}x${innerHeight} @2x`, msPerFrame: +((performance.now() - s) / frames).toFixed(2) };
};
window.database = async () => {
  const s = performance.now();
  const { PGlite } = await import("@electric-sql/pglite");
  const d = new PGlite();
  await d.waitReady;
  const ready = performance.now() - s;
  await d.exec("create table t(id int, team int); insert into t select g, g % 4 from generate_series(1, 1000) g");
  const c = performance.now();
  await d.clone();
  return { startMs: Math.round(ready), cloneMs: Math.round(performance.now() - c), version: (await d.query("show server_version")).rows[0].server_version };
};
window.ready = true;
