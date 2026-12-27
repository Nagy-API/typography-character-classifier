// The ink drop: a soft body that can take the shape of any character.
// A shape is a small grid holding, for every cell, the distance to the edge and an
// inflated height. Blending two grids melts one shape into the other.

const N = 128;
const FLOOR = 0.76; // where the body touches the ground, as a share of its box
const FACE = "Chango";

const M = N * 2; // shapes are measured on a finer grid, or the outline comes out bumpy
const pad = Object.assign(document.createElement("canvas"), { width: M, height: M });
const padCtx = pad.getContext("2d", { willReadFrequently: true });

// Exact distance transform (Felzenszwalb and Huttenlocher), one row or column at a time
function edt(grid) {
  const f = new Float64Array(M), v = new Int16Array(M), z = new Float64Array(M + 1);
  const line = (start, stride) => {
    for (let q = 0; q < M; q++) f[q] = grid[start + q * stride];
    let k = 0;
    v[0] = 0;
    z[0] = -1e20;
    z[1] = 1e20;
    for (let q = 1; q < M; q++) {
      let s;
      do {
        const r = v[k];
        s = (f[q] - f[r] + q * q - r * r) / (q - r) / 2;
      } while (s <= z[k] && --k > -1);
      v[++k] = q;
      z[k] = s;
      z[k + 1] = 1e20;
    }
    for (let q = 0, i = 0; q < M; q++) {
      while (z[i + 1] < q) i++;
      grid[start + q * stride] = f[v[i]] + (q - v[i]) ** 2;
    }
  };
  for (let x = 0; x < M; x++) line(x, M);
  for (let y = 0; y < M; y++) line(y * M, 1);
}

// Heavy enough to drop frames on a phone, so it pauses at every `yield`: `atOnce` ignores
// the pauses, `inPieces` lets the page draw in between.
function atOnce(work) {
  for (;;) {
    const { done, value } = work.next();
    if (done) return value;
  }
}

async function inPieces(work) {
  for (;;) {
    const until = performance.now() + 4;
    do {
      const { done, value } = work.next();
      if (done) return value;
    } while (performance.now() < until);
    await new Promise((resolve) => setTimeout(resolve));
  }
}

function* makeShape(draw) {
  padCtx.clearRect(0, 0, M, M);
  padCtx.fillStyle = "#000";
  draw(padCtx);
  const { data } = padCtx.getImageData(0, 0, M, M);
  const outer = new Float64Array(M * M), inner = new Float64Array(M * M);
  for (let i = 0; i < M * M; i++) {
    const a = data[i * 4 + 3] / 255;
    outer[i] = a === 1 ? 0 : a === 0 ? 1e20 : Math.max(0, 0.5 - a) ** 2;
    inner[i] = a === 1 ? 1e20 : a === 0 ? 0 : Math.max(0, a - 0.5) ** 2;
  }
  yield;
  edt(outer);
  yield;
  edt(inner);
  yield;
  const edge = new Float64Array(N * N), cells = [];
  for (let i = 0; i < N * N; i++) {
    const x = i % N, y = (i - x) / N, k = (y * M + x) * 2;
    for (const j of [k, k + 1, k + M, k + M + 1]) edge[i] += (Math.sqrt(inner[j]) - Math.sqrt(outer[j])) / M / 4;
    if (edge[i] > 0 && x && x < N - 1 && y && y < N - 1) cells.push(i);
  }
  const inside = Int32Array.from(cells);
  // Inflate it like a balloon: solve for a membrane pushed up evenly from below
  const height = new Float64Array(N * N);
  for (let pass = 0; pass < 110; pass++) {
    if (pass % 10 === 0) yield;
    for (const i of inside) height[i] += 1.9 * ((height[i - 1] + height[i + 1] + height[i - N] + height[i + N] + 1) / 4 - height[i]);
  }
  // Soften the corners a little, it is made of liquid
  for (const stride of [1, N, 1, N]) {
    const copy = edge.slice();
    for (let i = stride; i < N * N - stride; i++) edge[i] = (copy[i - stride] + 2 * copy[i] + copy[i + stride]) / 4;
  }
  const field = new Float32Array(N * N * 2);
  for (let i = 0; i < N * N; i++) {
    field[i * 2] = edge[i];
    field[i * 2 + 1] = Math.max(0, height[i]);
  }
  return field;
}

