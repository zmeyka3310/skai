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
uniform vec4 uScene; // connecting, listening, recording, thinking
uniform vec2 uReply; // synthesizing, speaking
uniform float uMascot;
uniform sampler2D uSound; // R: log spectrum, G: scope, B: decaying spectral peaks

mat2 rotate(float a) { float s = sin(a), c = cos(a); return mat2(c,s,-s,c); }

// Accumulate premultiplied light so the back trails can pass behind the solid silk.
void over(inout vec4 layer, vec3 ink, float coverage) {
  layer = mix(layer, vec4(ink,1.), clamp(coverage,0.,1.));
}

float line(float distanceToLine, float px) {
  return 1.-smoothstep(.001,.001+px*1.4,abs(distanceToLine));
}

// Processing is a silent scene of its own: light flows towards the pupil along
// a three-arm spiral. The head, the engraved filaments and the dust move together.
void vortex(inout vec4 light, vec2 p, float px, float t, float weight) {
  float r = length(p), a = atan(p.y,p.x+.00001);
  float spiral = a*3.+8.*log(.15+r)+t*2.9;
  float crest = .5+.5*cos(spiral);
  float mask = smoothstep(.09,.26,r)*(1.-smoothstep(.67,1.02,r));
  vec3 amber = mix(vec3(.91,.27,.12),vec3(1.,.88,.56),crest*crest);
  float silk = pow(crest,4.);
  float threads = .5+.5*cos(6.*spiral+3.*sin(8.*r-t));
  float grains = pow(.5+.5*cos(39.*r+2.*t+3.*sin(spiral)),8.);
  over(light,amber,weight*mask*silk*(.27+.49*threads+.22*grains));
  float pupil = abs(r-.16-.014*sin(3.*a+t));
  over(light,vec3(1.,.83,.52),weight*(line(pupil,px)*.85+.35*exp(-38.*pupil)));
}

// Stretch the sound stage across the available canvas, but retain a circular
// core even on a narrow phone. Frequency runs from low at centre to high at tips.
void soundstage(inout vec4 light, vec2 p, float px, float x, float t, float weight, float speak, vec3 ink) {
  float f = abs(x);
  float env = 1.-smoothstep(.76,.99,f);
  vec3 data = texture2D(uSound,vec2(f,.5)).rgb;
  float level = mix(uVoice.x,uVoice.y,speak);
  float envelope = (.035+.40*data.r+.12*data.b)*env;
  float axis = .14*sin(4.8*x-t)*env*speak;
  float y = p.y-axis;
  // Standing spectrum ribs on input; sweep the same instrument into long
  // layered ribbons on playback. The white strand traces time-domain samples.
  float ribs = pow(.5+.5*cos(230.*x),3.);
  float inside = 1.-smoothstep(envelope,envelope+px*2.,abs(y));
  float surface = .5+.5*cos(24.*y+4.*sin(4.8*x-t));
  over(light,ink,weight*env*inside*(.13+.62*mix(ribs,surface,speak))*min(1.,level*2.));
  float edge = abs(abs(y)-envelope);
  over(light,mix(ink,vec3(1.),.3),weight*env*(line(edge,px)+.26*exp(-38.*edge))*(.22+.78*level));
  float sampleY = (texture2D(uSound,vec2(.5+.49*x,.5)).g*2.-1.)*.43*env;
  float wire = abs(y-sampleY);
  over(light,mix(ink,vec3(1.),.68),weight*env*(line(wire,px)+.25*exp(-72.*wire)));
}

