/** Colours are authored in sRGB and written straight to the screen, so nothing here converts colour spaces. */
export const COMMON = /* glsl */ `
precision highp float;
uniform vec2 uRes; uniform vec2 uLamp; uniform float uLampR; uniform float uSoft; uniform float uTime;
uniform vec4 uVeil;  // from, to, strength, axis (0 = left to right, 1 = top to bottom)
uniform float uBlue;
// 1 inside the lamp's circle, 0 in daylight
float uvMask() { return 1.0 - smoothstep(uLampR - uSoft, uLampR + uSoft, distance(gl_FragCoord.xy, uLamp)); }
// fades the rack where text sits
float veil() {
  float k = mix(gl_FragCoord.x / uRes.x, 1.0 - gl_FragCoord.y / uRes.y, uVeil.w);
  return mix(1.0, smoothstep(uVeil.x, uVeil.y, k), uVeil.z);
}
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
// a small photo studio: one overhead panel and two strip lights
float studio(vec3 r) {
  float top = smoothstep(0.62, 0.9, r.y) * 0.9;
  float left = smoothstep(0.13, 0.05, abs(r.x + 0.70)) * smoothstep(-0.75, -0.45, r.y) * smoothstep(0.8, 0.6, r.y);
  float right = smoothstep(0.07, 0.02, abs(r.x - 0.80)) * smoothstep(-0.6, -0.3, r.y) * smoothstep(0.7, 0.4, r.y);
  return top + left * 1.1 + right * 0.8;
}`;

export const BACKDROP_VERT = /* glsl */ `void main() { gl_Position = vec4(position.xy, 0.9999, 1.0); }`;
export const BACKDROP_FRAG = /* glsl */ `${COMMON}
uniform vec2 uGlow; uniform float uFull;
void main() {
  vec2 p = gl_FragCoord.xy / uRes;
  float m = uvMask(), d = distance(gl_FragCoord.xy, uLamp);
  vec3 day = mix(vec3(0.847, 0.886, 0.890), vec3(0.918, 0.941, 0.941), smoothstep(0.0, 0.75, p.y));
  float shelf = smoothstep(0.30, 0.0, p.y);
  day -= shelf * 0.035;
  vec3 night = vec3(0.031, 0.027, 0.059);
  float haze = exp(-pow(distance(gl_FragCoord.xy, uGlow) / (uRes.y * 0.55), 2.0));
  night += vec3(0.085, 0.055, 0.20) * haze;
  vec3 c = mix(day, night, m);
  // violet spill just outside the circle, and a hot rim on it
  float out_ = max(d - uLampR, 0.0);
  float spill = exp(-out_ / (uRes.y * 0.07)) * (1.0 - m) * (1.0 - uFull);
  c = mix(c, vec3(0.42, 0.30, 0.98), spill * 0.34);
  float rim = exp(-abs(d - uLampR) / (uRes.y * 0.004)) * (1.0 - uFull);
  c += vec3(0.45, 0.32, 1.0) * rim * 0.55;
  c += (ign(gl_FragCoord.xy) - 0.5) / 160.0;
  gl_FragColor = vec4(c, 1.0);
}`;