const depth = (field, u, v) => {
  const x = Math.round(u * N), y = Math.round(v * N);
  return x < 0 || y < 0 || x >= N || y >= N ? -1 : field[(y * N + x) * 2];
};

function dropShape() {
  const field = atOnce(makeShape((c) => {
    c.scale(M, M);
    c.beginPath();
    c.moveTo(0.585, 0.045);
    c.bezierCurveTo(0.56, 0.24, 0.87, 0.31, 0.87, 0.53);
    c.bezierCurveTo(0.87, 0.7, 0.71, FLOOR, 0.5, FLOOR);
    c.bezierCurveTo(0.29, FLOOR, 0.13, 0.7, 0.13, 0.53);
    c.bezierCurveTo(0.13, 0.31, 0.45, 0.28, 0.585, 0.045);
    c.fill();
    c.setTransform(1, 0, 0, 1, 0, 0);
  }));
  return { field, eyes: [0.395, 0.605, 0.46, 0.062], mouth: 1 };
}

function fontSize(character) {
  padCtx.font = `100px ${FACE}`;
  const m = padCtx.measureText(character);
  return Math.min(0.92, 84 / Math.max(1, m.actualBoundingBoxLeft + m.actualBoundingBoxRight));
}

const known = new Map();
function* letterShape(character, size) {
  const key = character + size.toFixed(3);
  if (known.has(key)) return known.get(key);
  const field = yield* makeShape((c) => {
    c.font = `${size * M}px ${FACE}, sans-serif`;
    const m = c.measureText(character);
    c.fillText(character, (M - m.actualBoundingBoxRight + m.actualBoundingBoxLeft) / 2, FLOOR * M);
  });
  // The eyes go where the stroke has room for both, as high as possible
  let best = [0.45, 0.55, 0.5, 0.034], score = -9;
  for (const gap of [0.13, 0.1, 0.075]) {
    yield;
    for (let v = 0.06; v < 0.95; v += 0.015)
      for (let u = 0.08; u < 0.92; u += 0.015) {
        const room = Math.min(depth(field, u - gap / 2, v), depth(field, u + gap / 2, v));
        const s = Math.min(room, 0.075) - v * 0.06 + gap * 0.15;
        if (room > 0.012 && s > score) [score, best] = [s, [u - gap / 2, u + gap / 2, v, Math.min(gap * 0.47, Math.max(0.032, room))]];
      }
  }
  const shape = { field, eyes: best, mouth: 0 };
  known.set(key, shape);
  return shape;
}

// ---------- drawing the body ----------

const VERTEX = `#version 300 es
in vec2 at; out vec2 uv;
void main() { uv = vec2(at.x, 1. - at.y); gl_Position = vec4(at * 2. - 1., 0, 1); }`;