void main() {
  vec2 centered = 2.*gl_FragCoord.xy-uRes;
  // The outer orbit reaches about 1.1; leave room for it and its glow even
  // when the canvas is taller than it is wide or the orbit rotates upright.
  float fit = min(uRes.x,uRes.y)/1.24;
  vec2 p = centered/fit;
  float px = 2./fit, t = .48*uTime;
  float lift = uVoice.x, twist = uVoice.y;
  vec4 light = vec4(0.);
  vec3 lime = vec3(.64,.90,.29), jade = vec3(.21,.59,.43), pearl = vec3(.81,.94,.94);
  float connect=uScene.x, listen=uScene.y, record=uScene.z, think=uScene.w;
  float synth=uReply.x, speak=uReply.y;
  float sound=record+speak;

  // A shallow, tilted train of elliptical filaments. Evaluate distance in screen
  // space so its line weight holds at both the tips and the front crossing.
  vec2 q = rotate(-.32-.045*sin(t*.4)+connect*t+.5*synth*sin(t))*p;
  float b = .28 + .028*sin(t*.6) + .035*twist + .50*connect + .39*synth;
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
    vec3 hue = mix(lime,pearl,.5+.5*sin(a+k*.62));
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
    over(trails,mix(lime,pearl,k*.5),core+.48*ray+.25*exp(-46.*dist));
  }
  trails *= max(.0,1.-.95*think-.9*sound-.7*listen);
  float halo = exp(-8.*abs(length(p)-.65))*(.08+.07*lift+.07*twist);
  over(light,mix(jade,lime,smoothstep(-.7,.7,-p.x)),halo);
  if (q.y >= 0.) light = trails + light*(1.-trails.a);

  float angle = atan(p.y,p.x+.00001);
  float radius = .668 + (.013+.035*lift)*sin(3.*angle+t+.32*sin(uTravel.x))
                       + (.009+.021*twist)*cos(5.*angle-.68*t);
  radius *= 1.-.52*connect-.35*listen-.53*record-.79*think-.50*synth-.60*speak;
  radius += .13*record*lift+.14*speak*twist;
  float d = length(p)/radius;
  float edge = 1.-smoothstep(1.-px/radius,1.+px/radius,d);
  if (uMascot < .5 && edge > 0.) {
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
    vec3 dye = mix(jade,lime,smoothstep(-.46,.64,-s.x+.35*s.z+.52*lift));
    dye = mix(dye,pearl,smoothstep(.02,.95,s.x-.42*s.y+.19*cos(t*.4)+.68*twist));
    float diffuse = .62+.38*max(0.,dot(n,normalize(vec3(-.55,.65,.9))));
    vec3 silk = mix(vec3(.045,.105,.072),dye,.14+.78*satin)*diffuse;
    silk += .22*dye*pow(arch,9.);
    float yarn = .5+.5*cos(95.*fold);
    silk += .055*yarn*smoothstep(.18,.80,n.z);
    float rim = pow(1.-n.z,2.8);
    silk = mix(silk, mix(pearl,lime,.5+.5*sin(angle)),.76*rim);
    silk = mix(silk,silk.g*vec3(.78,1.20,.36),.8*(listen+record));
    silk = mix(silk,vec3(1.,.54,.18)*(.27+arch*.7),think);
    silk = mix(silk,pearl*(.26+.78*arch),.8*(synth+speak));
    over(light,silk,edge);
  }
  if (q.y < 0.) light = trails + light*(1.-trails.a);
  if (listen>.001) {
    float scan=fract(.32*t), dist=abs(length(p)-(.48+.46*scan));
    over(light,lime,listen*sin(3.14159*scan)*(.75*line(dist,px)+.23*exp(-36.*dist)));
  }
  if (think>.001) vortex(light,p,px,t,think);
  if (synth>.001) {
    for (int i=0;i<5;i++) {
      float k=float(i), reach=fract(t*.29+k*.2);
      vec2 loom=rotate(.67*k+.33*t)*p;
      float path=length(loom*vec2(1.,2.4))-(1.-.69*reach);
      over(light,mix(pearl,jade,reach),synth*sin(3.14159*reach)*(line(path,px*1.8)+.18*exp(-28.*abs(path))));
    }
  }
  if (sound>.001) soundstage(light,p,px,centered.x/uRes.x,t,sound,speak/max(sound,.001),mix(lime,pearl,speak/max(sound,.001)));
  gl_FragColor = vec4(light.rgb/max(light.a,.00001),light.a);
}
`;

const scenes = ['connecting', 'listening', 'recording', 'thinking', 'synthesizing', 'speaking'];
const bins = 128;

function compile(gl, type, source) {
  const shader = gl.createShader(type);
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader');
  return shader;
}

function program(gl, strip) {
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
  // NPOT-safe texture on unit zero. Recreated with the program after context loss.
  gl.bindTexture(gl.TEXTURE_2D,gl.createTexture());
  for (const key of [gl.TEXTURE_MIN_FILTER,gl.TEXTURE_MAG_FILTER]) gl.texParameteri(gl.TEXTURE_2D,key,gl.LINEAR);
  for (const key of [gl.TEXTURE_WRAP_S,gl.TEXTURE_WRAP_T]) gl.texParameteri(gl.TEXTURE_2D,key,gl.CLAMP_TO_EDGE);
  gl.texImage2D(gl.TEXTURE_2D,0,gl.RGBA,bins,1,0,gl.RGBA,gl.UNSIGNED_BYTE,strip);
  const names = ['uRes', 'uTime', 'uVoice', 'uTravel', 'uScene', 'uReply', 'uMascot'];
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
  let hasMascot = false;
  let mic, out, gl, uniforms, raf;
  let user = 0, agent = 0, phase = 3, last = 0;
  let callerTravel = 0, agentTravel = 1;
  const weights = new Float32Array(scenes.length), strip = new Uint8Array(bins*4);
  let instrument;

  function silence() {
    for (let o=0;o<strip.length;o+=4) {
      strip[o]=strip[o+2]=0; strip[o+1]=128; strip[o+3]=255;
    }
  }
  silence();

  function uploadSound(channel, dt) {
    if (!channel && !instrument) return;
    if (channel !== instrument) strip.fill(0);
    instrument = channel;
    // Trigger the scope on a rising zero crossing. Sustained vowels then hold
    // their shape instead of jumping sideways between unsynchronised frames.
    let trigger = 0;
    if (channel) {
      channel.node.getByteFrequencyData(channel.spectrum);
      for (let i=1; i<channel.buffer.length-bins*3; i++) {
        if (channel.buffer[i-1]<=0 && channel.buffer[i]>0) { trigger=i; break; }
      }
    }
    const decay = Math.exp(-dt/.36);
    for (let i=0;i<bins;i++) {
      let value=0, sample=0;
      if (channel) {
        const { ranges, spectrum, buffer } = channel;
        for (let j=ranges[i];j<Math.max(ranges[i]+1,ranges[i+1]);j++) value=Math.max(value,spectrum[j]);
        sample=buffer[trigger+i*3];
      }
      const o=i*4;
      strip[o]=value;
      strip[o+1]=128+Math.round(127*Math.tanh(4*sample));
      strip[o+2]=Math.max(value,strip[o+2]*decay);
      strip[o+3]=255;
    }
    gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,bins,1,gl.RGBA,gl.UNSIGNED_BYTE,strip);
  }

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
    user = follow(user, caller, dt, .045, .18);
    agent = follow(agent, reply, dt, .045, .18);
    for (let i=0;i<scenes.length;i++) weights[i]=follow(weights[i],Number(state===scenes[i]),dt,.13,.13);
    uploadSound(state==='recording' ? mic : state==='speaking' ? out : undefined,dt);
    phase += dt * (state === 'idle' ? .48 : 2.4);
    // Accumulate travel so a pause settles into a new composition rather
    // than rewinding to the pose from before the phrase.
    callerTravel += dt * 1.35 * user;
    agentTravel += dt * 1.13 * agent;
    gl.uniform2f(uniforms.uRes, w, h);
    gl.uniform1f(uniforms.uTime, phase);
    gl.uniform2f(uniforms.uVoice, user, agent);
    gl.uniform2f(uniforms.uTravel, callerTravel, agentTravel);
    gl.uniform4f(uniforms.uScene,weights[0],weights[1],weights[2],weights[3]);
    gl.uniform2f(uniforms.uReply,weights[4],weights[5]);
    gl.uniform1f(uniforms.uMascot, Number(hasMascot));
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
      uniforms = gl && program(gl,strip);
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
    node.smoothingTimeConstant = .46;
    const ranges=Uint16Array.from({length:bins+1},(_,i)=>Math.min(node.frequencyBinCount-1,
      Math.floor(55*Math.pow(160,i/bins)*node.fftSize/context.sampleRate)));
    return { node, ranges, spectrum: new Uint8Array(node.frequencyBinCount), buffer: new Float32Array(node.fftSize) };
  }
  return {
    state(next) { state = next === 'buffering' ? 'synthesizing' : next; },
    mascot(visible) { hasMascot = visible; },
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
    detach() {
      mic = out = instrument = undefined;
      weights.fill(0); user = agent = 0;
      silence();
      if (uniforms && !gl.isContextLost()) gl.texSubImage2D(gl.TEXTURE_2D,0,0,0,bins,1,gl.RGBA,gl.UNSIGNED_BYTE,strip);
    },
  };
}