export const SOLID_VERT = /* glsl */ `
varying vec3 vN; varying vec3 vW; varying vec3 vL; varying vec2 vUv;
void main() {
  vUv = uv; vL = position;
  vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz;
  vN = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;

export const GLASS_FRAG = /* glsl */ `${COMMON}
varying vec3 vN; varying vec3 vW; varying vec3 vL;
uniform float uBack; uniform float uRings;
float line(float v, float w) { float f = fwidth(v); float g = abs(fract(v - 0.5) - 0.5); return 1.0 - smoothstep(f * w, f * (w + 1.0), g); }
void main() {
  vec3 V = normalize(cameraPosition - vW), N = normalize(vN);
  float nv = abs(dot(N, V)); if (dot(N, V) < 0.0) N = -N;
  float f = pow(1.0 - nv, 2.6), edge = pow(1.0 - nv, 7.0);
  float s = studio(reflect(-V, N)) * mix(1.0, 0.45, uBack);
  float m = uvMask();
  // daylight: clear glass on a bright wall reads by its dark edges
  vec3 dayC = mix(vec3(0.60, 0.70, 0.73), vec3(0.17, 0.27, 0.32), smoothstep(0.1, 0.95, f));
  float dayA = clamp(f * 0.62 + edge * 0.35 + 0.025, 0.0, 0.92) * mix(1.0, 0.55, uBack);
  vec4 day = vec4(dayC * dayA, dayA);
  float hi = s * (0.28 + 0.6 * f);
  day = day * (1.0 - hi * 0.8) + vec4(vec3(1.0) * hi * 0.8, hi * 0.8);
  // under the lamp: violet rim light and cool reflections
  vec3 n = vec3(0.36, 0.36, 0.92) * f * 0.55 + vec3(0.72, 0.70, 1.0) * edge * 0.75 + vec3(0.62, 0.62, 1.0) * s * (0.05 + 0.45 * f);
  vec4 night = vec4(n * mix(1.0, 0.5, uBack), f * 0.25);
  vec4 c = mix(day, night, m);
  // blueprint: only drawn lines remain
  float lines = max(smoothstep(0.72, 0.86, 1.0 - nv), uRings * max(line(vL.y * 2.5, 0.35) * 0.6, line(atan(vL.x, vL.z) * 1.90986, 0.35) * 0.45));
  vec3 inkC = mix(vec3(0.24, 0.16, 0.72), vec3(0.70, 0.62, 1.0), m);
  float la = lines * mix(1.0, 0.35, uBack);
  c = mix(c, vec4(inkC * la, la), uBlue);
  gl_FragColor = c * veil();
}`;

/** The water. A short ray march through a cylinder of 3D noise, so dye hangs in real depth. */
export const WATER_FRAG = /* glsl */ `${COMMON}
precision highp sampler3D;
varying vec3 vN; varying vec3 vW; varying vec3 vL;
uniform sampler3D uNoise; uniform vec3 uCam; uniform float uSeed; uniform float uLevel;
uniform vec3 uDye; uniform vec3 uForeign; uniform float uLeak; uniform float uFill; uniform float uAgitate; uniform float uPower; uniform float uSide;
const float R = 0.395; const float PIPE = -1.0;
float radius(float y) { float k = clamp((-1.42 - y) / 0.27, 0.0, 1.0); return R * sqrt(max(1.0 - k * k, 0.0)); }
void main() {
  if (uBlue > 0.995) discard;
  vec3 rd = normalize(vL - uCam), p = vL;
  float m = uvMask();
  if (p.y > uLevel) { // the ray may still come in through the surface
    if (rd.y >= -0.001) discard;
    p += rd * ((uLevel - p.y) / rd.y);
    if (length(p.xz) > R) discard;
  }
  vec3 V = -rd; float nv = abs(dot(normalize(vN), V));
  // daylight: plain water, whoever's data is in it
  float body = 0.085 + 0.10 * pow(1.0 - nv, 2.0);
  float under = smoothstep(0.035, 0.0, abs(vL.y - uLevel)) * 0.30;
  vec4 day = vec4(vec3(0.42, 0.60, 0.66) * (body + under), body + under);
  vec3 glow = vec3(0.0); float shade = 0.0;
  if (m > 0.003) {
    float ds = 0.074; p += rd * ds * ign(gl_FragCoord.xy + fract(uTime) * 0.0);
    float t = uTime * (0.020 + 0.05 * uAgitate);
    for (int i = 0; i < 13; i++) {
      float r = radius(p.y), q = length(p.xz);
      if (q > r + 0.004 || p.y > uLevel || p.y < -1.72) break;
      vec3 s = p * vec3(0.42, 0.25, 0.42) + uSeed;
      vec3 w = texture(uNoise, s * 0.8 + vec3(0.0, -t, t * 0.4)).rgb - 0.5;
      vec3 a = texture(uNoise, s * 1.15 + w * (0.55 + 0.3 * uAgitate) - vec3(0.0, t * 0.9, 0.0)).rgb;
      float fine = texture(uNoise, s * 3.4 + w * 1.4 + vec3(0.0, t, 0.0)).g;
      float sheet = pow(1.0 - abs(a.r * 2.0 - 1.0), 9.0);          // thin folded curtains of dye
      float cloud = smoothstep(0.46, 0.74, a.g * 0.72 + fine * 0.28);
      float dens = 0.035 + sheet * (0.45 + fine * 1.5) + cloud * cloud * 0.55;
      // planted dye spreads down from the surface
      float front = uLevel - uFill * 3.4 + (a.b - 0.5) * 1.3;
      dens *= smoothstep(front - 0.02, front + 0.45, p.y);
      // someone else's dye comes in through the pipe on the left and rises
      float h = p.y - PIPE, reach = uLeak * 2.75;
      vec2 c = vec2(uSide * mix(-0.36, 0.04, smoothstep(-0.05, 0.75, h)) + 0.12 * sin(h * 3.1 - uTime * 0.35), 0.10 * cos(h * 2.6 - uTime * 0.28));
      float wide = 0.075 + 0.17 * smoothstep(0.0, 1.5, h);
      float jet = smoothstep(wide * 1.7, wide * 0.25, length(p.xz + w.xz * 0.34 - c));
      jet *= smoothstep(-0.14, 0.02, h) * smoothstep(reach, reach - 0.55, h + (a.b - 0.5) * 0.7) * step(0.001, uLeak);
      float alien = jet * (0.32 + sheet * 1.2 + fine * 0.55);
      vec3 e = uDye * dens * (1.0 - 0.93 * jet) + uForeign * alien * 1.75;
      glow += (1.0 - shade) * e * ds * 3.6 * uPower;
      shade += (1.0 - shade) * (dens * 0.35 + alien * 0.5) * ds * 6.0;
      p += rd * ds;
    }
    glow += uDye * under * 0.7 * uFill;
    float peak = max(max(glow.r, glow.g), max(glow.b, 0.0001)), soft = 1.0 - exp(-peak * 1.25);
    glow *= soft / peak;                                             // soft shoulder that keeps the hue
    glow += vec3(1.0) * pow(smoothstep(0.78, 1.25, peak * 0.8), 2.0) * 0.30;
  }
  vec4 night = vec4(glow, shade * 0.55);
  gl_FragColor = mix(day, night, m) * (1.0 - uBlue) * veil();
}`;

export const SURFACE_FRAG = /* glsl */ `${COMMON}
varying vec3 vL; varying vec3 vN; varying vec3 vW; uniform vec3 uDye; uniform float uFill;
void main() {
  float r = length(vL.xz) / 0.395, m = uvMask();
  float ring = smoothstep(0.86, 1.0, r);
  vec4 day = vec4(vec3(0.80, 0.90, 0.93) * (0.25 + ring * 0.35), 0.25 + ring * 0.35);
  vec4 night = vec4(uDye * (0.10 + ring * 0.75) * clamp(uFill * 3.0, 0.0, 1.0) + vec3(0.12, 0.12, 0.25) * ring, 0.1);
  gl_FragColor = mix(day, night, m) * (1.0 - uBlue) * veil();
}`;

/** What flows through a pipe: streaks that move with the flow. */
export const FLOW_FRAG = /* glsl */ `${COMMON}
precision highp sampler3D;
varying vec3 vL; varying vec3 vN; varying vec3 vW; uniform sampler3D uNoise; uniform vec3 uDye; uniform float uFlow; uniform float uSpeed; uniform float uSeed; uniform float uPower;
void main() {
  vec3 V = normalize(cameraPosition - vW); float nv = abs(dot(normalize(vN), V)), m = uvMask();
  float x = vL.y; // the tube's own long axis
  float a = texture(uNoise, vec3(x * 0.55 + uSpeed, vL.x * 1.2, vL.z * 1.2 + uSeed)).r;
  float b = texture(uNoise, vec3(x * 1.7 + uSpeed * 2.1, vL.x * 3.0, vL.z * 3.0 + uSeed)).g;
  float s = pow(1.0 - abs(a * 2.0 - 1.0), 5.0) + smoothstep(0.5, 0.8, b) * 0.8;
  vec3 g = uDye * min(0.25 + 0.75 * s, 1.0) * nv * uFlow * uPower;
  vec4 day = vec4(vec3(0.42, 0.60, 0.66) * 0.12, 0.12);
  gl_FragColor = mix(day, vec4(g, 0.25 * uFlow), m) * (1.0 - uBlue) * veil();
}`;

/** Light thrown on the wall behind each vessel. Stands in for a bloom pass at a fraction of the cost. */
export const HALO_FRAG = /* glsl */ `${COMMON}
varying vec2 vUv; varying vec3 vL; varying vec3 vN; varying vec3 vW; uniform vec3 uDye; uniform float uPower;
void main() {
  vec2 p = (vUv - 0.5) * vec2(3.4, 5.6); p.y = max(abs(p.y) - 1.15, 0.0);
  float d = length(p), g = exp(-d * d * 1.7) * 0.10 + exp(-d * d * 9.0) * 0.07;
  gl_FragColor = vec4(uDye * g * uPower * uvMask() * (1.0 - uBlue) * veil() + (ign(gl_FragCoord.xy) - 0.5) / 255.0 * uvMask(), 0.0);
}`;

export const GRAIN_VERT = /* glsl */ `
attribute vec4 aRand; attribute vec2 aHome; // home vessel, strays into
uniform float uTime; uniform float uPixel; uniform float uGap; uniform vec4 uStrayA; uniform float uFillAll; uniform vec3 uDyes[5]; uniform float uRush;
varying vec3 vC;
void main() {
  float sp = 0.10 + 0.22 * aRand.z, a = aRand.x * 6.2831 + uTime * sp * (aRand.w > 0.5 ? 1.0 : -0.6);
  float y = -1.55 + mod(aRand.y * 2.25 + uTime * (0.015 + 0.03 * aRand.w), 2.25);
  float r = 0.36 * sqrt(aRand.z) * (0.8 + 0.2 * sin(uTime * 0.4 + aRand.y * 40.0));
  float stray = step(0.5, aHome.y) ;
  float amount = aHome.x < 0.5 ? uStrayA.x : aHome.x < 1.5 ? uStrayA.y : aHome.x < 2.5 ? uStrayA.z : uStrayA.w;
  float over = stray * step(aRand.w, amount);
  float go = fract(aRand.y * 7.0 + uTime * (0.05 + 0.25 * uRush));   // life of a grain that crosses
  vec3 home = vec3((aHome.x - 2.0) * uGap + cos(a) * r, y, sin(a) * r);
  float x0 = (aHome.x - 2.0) * uGap;
  float along = smoothstep(0.0, 0.45, go), rise = smoothstep(0.4, 1.0, go);
  vec3 cross_ = vec3(mix(x0 + 0.3, x0 + uGap - 0.30, along) + rise * (0.35 + cos(a) * 0.26), -1.0 + (aRand.z - 0.5) * 0.10 + rise * rise * 2.3 * amount, (aRand.x - 0.5) * 0.08 + sin(a) * 0.26 * rise);
  vec3 p = mix(home, cross_, over);
  float shown = smoothstep(0.0, 0.1, uFillAll * 3.2 - (1.15 - p.y)) ;
  vC = uDyes[int(aHome.x + 0.5)] * mix(0.55 + 0.6 * aRand.z, 1.5, over) * mix(shown, 1.0, over);
  if (stray > 0.5 && over < 0.5) vC *= 0.0;
  vec4 v = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * v;
  gl_PointSize = uPixel * mix(0.010 + 0.018 * aRand.x * aRand.x, 0.030, over) * projectionMatrix[1][1] / -v.z;
}`;
export const GRAIN_FRAG = /* glsl */ `${COMMON}
varying vec3 vC;
void main() {
  float d = length(gl_PointCoord - 0.5), g = smoothstep(0.5, 0.05, d);
  gl_FragColor = vec4(vC * g * 0.42 * uvMask() * (1.0 - uBlue) * veil(), 0.0);
}`;

/** Letters of a real mark. They circle the vessel as a hologram, then stream through the pipe. */
export const GLYPH_VERT = /* glsl */ `
attribute vec4 aGlyph; // letter 0-31, slot 0-11, copy, random
uniform float uTime; uniform float uStream; uniform float uShow; uniform float uGap; uniform float uScroll;
varying vec2 vUv; varying float vA; varying float vSlot;
void main() {
  float slot = aGlyph.y, copy = aGlyph.z, turn = uTime * 0.28 + uScroll;
  float a = (slot / 12.0) * 6.2831 - turn;
  vec3 ring = vec3(-uGap + sin(a) * 0.74, 1.05 + copy * 0.27 + 0.02 * sin(uTime + slot), cos(a) * 0.74);
  vec3 right = vec3(cos(a), 0.0, -sin(a));
  float go = fract((slot + copy * 12.0 + aGlyph.w * 0.6) / 36.0 + uTime * 0.045);
  float x = mix(-uGap + 0.1, 0.15, smoothstep(0.0, 0.62, go)), up = smoothstep(0.58, 1.0, go);
  vec3 flow = vec3(x + sin(up * 6.0) * 0.12 * up, -1.0 + up * 2.0 + 0.035 * sin(uTime * 2.0 + slot * 1.7), 0.02 + 0.16 * up);
  vec3 c = mix(ring, flow, uStream);
  float size = mix(copy < 0.5 ? 0.21 : 0.10, 0.115, uStream);
  vec3 ax = normalize(mix(right, vec3(1.0, 0.0, 0.0), uStream));
  vec3 p = c + ax * position.x * size + vec3(0.0, 1.0, 0.0) * position.y * size;
  float front = mix(0.30 + 0.70 * smoothstep(-0.4, 0.6, cos(a)), smoothstep(0.0, 0.1, go) * smoothstep(1.0, 0.86, go), uStream);
  vA = uShow * front * (copy < 0.5 || uStream > 0.02 ? 1.0 : 0.42);
  vUv = vec2((mod(aGlyph.x, 8.0) + uv.x) / 8.0, 1.0 - (floor(aGlyph.x / 8.0) + 1.0 - uv.y) / 4.0);
  vSlot = slot;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
export const GLYPH_FRAG = /* glsl */ `${COMMON}
varying vec2 vUv; varying float vA; varying float vSlot; uniform sampler2D uAtlas; uniform vec3 uDye; uniform float uStream;
void main() {
  float a = texture2D(uAtlas, vUv).r, near = texture2D(uAtlas, vUv, 3.5).r;
  float scan = 0.78 + 0.22 * sin(gl_FragCoord.y * 1.6 - uTime * 6.0);
  vec2 cell = abs(fract(vUv * vec2(8.0, 4.0)) - 0.5); near *= smoothstep(0.5, 0.3, max(cell.x, cell.y));
  vec3 c = mix(uDye, vec3(1.0), a * 0.6) * (a + near * 0.4) * mix(scan, 1.0, uStream);
  gl_FragColor = vec4(c * vA * uvMask() * (1.0 - uBlue) * veil(), a * vA * 0.35 * uvMask() * veil());
}`;

export const METAL_FRAG = /* glsl */ `${COMMON}
varying vec3 vN; varying vec3 vW; varying vec3 vL; varying vec2 vUv;
uniform vec3 uBase; uniform vec3 uEmit; uniform float uEmitOn; uniform float uRough;
void main() {
  vec3 V = normalize(cameraPosition - vW), N = normalize(vN), Rf = reflect(-V, N);
  float f = pow(1.0 - max(dot(N, V), 0.0), 3.0), m = uvMask();
  float key = max(dot(N, normalize(vec3(-0.5, 0.8, 0.7))), 0.0);
  float s = mix(studio(Rf), 0.35 + 0.3 * Rf.y, uRough);
  vec3 day = uBase * (0.42 + 0.55 * key) + vec3(1.0) * s * 0.34 + f * 0.18;
  vec3 night = uBase * vec3(0.30, 0.28, 0.62) * (0.18 + 0.4 * key) + vec3(0.52, 0.46, 1.0) * (s * 0.24 + f * 0.75);
  night += uEmit * uEmitOn * (0.65 + 0.5 * key + f);
  day = mix(day, uEmit * (0.55 + 0.5 * key) + s * 0.2, uEmitOn * 0.9);
  float nv = max(dot(N, V), 0.0), l = smoothstep(0.55, 0.75, 1.0 - nv) + (1.0 - smoothstep(0.0, 1.5 * fwidth(vUv.x), min(vUv.x, 1.0 - vUv.x))) * 0.0;
  vec3 inkC = mix(vec3(0.24, 0.16, 0.72), vec3(0.70, 0.62, 1.0), m);
  vec4 c = mix(vec4(mix(day, night, m), 1.0), vec4(inkC * l, l), uBlue);
  gl_FragColor = c * veil();
}`;

export const DIAL_FRAG = /* glsl */ `${COMMON}
varying vec2 vUv; varying vec3 vN; varying vec3 vW; varying vec3 vL; uniform sampler2D uFace; uniform float uNeedle; uniform vec3 uEmit;
void main() {
  vec2 p = vUv * 2.0 - 1.0; float r = length(p), m = uvMask();
  if (r > 1.0) discard;
  float ink = texture2D(uFace, vUv).r;
  float a = 2.2 - uNeedle * 4.4 + 1.5708; vec2 d = vec2(cos(a), sin(a));
  float along = dot(p, d), across = abs(dot(p, vec2(-d.y, d.x)));
  float needle = smoothstep(0.045 - 0.03 * along, 0.03 - 0.03 * along, across) * step(-0.18, along) * step(along, 0.74);
  needle = max(needle, smoothstep(0.12, 0.10, r));
  float swept = 0.0; float ang = atan(p.y, p.x) - 1.5708; ang = ang < -3.14159 ? ang + 6.28318 : ang; float k = (2.2 - ang) / 4.4;
  swept = step(0.0, k) * step(k, uNeedle) * smoothstep(0.80, 0.82, r) * smoothstep(0.93, 0.91, r);
  vec3 day = mix(vec3(0.96, 0.975, 0.975), vec3(0.08, 0.10, 0.12), ink); day = mix(day, vec3(0.72, 0.0, 0.36), max(needle, swept));
  vec3 night = mix(vec3(0.055, 0.045, 0.11), vec3(0.72, 0.68, 1.0), ink); night = mix(night, uEmit, max(needle, swept));
  float glare = smoothstep(0.25, 0.0, abs(p.x * 0.7 + p.y - 0.55)) * 0.06;
  gl_FragColor = vec4(mix(day, night, m) + glare, 1.0) * (1.0 - uBlue) * veil();
}`;

/** Foil: colour depends on the angle between the eye, the light and the engraved grooves. */
export const SEAL_FRAG = /* glsl */ `${COMMON}
varying vec2 vUv; varying vec3 vN; varying vec3 vW; varying vec3 vL; uniform vec2 uTilt; uniform float uShow;
vec3 spectrum(float t) { return 0.5 + 0.5 * cos(6.28318 * (t + vec3(0.0, 0.33, 0.67))); }
void main() {
  vec2 p = vUv * 2.0 - 1.0; float r = length(p), a = atan(p.y, p.x);
  float scallop = 0.955 + 0.03 * cos(a * 48.0); if (r > scallop) discard;
  vec3 V = normalize(cameraPosition - vW);
  float wave = sin(a * 24.0 + sin(r * 26.0) * 2.4) * sin(r * 70.0 + sin(a * 12.0) * 1.6);
  float guilloche = smoothstep(0.25, 0.95, abs(wave));
  float inner = smoothstep(0.60, 0.585, r), ringLine = smoothstep(0.012, 0.0, abs(r - 0.60)) + smoothstep(0.010, 0.0, abs(r - 0.90));
  // the valve, closed: a circle with a bar across the pipe
  float circle = smoothstep(0.05, 0.035, abs(r - 0.36)), bar = smoothstep(0.055, 0.04, abs(p.x)) * step(abs(p.y), 0.36);
  float pipe = smoothstep(0.045, 0.03, abs(p.y)) * step(0.36, abs(p.x)) * step(abs(p.x), 0.585);
  float mark = max(max(circle, bar), pipe);
  vec2 groove = mix(vec2(cos(a), sin(a)), vec2(0.7071), inner);
  float ph = dot(groove, V.xy * 1.6 + uTilt * 1.2) + r * 0.7 + guilloche * 0.16 + mark * 0.33;
  vec3 foil = mix(vec3(0.80, 0.83, 0.90), spectrum(ph), 0.60);
  float flare = pow(max(1.0 - abs(dot(p, normalize(uTilt + vec2(0.31, 0.62))) - uTilt.x * 0.9), 0.0), 7.0);
  foil = foil * (0.62 + 0.28 * guilloche) + flare * 0.5;
  foil = mix(foil, foil * 0.28, mark * 0.85); foil = mix(foil, vec3(1.0), ringLine * 0.6);
  gl_FragColor = vec4(foil, 1.0) * uShow;
}`;
