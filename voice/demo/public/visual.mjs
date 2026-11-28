// Full-screen fluid gradient driven by local audio levels. Analysis stays in the
// browser: AnalyserNodes read the mic and the reply element, nothing is sent anywhere.

const vertex = `
attribute vec2 a;
void main() { gl_Position = vec4(a, 0.0, 1.0); }
`;

const fragment = `
precision highp float;
uniform vec2 uRes;
uniform float uTime;
uniform float uUser;
uniform float uAgent;
uniform float uThink;
uniform float uLive;
uniform float uWarp;

// A pair of broad, folding waves keeps the field smooth at presentation scale.
float current(vec3 p) {
  vec2 v = p.xy + 0.72 * vec2(sin(p.y * 1.8 + p.z), cos(p.x * 1.6 - p.z));
  return 0.58 * sin(dot(v, vec2(1.7, 1.2)) + p.z)
       + 0.32 * cos(dot(v, vec2(-1.1, 2.3)) - p.z);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  float aspect = uRes.x / uRes.y;
  vec2 p = vec2((uv.x - 0.5) * aspect, uv.y - 0.5);
  float t = uTime;
  float energy = max(uUser, uAgent);

  // Two-pass domain warp: large slow currents, then finer eddies that pick up with voice.
  vec3 s = vec3(p * 0.85, t * 0.05);
  vec2 q = vec2(current(s), current(s + vec3(5.2, 1.3, 2.8)));
  vec2 w = p + q * (0.30 + uWarp * (0.55 * energy + 0.18 * uThink));
  vec2 r = vec2(current(vec3(w * 1.6 + q, t * 0.08 + 3.1)), current(vec3(w * 1.6 - q, t * 0.08 + 7.4)));
  w += r * uWarp * (0.10 + 0.32 * energy);

  // Agent light lives top-left, the caller's light rises from bottom-right.
  vec2 agentAt = vec2(-0.48 * aspect, 0.46) + 0.07 * vec2(sin(t * 0.23), cos(t * 0.19));
  vec2 userAt = vec2(0.50 * aspect, -0.52) + 0.07 * vec2(cos(t * 0.21), sin(t * 0.17));
  float da = length((w - agentAt) * vec2(0.75, 1.0));
  float du = length((w - userAt) * vec2(0.75, 1.0));
  float agentGlow = exp(-da * da * (2.6 - 1.4 * uAgent - 0.4 * uThink));
  float userGlow = exp(-du * du * (3.4 - 2.0 * uUser));

  float idle = 1.0 - uLive;
  float breathe = 0.5 + 0.5 * sin(t * 1.3);
  float agentAmp = 0.32 + 0.14 * idle + 0.58 * uAgent + uThink * (0.10 + 0.08 * breathe);
  float userAmp = 0.03 + 0.62 * uUser;

  // Soft sheets of light that ride along the warped field.
  float sheet = smoothstep(-0.05, 0.55, current(vec3(w * 2.1, t * 0.11 + 11.0)));
  float sheen = sheet * (0.05 + 0.16 * energy + 0.05 * uThink);

  vec3 agentTint = vec3(0.90, 0.94, 1.00);
  vec3 userTint = vec3(1.00, 0.97, 0.93);
  vec3 col = vec3(0.028 + 0.012 * q.x);
  col += agentTint * agentGlow * agentAmp * (1.0 + 0.6 * sheet);
  col += userTint * userGlow * userAmp * (1.0 + 0.6 * sheet);
  col += vec3(sheen) * (agentGlow + userGlow + 0.08);

  col = 1.0 - exp(-col * 1.55);
  col *= mix(1.0, (1.0 - smoothstep(0.25, 1.45, length(p * vec2(0.85, 1.0)))), 0.55);

  // Blue-noise-ish dither keeps the dark gradient free of banding.
  float n = fract(sin(dot(gl_FragCoord.xy + fract(t) * 37.0, vec2(12.9898, 78.233))) * 43758.5453);
  col += (n - 0.5) * (2.0 / 255.0);
  gl_FragColor = vec4(col, 1.0);
}
`;

