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
uniform vec2 uVoice;  // caller, agent
uniform vec2 uTravel;

// Twist coordinates around a broad moving pivot, fading to an undisturbed
// field at its edges. These are color coordinates, not a lit surface.
vec2 curl(vec2 p, vec2 pivot, float amount) {
  vec2 d = p - pivot;
  float angle = amount * exp(-2.2 * dot(d, d));
  float c = cos(angle), s = sin(angle);
  return pivot + vec2(c*d.x - s*d.y, s*d.x + c*d.y);
}

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 extent = uRes / max(uRes.x, uRes.y);
  vec2 p = (uv - .5) * extent;
  vec2 caller = vec2(.36, -.33) * extent;
  vec2 agent = -caller;
  float t = uTime;
  vec2 drift = sin(uTravel + vec2(.24, .19)*t);
  p = curl(p, caller + vec2(-.16,.12)*uVoice.x, .32*drift.x + 2.35*uVoice.x);
  p = curl(p, agent + vec2(.17,-.14)*uVoice.y, -.38*drift.y - 2.65*uVoice.y);

  // Broad asymmetric folds share a middle tone. One edge can cross the
  // other without leaving an outline, a ripple, or a pair of circular blobs.
  float bend = .18*sin(4.2*p.y + .65*drift.y) + .10*sin(5.8*p.x - .23*t);
  float seam = p.y - .52*p.x + bend + .09*drift.y;
  float pearl = smoothstep(-.18, .44, seam + .24*uVoice.y);
  float graphite = smoothstep(-.22, .13, -seam + .16*sin(4.*p.x + drift.x) + .32*uVoice.x);
  float veil = smoothstep(-.28,.42,p.x + .55*p.y + .24*drift.x - .25);
  vec3 ink = vec3(.036,.038,.042);
  vec3 color = mix(ink, vec3(.85,.86,.88), pearl);
  color = mix(color, vec3(.59,.57,.56), graphite*veil*(.4 + .6*uVoice.x));
  gl_FragColor = vec4(color,1.);
}
`;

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
  const names = ['uRes', 'uTime', 'uVoice', 'uTravel'];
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
  let user = 0, agent = 0, phase = 3, last = 0;
  let callerTravel = 0, agentTravel = 1;

  function frame(now) {
    raf = requestAnimationFrame(frame);
    if (now - last < 32) return;
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    const sample = (channel) => channel ? meter(channel.node, channel.buffer) : 0;
    const caller = sample(mic) * (state === 'recording' ? 1 : .55);
    const reply = state === 'speaking' ? sample(out) : 0;
    const scale = Math.min(0.6, 900 / Math.max(1, canvas.clientWidth, canvas.clientHeight));
    const w = Math.max(1, Math.round(canvas.clientWidth * scale));
    const h = Math.max(1, Math.round(canvas.clientHeight * scale));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w; canvas.height = h;
      gl.viewport(0, 0, w, h);
    }
    user = follow(user, caller, dt, .12, .64);
    agent = follow(agent, reply, dt, .15, .82);
    phase += dt * (waiting.has(state) ? .72 : .48);
    // Accumulate travel so a pause settles into a new composition rather
    // than rewinding to the pose from before the phrase.
    callerTravel += dt * 1.35 * user;
    agentTravel += dt * 1.13 * agent;
    gl.uniform2f(uniforms.uRes, w, h);
    gl.uniform1f(uniforms.uTime, phase);
    gl.uniform2f(uniforms.uVoice, user, agent);
    gl.uniform2f(uniforms.uTravel, callerTravel, agentTravel);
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
