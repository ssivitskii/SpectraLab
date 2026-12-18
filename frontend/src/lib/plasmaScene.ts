import { LAND, type PlasmaParticles } from "./plasmaData";

/**
 * The 3D flight: one set of particles is the sample, then the plasma, then the measured spectrum.
 * All motion is computed on the GPU from two clocks: `story` (stops at the end of a step) and
 * `idle` (keeps the scene alive while the speaker talks). No libraries.
 */

/** The atom step ends before its atom fades and the laser starts. */
export const FLIGHT_ENDS = [5, 9.2, 14.5, 19.5, 28] as const;
const HIT = 10.35;
const MORPH = 19.6;

type Vec3 = [number, number, number];

const PARTICLE_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec3 solid;
layout(location=1) in vec3 target;
layout(location=2) in vec3 atom;
layout(location=3) in vec3 light;
layout(location=4) in vec4 seed;
uniform mat4 view, projection;
uniform float story, idle, pixels, grain;
out vec3 color;
out float opaque;
void main() {
  float turn = idle * .1;
  mat2 spin = mat2(cos(turn), -sin(turn), sin(turn), cos(turn));
  vec3 p = solid;
  p.xz = spin * p.xz;
  p += grain * .06 * sin(idle * 7. + seed.xyz * 40.);

  float tau = max(0., story - ${HIT} - distance(p, vec3(0., 1., 0.)) * .22);
  vec3 away = normalize(p - vec3(0., -1.5, 0.) + (seed.xyz - .5) * 1.1);
  float reach = (1. - exp(-1.5 * tau)) * (.5 + 2.5 * seed.w * seed.w);
  vec3 cloud = p + away * reach * vec3(1.35, .95, 1.35);
  float loose = min(1., tau);
  cloud += loose * .2 * vec3(sin(cloud.y * 2.3 + idle * .8 + seed.x * 5.), sin(cloud.z * 2.1 + idle * .6 + seed.y * 5.), cos(cloud.x * 2.2 + idle * .7 + seed.z * 5.));

  // Through a slit on the left, then fanned out by wavelength.
  float order = (target.x + ${LAND.halfWidth}) / ${2 * LAND.halfWidth};
  float m = clamp((story - ${MORPH} - seed.x * 2.1 - order * 1.9) / 3.6, 0., 1.);
  m = m * m * (3. - 2. * m);
  vec3 slit = vec3(-3.6, 1.5, 0.) + (seed.yzw - .5) * vec3(.5, .1, .1);
  float n = 1. - m;
  vec3 place = n * n * n * cloud + 3. * n * m * slit + m * m * m * target;

  float hot = exp(-1.15 * tau) * step(.0001, tau);
  vec3 flame = mix(vec3(1., .5, .2), vec3(.75, .88, 1.), exp(-2.2 * tau));
  float twinkle = .65 + .35 * sin(idle * (2. + 5. * seed.y) + seed.z * 30.);
  // Every particle already glows with the wavelength it will show in the spectrum.
  float calm = 1. - .72 * smoothstep(15., 16.4, story) * (1. - smoothstep(19.3, 20.4, story));
  vec3 gas = mix((atom * .16 + light * 1.15) * twinkle * calm, flame * .3, hot);
  color = tau > 0. ? mix(gas, light * (1.0 + .18 * twinkle), smoothstep(.35, .95, m)) : atom;
  opaque = tau > 0. ? 0. : 1.;

  vec4 eye = view * vec4(place, 1.);
  gl_Position = projection * eye;
  float radius = tau > 0. ? mix(.0118 + .011 * hot, .0098, m) : grain * .52;
  float size = 2. * radius * pixels / max(.02, -eye.z);
  // A particle smaller than a pixel keeps its light, not its size.
  if (tau > 0.) color *= min(1., size * size / 3.2);
  gl_PointSize = clamp(size, opaque > .5 ? 1. : 1.8, 170.);
  // Nothing may cover the whole screen when the camera passes through the cloud.
  if (tau > 0.) color *= smoothstep(.15, .9, -eye.z);
}`;

const EXTRA_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec3 place;
layout(location=1) in vec3 tint;
layout(location=2) in vec2 shape;
uniform mat4 view, projection;
uniform float pixels;
out vec3 color;
out float opaque;
void main() {
  vec4 eye = view * vec4(place, 1.);
  gl_Position = projection * eye;
  gl_PointSize = clamp(2. * shape.x * pixels / max(.02, -eye.z), 1.5, 420.);
  color = tint;
  opaque = shape.y;
}`;

