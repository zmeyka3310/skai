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
uniform sampler2D uWater;

void main() {
  vec2 uv = gl_FragCoord.xy / uRes;
  vec2 p = (uv - .5) * uRes / max(uRes.x, uRes.y);
  float t = uTime;
  // Long swells carry the smaller, simulated capillary waves. The texture
  // stores signed surface slopes; linear filtering keeps the mesh invisible.
  vec2 slope = (texture2D(uWater, uv).rg * 255.0 - 128.0) / 64.0;
  slope += vec2(.25,.11)*cos(dot(p,vec2(7.,3.)) + .32*t + .85*sin(5.*p.y-.19*t));
  slope += vec2(-.10,.18)*sin(dot(p,vec2(-5.,9.)) - .24*t);
  // Short oblique swells break up the long reflection into moving facets.
  float drift = 1.3*sin(dot(p,vec2(5.,-3.))+.21*t);
  slope += vec2(.038,.082)*cos(dot(p,vec2(16.,31.))+drift-.68*t);
  slope += vec2(-.032,.026)*cos(dot(p,vec2(-43.,23.))-drift+.93*t);
  vec3 normal = normalize(vec3(-slope, 1.));
  vec3 ray = reflect(normalize(vec3(.18,-.46,-1.)),normal);
  // An elongated studio light reflected in the crests, with a narrower
  // silver rim and blue-black troughs. No texture assets or screen overlays.
  float ribbon = ray.y + .44*ray.x - .12*sin(4.*ray.x+.09*t);
  float soft = exp(-3.6*ribbon*ribbon);
  float rim = exp(-125.*ribbon*ribbon);
  float fill = smoothstep(-.9,.7,ray.x-ray.y);
  float fresnel = pow(1.-max(0., dot(normal,normalize(vec3(-.18,.46,1.)))), 2.);
  vec3 color = vec3(.055,.072,.086) + soft*vec3(.29,.34,.38)
             + rim*vec3(.42,.43,.43) + fill*.05 + fresnel*.3;
  gl_FragColor = vec4(color,1.);
}
`;

// Fixed-step height-field wave equation. The Courant coefficient (0.42)
// stays below the 2-D stability limit (0.5); damping absorbs energy at edges.
export function water(width, height) {
  const size = width * height;
  let current = new Float32Array(size), previous = new Float32Array(size);
  const drag = new Float32Array(size);
  const pixels = new Uint8Array(size * 4).fill(128);
  for (let y = 1; y < height-1; y++) for (let x = 1; x < width-1; x++) {
    const edge = Math.min(x,y,width-1-x,height-1-y);
    drag[y*width+x] = .991 - .11*Math.max(0,1-edge/8)**2;
  }
  function push(x, y, force) {
    const cx = Math.round(x*(width-1)), cy = Math.round(y*(height-1));
    for (let j=-3; j<=3; j++) for (let i=-3; i<=3; i++) {
      if (cx+i<1 || cy+j<1 || cx+i>=width-1 || cy+j>=height-1) continue;
      current[(cy+j)*width+cx+i] += force * Math.exp(-(i*i+j*j)/3.5);
    }
  }
  function step() {
    for (let y=1; y<height-1; y++) for (let x=1; x<width-1; x++) {
      const i=y*width+x, h=current[i];
      const lap=current[i-1]+current[i+1]+current[i-width]+current[i+width]-4*h;
      previous[i]=h + drag[i]*(h-previous[i]) + .42*lap;
    }
    [previous,current]=[current,previous];
  }
  function slopes() {
    for (let y=1; y<height-1; y++) for (let x=1; x<width-1; x++) {
      const i=y*width+x;
      pixels[4*i]=Math.max(0,Math.min(255,128+64*(current[i+1]-current[i-1])));
      pixels[4*i+1]=Math.max(0,Math.min(255,128+64*(current[i+width]-current[i-width])));
    }
    return pixels;
  }
  return {width,height,push,step,slopes};
}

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
  const names = ['uRes', 'uTime', 'uWater'];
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
  let user = 0, agent = 0, phase = 3, last = 0, debt = 0;
  let surface, texture;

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
    const nx = Math.max(16,Math.round(144*w/Math.max(w,h)));
    const ny = Math.max(16,Math.round(144*h/Math.max(w,h)));
    if (!surface || surface.width !== nx || surface.height !== ny) {
      surface = water(nx,ny);
      gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,nx,ny,0,gl.RGBA,gl.UNSIGNED_BYTE,null);
    }
    // Advance in wall-clock seconds rather than one step per rendered frame.
    debt += dt;
    while (debt >= 1/60) {
      debt -= 1/60;
      phase += 1/60;
      const u = follow(user,caller,1/60,.045,.18), a = follow(agent,reply,1/60,.045,.18);
      surface.push(.77+.05*Math.sin(phase*.7),.23+.04*Math.cos(phase*.8),
        2.2*(u-user) + .17*u*Math.sin(phase*16.));
      surface.push(.22+.05*Math.cos(phase*.8),.77+.04*Math.sin(phase*.6),
        2.2*(a-agent) + .17*a*Math.sin(phase*13.) + (waiting.has(state) ? .018 : .009)*Math.sin(phase*3.));
      user=u; agent=a;
      surface.step();
    }
    gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,nx,ny,gl.RGBA,gl.UNSIGNED_BYTE,surface.slopes());
    gl.uniform2f(uniforms.uRes,w,h);
    gl.uniform1f(uniforms.uTime,phase);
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
      if (uniforms) {
        surface = undefined;
        texture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D,texture);
        for (const axis of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D,axis,gl.CLAMP_TO_EDGE);
        for (const filter of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D,filter,gl.LINEAR);
        gl.uniform1i(uniforms.uWater,0);
      }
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
