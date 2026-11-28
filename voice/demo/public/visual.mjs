// Iridescent silk driven by local audio levels. Analysis stays in the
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

mat2 rotate(float a) { float s = sin(a), c = cos(a); return mat2(c,s,-s,c); }

// Accumulate premultiplied light so the back trails can pass behind the solid silk.
void over(inout vec4 layer, vec3 ink, float coverage) {
  layer = mix(layer, vec4(ink,1.), clamp(coverage,0.,1.));
}

void main() {
  vec2 p = (2.*gl_FragCoord.xy-uRes)/uRes.y;
  float px = 2./uRes.y, t = .48*uTime;
  float lift = uVoice.x, twist = uVoice.y;
  vec4 light = vec4(0.);
  vec3 mint = vec3(.50,.97,.91), iris = vec3(.60,.48,.96), rose = vec3(1.,.68,.77);

  // A shallow, tilted train of elliptical filaments. Evaluate distance in screen
  // space so its line weight holds at both the tips and the front crossing.
  vec2 q = rotate(-.32-.045*sin(t*.4))*p;
  float b = .28 + .028*sin(t*.6) + .035*twist;
  vec2 ellipse = vec2(q.x,q.y/b);
  float r = length(ellipse), a = atan(ellipse.y,ellipse.x+.00001);
  float slope = length(vec2(q.x,q.y/(b*b)))/max(.001,r);
  vec4 trails = vec4(0.);
  for (int i=0; i<5; i++) {
    float k = float(i), radius = .90+.046*k+.012*sin(2.*a+t+.9*k);
    float dist = abs(r-radius)/max(1.,slope);
    float glint = pow(.5+.5*cos(a-t*.8-k*.28),12.);
    float thread = 1.-smoothstep(.0008,.0008+px,dist);
    float haze = .23*glint*exp(-dist*80.);
    vec3 hue = mix(mint,rose,.5+.5*sin(a+k*.62));
    over(trails, mix(hue,vec3(1.),glint*.72), thread*(.28+.50*glint)+haze);
  }
  // Orbiting motes flare at the edge of their paths. They use the same ellipse
  // as the filaments, including its front/back occlusion against the silk.
  for (int i=0; i<3; i++) {
    float k = float(i), orbit = t*(.72+.13*k)+2.7*k+.24*sin(uTravel.y);
    float path = .90+.092*k+.012*sin(2.*orbit+t+1.8*k);
    vec2 delta = q - path*vec2(cos(orbit),b*sin(orbit));
    float dist = length(delta);
    float core = 1.-smoothstep(.003,.003+px,dist);
    float ray = exp(-abs(delta.y)*540.-abs(delta.x)*57.) + exp(-abs(delta.x)*670.-abs(delta.y)*95.);
    over(trails,mix(mint,rose,k*.5),core+.48*ray+.25*exp(-46.*dist));
  }
  float halo = exp(-8.*abs(length(p)-.65))*(.08+.07*lift+.07*twist);
  over(light,mix(iris,mint,smoothstep(-.7,.7,-p.x)),halo);
  if (q.y >= 0.) light = trails + light*(1.-trails.a);

  float angle = atan(p.y,p.x+.00001);
  float radius = .668 + (.013+.035*lift)*sin(3.*angle+t+.32*sin(uTravel.x))
                      + (.009+.021*twist)*cos(5.*angle-.68*t);
  float d = length(p)/radius;
  float edge = 1.-smoothstep(1.-px/radius,1.+px/radius,d);
  if (edge > 0.) {
    vec3 n = vec3(p/radius, sqrt(max(0.,1.-d*d)));
    vec3 s = n;
    s.xz = rotate(.42*sin(t*.46)+.23*sin(uTravel.x))*s.xz;
    s.xy = rotate(-.68+.20*s.z+.16*cos(uTravel.y))*s.xy;
    // Sweep a continuous fabric coordinate over the hemisphere: wide folds
    // carry specular crests, with a finer parallel weave visible between them.
    float fold = 2.85*s.y + 1.20*sin(2.65*s.x+.87*s.z+.48*sin(t*.65))
               + (.52+.18*lift)*sin(3.6*s.z-1.7*s.y+.40*sin(t+uTravel.x))
               + (.23+.17*twist)*cos(3.45*s.x+2.4*s.y-.62*sin(uTravel.y));
    float arch = .5+.5*cos(4.8*fold);
    float satin = smoothstep(.16,.88,arch);
    vec3 dye = mix(iris,mint,smoothstep(-.46,.64,-s.x+.35*s.z+.52*lift));
    dye = mix(dye,rose,smoothstep(.02,.95,s.x-.42*s.y+.19*cos(t*.4)+.68*twist));
    float diffuse = .62+.38*max(0.,dot(n,normalize(vec3(-.55,.65,.9))));
    vec3 silk = mix(vec3(.10,.075,.24),dye,.14+.78*satin)*diffuse;
    silk += .22*dye*pow(arch,9.);
    float yarn = .5+.5*cos(95.*fold);
    silk += .055*yarn*smoothstep(.18,.80,n.z);
    float rim = pow(1.-n.z,2.8);
    silk = mix(silk, mix(rose,mint,.5+.5*sin(angle)),.76*rim);
    over(light,silk,edge);
  }
  if (q.y < 0.) light = trails + light*(1.-trails.a);
  gl_FragColor = vec4(light.rgb/max(light.a,.00001),light.a);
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
    const scale = Math.min(window.devicePixelRatio || 1, 2, 840 / Math.max(1, canvas.clientWidth, canvas.clientHeight));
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
      gl = canvas.getContext('webgl', { antialias: false, alpha: true, premultipliedAlpha: false, depth: false, powerPreference: 'low-power' });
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