const POINT_FRAGMENT = `#version 300 es
precision highp float;
in vec3 color;
in float opaque;
out vec4 result;
void main() {
  vec2 at = gl_PointCoord * 2. - 1.;
  float r = dot(at, at);
  if (r > 1.) discard;
  if (opaque > .5) {
    vec3 normal = vec3(at.x, -at.y, sqrt(1. - r));
    float lit = max(0., dot(normal, normalize(vec3(-.45, .75, .55))));
    float rim = pow(1. - normal.z, 3.);
    float shine = pow(max(0., dot(normal, normalize(vec3(-.3, .5, .9)))), 40.);
    result = vec4(color * (.07 + .62 * lit) + rim * vec3(.05, .13, .17) + shine * .28, 1.);
  } else {
    result = vec4(color * exp(-3.2 * r) * (1. - r), 0.);
  }
}`;

const SCREEN_VERTEX = `#version 300 es
out vec2 uv;
void main() {
  uv = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  gl_Position = vec4(uv * 2. - 1., 0., 1.);
}`;

const BLUR_FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D image;
uniform vec2 stride;
uniform float cut;
out vec4 result;
vec3 read(vec2 at) { vec3 c = texture(image, at).rgb; return max(vec3(0.), c - cut); }
void main() {
  vec3 sum = read(uv) * .2042;
  sum += (read(uv + stride * 1.4) + read(uv - stride * 1.4)) * .1802;
  sum += (read(uv + stride * 3.3) + read(uv - stride * 3.3)) * .1238;
  sum += (read(uv + stride * 5.2) + read(uv - stride * 5.2)) * .0662;
  sum += (read(uv + stride * 7.1) + read(uv - stride * 7.1)) * .0277;
  result = vec4(sum, 1.);
}`;

const FINAL_FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv;
uniform sampler2D image, near, far;
uniform float flash, idle;
out vec4 result;
float noise(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233)) + idle) * 43758.5453); }
void main() {
  vec2 off = (uv - .5) * (.0012 + .012 * flash);
  vec3 c = vec3(texture(image, uv + off).r, texture(image, uv).g, texture(image, uv - off).b);
  c += texture(near, uv).rgb * .55 + texture(far, uv).rgb * .75;
  float away = length((uv - .5) * vec2(1.15, 1.));
  c += flash * vec3(.85, .95, 1.) * (1.5 - away);
  vec3 backdrop = mix(vec3(.030, .052, .066), vec3(.012, .02, .027), smoothstep(0., .75, away));
  c = backdrop + 1. - exp(-1.35 * c);
  c *= 1. - .42 * smoothstep(.35, .85, away);
  result = vec4(c + (noise(gl_FragCoord.xy) - .5) * .018, 1.);
}`;

const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const ramp = (value: number, from: number, to: number) => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** Camera path: story time, position, point looked at. */
const PATH: [number, Vec3, Vec3][] = [
  [0, [0.4, 0.9, 6.4], [0, 0, 0]],
  [5, [0.9, 0.95, 3.4], [0, 0.1, 0]],
  [7.6, [0.28, 1.36, 0.98], [0, 1.24, 0]],
  [9.5, [0.1, 1.36, 0.92], [0, 1.26, 0]],
  [10.3, [0.2, 1.5, 4.6], [0, 0.7, 0]],
  [14.5, [0.9, 1.5, 6.4], [0, 0.9, 0]],
  [16.4, [0.2, 1.25, 2.5], [0.12, 1.2, 0]],
  [19.5, [0, 1.25, 2.4], [0.12, 1.2, 0]],
  [21.6, [0.2, 1.7, 7.4], [-0.3, 0.6, 0]],
  [28, [2.1, 2.3, 4.9], [0, -0.2, 0]],
];

function camera(story: number): { from: Vec3; to: Vec3 } {
  const last = PATH.length - 1;
  const index = Math.max(0, PATH.findIndex(([time]) => story <= time));
  const b = PATH[story >= PATH[last][0] ? last : index];
  const a = PATH[story >= PATH[last][0] ? last : Math.max(0, index - 1)];
  const t = a === b ? 1 : ramp(story, a[0], b[0]);
  const blend = (p: Vec3, q: Vec3) => p.map((value, i) => mix(value, q[i], t)) as Vec3;
  return { from: blend(a[1], b[1]), to: blend(a[2], b[2]) };
}

