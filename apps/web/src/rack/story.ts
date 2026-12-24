/** What the rack looks like at each point of the scroll. `at` counts in sections: 2.35 is a third of the way into the third. */
export interface Pose {
  cam: [number, number, number];
  look: [number, number, number];
  fov: number;
  /** 0 = lamp follows the pointer, 1 = lamp lights everything */
  full: number;
  /** from, to, strength, axis */
  veil: [number, number, number, number];
  blue: number;
  fill: number;
  leak: number;
  valve: number;
  swap: number;
  level: number;
  needle: number;
  dial: number;
  rush: number;
  glyph: number;
  stream: number;
  seal: number;
  power: number;
}

const base: Pose = {
  cam: [0, -0.35, 7.6],
  look: [0, -0.86, 0],
  fov: 30,
  full: 0,
  veil: [0.8, 0.58, 1, 1],
  blue: 0,
  fill: 1,
  leak: 1,
  valve: 0,
  swap: 0,
  level: 0,
  needle: 0,
  dial: 0,
  rush: 0,
  glyph: 0,
  stream: 0,
  seal: 0,
  power: 1,
};
const RIGHT: Pose["veil"] = [0.37, 0.5, 1, 0];
const LEFT: Pose["veil"] = [0.64, 0.5, 1, 0];
const key = (at: number, from: Pose, change: Partial<Pose>) => ({ at, pose: { ...from, ...change } });

const hero = key(0, base, {});
const heroEnd = key(0.3, base, { cam: [0, -0.3, 7.4] });
// Planting: everything starts clear, the lamp opens to the whole page, dye goes in
const plant = key(0.95, base, {
  cam: [-3.1, 0.75, 8.2],
  look: [-2.45, 0.15, 0],
  full: 1,
  veil: RIGHT,
  fill: 0.02,
  leak: 0,
  valve: 1.571,
  glyph: 0,
});
const planted = key(1.4, plant.pose, { cam: [-3.0, 0.6, 7.4], look: [-2.4, 0.25, 0], fill: 1, glyph: 1 });
// The pipe: ride along with the mark
const pipe = key(2.0, planted.pose, {
  cam: [-0.05, -0.62, 3.1],
  look: [0.02, -0.72, 0],
  veil: LEFT,
  fill: 1,
  leak: 0.25,
  valve: 0,
  glyph: 1,
  stream: 1,
  power: 0.9,
});
const piped = key(2.45, pipe.pose, { cam: [0.35, -0.45, 3.5], look: [0.3, -0.5, 0], leak: 1 });
// The swap: nothing crosses, yet the level next door moves
const swap = key(3.0, piped.pose, {
  cam: [-1.75, 0.7, 6.0],
  look: [-1.62, 0.25, 0],
  veil: RIGHT,
  leak: 0,
  valve: 1.571,
  glyph: 0,
  stream: 0,
  swap: 0,
  level: 0,
  power: 1,
});
const swapped = key(3.45, swap.pose, { swap: 1, level: 0.62 });
// The gauge: the reply says no, the needle says otherwise
const gauge = key(4.0, swapped.pose, {
  cam: [-0.1, -0.2, 4.2],
  look: [0.05, -0.28, 0],
  veil: LEFT,
  swap: 0,
  level: 0,
  dial: 1,
  needle: 0.04,
  leak: 0,
  valve: 1.571,
});
const gauged = key(4.45, gauge.pose, { needle: 0.75, leak: 0.5 });
// The rush: every valve gives way
const rush = key(5.0, gauged.pose, {
  cam: [-1.6, 0.0, 7.6],
  look: [-1.75, -0.3, 0],
  veil: RIGHT,
  dial: 0,
  leak: 0,
  rush: 0,
});
const rushed = key(5.5, rush.pose, { cam: [-1.4, -0.15, 6.9], leak: 1, rush: 1 });
// The blueprint: glass becomes a drawing of what may flow where
const blue = key(6.05, rushed.pose, {
  cam: [0, -0.7, 17.5],
  look: [0, -0.8, 0],
  fov: 17,
  full: 0,
  veil: [0.68, 0.5, 1, 1],
  blue: 1,
  rush: 0,
  leak: 0,
  valve: 1.571,
});
const blued = key(6.45, blue.pose, { cam: [0, -0.7, 16.6] });
// Closed
const closed = key(7.0, blued.pose, {
  cam: [2.3, 0.25, 6.4],
  look: [1.7, 0.05, 0],
  fov: 30,
  veil: LEFT,
  blue: 0,
  seal: 1,
  fill: 1,
  full: 0,
});
const end = key(7.6, closed.pose, { cam: [2.0, 0.1, 6.0] });

export const STORY = [
  hero,
  heroEnd,
  plant,
  planted,
  pipe,
  piped,
  swap,
  swapped,
  gauge,
  gauged,
  rush,
  rushed,
  blue,
  blued,
  closed,
  end,
];

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export function poseAt(s: number): Pose {
  let i = STORY.length - 1;
  while (i > 0 && STORY[i].at > s) i--;
  const a = STORY[i];
  const b = STORY[Math.min(i + 1, STORY.length - 1)];
  let t = b.at > a.at ? Math.min(1, Math.max(0, (s - a.at) / (b.at - a.at))) : 0;
  t = t * t * (3 - 2 * t);
  const out = {} as Record<string, number | number[]>;
  for (const k of Object.keys(a.pose) as (keyof Pose)[]) {
    const x = a.pose[k];
    const y = b.pose[k];
    out[k] = Array.isArray(x) ? x.map((v, j) => mix(v, (y as number[])[j], t)) : mix(x, y as number, t);
  }
  // text sides swap mid-flight, so blending the veil's numbers would sweep it across the rack
  if (a.pose.veil.join() !== b.pose.veil.join()) {
    const side = t < 0.5 ? a.pose.veil : b.pose.veil;
    out.veil = [side[0], side[1], side[2] * Math.abs(t * 2 - 1), side[3]];
  }
  return out as unknown as Pose;
}

/** On tall screens the text sits below the rack, so the camera steps back and up instead of sideways. */
export function forTallScreen(p: Pose, s: number): Pose {
  const focus = [0, 0, -1.15, 0, -0.55, 0, -0.55, 0, 0][Math.min(8, Math.max(0, Math.round(s)))];
  const wide = p.blue > 0.5;
  const dist = (p.cam[2] - p.look[2]) * (wide ? 1.75 : s < 0.5 ? 1.12 : 1.32);
  const x = s < 0.5 ? 0 : wide ? 0 : mix(p.look[0], focus, 0.75);
  const drop = dist * Math.tan((p.fov * Math.PI) / 360) * (wide ? 0.1 : 0.42);
  return {
    ...p,
    cam: [x + (p.cam[0] - p.look[0]) * 0.5, p.cam[1] - drop, dist],
    look: [x, p.look[1] - drop + (s < 0.5 ? 0.35 : 0), 0],
    veil: wide ? [0, 1, 0, 1] : [0.72, 0.46, 1, 1],
  };
}
