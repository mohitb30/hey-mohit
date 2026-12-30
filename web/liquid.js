// The orb: flowing light inside a sphere, drawn on the graphics chip.
const VERT = 'attribute vec2 p; void main(){ gl_Position = vec4(p, 0., 1.); }';
const FRAG = `precision highp float;
uniform vec2 size; uniform float time, level, energy, think, dim;
float hash(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float noise(vec2 p){ vec2 i = floor(p), f = fract(p); f = f*f*(3.-2.*f); return mix(mix(hash(i), hash(i+vec2(1,0)), f.x), mix(hash(i+vec2(0,1)), hash(i+vec2(1,1)), f.x), f.y); }
float fbm(vec2 p){ float a = .5, s = 0.; for(int i=0;i<4;i++){ s += a*noise(p); p = mat2(1.6,1.2,-1.2,1.6)*p; a *= .5; } return s; }
void main(){
  vec2 uv = (gl_FragCoord.xy * 2. - size) / size.y;
  float ang = atan(uv.y, uv.x), r = length(uv);
  float edge = .50 + level * .022 * sin(ang * 2. + time * 2.1) + level * .016 * sin(ang * 3. - time * 2.7) + .008 * sin(ang * 2. + time) + level * .07;
  float inside = smoothstep(edge + .012, edge - .012, r);
  // Outside the sphere there is only a glow. Leaving out the rest there halves the work.
  if (r > 1.) { gl_FragColor = vec4(0.); return; }
  vec3 hue = mix(vec3(.46, .28, 1.), mix(vec3(1., .30, .36), vec3(1., .74, .16), .5 + .5 * sin(ang * 2. + time)), .5 + .5 * sin(ang + time * .8));
  if (r > edge + .013) { float h = exp(-(r - edge) * (7.5 - level * 3.)) * (.42 + level * .5) * smoothstep(1., .72, r); gl_FragColor = vec4(hue * h, h) * dim; return; }
  float z = sqrt(max(0., edge*edge - r*r)) / edge;
  vec2 q = uv / (.55 + .75 * z);
  float spin = time * (.18 + think * 1.1); q = mat2(cos(spin), -sin(spin), sin(spin), cos(spin)) * q;
  float t = time * (.28 + energy * .5);
  vec2 w = vec2(fbm(q * 1.1 + t), fbm(q * 1.1 - t + 7.3));
  float a = fbm(q * 1.2 + w * 2.0 + t * .6), b = fbm(q * 1.5 - w * 1.7 - t * .5 + 3.1);
  vec3 amber = vec3(1., .74, .16), coral = vec3(1., .30, .36), violet = vec3(.46, .28, 1.), sky = vec3(.16, .78, 1.);
  vec3 c = mix(violet, coral, smoothstep(.28, .62, a)); c = mix(c, sky, smoothstep(.46, .74, b)); c = mix(c, amber, smoothstep(.56, .80, a * .7 + b * .5));
  float veins = pow(1. - abs(2. * fract(a * 1.3 + b * .8) - 1.), 9.);
  c = c * (.42 + .75 * z) + veins * (.16 + level * .26) * vec3(1., .95, .9);
  float rim = pow(1. - z, 2.6); c += rim * mix(sky, coral, .5 + .5 * sin(ang + time * .7)) * .75;
  c += smoothstep(.26, .0, length(uv - vec2(-.17, .22))) * .34;
  c *= 1. + level * .45;
  float halo = exp(-max(0., r - edge) * (7.5 - level * 3.)) * (1. - inside) * (.42 + level * .5) * smoothstep(1., .72, r);
  vec3 glow = mix(violet, mix(coral, amber, .5 + .5 * sin(ang * 2. + time)), .5 + .5 * sin(ang + time * .8));
  float alpha = inside * .97 + halo; vec3 col = c * inside * .97 + glow * halo;
  gl_FragColor = vec4(col, alpha) * dim;
}`;
export class Liquid {
  constructor(canvas) {
    const gl = this.gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false }); this.canvas = canvas; this.look = { energy: 0.3, think: 0, dim: 1 }; this.now = { level: 0, energy: 0.3, think: 0, dim: 1 }; this.level = () => 0;
    if (!gl) return; const make = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(s)); return s; };
    const pr = gl.createProgram(); gl.attachShader(pr, make(gl.VERTEX_SHADER, VERT)); gl.attachShader(pr, make(gl.FRAGMENT_SHADER, FRAG)); gl.linkProgram(pr); gl.useProgram(pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer()); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW); const p = gl.getAttribLocation(pr, 'p'); gl.enableVertexAttribArray(p); gl.vertexAttribPointer(p, 2, gl.FLOAT, false, 0, 0);
    this.at = Object.fromEntries(['size', 'time', 'level', 'energy', 'think', 'dim'].map((n) => [n, gl.getUniformLocation(pr, n)])); this.time = Math.random() * 50;
  }
  set(look) { Object.assign(this.look, look); }
  run() { if (this.on || !this.gl) return; this.on = true; this.last = performance.now(); const step = (t) => { if (!this.on) return; const gap = t - this.last; this.slow = (this.slow || 16) * 0.95 + Math.min(100, gap) * 0.05; if (this.slow > 26 && this.canvas.width > 260) { this.canvas.width = this.canvas.height = Math.round(this.canvas.width * 0.75); this.slow = 16; } this.draw(Math.min(0.05, gap / 1000)); this.last = t; requestAnimationFrame(step); }; requestAnimationFrame(step); }
  stop() { this.on = false; }
  draw(dt) {
    const { gl, now, look, at } = this, ease = (k, v, up, down = up) => { now[k] += (v - now[k]) * Math.min(1, dt * (v > now[k] ? up : down)); };
    ease('level', this.level(), 18, 7); ease('energy', look.energy, 5); ease('think', look.think, 4); ease('dim', look.dim, 6); this.time += dt * (0.8 + now.level * 1.4);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height); gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.uniform2f(at.size, this.canvas.width, this.canvas.height); gl.uniform1f(at.time, this.time); for (const k of ['level', 'energy', 'think', 'dim']) gl.uniform1f(at[k], now[k]); gl.drawArrays(gl.TRIANGLES, 0, 3);
  }
}