function lookAt(from: Vec3, to: Vec3) {
  const unit = (v: number[]) => { const l = Math.hypot(...v) || 1; return v.map((c) => c / l); };
  const cross = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
  const z = unit(from.map((c, i) => c - to[i]));
  const x = unit(cross([0, 1, 0], z));
  const y = cross(z, x);
  return new Float32Array([x[0], y[0], z[0], 0, x[1], y[1], z[1], 0, x[2], y[2], z[2], 0, -dot(x, from), -dot(y, from), -dot(z, from), 1]);
}

const NEAR = 0.02;
const FAR = 60;
const LENS = 1 / Math.tan((46 * Math.PI) / 360);

type Target = { texture: WebGLTexture; frame: WebGLFramebuffer; depth?: WebGLRenderbuffer; width: number; height: number };

export type FlightFrame = { story: number; idle: number; yaw: number; pitch: number };
export type FlightScene = {
  render: (frame: FlightFrame) => void;
  resize: (width: number, height: number) => void;
  /** Share of particles to draw, for slow graphics cards. */
  setDetail: (share: number) => void;
  /** Screen position (0–1) of a point of the last frame. */
  project: (place: Vec3) => { x: number; y: number };
  dispose: () => void;
};

/** Bohr picture of calcium: a neutral atom before the pulse, an ion with one outer electron after it. */
const SHELLS = { atom: [2, 8, 8, 2], ion: [2, 8, 8, 1] };
const VIOLET = [0.4, 0.12, 1];