const active = new Set(['connecting', 'listening', 'recording', 'thinking', 'synthesizing', 'speaking']);
const waiting = new Set(['connecting', 'thinking', 'synthesizing']);

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader');
  return shader;
}

function program(gl) {
  const prog = gl.createProgram();
  gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, vertex));
  gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, fragment));
  gl.linkProgram(prog);
  if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(prog) ?? 'link');
  gl.useProgram(prog);
  const buffer = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  const a = gl.getAttribLocation(prog, 'a');
  gl.enableVertexAttribArray(a);
  gl.vertexAttribPointer(a, 2, gl.FLOAT, false, 0, 0);
  const names = ['uRes', 'uTime', 'uUser', 'uAgent', 'uThink', 'uLive', 'uWarp'];
  return Object.fromEntries(names.map((name) => [name, gl.getUniformLocation(prog, name)]));
}

// RMS in dBFS mapped to 0..1 over a speech-friendly window.
function meter(analyser, buffer) {
  analyser.getFloatTimeDomainData(buffer);
  let sum = 0;
  for (const x of buffer) sum += x * x;
  const db = 10 * Math.log10(sum / buffer.length + 1e-12);
  return Math.min(1, Math.max(0, (db + 58) / 40));
}

function follow(value, target, dt, attack, release) {
  const tau = target > value ? attack : release;
  return value + (target - value) * (1 - Math.exp(-dt / tau));
}

export function visual(canvas) {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let state = 'idle';
  let mic, out, gl, uniforms, raf;
  let user = 0, agent = 0, think = 0, live = 0;
  let phase = 3, last = 0;

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (now - last < 32) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const sample = (channel) => channel ? meter(channel.node, channel.buffer) : 0;
    user = follow(user, sample(mic) * (state === 'recording' ? 1 : 0.55), dt, 0.05, 0.28);
    agent = follow(agent, state === 'speaking' ? sample(out) : 0, dt, 0.06, 0.35);
    think = follow(think, waiting.has(state) ? 1 : 0, dt, 0.5, 0.6);
    live = follow(live, active.has(state) ? 1 : 0, dt, 0.8, 1.2);
    phase += dt * (0.32 + 1.5 * Math.max(user, agent) + 0.35 * think);
    const scale = Math.min(0.6, 900 / Math.max(1, canvas.clientWidth, canvas.clientHeight));
    const w = Math.max(1, Math.round(canvas.clientWidth * scale));
    const h = Math.max(1, Math.round(canvas.clientHeight * scale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w; canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    gl.uniform2f(uniforms.uRes, w, h);
    gl.uniform1f(uniforms.uTime, phase);
    gl.uniform1f(uniforms.uUser, user);
    gl.uniform1f(uniforms.uAgent, agent);
    gl.uniform1f(uniforms.uThink, think);
    gl.uniform1f(uniforms.uLive, live);
    gl.uniform1f(uniforms.uWarp, 1);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function schedule() {
    cancelAnimationFrame(raf);
    const enabled = !reduced.matches && uniforms && !gl.isContextLost();
    document.documentElement.classList.toggle('gl', Boolean(enabled));
    if (enabled && !document.hidden) raf = requestAnimationFrame(frame);
  }
  function init() {
    try {
      gl = canvas.getContext('webgl', { antialias: false, alpha: false, depth: false, powerPreference: 'low-power' });
      uniforms = gl && program(gl);
    } catch { uniforms = undefined; }
    schedule();
  }
  canvas.addEventListener('webglcontextlost', event => { event.preventDefault(); schedule(); });
  canvas.addEventListener('webglcontextrestored', init);
  document.addEventListener('visibilitychange', schedule);
  reduced.addEventListener('change', schedule);
  init();

  function channel(context) {
    const node = context.createAnalyser();
    node.fftSize = 1024;
    return { node, buffer: new Float32Array(node.fftSize) };
  }
  return {
    state(next) { state = next; },
    attach(context, source, audio) {
      try {
        mic = channel(context);
        source.connect(mic.node);
        out = channel(context);
        const playback = context.createMediaElementSource(audio);
        playback.connect(context.destination);
        playback.connect(out.node);
      } catch { mic = out = undefined; }
    },
    detach() { mic = out = undefined; },
  };
}