const FRAGMENT = `#version 300 es
precision highp float;
in vec2 uv; out vec4 color;
uniform sampler2D body, belly;
uniform vec2 squash;
uniform float time, wobble, full;
const float N = ${N}.;

// Smooth sampling, so the grid never shows in the reflections
vec2 at(vec2 p) {
  p = p * N - .5;
  vec2 f = fract(p), i = floor(p) + .5;
  vec2 w0 = (1. - f) * (1. - f) * (1. - f) / 6., w3 = f * f * f / 6.;
  vec2 w1 = 2. / 3. - f * f * (1. - f / 2.), w2 = 1. - w0 - w1 - w3;
  vec2 a = w0 + w1, b = w2 + w3, p0 = (i - 1. + w1 / a) / N, p1 = (i + 1. + w3 / b) / N;
  return (texture(body, p0).rg * a.x + texture(body, vec2(p1.x, p0.y)).rg * b.x) * a.y
       + (texture(body, vec2(p0.x, p1.y)).rg * a.x + texture(body, p1).rg * b.x) * b.y;
}

void main() {
  vec2 foot = vec2(.5, ${FLOOR});
  vec2 p = (uv - foot) / squash + foot;
  float lift = clamp((foot.y - p.y) * 1.6, 0., 1.);
  p += wobble * lift * .03 * vec2(sin(p.y * 11. + time * 13.), .6 * sin(p.x * 10. + time * 11.));
  p.x += .006 * lift * sin(time * 1.7);
  vec2 here = at(p);
  float edge = max(fwidth(here.r), 1e-4), alpha = smoothstep(-edge, edge, here.r);
  if (alpha < .004) { color = vec4(0); return; }
  float e = 1. / N;
  vec2 slope = vec2(at(p + vec2(e, 0)).g - at(p - vec2(e, 0)).g, at(p + vec2(0, e)).g - at(p - vec2(0, e)).g) * .5;
  vec3 n = normalize(vec3(-slope / sqrt(max(here.g, .35)), 1.));
  vec3 light = normalize(vec3(-.5, -.75, .75));
  float lit = dot(n, light) * .5 + .5;
  vec3 c = mix(vec3(.66, .13, .01), vec3(1., .40, .06), smoothstep(.12, .68, lit));
  c = mix(c, vec3(1., .62, .20), smoothstep(.72, 1., lit) * .75);
  // Light that travelled through the ink and comes out at the bottom
  c += vec3(.55, .20, .02) * pow(1. - n.z, 1.6) * smoothstep(.1, .9, n.y);
  if (full > .01) {
    vec2 b = (p - vec2(.5, .595)) / .32 + .5;
    if (b.x > 0. && b.x < 1. && b.y > 0. && b.y < 1.) {
      vec2 cell = fract(b * 28.);
      float gap = step(.08, cell.x) * step(.08, cell.y);
      c = mix(c, vec3(.30, .03, .02), texelFetch(belly, ivec2(b * 28.), 0).r * gap * full);
    }
  }
  vec3 h = normalize(light + vec3(0, 0, 1));
  float gloss = pow(max(dot(n, h), 0.), 90.);
  c += vec3(1., .95, .85) * (smoothstep(.35, .6, gloss) * .85 + pow(max(dot(n, h), 0.), 18.) * .16);
  color = vec4(min(c, 1.), 1) * alpha;
}`;

function painter(canvas) {
  const gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) return flatPainter(canvas);
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, VERTEX], [gl.FRAGMENT_SHADER, FRAGMENT]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) console.error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.bindAttribLocation(program, 0, "at");
  gl.linkProgram(program);
  gl.useProgram(program);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
  const uniform = (name) => gl.getUniformLocation(program, name);
  const u = Object.fromEntries(["body", "belly", "squash", "time", "wobble", "full"].map((name) => [name, uniform(name)]));
  const texture = (unit, filter) => {
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    for (const [key, value] of [[gl.TEXTURE_MIN_FILTER, filter], [gl.TEXTURE_MAG_FILTER, filter], [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]])
      gl.texParameteri(gl.TEXTURE_2D, key, value);
  };
  texture(0, gl.LINEAR);
  texture(1, gl.NEAREST);
  gl.uniform1i(u.body, 0);
  gl.uniform1i(u.belly, 1);
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 28, 28, 0, gl.RED, gl.UNSIGNED_BYTE, new Uint8Array(784));
  return {
    body(field) {
      gl.activeTexture(gl.TEXTURE0);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RG16F, N, N, 0, gl.RG, gl.FLOAT, field);
    },
    belly(values) {
      gl.activeTexture(gl.TEXTURE1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, 28, 28, 0, gl.RED, gl.UNSIGNED_BYTE, Uint8Array.from(values));
    },
    paint({ squash, time, wobble, full }) {
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.uniform2f(u.squash, ...squash);
      gl.uniform1f(u.time, time);
      gl.uniform1f(u.wobble, wobble);
      gl.uniform1f(u.full, full);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    },
  };
}

// Without WebGL the drop is flat, and everything else still works
function flatPainter(canvas) {
  const ctx = canvas.getContext("2d");
  const image = new ImageData(N, N);
  const flat = Object.assign(document.createElement("canvas"), { width: N, height: N });
  return {
    body(field) {
      for (let i = 0; i < N * N; i++) image.data.set([255, 107, 26, Math.max(0, Math.min(1, field[i * 2] * N + 0.5)) * 255], i * 4);
      flat.getContext("2d").putImageData(image, 0, 0);
    },
    belly() {},
    paint({ squash: [sx, sy] }) {
      const { width: w, height: h } = canvas;
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(flat, (w * (1 - sx)) / 2, h * FLOOR * (1 - sy), w * sx, h * sy);
    },
  };
}