export function createFlight(canvas: HTMLCanvasElement, particles: PlasmaParticles): FlightScene | null {
  const gl = canvas.getContext("webgl2", { antialias: false, alpha: false, powerPreference: "high-performance" });
  if (!gl) return null;
  const hdr = Boolean(gl.getExtension("EXT_color_buffer_float"));

  const program = (vertex: string, fragment: string) => {
    const result = gl.createProgram();
    for (const [kind, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]] as const) {
      const shader = gl.createShader(kind)!;
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      gl.attachShader(result, shader);
      gl.deleteShader(shader);
    }
    gl.linkProgram(result);
    if (!gl.getProgramParameter(result, gl.LINK_STATUS) && !gl.isContextLost()) {
      throw new Error(`3D scene shader: ${gl.getAttachedShaders(result)?.map((shader) => gl.getShaderInfoLog(shader)).join(" ")}`);
    }
    const places = new Map<string, WebGLUniformLocation | null>();
    return { program: result, at: (name: string) => {
      if (!places.has(name)) places.set(name, gl.getUniformLocation(result, name));
      return places.get(name)!;
    } };
  };
  const main = program(PARTICLE_VERTEX, POINT_FRAGMENT);
  const extra = program(EXTRA_VERTEX, POINT_FRAGMENT);
  const blur = program(SCREEN_VERTEX, BLUR_FRAGMENT);
  const final = program(SCREEN_VERTEX, FINAL_FRAGMENT);

  const buffers: WebGLBuffer[] = [];
  const attribute = (location: number, size: number, data: Float32Array) => {
    const buffer = gl.createBuffer();
    buffers.push(buffer);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 0, 0);
  };
  const cloud = gl.createVertexArray();
  gl.bindVertexArray(cloud);
  attribute(0, 3, particles.solid);
  attribute(1, 3, particles.target);
  attribute(2, 3, particles.atom);
  attribute(3, 3, particles.light);
  attribute(4, 4, particles.seed);

  // Dust, laser beam, atoms with electrons and photons: a small buffer refilled every frame.
  const DUST = 1400;
  const extras = new Float32Array(8 * 9000);
  let used = 0;
  const point = (x: number, y: number, z: number, r: number, g: number, b: number, size: number, opaque = 0) => {
    if (8 * (used + 1) <= extras.length) extras.set([x, y, z, r, g, b, size, opaque], 8 * used++);
  };
  for (let i = 0; i < DUST; i++) {
    const [a, b, c, d] = particles.seed.subarray(4 * i, 4 * i + 4);
    const [angle, far] = [a * 2 * Math.PI, 7 + 16 * b];
    const shade = 0.1 + 0.5 * d ** 3;
    point(Math.cos(angle) * far, (c - 0.42) * 22, Math.sin(angle) * far, shade * 0.6, shade * 0.85, shade, 0.012 + 0.03 * d ** 4);
  }
  const extraArray = gl.createVertexArray();
  const extraBuffer = gl.createBuffer();
  gl.bindVertexArray(extraArray);
  gl.bindBuffer(gl.ARRAY_BUFFER, extraBuffer);
  gl.bufferData(gl.ARRAY_BUFFER, extras.byteLength, gl.DYNAMIC_DRAW);
  [[0, 3, 0], [1, 3, 12], [2, 2, 24]].forEach(([location, size, offset]) => {
    gl.enableVertexAttribArray(location);
    gl.vertexAttribPointer(location, size, gl.FLOAT, false, 32, offset);
  });
  const blank = gl.createVertexArray();

  const calcium = (center: Vec3, scale: number, shown: number, idle: number, shells: number[], excited: number) => {
    const spin = (p: Vec3, shell: number): Vec3 => {
      // Every shell has its own slowly turning plane.
      const a = 0.5 + shell * 1.05 + idle * 0.1;
      const b = shell * 0.8 + idle * 0.07;
      const [x, y, z] = [p[0], p[1] * Math.cos(a) - p[2] * Math.sin(a), p[1] * Math.sin(a) + p[2] * Math.cos(a)];
      return [center[0] + x * Math.cos(b) + z * Math.sin(b), center[1] + y, center[2] - x * Math.sin(b) + z * Math.cos(b)];
    };
    for (let i = 0; i < 40; i++) {
      // Twenty protons and twenty neutrons packed on a small sphere.
      const up = 1 - (2 * (i + 0.5)) / 40;
      const turn = i * 2.39996 + idle * 0.4;
      const side = Math.sqrt(1 - up * up) * 0.085 * scale;
      const [r, g, b] = i % 2 ? [0.95, 0.5, 0.47] : [0.62, 0.68, 0.76];
      point(center[0] + Math.cos(turn) * side, center[1] + up * 0.085 * scale, center[2] + Math.sin(turn) * side,
        r * shown, g * shown, b * shown, 0.036 * scale * shown, 1);
    }
    point(...center, 0.5 * shown, 0.2 * shown, 0.2 * shown, 0.34 * scale);
    let outer: Vec3 = center;
    shells.forEach((electrons, shell) => {
      const last = shell === shells.length - 1;
      const rest = (0.3 + 0.235 * shell) * scale;
      const radius = rest + (last ? excited * 0.3 * scale : 0);
      const dots = 170 + 60 * shell;
      for (let i = 0; i < dots; i++) {
        const angle = (2 * Math.PI * i) / dots;
        const p = spin([Math.cos(angle) * rest, 0, Math.sin(angle) * rest], shell);
        point(...p, 0.22 * shown, 0.55 * shown, 0.62 * shown, 0.0085 * scale);
      }
      for (let i = 0; i < electrons; i++) {
        const speed = 1.5 / (1 + 0.55 * shell);
        for (let tail = 0; tail < 16; tail++) {
          const angle = (2 * Math.PI * i) / electrons + (idle - tail * 0.022) * speed;
          const p = spin([Math.cos(angle) * radius, 0, Math.sin(angle) * radius], shell);
          const fade = shown * (1 - tail / 16) ** 2;
          const bright = last && excited > 0 ? 1.6 : 1;
          point(...p, 0.5 * fade * bright, 1.0 * fade * bright, 1.1 * fade * bright, (tail ? 0.022 : 0.042) * scale);
          if (last && !i && !tail) outer = p;
        }
      }
    });
    return outer;
  };

  const fill = (story: number, idle: number) => {
    used = DUST;
    const first = ramp(story, 5.6, 7.2) * (1 - ramp(story, 9.3, 9.9));
    if (first > 0.01) {
      calcium([0, 1.36, 0], 0.27 * (0.6 + 0.4 * first), first, idle, SHELLS.atom, 0);
      for (let i = 0; i < 26; i++) {
        // Loose atoms over the surface.
        const [a, b, c, d] = particles.seed.subarray(4 * (DUST + i), 4 * (DUST + i) + 4);
        const turn = a * 6.28 + idle * (0.12 + 0.2 * b);
        const tint = particles.atom.subarray(3 * i, 3 * i + 3);
        const away = 0.45 + 0.75 * c;
        point(Math.cos(turn) * away, 1.2 + 0.42 * d + 0.03 * Math.sin(idle + a * 9), Math.sin(turn) * away - 0.25,
          tint[0] * first, tint[1] * first, tint[2] * first, 0.017 * first, 1);
      }
    }
    const beam = ramp(story, 9.95, 10.15) * (1 - ramp(story, 10.5, 10.95));
    if (beam > 0.01) for (let i = 0; i < 900; i++) {
      const along = i / 900;
      const wobble = 0.006 * Math.sin(along * 90 + idle * 60);
      point(wobble, 1 + 6 * along, wobble, 0.55 * beam, 0.95 * beam, 1.1 * beam, i % 3 ? 0.022 : 0.085);
    }
    const second = ramp(story, 15.2, 16.4) * (1 - ramp(story, 19.7, 20.5));
    if (second > 0.01) {
      // Up with a collision, down with a photon, again and again while this step is on screen.
      const cycle = 2.6;
      const phase = (idle % cycle) / cycle;
      const excited = ramp(phase, 0.08, 0.2) * (1 - ramp(phase, 0.46, 0.52));
      calcium([-0.25, 1.25, 0.55], 0.6, second, idle, SHELLS.ion, excited);
      const flight = (phase - 0.5) / 0.5;
      if (flight > 0) for (let i = 0; i < 420; i++) {
        const at = i / 420 - 0.5;
        const envelope = Math.exp(-18 * at * at);
        const glow = envelope * second * (1 - flight ** 3) * 1.3;
        point(0.15 + flight * 2 + at * 0.75, 1.25 + 0.085 * envelope * Math.sin(at * 70 - idle * 9), 0.55,
          VIOLET[0] * glow, VIOLET[1] * glow, VIOLET[2] * glow, 0.018);
      }
    }
  };

  let targets: { scene: Target; near: [Target, Target]; far: [Target, Target] } | null = null;
  const makeTarget = (width: number, height: number, depth = false): Target => {
    const texture = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, texture);
    gl.texStorage2D(gl.TEXTURE_2D, 1, hdr ? gl.RGBA16F : gl.RGBA8, width, height);
    for (const [name, value] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
      gl.texParameteri(gl.TEXTURE_2D, name, value);
    const frame = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, frame);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0);
    if (!depth) return { texture, frame, width, height };
    const buffer = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, buffer);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT24, width, height);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, buffer);
    return { texture, frame, depth: buffer, width, height };
  };
  const dropTargets = () => {
    if (!targets) return;
    for (const { texture, frame, depth } of [targets.scene, ...targets.near, ...targets.far]) {
      gl.deleteTexture(texture);
      gl.deleteFramebuffer(frame);
      if (depth) gl.deleteRenderbuffer(depth);
    }
    targets = null;
  };

  let detail = 1;
  let view = new Float32Array(16);
  let projection = new Float32Array(16);

  const pass = (shader: typeof blur, into: Target | null) => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, into?.frame ?? null);
    gl.viewport(0, 0, into?.width ?? canvas.width, into?.height ?? canvas.height);
    gl.useProgram(shader.program);
  };
  const soften = (source: Target, [a, b]: [Target, Target], cut: number) => {
    gl.activeTexture(gl.TEXTURE0);
    ([[source, a, 1, 0, cut], [a, b, 0, 1, 0]] as const).forEach(([from, into, x, y, level]) => {
      pass(blur, into);
      gl.bindTexture(gl.TEXTURE_2D, from.texture);
      gl.uniform1i(blur.at("image"), 0);
      gl.uniform2f(blur.at("stride"), x / into.width, y / into.height);
      gl.uniform1f(blur.at("cut"), level);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    });
  };

  return {
    resize(width, height) {
      if (canvas.width === width && canvas.height === height && targets) return;
      canvas.width = width;
      canvas.height = height;
      dropTargets();
      const pair = (by: number): [Target, Target] => {
        const size = [Math.max(1, Math.round(width / by)), Math.max(1, Math.round(height / by))] as const;
        return [makeTarget(...size), makeTarget(...size)];
      };
      targets = { scene: makeTarget(width, height, true), near: pair(4), far: pair(12) };
    },
    setDetail(share) { detail = share; },
    render({ story, idle, yaw, pitch }) {
      if (!targets || gl.isContextLost()) return;
      const aspect = canvas.width / canvas.height;
      const { from, to } = camera(story);
      // The whole width of the spectrum has to fit on a narrow screen too.
      const back = Math.max(1, (1.55 / aspect) ** (0.35 + 0.65 * ramp(story, 20, 24)));
      const offset = from.map((c, i) => (c - to[i]) * back);
      const distance = Math.hypot(...offset);
      const sway = 0.05 + 0.12 * ramp(story, 24, 28);
      const angle = Math.atan2(offset[0], offset[2]) + yaw + sway * Math.sin(idle * 0.16);
      const lift = Math.min(1.45, Math.max(-0.15, Math.asin(offset[1] / distance) + pitch + 0.02 * Math.sin(idle * 0.23)));
      const shake = story > HIT ? 0.07 * Math.exp(-3 * (story - HIT)) : 0;
      view = lookAt([
        to[0] + distance * Math.cos(lift) * Math.sin(angle) + shake * Math.sin(story * 91),
        to[1] + distance * Math.sin(lift) + shake * Math.sin(story * 77),
        to[2] + distance * Math.cos(lift) * Math.cos(angle),
      ], to);
      projection = new Float32Array([LENS / aspect, 0, 0, 0, 0, LENS, 0, 0, 0, 0, (FAR + NEAR) / (NEAR - FAR), -1, 0, 0, (2 * FAR * NEAR) / (NEAR - FAR), 0]);
      // The caption stands at the lower left, so the picture moves away from it.
      projection[8] = aspect > 1.2 ? -0.2 : 0;
      projection[9] = aspect > 1.2 ? -0.1 : -0.3;
      const pixels = (LENS * canvas.height) / 2;

      pass(main, targets.scene);
      gl.clearColor(0, 0, 0, 0);
      gl.depthMask(true);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      const solid = story < HIT;
      const draw = (shader: typeof main, array: WebGLVertexArrayObject, count: number, start = 0) => {
        gl.useProgram(shader.program);
        gl.uniformMatrix4fv(shader.at("view"), false, view);
        gl.uniformMatrix4fv(shader.at("projection"), false, projection);
        gl.uniform1f(shader.at("pixels"), pixels);
        gl.bindVertexArray(array);
        gl.drawArrays(gl.POINTS, start, count);
      };
      if (solid) gl.enable(gl.DEPTH_TEST); else gl.disable(gl.DEPTH_TEST);
      gl.useProgram(main.program);
      gl.uniform1f(main.at("story"), story);
      gl.uniform1f(main.at("idle"), idle);
      gl.uniform1f(main.at("grain"), Math.cbrt((4 / 3) * Math.PI / particles.count));
      draw(main, cloud, Math.round(particles.count * (solid ? 1 : detail)));
      fill(story, idle);
      gl.bindBuffer(gl.ARRAY_BUFFER, extraBuffer);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, extras, 0, 8 * used);
      // The nucleus is solid and hides its own far side; light is added after it without depth writes.
      gl.enable(gl.DEPTH_TEST);
      draw(extra, extraArray, used);
      gl.disable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);

      gl.bindVertexArray(blank);
      soften(targets.scene, targets.near, 0.12);
      soften(targets.near[1], targets.far, 0);
      pass(final, null);
      ([["image", targets.scene], ["near", targets.near[1]], ["far", targets.far[1]]] as const).forEach(([name, { texture }], unit) => {
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, texture);
        gl.uniform1i(final.at(name), unit);
      });
      gl.uniform1f(final.at("flash"), story > HIT ? 1.1 * Math.exp(-4.2 * (story - HIT)) : 0);
      gl.uniform1f(final.at("idle"), idle % 10);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    },
    project(place) {
      const [x, y, z] = [0, 1, 2].map((row) => view[row] * place[0] + view[4 + row] * place[1] + view[8 + row] * place[2] + view[12 + row]);
      return { x: 0.5 + (projection[0] * x + projection[8] * z) / -z / 2, y: 0.5 - (projection[5] * y + projection[9] * z) / -z / 2 };
    },
    dispose() {
      dropTargets();
      buffers.forEach((buffer) => gl.deleteBuffer(buffer));
      gl.deleteBuffer(extraBuffer);
      [cloud, extraArray, blank].forEach((array) => gl.deleteVertexArray(array));
      [main, extra, blur, final].forEach((shader) => gl.deleteProgram(shader.program));
      // Browsers allow only a few live contexts. A canvas still on the page may be used again.
      if (!canvas.isConnected) gl.getExtension("WEBGL_lose_context")?.loseContext();
    },
  };
}
