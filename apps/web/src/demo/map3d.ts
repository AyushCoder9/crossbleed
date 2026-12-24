import * as THREE from "three";

export interface MapNode {
  id: string;
  label: string;
  sheet: 0 | 1 | 2;
  color?: string;
}
export interface MapThread {
  from: string;
  via: string;
  to: string;
  color: string;
  open: boolean;
  person: string;
}
export interface MapView {
  focus(person: string | null): void;
  dispose(): void;
}

const SHEET_Y = [1.25, 0, -1.25];

/** Three sheets of glass: people, pages, data. A thread of light joins them wherever somebody can reach something. */
export function createMap(
  canvas: HTMLCanvasElement,
  labels: HTMLElement,
  nodes: MapNode[],
  threads: MapThread[],
  calm: boolean,
): MapView {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(30, 1, 0.1, 50);
  const world = new THREE.Group();
  scene.add(world);
  const time = { value: 0 };
  const rise = { value: 0 };

  const glass = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.AdditiveBlending,
    uniforms: { uTime: time },
    vertexShader:
      "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
    fragmentShader: `varying vec2 vUv; uniform float uTime;
      void main(){ vec2 g = abs(fract(vUv * vec2(24.0, 12.0) - 0.5) - 0.5) / fwidth(vUv * vec2(24.0, 12.0)); float line = 1.0 - min(min(g.x, g.y), 1.0);
        vec2 e = min(vUv, 1.0 - vUv); float edge = 1.0 - smoothstep(0.0, 0.006, min(e.x, e.y * 0.5));
        float sweep = smoothstep(0.06, 0.0, abs(fract(uTime * 0.12) * 1.4 - 0.2 - vUv.x));
        float a = 0.05 + line * 0.10 + edge * 0.8 + sweep * 0.10; gl_FragColor = vec4(vec3(0.45, 0.36, 1.0) * a, 1.0); }`,
  });
  const plane = new THREE.PlaneGeometry(6.4, 2.7).rotateX(-Math.PI / 2);
  for (const y of SHEET_Y) {
    const m = new THREE.Mesh(plane, glass);
    m.position.y = y - 0.03;
    world.add(m);
  }

  const place = new Map<string, THREE.Vector3>();
  for (const sheet of [0, 1, 2] as const) {
    const mine = nodes.filter((n) => n.sheet === sheet);
    const rows = mine.length > 6 ? 2 : 1;
    const per = Math.ceil(mine.length / rows);
    mine.forEach((n, i) => {
      const row = Math.floor(i / per);
      const inRow = Math.min(per, mine.length - row * per);
      place.set(
        n.id,
        new THREE.Vector3((((i % per) + 0.5) / inRow - 0.5) * 5.9, SHEET_Y[sheet], rows === 1 ? 0 : row ? 0.72 : -0.72),
      );
    });
  }
  const dot = new THREE.SphereGeometry(0.05, 20, 14);
  const tags = nodes.map((n) => {
    const m = new THREE.Mesh(dot, new THREE.MeshBasicMaterial({ color: n.color ?? "#ecebf5" }));
    m.position.copy(place.get(n.id)!);
    world.add(m);
    const el = document.createElement("span");
    el.textContent = n.label;
    labels.append(el);
    return { n, el, at: place.get(n.id)! };
  });

  const seen = new Map<string, { t: MapThread; mesh: THREE.Mesh; mat: THREE.ShaderMaterial; people: Set<string> }>();
  const strand = (a: string, b: string, t: MapThread) => {
    const key = `${a}>${b}>${t.open}`;
    const old = seen.get(key);
    if (old) return void old.people.add(t.person);
    const p = place.get(a),
      q = place.get(b);
    if (!p || !q) return;
    const curve = new THREE.CubicBezierCurve3(
      p,
      new THREE.Vector3(p.x, (p.y + q.y) / 2, p.z),
      new THREE.Vector3(q.x, (p.y + q.y) / 2, q.z),
      q,
    );
    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      uniforms: {
        uTime: time,
        uRise: rise,
        uColor: { value: new THREE.Color().setStyle(t.color, THREE.LinearSRGBColorSpace) },
        uOn: { value: 1 },
        uOpen: { value: t.open ? 1 : 0 },
        uSeed: { value: seen.size * 0.37 },
      },
      vertexShader:
        "varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }",
      fragmentShader: `varying vec2 vUv; uniform float uTime, uRise, uOn, uOpen, uSeed; uniform vec3 uColor;
        void main(){ if (vUv.x > uRise * 1.6) discard; float pulse = smoothstep(0.16, 0.0, abs(fract(vUv.x - uTime * mix(0.12, 0.4, uOpen) - uSeed) - 0.5));
          gl_FragColor = vec4(uColor * (mix(0.22, 0.75, uOpen) + pulse * 0.8) * mix(0.05, 1.0, uOn), 1.0); }`,
    });
    const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 36, t.open ? 0.02 : 0.008, 6), mat);
    world.add(mesh);
    seen.set(key, { t, mesh, mat, people: new Set([t.person]) });
  };
  for (const t of threads) {
    strand(t.from, t.via, t);
    strand(t.via, t.to, t);
  }

  let turn = -0.32,
    lift = 0.42,
    drag: { x: number; y: number } | null = null,
    raf = 0,
    last = performance.now(),
    touched = false;
  let focused: string | null = null;
  const down = (e: PointerEvent) => {
    drag = { x: e.clientX, y: e.clientY };
    touched = true;
    canvas.setPointerCapture(e.pointerId);
  };
  const move = (e: PointerEvent) => {
    if (!drag) return;
    turn += (e.clientX - drag.x) * 0.006;
    lift = Math.min(1.2, Math.max(0.08, lift + (e.clientY - drag.y) * 0.004));
    drag = { x: e.clientX, y: e.clientY };
  };
  const up = () => {
    drag = null;
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "ArrowLeft") turn -= 0.15;
    else if (e.key === "ArrowRight") turn += 0.15;
    else return;
    touched = true;
    e.preventDefault();
  };
  canvas.addEventListener("pointerdown", down);
  canvas.addEventListener("pointermove", move);
  canvas.addEventListener("pointerup", up);
  canvas.addEventListener("pointercancel", up);
  canvas.addEventListener("keydown", key);
  const v = new THREE.Vector3();
  const frame = () => {
    raf = requestAnimationFrame(frame);
    const now = performance.now(),
      dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const w = canvas.clientWidth,
      h = canvas.clientHeight;
    if (!w || document.hidden) return;
    if (
      canvas.width !== Math.round(w * renderer.getPixelRatio()) ||
      canvas.height !== Math.round(h * renderer.getPixelRatio())
    )
      renderer.setSize(w, h, false);
    if (!calm) time.value += dt;
    rise.value = calm ? 1 : Math.min(1, rise.value + dt * 0.8);
    if (!touched && !calm) turn = -0.32 + Math.sin(time.value * 0.22) * 0.28;
    world.scale.y = 0.02 + 0.98 * (1 - (1 - rise.value) ** 3);
    camera.aspect = w / h;
    const far = Math.max(8.6, 13.2 / camera.aspect);
    camera.position.set(
      Math.sin(turn) * Math.cos(lift) * far,
      Math.sin(lift) * far,
      Math.cos(turn) * Math.cos(lift) * far,
    );
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    renderer.render(scene, camera);
    for (const t of tags) {
      v.copy(t.at)
        .setY(t.at.y * world.scale.y)
        .project(camera);
      const on =
        !focused ||
        t.n.id === focused ||
        (t.n.sheet !== 0 &&
          [...seen.values()].some((s) => s.people.has(focused!) && (s.t.via === t.n.id || s.t.to === t.n.id)));
      t.el.style.transform = `translate(-50%, 0) translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h + 8}px)`;
      t.el.style.opacity = String(rise.value * (on ? 1 : 0.18));
    }
  };
  frame();
  return {
    focus(person) {
      focused = person;
      for (const s of seen.values()) s.mat.uniforms.uOn.value = !person || s.people.has(person) ? 1 : 0;
    },
    dispose() {
      cancelAnimationFrame(raf);
      for (const [n, f] of [
        ["pointerdown", down],
        ["pointermove", move],
        ["pointerup", up],
        ["pointercancel", up],
      ] as const)
        canvas.removeEventListener(n, f);
      canvas.removeEventListener("keydown", key);
      scene.traverse((o) => {
        if (o instanceof THREE.Mesh) {
          o.geometry.dispose();
          (o.material as THREE.Material).dispose();
        }
      });
      labels.replaceChildren();
      renderer.dispose();
    },
  };
}
