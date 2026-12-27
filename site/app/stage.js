// A small 3D stage for slabs: rounded plates whose thickness is money.
//
// It draws only slabs, a sheet of glass and the shadow under them, so it needs one mesh,
// two short shaders and no library. It renders when something changed and rests otherwise.

const MAX = 420;
const FIELDS = 16; // numbers for each slab

const VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec4 corner;   // plan corner sign (xz), direction around the corner (xz)
layout(location=1) in vec3 bevel;    // across the rounded edge (out, up), top or bottom half
layout(location=2) in vec4 place;    // centre of the slab, turn about the upright axis
layout(location=3) in vec4 size;     // width, thickness, depth, corner radius
layout(location=4) in vec4 colour;   // linear colour, opacity
layout(location=5) in vec4 look;     // glow, kind (0 solid, 1 ghost, 2 glass), slab below, slab above
uniform mat4 view;
uniform float edge, mirror;
out vec3 world, normal, local;
out vec4 tone;
out vec4 feel;
out float tall;
void main() {
  float hh = max(size.y * .5, .0008);
  float b = min(edge, hh);
  float r = max(size.w, b);
  vec2 plan = corner.xy * (size.xz * .5 - r) + corner.zw * (r - b + b * bevel.x);
  float y = bevel.z * (hh - b) + b * bevel.y;
  vec3 n = vec3(corner.z * bevel.x, bevel.y, corner.w * bevel.x);
  float c = cos(place.w), s = sin(place.w);
  mat2 turn = mat2(c, s, -s, c);
  plan = turn * plan;
  n.xz = turn * n.xz;
  world = vec3(place.x + plan.x, place.y + y, place.z + plan.y);
  normal = n;
  local = vec3(0., y + hh, 0.);
  tall = hh * 2.;
  tone = colour;
  feel = look;
  vec3 p = world;
  if (mirror > 0.) p.y = -p.y;
  gl_Position = view * vec4(p, 1.);
}`;

// The light is a studio: a broad soft box above and to the left, a tall strip on the
// right, a pale room around them.
const FRAGMENT = `#version 300 es
precision highp float;
in vec3 world, normal, local;
in vec4 tone, feel;
in float tall;
uniform vec3 eye;
uniform float mirror, night;
out vec4 colour;
float box(vec3 d, vec3 to, vec3 u, vec3 v, vec2 half_, float soft) {
  float f = dot(d, to);
  if (f <= 0.) return 0.;
  vec2 p = abs(vec2(dot(d, u), dot(d, v)) / f) - half_;
  return (1. - smoothstep(-soft, soft, p.x)) * (1. - smoothstep(-soft, soft, p.y));
}
vec3 room(vec3 d, float soft) {
  vec3 c = mix(vec3(.50, .51, .53), vec3(.97, .98, 1.), smoothstep(-.35, .75, d.y));
  c = mix(c, vec3(.05, .055, .065) + .10 * smoothstep(-.3, .9, d.y), night);
  float top = box(d, normalize(vec3(-.45, .82, .36)), normalize(vec3(.88, .45, .08)), normalize(vec3(-.12, -.33, .93)), vec2(.62, .36), soft);
  float strip = box(d, normalize(vec3(.86, .22, .46)), normalize(vec3(-.47, 0., .88)), vec3(0., 1., 0.), vec2(.14, .85), soft * 1.6);
  return c + vec3(2.7) * top + vec3(1.5, 1.52, 1.58) * strip;
}
vec3 film(vec3 x) { return clamp((x * (2.51 * x + .03)) / (x * (2.43 * x + .59) + .14), 0., 1.); }
void main() {
  vec3 n = normalize(normal);
  vec3 v = normalize(eye - world);
  float facing = clamp(dot(n, v), 0., 1.);
  float rim = pow(1. - facing, 5.);
  vec3 shine = room(reflect(-v, n), .16);
  vec3 key = normalize(vec3(-.45, .82, .36));
  if (feel.y > 1.5) { // glass
    float edgeOn = pow(1. - abs(n.y), 1.5);
    float glint = .04 + .96 * rim;
    vec3 c = mix(vec3(.55, .78, .70), vec3(.24, .47, .41), edgeOn) * mix(1., .75, night);
    float a = mix(.07, .72, edgeOn) + feel.x * .22;
    c = mix(c, vec3(1.), feel.x * .55);
    vec3 lit = c * a + shine * glint * .30;
    a = clamp(a + glint * .25, 0., 1.) * tone.a;
    colour = vec4(pow(film(lit / max(a, .001) * tone.a), vec3(1. / 2.2)) * a, a);
    return;
  }
  if (feel.y > .5) { // a step that was refused: only its outline
    float up = abs(n.y);
    float edges = smoothstep(.10, .45, up) * (1. - smoothstep(.80, .985, up));
    float a = clamp(.03 + .62 * edges + .16 * pow(1. - facing, 4.), 0., 1.) * tone.a;
    colour = vec4(pow(tone.rgb, vec3(1. / 2.2)) * a, a);
    return;
  }
  float wrap = clamp(dot(n, key) * .52 + .48, 0., 1.);
  vec3 sky = mix(vec3(.46, .46, .48), vec3(.80, .82, .87), n.y * .5 + .5);
  sky = mix(sky, sky * .70, night);
  // Where one slab rests on another, less light gets in.
  float near = .055;
  float shade = 1.;
  if (abs(n.y) < .9) {
    shade -= feel.z * .42 * exp(-local.y / near);
    shade -= feel.w * .30 * exp(-(tall - local.y) / near);
  }
  float low = clamp(world.y / .5, 0., 1.);
  shade *= mix(.80, 1., low);
  vec3 base = tone.rgb;
  vec3 c = base * (sky * .66 + vec3(1.12, 1.10, 1.07) * wrap * wrap * .92) * shade;
  c += base * vec3(.30, .30, .32) * max(dot(n, vec3(.80, .10, .59)), 0.) * shade; // a second light from the right
  c += base * feel.x * .5;                        // working: lit from within
  c += shine * (.014 + .50 * rim) * mix(1., .8, night) * shade;
  float a = tone.a;
  if (mirror > 0.) a *= mirror * exp(-world.y * 1.6);
  // Never brighter than white: with little opacity, a browser may let that overflow.
  colour = vec4(min(pow(c / (1. + max(max(c.r, c.g), c.b) * .16), vec3(1. / 2.2)), 1.) * a, a);
}`;

const FLOOR_VERTEX = `#version 300 es
precision highp float;
layout(location=0) in vec2 at;
uniform mat4 view;
uniform vec4 centre; // x, z, reach
out vec2 p;
void main() { p = centre.xy + at * centre.z; gl_Position = view * vec4(p.x, 0., p.y, 1.); }`;

// The shadow of a rounded plate, worked out rather than drawn: a blurred rectangle has a
// closed form, so it is smooth at any size.
const FLOOR_FRAGMENT = `#version 300 es
precision highp float;
in vec2 p;
uniform vec4 blocks[24];  // x, z, half width, half depth
uniform vec4 heights[24]; // height, turn, strength
uniform int count;
uniform float night;
uniform vec4 centre;
out vec4 colour;
vec2 erf2(vec2 x) { vec2 s = sign(x), a = abs(x); x = 1. + (.278393 + (.230389 + .078108 * (a * a)) * a) * a; x *= x; return s - s / (x * x); }
float blurred(vec2 q, vec2 h, float sigma) {
  vec2 a = erf2((q + h) * .7071 / sigma), b = erf2((q - h) * .7071 / sigma);
  return .25 * (a.x - b.x) * (a.y - b.y);
}
void main() {
  float dark = 0.;
  for (int i = 0; i < count; i++) {
    float h = heights[i].x, c = cos(-heights[i].y), s = sin(-heights[i].y);
    vec2 q = mat2(c, s, -s, c) * (p - blocks[i].xy);
    vec2 thrown = mat2(c, s, -s, c) * (p - blocks[i].xy - vec2(.34, -.20) * min(h, 2.4));
    float near = blurred(q, blocks[i].zw * .97, .05) * .42 + blurred(q, blocks[i].zw, .16) * .22;
    float far = blurred(thrown, blocks[i].zw, .26 + min(h, 3.) * .20) * .26 * clamp(h * 2., 0., 1.);
    dark = max(dark, (near + far) * heights[i].z);
  }
  float a = clamp(dark, 0., .62) * smoothstep(1., .55, length(p - centre.xy) / centre.z);
  colour = vec4(vec3(.05, .055, .08) * a * (1. - night), a);
}`;

const linear = (hex) => [1, 3, 5].map((i) => (parseInt(hex.slice(i, i + 2), 16) / 255) ** 2.2);
const cache = new Map();
/** "#2f6bff" as linear red, green and blue. */
export function tint(hex) {
  if (!cache.has(hex)) cache.set(hex, linear(hex));
  return cache.get(hex);
}

function mesh() {
  const around = [];
  const N = 9;
  [[1, 1], [-1, 1], [-1, -1], [1, -1]].forEach(([sx, sz], q) => {
    for (let i = 0; i <= N; i++) {
      const t = ((q + i / N) * Math.PI) / 2;
      around.push([sx, sz, Math.cos(t), Math.sin(t)]);
    }
  });
  const M = 5;
  const rows = [];
  for (let i = M; i >= 0; i--) { const f = (i / M) * (Math.PI / 2); rows.push([Math.cos(f), Math.sin(f), 1]); }
  for (let i = 0; i <= M; i++) { const f = (i / M) * (Math.PI / 2); rows.push([Math.cos(f), -Math.sin(f), -1]); }
  const points = [];
  for (const row of rows) for (const at of around) points.push(...at, ...row);
  const top = rows.length * around.length;
  points.push(0, 0, 0, 0, 0, 1, 1, 0, 0, 0, 0, 0, -1, -1);
  const faces = [];
  const A = around.length;
  for (let r = 0; r + 1 < rows.length; r++) {
    for (let i = 0; i < A; i++) {
      const j = (i + 1) % A;
      const [a, b, c, d] = [r * A + i, r * A + j, (r + 1) * A + i, (r + 1) * A + j];
      faces.push(a, b, c, b, d, c);
    }
  }
  const lastRow = (rows.length - 1) * A;
  for (let i = 0; i < A; i++) {
    const j = (i + 1) % A;
    faces.push(top, j, i, top + 1, lastRow + i, lastRow + j);
  }
  return { points: new Float32Array(points), faces: new Uint16Array(faces) };
}

const multiply = (a, b) => {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) for (let k = 0; k < 4; k++) out[c * 4 + r] += a[k * 4 + r] * b[c * 4 + k];
  return out;
};

export class Stage {
  /** Throws when the browser has no WebGL 2. makeStage() then uses the flat version. */
  constructor(canvas, kind = "webgl2") {
    this.canvas = canvas;
    const gl = canvas.getContext(kind, { alpha: true, antialias: true, premultipliedAlpha: true, powerPreference: "low-power" });
    if (!gl) throw new Error("no WebGL 2");
    this.gl = gl;
    this.data = new Float32Array(MAX * FIELDS);
    this.build();
    this.lost = false;
    canvas.addEventListener("webglcontextlost", (event) => { event.preventDefault(); this.lost = true; });
    canvas.addEventListener("webglcontextrestored", () => { this.build(); this.lost = false; this.onRestore?.(); });
  }

  build() {
    const { gl } = this;
    const program = (vertex, fragment) => {
      const made = gl.createProgram();
      for (const [type, source] of [[gl.VERTEX_SHADER, vertex], [gl.FRAGMENT_SHADER, fragment]]) {
        const shader = gl.createShader(type);
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(shader));
        gl.attachShader(made, shader);
      }
      gl.linkProgram(made);
      if (!gl.getProgramParameter(made, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(made));
      const names = {};
      const total = gl.getProgramParameter(made, gl.ACTIVE_UNIFORMS) || 0;
      for (let i = 0; i < total; i++) { const { name } = gl.getActiveUniform(made, i); names[name.replace("[0]", "")] = gl.getUniformLocation(made, name); }
      return { made, names };
    };
    this.slabs = program(VERTEX, FRAGMENT);
    this.floor = program(FLOOR_VERTEX, FLOOR_FRAGMENT);

    const { points, faces } = mesh();
    this.faces = faces.length;
    this.solid = gl.createVertexArray();
    gl.bindVertexArray(this.solid);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, points, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 28, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 3, gl.FLOAT, false, 28, 16);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, faces, gl.STATIC_DRAW);
    this.rows = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, this.rows);
    gl.bufferData(gl.ARRAY_BUFFER, this.data.byteLength, gl.DYNAMIC_DRAW);
    for (let i = 0; i < 4; i++) {
      gl.enableVertexAttribArray(2 + i);
      gl.vertexAttribPointer(2 + i, 4, gl.FLOAT, false, FIELDS * 4, i * 16);
      gl.vertexAttribDivisor(2 + i, 1);
    }
    this.sheet = gl.createVertexArray();
    gl.bindVertexArray(this.sheet);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
    gl.bindVertexArray(null);
  }

  /** Match the canvas to its box on the page. */
  resize() {
    const { canvas } = this;
    const scale = Math.min(window.devicePixelRatio || 1, 2);
    this.width = canvas.clientWidth;
    this.height = canvas.clientHeight;
    const [w, h] = [Math.max(1, Math.round(this.width * scale)), Math.max(1, Math.round(this.height * scale))];
    if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; }
  }

  /**
   * turn, tilt   where the camera stands, in radians
   * distance     from the point it looks at
   * at           that point
   * lens         vertical field of view, in radians
   * shift        moves the picture inside the canvas, as a share of its size
   */
  look({ turn = 0, tilt = 0.25, distance = 12, at = [0, 1.5, 0], lens = 0.36, shift = [0, 0] }) {
    const eye = [at[0] + distance * Math.cos(tilt) * Math.sin(turn), at[1] + distance * Math.sin(tilt), at[2] + distance * Math.cos(tilt) * Math.cos(turn)];
    const f = [at[0] - eye[0], at[1] - eye[1], at[2] - eye[2]].map((x) => x / distance);
    const side = Math.hypot(f[0], f[2]) || 1;
    const s = [-f[2] / side, 0, f[0] / side];
    const u = [s[1] * f[2] - s[2] * f[1], s[2] * f[0] - s[0] * f[2], s[0] * f[1] - s[1] * f[0]];
    const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
    const camera = new Float32Array([s[0], u[0], -f[0], 0, s[1], u[1], -f[1], 0, s[2], u[2], -f[2], 0, -dot(s, eye), -dot(u, eye), dot(f, eye), 1]);
    const near = Math.max(0.1, distance * 0.05);
    const far = distance * 6 + 40;
    const t = 1 / Math.tan(lens / 2);
    const aspect = (this.width || 1) / (this.height || 1);
    const lensMatrix = new Float32Array([t / aspect, 0, 0, 0, 0, t, 0, 0, -shift[0] * 2, -shift[1] * 2, (far + near) / (near - far), -1, 0, 0, (2 * far * near) / (near - far), 0]);
    this.eye = eye;
    this.view = multiply(lensMatrix, camera);
  }

  /** Where a point of the scene is on the page, in pixels from the canvas's top left. */
  project([x, y, z]) {
    const m = this.view;
    const w = m[3] * x + m[7] * y + m[11] * z + m[15];
    return [((m[0] * x + m[4] * y + m[8] * z + m[12]) / w + 1) * 0.5 * this.width, (1 - (m[1] * x + m[5] * y + m[9] * z + m[13]) / w) * 0.5 * this.height];
  }

  /**
   * slabs: [{ x, y, z, turn, w, h, d, r, colour, alpha, glow, kind, below, above }], where
   * y is the slab's underside. Solid ones first. shadows: what stands on the floor.
   */
  draw({ slabs, shadows = [], reach = 9, middle = [0, 0], mirror = 0, night = 0, edge = 0.045 }) {
    const { gl, data } = this;
    if (this.lost) return;
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.enable(gl.DEPTH_TEST);

    const order = [...slabs].sort((a, b) => (a.kind || 0) - (b.kind || 0) || (a.alpha ?? 1) < (b.alpha ?? 1) ? 1 : 0).sort((a, b) => (a.kind || 0) - (b.kind || 0)).slice(0, MAX);
    order.forEach((slab, i) => {
      const [r, g, b] = Array.isArray(slab.colour) ? slab.colour : tint(slab.colour);
      data.set([slab.x || 0, slab.y + slab.h / 2, slab.z || 0, slab.turn || 0, slab.w, slab.h, slab.d, slab.r ?? 0.3, r, g, b, slab.alpha ?? 1, slab.glow || 0, slab.kind || 0, slab.below || 0, slab.above || 0], i * FIELDS);
    });
    const solid = order.filter((slab) => !slab.kind).length;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.rows);
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, 0, order.length * FIELDS);

    const use = ({ made, names }) => { gl.useProgram(made); gl.uniformMatrix4fv(names.view, false, this.view); return names; };

    if (mirror > 0 && solid) {
      const names = use(this.slabs);
      gl.uniform3fv(names.eye, [this.eye[0], -this.eye[1], this.eye[2]]);
      gl.uniform1f(names.edge, edge);
      gl.uniform1f(names.mirror, mirror);
      gl.uniform1f(names.night, night);
      gl.bindVertexArray(this.solid);
      // The reflection is see-through, so each plate may show only its near side: a far
      // side behind it would blend in twice. Mirroring also turns the triangles over.
      gl.enable(gl.CULL_FACE);
      gl.frontFace(gl.CW);
      gl.drawElementsInstanced(gl.TRIANGLES, this.faces, gl.UNSIGNED_SHORT, 0, solid);
      gl.frontFace(gl.CCW);
      gl.disable(gl.CULL_FACE);
      gl.clear(gl.DEPTH_BUFFER_BIT);
    }
    if (shadows.length) {
      const names = use(this.floor);
      gl.disable(gl.DEPTH_TEST);
      const some = shadows.slice(0, 24);
      gl.uniform4f(names.centre, middle[0], middle[1], reach, 0);
      gl.uniform4fv(names.blocks, some.flatMap(({ x = 0, z = 0, w, d }) => [x, z, w / 2, d / 2]));
      gl.uniform4fv(names.heights, some.flatMap(({ h, turn = 0, strength = 1 }) => [h, turn, strength, 0]));
      gl.uniform1i(names.count, some.length);
      gl.uniform1f(names.night, night);
      gl.bindVertexArray(this.sheet);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.enable(gl.DEPTH_TEST);
    }
    const names = use(this.slabs);
    gl.uniform3fv(names.eye, this.eye);
    gl.uniform1f(names.edge, edge);
    gl.uniform1f(names.mirror, 0);
    gl.uniform1f(names.night, night);
    gl.bindVertexArray(this.solid);
    if (solid) gl.drawElementsInstanced(gl.TRIANGLES, this.faces, gl.UNSIGNED_SHORT, 0, solid);
    if (order.length > solid) {
      // See-through slabs come last and do not hide each other.
      gl.depthMask(false);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.rows);
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, data, solid * FIELDS, (order.length - solid) * FIELDS);
      gl.drawElementsInstanced(gl.TRIANGLES, this.faces, gl.UNSIGNED_SHORT, 0, order.length - solid);
      gl.depthMask(true);
    }
    gl.bindVertexArray(null);
  }
}

/**
 * Runs a scene only while it is on screen and something is changing. `frame(seconds)`
 * returns true while it wants another frame. Call wake() after any change.
 */
export function runner(element, frame) {
  let visible = false;
  let asked = 0;
  let last = 0;
  const tick = (now) => {
    asked = 0;
    const seconds = Math.min(0.05, last ? (now - last) / 1000 : 0.016);
    last = now;
    if (frame(seconds) && visible) wake();
    else last = 0;
  };
  function wake() { if (visible && !asked) asked = requestAnimationFrame(tick); }
  new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; if (visible) wake(); }, { rootMargin: "80px" }).observe(element);
  new ResizeObserver(wake).observe(element);
  return wake;
}

/** The same scene drawn with plain shapes, for browsers without WebGL 2. */
class FlatStage extends Stage {
  build() {}

  constructor(canvas) {
    super(canvas, "2d");
  }

  draw({ slabs, shadows = [], night = 0 }) {
    const { gl: pen } = this;
    const scale = this.canvas.width / (this.width || 1);
    pen.setTransform(scale, 0, 0, scale, 0, 0);
    pen.clearRect(0, 0, this.width, this.height);
    const shape = (points, colour, alpha, line) => {
      pen.globalAlpha = Math.max(0, Math.min(1, alpha));
      pen.beginPath();
      for (const point of points) pen.lineTo(...this.project(point));
      pen.closePath();
      if (line) { pen.strokeStyle = colour; pen.lineWidth = 1.5; pen.stroke(); } else { pen.fillStyle = colour; pen.fill(); }
    };
    const corners = ({ x = 0, z = 0, w, d, turn = 0 }, grow = 1) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => {
      const [px, pz] = [(a * w * grow) / 2, (b * d * grow) / 2];
      return [x + px * Math.cos(turn) - pz * Math.sin(turn), z + px * Math.sin(turn) + pz * Math.cos(turn)];
    });
    for (const shadow of night ? [] : shadows) for (const grow of [1.18, 1.1, 1.03]) shape(corners(shadow, grow).map(([x, z]) => [x, 0, z]), "#14181f", 0.05);
    const far = (slab) => (slab.x || 0) * this.eye[0] + (slab.z || 0) * this.eye[2];
    for (const slab of [...slabs].sort((a, b) => (a.kind || 0) - (b.kind || 0) || far(a) - far(b) || a.y - b.y)) {
      const colour = Array.isArray(slab.colour) ? `rgb(${slab.colour.map((part) => Math.round(part ** (1 / 2.2) * 255)).join(" ")})` : slab.colour;
      const alpha = (slab.alpha ?? 1) * (slab.kind === 2 ? 0.3 : 1);
      const ring = corners(slab);
      const top = slab.y + slab.h;
      if (slab.kind === 1) { shape(ring.map(([x, z]) => [x, top, z]), colour, alpha, true); shape(ring.map(([x, z]) => [x, slab.y, z]), colour, alpha, true); continue; }
      ring.forEach(([x, z], i) => {
        const [nx, nz] = ring[(i + 1) % 4];
        const out = [nz - z, x - nx];
        if (out[0] * (this.eye[0] - x) + out[1] * (this.eye[2] - z) <= 0) return;
        const face = [[x, slab.y, z], [nx, slab.y, nz], [nx, top, nz], [x, top, z]];
        shape(face, colour, alpha);
        shape(face, "#000000", alpha * (out[0] > 0 ? 0.24 : 0.1));
      });
      shape(ring.map(([x, z]) => [x, top, z]), colour, alpha);
      shape(ring.map(([x, z]) => [x, top, z]), "#ffffff", alpha * 0.16);
    }
    pen.globalAlpha = 1;
  }
}

/** A 3D stage on this canvas, or the flat one where 3D is not available. */
export function makeStage(canvas) {
  try { return new Stage(canvas); } catch (error) {
    console.info(`On Your Tab draws without 3D here: ${error.message}`);
    const fresh = canvas.cloneNode();
    canvas.replaceWith(fresh); // a canvas that tried one kind of drawing cannot do another
    return new FlatStage(fresh);
  }
}

/** Move a value towards another, at the same speed whatever the frame rate. */
export const towards = (from, to, seconds, rate) => (Math.abs(to - from) < 1e-4 ? to : from + (to - from) * (1 - Math.exp(-seconds * rate)));

/** True when the visitor asked their computer for less motion. */
const less = matchMedia("(prefers-reduced-motion: reduce)");
export const calm = () => less.matches;

/** The pointer's place over an element, from -1 to 1 each way, for a slight change of view. */
export function pointerOver(element, wake) {
  const at = { x: 0, y: 0 };
  if (!matchMedia("(hover: hover)").matches) return at;
  element.addEventListener("pointermove", (event) => {
    if (calm()) return;
    const box = element.getBoundingClientRect();
    at.x = ((event.clientX - box.left) / box.width) * 2 - 1;
    at.y = ((event.clientY - box.top) / box.height) * 2 - 1;
    wake();
  });
  element.addEventListener("pointerleave", () => { at.x = 0; at.y = 0; wake(); });
  return at;
}