// ---------- the creature ----------

export function spring(x, stiffness, damping) {
  return {
    x, v: 0, to: x,
    step(dt) {
      this.v += ((this.to - this.x) * stiffness - this.v * damping) * dt;
      this.x += this.v * dt;
      return this.x;
    },
    jump(value) {
      this.x = this.to = value;
      this.v = 0;
    },
  };
}

// Both guesses are drawn at the same size, so the body does not jump when it moves between them
const sharedSize = (character, partner) => Math.min(fontSize(character), fontSize(partner));

// Above this the body looks the same and only costs the graphics chip more
const MAX_PIXELS = 1600;

export function createCreature(canvas, shadow, calm) {
  const paint = painter(canvas);
  const drop = dropShape();
  const current = new Float32Array(drop.field);
  let from = current.slice();
  let shape = drop;
  const morph = spring(1, 190, 15);
  const stretch = spring(1, 260, 11); // taller above 1, flatter below
  const mouth = spring(0, 320, 24);
  const full = spring(0, 90, 19);
  const smile = spring(1, 120, 20);
  const eyes = drop.eyes.map((value) => spring(value, 170, 19));
  const gaze = [spring(0, 140, 20), spring(0, 140, 20)];
  let wobble = 0, chewing = false, time = 0, blink = 2.5, box = { x: 0, y: 0, size: 1 };
  paint.body(current);

  const place = (u, v) => {
    const wide = 1 / Math.sqrt(stretch.x);
    return [box.x + (0.5 + (u - 0.5) * wide) * box.size, box.y + (FLOOR + (v - FLOOR) * stretch.x) * box.size];
  };

  function become(next) {
    if (next === shape) return;
    shape = next;
    from = current.slice();
    morph.x = morph.v = 0;
    morph.to = 1;
    next.eyes.forEach((value, i) => (eyes[i].to = value));
    smile.to = next.mouth;
    if (calm.matches) {
      morph.jump(1);
      eyes.forEach((eye) => eye.jump(eye.to));
      smile.jump(smile.to);
      current.set(next.field);
      paint.body(current);
    } else stretch.v += 3.2;
  }

  return {
    get box() { return box; },
    get mouthAt() { return place(0.5, 0.63); },
    get isDrop() { return shape === drop; },
    get morphing() { return morph.x < 0.5; },
    resize(next) {
      box = next;
      const pixels = Math.min(MAX_PIXELS, Math.round(next.size * Math.min(devicePixelRatio || 1, 2)));
      if (canvas.width !== pixels) canvas.width = canvas.height = pixels;
      // Moved with a transform: changing left and top counts as the page jumping around
      Object.assign(canvas.style, { transform: `translate(${next.x}px, ${next.y}px)`, width: `${next.size}px`, height: `${next.size}px` });
      Object.assign(shadow.style, { width: `${next.size * 0.76}px`, height: `${next.size * 0.09}px` });
    },
    drop() { become(drop); },
    letter(character, partner = character) {
      become(atOnce(letterShape(character, sharedSize(character, partner))));
    },
    // Works the shapes out ahead of time, so turning into one does not stop the animation
    async prepare(character, partner = character) {
      const size = sharedSize(character, partner);
      for (const each of new Set([character, partner])) await inPieces(letterShape(each, size));
    },
    open(amount) { mouth.to = amount; },
    belly(values) {
      if (values) paint.belly(values);
      full.to = values ? 1 : 0;
      // Eyes up and mouth shut, so the belly can be read
      if (shape === drop) {
        eyes[2].to = drop.eyes[2] - (values ? 0.1 : 0);
        eyes[3].to = drop.eyes[3] * (values ? 0.8 : 1);
        eyes[0].to = drop.eyes[0] + (values ? 0.025 : 0);
        eyes[1].to = drop.eyes[1] - (values ? 0.025 : 0);
        smile.to = values ? 0 : 1;
      }
      if (calm.matches) full.jump(full.to);
    },
    chew(on) { chewing = on; },
    kick(force, shake = 0) {
      if (calm.matches) return;
      stretch.v += force;
      wobble = Math.max(wobble, shake);
    },
    look([x, y]) {
      const [cx, cy] = place((eyes[0].x + eyes[1].x) / 2, eyes[2].x);
      const [dx, dy] = [x - cx, y - cy], far = Math.hypot(dx, dy) || 1, pull = Math.min(1, far / (box.size * 0.35));
      gaze[0].to = (dx / far) * pull;
      gaze[1].to = (dy / far) * pull;
    },
    update(dt) {
      time += dt;
      if (morph.x !== 1 || morph.v) {
        const m = morph.step(dt);
        if (Math.abs(m - 1) < 0.002 && Math.abs(morph.v) < 0.02) morph.jump(1);
        for (let i = 0; i < current.length; i++) current[i] = from[i] + (shape.field[i] - from[i]) * morph.x;
        paint.body(current);
      }
      if (chewing && !calm.matches) {
        stretch.v += Math.sin(time * 19) * 26 * dt;
        wobble = Math.max(wobble, 0.35);
      }
      wobble *= Math.exp(-dt * 2.6);
      if (!calm.matches) stretch.to = 1 + Math.sin(time * 2.1) * 0.013;
      stretch.step(dt);
      stretch.x = Math.max(0.55, Math.min(1.6, stretch.x));
      for (const s of [mouth, full, smile, ...eyes, ...gaze]) s.step(dt);
      blink -= dt;
      if (blink < -0.13) blink = 1.6 + Math.random() * 3.4;
      paint.paint({ squash: [1 / Math.sqrt(stretch.x), stretch.x], time: calm.matches ? 0 : time, wobble, full: Math.max(0, full.x) });
      const wide = (0.33 / stretch.x + 0.05) / 0.38;
      shadow.style.transform = `translate(${box.x + box.size * 0.12}px, ${box.y + box.size * (FLOOR - 0.045)}px) scaleX(${wide.toFixed(4)})`;
    },
    face(ctx) {
      const size = box.size;
      const shut = blink < 0 ? Math.abs(blink + 0.065) / 0.065 : 1;
      const wide = 1 + Math.max(0, mouth.x) * 0.18;
      for (const u of [eyes[0].x, eyes[1].x]) {
        const [x, y] = place(u, eyes[2].x), r = eyes[3].x * size * wide;
        ctx.fillStyle = "#fffaf2";
        ctx.beginPath();
        ctx.ellipse(x, y, r, Math.max(r * 0.08, r * 1.12 * Math.min(1, shut)), 0, 0, 7);
        ctx.fill();
        if (shut < 0.35) continue;
        const px = x + gaze[0].x * r * 0.42, py = y + gaze[1].x * r * 0.46;
        ctx.fillStyle = "#2a0a04";
        ctx.beginPath();
        ctx.arc(px, py, r * 0.56, 0, 7);
        ctx.fill();
        ctx.fillStyle = "#fffaf2";
        ctx.beginPath();
        ctx.arc(px - r * 0.18, py - r * 0.2, r * 0.17, 0, 7);
        ctx.fill();
      }
      if (smile.x < 0.05) return;
      const gape = Math.max(0, mouth.x);
      const [x, y] = place(0.5, 0.6 + gape * 0.03);
      ctx.globalAlpha = Math.min(1, smile.x);
      ctx.fillStyle = ctx.strokeStyle = "#4a0d05";
      const chomp = chewing ? Math.sin(time * 19) * 0.012 * size : 0;
      if (gape < 0.12) {
        ctx.lineWidth = size * 0.016;
        ctx.lineCap = "round";
        ctx.beginPath();
        ctx.moveTo(x - size * 0.055, y);
        ctx.quadraticCurveTo(x, y + size * (chewing ? 0 : 0.045) + chomp, x + size * 0.055, y);
        ctx.stroke();
      } else {
        const w = size * (0.055 + gape * 0.075), h = size * gape * 0.115;
        ctx.beginPath();
        ctx.ellipse(x, y, w, h, 0, 0, 7);
        ctx.fill();
        ctx.save();
        ctx.clip();
        ctx.fillStyle = "#ff8f7a";
        ctx.beginPath();
        ctx.ellipse(x, y + h * 0.85, w * 0.72, h * 0.6, 0, 0, 7);
        ctx.fill();
        ctx.restore();
      }
      ctx.globalAlpha = 1;
    },
  };
}
