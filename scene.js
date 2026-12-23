/*
 * ASCII renderer.
 *
 * Every element with data-shape (a cloud or a bird) is drawn here. Pass one
 * ray-marches each scene into a texture with one texel per character cell
 * (rgb = ink, a = how dense the character should be). Pass two swaps each texel
 * for a glyph. The character grid scrolls with the page, so clouds don't shimmer.
 *
 * To add a shape: add an entry to SHAPES, then use data-shape="its-name".
 */
(() => {
  const canvas = document.getElementById('scene');
  const gl = canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false });
  if (!gl) return; // The page is complete without the scene.

  const VERT = `#version 300 es
  void main() { gl_Position = vec4(vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2. - 1., 0., 1.); }`;

  const COMMON = `#version 300 es
  precision highp float;
  uniform vec2 uCell, uCenter, uHalf;
  uniform float uScroll, uTime, uSeed, uDark, uFar, uWarm;
  out vec4 outColor;
  float hash(vec3 p) { p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
  float noise(vec3 x) {
    vec3 i = floor(x), f = fract(x); f = f * f * (3. - 2. * f);
    return mix(mix(mix(hash(i), hash(i + vec3(1,0,0)), f.x), mix(hash(i + vec3(0,1,0)), hash(i + vec3(1,1,0)), f.x), f.y),
               mix(mix(hash(i + vec3(0,0,1)), hash(i + vec3(1,0,1)), f.x), mix(hash(i + vec3(0,1,1)), hash(i + vec3(1,1,1)), f.x), f.y), f.z);
  }
  float smin(float a, float b, float k) { float h = max(k - abs(a - b), 0.) / k; return min(a, b) - h * h * k * .25; }
  vec2 cellUV() {
    vec2 px = gl_FragCoord.xy * uCell - vec2(0., uScroll);
    vec2 q = px - uCenter; return vec2(q.x, -q.y);
  }
  float map(vec3 p);
  vec3 normal(vec3 p) {
    // Looping keeps one copy of map() in the compiled shader instead of four.
    vec3 n = vec3(0.);
    for (int i = min(int(uSeed), 0); i < 4; i++) {
      vec3 e = vec3((((i + 3) >> 1) & 1), ((i >> 1) & 1), (i & 1)) * 2. - 1.;
      n += e * map(p + e * .004);
    }
    return normalize(n);
  }
  `;

  const CLOUD = COMMON + `
  float map(vec3 p) {
    float d = 9.;
    for (int i = 0; i < 7; i++) {
      float f = float(i), k = f / 6. * 2. - 1.;
      float h = hash(vec3(uSeed, f, 3.7)), g = hash(vec3(f, uSeed, 8.1));
      float r = mix(.26, .5, h) * (1. - .45 * k * k);
      d = smin(d, length(p - vec3(k * 1.35, r - .52 + .18 * g * (1. - k * k), (g - .5) * .5)) - r, .16);
    }
    d = max(d, -.4 - p.y);
    vec3 q = p * 3.4 + vec3(uSeed * 7., -uTime * .12, uTime * .05);
    return d - (noise(q) - .5) * .26 - (noise(q * 2.3) - .5) * .12;
  }
  void main() {
    vec2 uv = cellUV() / uHalf.y;
    vec3 ro = vec3(0., -.1, -5.), rd = normalize(vec3(uv, 5.)), l = normalize(vec3(.6, .75, -.45));
    float t = 3.6, near = 9.;
    for (int i = 0; i < 44; i++) {
      vec3 p = ro + rd * t; float d = map(p); near = min(near, d);
      if (d < .012) {
        float lit = clamp(dot(normal(p), l) * .6 + .42, 0., 1.);
        lit *= .55 + .45 * smoothstep(-.5, .25, p.y);
        if (uDark > .5) {
          // Pale sky: the shaded side carries the color, and it warms toward sunset.
          vec3 shade = mix(vec3(.42, .6, .93), vec3(.9, .56, .6), uWarm);
          outColor = vec4(mix(shade, vec3(1.), lit), mix(.35, .95, lit)); return;
        }
        // The higher hero clouds sit back in the haze so the ones in front stand out.
        outColor = vec4(mix(mix(vec3(.72, .84, 1.), vec3(1.), lit), vec3(.5, .69, .98), uFar), mix(.16, 1. - .3 * uFar, lit)); return;
      }
      t += max(d * .7, .01);
      if (t > 6.6) break;
    }
    if (near > .055) discard;
    outColor = vec4(uDark > .5 ? vec3(1.) : vec3(.85, .92, 1.), .1);
  }`;

  // A flat silhouette: each character's density is how much of its cell the bird covers.
  const BIRD = COMMON + `
  float tri(vec2 p, vec2 a, vec2 b, vec2 c) {
    vec2 e0 = b - a, e1 = c - b, e2 = a - c, v0 = p - a, v1 = p - b, v2 = p - c;
    vec2 q0 = v0 - e0 * clamp(dot(v0, e0) / dot(e0, e0), 0., 1.), q1 = v1 - e1 * clamp(dot(v1, e1) / dot(e1, e1), 0., 1.), q2 = v2 - e2 * clamp(dot(v2, e2) / dot(e2, e2), 0., 1.);
    float s = sign(e0.x * e2.y - e0.y * e2.x);
    vec2 d = min(min(vec2(dot(q0, q0), s * (v0.x * e0.y - v0.y * e0.x)), vec2(dot(q1, q1), s * (v1.x * e1.y - v1.y * e1.x))), vec2(dot(q2, q2), s * (v2.x * e2.y - v2.y * e2.x)));
    return -sqrt(d.x) * sign(d.y);
  }
  float wing(vec2 p, vec2 root, float flap, float reach) {
    vec2 elbow = root + vec2(-.02, .42 * flap + .06) * reach, tip = root + vec2(-.5, .85 * flap - .05) * reach;
    return min(tri(p, root + vec2(.2, 0.), root - vec2(.2, 0.), elbow + vec2(.1, 0.)), tri(p, elbow + vec2(.1, 0.), root - vec2(.2, 0.), tip));
  }
  float map(vec3 q) {
    vec2 p = q.xy; float flap = sin(uTime * 4. + uSeed * 2.3);
    p.y += flap * .06 + .08;
    float body = (length(p * vec2(1., 3.2)) - .5) * .4;
    body = min(body, length(p - vec2(.5, .08)) - .13);
    body = min(body, tri(p, vec2(.58, .14), vec2(.58, .02), vec2(.84, .05)));
    body = min(body, tri(p, vec2(-.3, .02), vec2(-.86, .14), vec2(-.8, -.08)));
    return min(body, min(wing(p, vec2(.04, .04), flap, 1.), wing(p, vec2(.2, .06), flap * .9 + .1, .85)));
  }
  void main() {
    vec2 uv = cellUV(), k = uCell / 4.; float cover = 0.;
    for (int i = 0; i < 16; i++) cover += step(map(vec3((uv + (vec2(i % 4, i / 4) - 1.5) * k) / uHalf.x, 0.)), 0.) / 16.;
    if (cover < .15) {
      // Clear a little sky around the bird so it doesn't get lost in a cloud.
      if (map(vec3(uv / uHalf.x, 0.)) > .13) discard;
      outColor = vec4(0.); return;
    }
    outColor = vec4(1., .85, .42, .35 + .65 * cover);
  }`;

  const SHAPES = {
    cloud: { frag: CLOUD },
    bird: { frag: BIRD },
  };

  const GLYPH_FRAG = `#version 300 es
  precision highp float;
  uniform sampler2D uCells, uAtlas;
  uniform vec2 uCell, uSize;
  uniform float uScroll, uDpr, uLevels;
  uniform vec4 uCalm[3];
  out vec4 outColor;
  void main() {
    vec2 px = vec2(gl_FragCoord.x, uSize.y - gl_FragCoord.y) / uDpr + vec2(0., uScroll);
    vec2 c = px / uCell, f = fract(c);
    vec4 cell = texelFetch(uCells, ivec2(c), 0);
    if (cell.a == 0.) { outColor = vec4(0.); return; }
    float g = floor(cell.a * (uLevels - 1.) + .5);
    float a = texture(uAtlas, vec2((g + f.x) / uLevels, f.y)).r;
    a = max(a, cell.a * .16);
    // Thin the clouds out behind the text and menu so it stays readable.
    // Publications and Experience have dark text, which white clouds hurt less, so they keep more of them.
    vec2 p = (floor(c) + .5) * uCell - vec2(0., uScroll);
    for (int i = 0; i < 3; i++) {
      float d = length(max(max(uCalm[i].xy - p, p - uCalm[i].zw), 0.));
      a *= mix(i == 2 ? .35 : .1, 1., smoothstep(0., 90., d));
    }
    outColor = vec4(cell.rgb * a, a);
  }`;

  const parallel = gl.getExtension('KHR_parallel_shader_compile');

  function build(frag) {
    const prog = gl.createProgram();
    for (const [type, src] of [[gl.VERTEX_SHADER, VERT], [gl.FRAGMENT_SHADER, frag]]) {
      const s = gl.createShader(type);
      gl.shaderSource(s, src);
      gl.compileShader(s);
      gl.attachShader(prog, s);
    }
    gl.linkProgram(prog);
    return { prog, loc: null, failed: false };
  }

  // Compiles off-thread where the browser allows it, so the first frame never blocks.
  function ready(p) {
    if (p.loc) return true;
    if (p.failed) return false;
    if (parallel && !gl.getProgramParameter(p.prog, parallel.COMPLETION_STATUS_KHR)) return false;
    if (!gl.getProgramParameter(p.prog, gl.LINK_STATUS)) {
      p.failed = true;
      const logs = gl.getAttachedShaders(p.prog).map((s) => gl.getShaderInfoLog(s));
      console.error('Shape failed to compile:', gl.getProgramInfoLog(p.prog), ...logs);
      return false;
    }
    p.loc = {};
    const n = gl.getProgramParameter(p.prog, gl.ACTIVE_UNIFORMS);
    for (let i = 0; i < n; i++) {
      const { name } = gl.getActiveUniform(p.prog, i);
      p.loc[name] = gl.getUniformLocation(p.prog, name);
    }
    return true;
  }

  function texture(filter) {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    return t;
  }

  function uploadRed(tex, w, h, data) {
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, data);
  }

  const context2d = (w, h) => {
    const c = Object.assign(document.createElement('canvas'), { width: w, height: h });
    return c.getContext('2d', { willReadFrequently: true });
  };

  // Glyphs are ordered by how much ink they really put down in this font.
  const LEVELS = 20;
  const CANDIDATES = '.\'`,:;~-_=+*<>/\\^!?ivxzocsnuJLTYCVO0XZAKHNRDB8%#&$@M';
  const atlas = texture(gl.LINEAR);

  function buildAtlas(cw, ch) {
    const w = Math.round(cw * dpr), h = Math.round(ch * dpr);
    const ctx = context2d(w * LEVELS, h);
    ctx.font = `700 ${h * 0.92}px "B612 Mono", monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#fff';
    const drawGlyph = (c, i) => {
      ctx.save();
      ctx.beginPath();
      ctx.rect(i * w, 0, w, h);
      ctx.clip();
      ctx.fillText(c, (i + 0.5) * w, h * 0.52);
      ctx.restore();
    };
    const measured = [...CANDIDATES].map((c) => {
      ctx.clearRect(0, 0, w, h);
      drawGlyph(c, 0);
      const px = ctx.getImageData(0, 0, w, h).data;
      let sum = 0;
      for (let i = 3; i < px.length; i += 4) sum += px[i];
      return { c, sum };
    }).sort((a, b) => a.sum - b.sum);
    const lo = measured[0].sum, hi = measured.at(-1).sum;
    ctx.clearRect(0, 0, w * LEVELS, h);
    for (let i = 0; i < LEVELS; i++) {
      const want = lo + (hi - lo) * i / (LEVELS - 1);
      drawGlyph(measured.reduce((a, b) => Math.abs(b.sum - want) < Math.abs(a.sum - want) ? b : a).c, i);
    }
    const rgba = ctx.getImageData(0, 0, w * LEVELS, h).data;
    uploadRed(atlas, w * LEVELS, h, Uint8Array.from({ length: w * LEVELS * h }, (_, i) => rgba[i * 4 + 3]));
  }

  const glyphs = build(GLYPH_FRAG);
  const programs = {};
  const items = [...document.querySelectorAll('[data-shape]')].map((el, i) => {
    const kind = el.dataset.shape;
    programs[kind] ??= build(SHAPES[kind].frag);
    return {
      el, kind, program: programs[kind],
      seed: Number(el.dataset.seed || 0),
      depth: Number(el.dataset.depth || 0),
      far: el.matches('.hero .cloud') && Number(el.dataset.depth) > 0 ? 0.5 : 0,
      dark: el.closest('.below') ? 1 : 0,
      warm: 0, phase: i * 1.7,
    };
  });

  const calm = [...document.querySelectorAll('.intro, .nav nav, .on-sky')];
  const calmRects = new Float32Array(12), calmNow = new Float32Array(12);
  const cells = texture(gl.NEAREST);
  const target = gl.createFramebuffer();
  let dpr = 1, W = 0, H = 0, cw = 8, ch = 14, cols = 0, rows = 0, lost = false;

  function layout() {
    const width = canvas.clientWidth, height = canvas.clientHeight;
    const ratio = Math.min(window.devicePixelRatio || 1, 2);
    if (width !== W || height !== H || ratio !== dpr) {
      W = width; H = height; dpr = ratio;
      const small = W < 768;
      // Whole device pixels per cell keep glyphs crisp.
      cw = Math.round((small ? 4 : 7) * dpr) / dpr;
      ch = Math.round((small ? 6.5 : 12) * dpr) / dpr;
      canvas.width = Math.round(W * dpr);
      canvas.height = Math.round(H * dpr);
      cols = Math.ceil(W / cw) + 1;
      rows = Math.ceil(H / ch) + 2;
      gl.bindTexture(gl.TEXTURE_2D, cells);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, cols, rows, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindFramebuffer(gl.FRAMEBUFFER, target);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, cells, 0);
      buildAtlas(cw, ch);
    }
    const below = document.querySelector('.below').getBoundingClientRect();
    for (const item of items) {
      const r = item.el.getBoundingClientRect();
      Object.assign(item, { x: r.left, y: r.top + scrollY, w: r.width, h: r.height });
      item.warm = Math.min(1, Math.max(0, (r.top - below.top) / (below.height * 0.75)));
    }
    calm.forEach((el, i) => {
      const r = el.getBoundingClientRect();
      calmRects.set([r.left, r.top + scrollY, r.right, r.bottom + scrollY], i * 4);
    });
    invalidate();
  }

  let time = 4, last = 0, frame = 0, playing = false, dirty = true;

  function draw(now) {
    frame = 0;
    if (lost) return;
    const elapsed = now - last;
    // 30 fps suits the characters; scrolling redraws at full rate.
    if (!dirty && elapsed < 30) { schedule(); return; }
    last = now;
    dirty = false;
    const dt = playing ? Math.min(elapsed / 1000, 0.1) : 0;
    time += dt;

    const scroll = Math.max(0, scrollY), offset = scroll % ch;
    let waiting = !ready(glyphs), visible = false;

    gl.bindFramebuffer(gl.FRAMEBUFFER, target);
    gl.viewport(0, 0, cols, rows);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.enable(gl.SCISSOR_TEST);
    for (const item of items) {
      if (!item.w) continue;
      const drift = item.kind === 'cloud' ? Math.sin(time * 0.09 + item.phase) * W * 0.025 : 0;
      let x = item.x + drift, bob = 0;
      if (item.kind === 'bird') {
        // Cross the screen left to right, then come back in from the left edge.
        x = (item.x + item.w + time * (W * 0.03 + 25)) % (W + item.w * 2) - item.w;
        bob = Math.sin(time * 0.8 + item.phase) * item.h * 0.12;
      }
      const y = item.y + bob - scroll + item.depth * (item.kind === 'cloud' ? scroll - Math.max(0, item.y - H * 0.6) : 0);
      if (y > H || y + item.h < 0) continue;
      visible = true;
      if (!ready(item.program)) { waiting ||= !item.program.failed; continue; }

      const x0 = Math.max(0, Math.floor(x / cw)), x1 = Math.min(cols, Math.ceil((x + item.w) / cw));
      const y0 = Math.max(0, Math.floor((y + offset) / ch)), y1 = Math.min(rows, Math.ceil((y + item.h + offset) / ch));
      if (x1 <= x0 || y1 <= y0) continue;
      gl.scissor(x0, y0, x1 - x0, y1 - y0);

      const { prog, loc } = item.program;
      gl.useProgram(prog);
      gl.uniform2f(loc.uCell, cw, ch);
      gl.uniform2f(loc.uCenter, x + item.w / 2, y + item.h / 2);
      gl.uniform2f(loc.uHalf, item.w / 2, item.h / 2);
      gl.uniform1f(loc.uScroll, offset);
      gl.uniform1f(loc.uTime, time);
      gl.uniform1f(loc.uSeed, item.seed);
      gl.uniform1f(loc.uDark, item.dark);
      gl.uniform1f(loc.uFar, item.far);
      gl.uniform1f(loc.uWarm, item.warm);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    gl.disable(gl.SCISSOR_TEST);

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, canvas.width, canvas.height);
    if (ready(glyphs)) {
      const { prog, loc } = glyphs;
      gl.useProgram(prog);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, cells);
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, atlas);
      gl.uniform1i(loc.uCells, 0);
      gl.uniform1i(loc.uAtlas, 1);
      gl.uniform2f(loc.uCell, cw, ch);
      gl.uniform2f(loc.uSize, canvas.width, canvas.height);
      gl.uniform1f(loc.uScroll, offset);
      gl.uniform1f(loc.uDpr, dpr);
      gl.uniform1f(loc.uLevels, LEVELS);
      calmNow.set(calmRects);
      for (const i of [1, 3, 5, 7, 9, 11]) calmNow[i] -= scroll;
      gl.uniform4fv(loc['uCalm[0]'], calmNow);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    // Sleep when nothing on screen moves; scrolling and dragging wake it up.
    if (waiting) dirty = true;
    if (waiting || (playing && visible)) schedule();
  }

  function schedule() { if (!frame && !lost) frame = requestAnimationFrame(draw); }
  function invalidate() { dirty = true; schedule(); }

  // Motion control
  const button = document.getElementById('motion');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  function setPlaying(on) {
    playing = on;
    button.textContent = on ? 'Pause motion' : 'Play motion';
    invalidate();
  }
  button.addEventListener('click', () => setPlaying(!playing));
  reduced.addEventListener('change', () => setPlaying(!reduced.matches));

  addEventListener('scroll', invalidate, { passive: true });

  canvas.addEventListener('webglcontextlost', () => {
    lost = true;
    button.hidden = true;
  });

  document.fonts.load('700 14px "B612 Mono"', '@').catch(() => {}).then(() => {
    button.hidden = false;
    setPlaying(!reduced.matches);
    new ResizeObserver(layout).observe(document.body);
    addEventListener('resize', layout);
    layout();
  });
})();
