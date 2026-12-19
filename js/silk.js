/* 首頁的「流光」：一匹在風裡游動的彩虹絲綢（WebGL 片段著色器，沒有外部套件）。
 * - 六色依彩虹旗順序，絲綢有褶痕的明暗與高光，游標／手指靠近時布面會被推開。
 * - 減少動態：只畫一張靜止畫面。離開畫面或分頁隱藏時暫停。
 * - 不支援 WebGL 時回到 js/wind.js 的 2D 彩帶。 */
(function () {
  const FRAG = `
precision highp float;
uniform vec2 R; uniform float T; uniform vec3 M;
const vec3 C0=vec3(.894,.012,.012), C1=vec3(1.,.549,0.), C2=vec3(1.,.929,0.),
           C3=vec3(0.,.502,.149), C4=vec3(0.,.302,1.), C5=vec3(.459,.027,.529);
vec3 band(float s){
  float i=floor(s), f=fract(s);
  vec3 a = i<.5?C0: i<1.5?C1: i<2.5?C2: i<3.5?C3: i<4.5?C4: C5;
  vec3 b = i<.5?C1: i<1.5?C2: i<2.5?C3: i<3.5?C4: i<4.5?C5: C5;
  return mix(a,b,smoothstep(.86,1.,f));
}
void main(){
  vec2 uv=gl_FragCoord.xy/R; float asp=R.x/R.y;
  vec2 p=vec2(uv.x*asp, uv.y);
  float t=T*.55;
  vec2 m=vec2(M.x*asp, M.y);
  vec2 d=p-m; float push=M.z*exp(-dot(d,d)*7.);
  // 布面的流動：低頻大波＋高頻小褶，往右游
  float w = .20*sin(p.x*1.25 - t*.9) + .07*sin(p.x*3.1 + t*1.3 + p.y*2.) + .035*sin(p.x*7.3 - t*2.1);
  float y = p.y - (.40 + .12*(p.x/asp-.5)) - w + push*.10*sign(d.y+.0001);
  float width = .52 + .06*sin(p.x*1.7 + t*.6);
  float s = (y/width + .5)*6.;
  // 褶痕：沿布面方向的扭轉
  float fold = sin(p.x*4.2 - t*1.7 + y*3.5 + 1.6*sin(p.x*1.1 + t*.5));
  float shade = .62 + .38*fold;
  float spec = pow(max(fold,0.), 18.)*.55;
  float edge = smoothstep(-.02,.03,s) * (1.-smoothstep(5.97,6.02,s));
  vec3 bg = vec3(.071,.043,.149);
  vec3 col = band(clamp(s,0.,5.999))*shade + spec;
  col = mix(col, col*.55, smoothstep(.2,-.9,fold)); // 背光面
  // 邊緣微光
  float glow = exp(-abs(s-3.)*.55)*.0;
  vec3 o = mix(bg, col, edge) + glow;
  // 底部陰影，讓字壓得住
  o *= .92 + .08*uv.y;
  gl_FragColor = vec4(o,1.);
}`;
  const VERT = 'attribute vec2 a;void main(){gl_Position=vec4(a,0.,1.);}';

  window.mountSilk = function (canvas) {
    const gl = canvas.getContext('webgl', { antialias: false, premultipliedAlpha: false, powerPreference: 'low-power' });
    if (!gl) { canvas.classList.add('is-2d'); return window.mountWind ? window.mountWind(canvas) : null; }
    const sh = (type, src) => { const s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; };
    const prog = gl.createProgram();
    gl.attachShader(prog, sh(gl.VERTEX_SHADER, VERT));
    gl.attachShader(prog, sh(gl.FRAGMENT_SHADER, FRAG));
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { return window.mountWind ? window.mountWind(canvas) : null; }
    gl.useProgram(prog);
    const buf = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buf);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
    const loc = gl.getAttribLocation(prog, 'a');
    gl.enableVertexAttribArray(loc);
    gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    const uR = gl.getUniformLocation(prog, 'R'), uT = gl.getUniformLocation(prog, 'T'), uM = gl.getUniformLocation(prog, 'M');

    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const mouse = { x: .5, y: .4, z: 0, tz: 0 };
    let raf = 0, visible = true, start = performance.now();

    function size() {
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const w = Math.max(1, Math.round(canvas.clientWidth * dpr)), h = Math.max(1, Math.round(canvas.clientHeight * dpr));
      if (canvas.width !== w || canvas.height !== h) { canvas.width = w; canvas.height = h; gl.viewport(0, 0, w, h); }
    }
    function draw(now) {
      size();
      mouse.z += (mouse.tz - mouse.z) * .06; mouse.tz *= .985;
      gl.uniform2f(uR, canvas.width, canvas.height);
      gl.uniform1f(uT, reduce ? 6 : (now - start) / 1000);
      gl.uniform3f(uM, mouse.x, mouse.y, mouse.z);
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    }
    function loop(now) { draw(now); raf = visible && !document.hidden && canvas.isConnected ? requestAnimationFrame(loop) : 0; }
    function resume() { if (!raf && !reduce && visible && !document.hidden && canvas.isConnected) raf = requestAnimationFrame(loop); }

    const host = canvas.parentElement;
    host.addEventListener('pointermove', (e) => {
      const r = canvas.getBoundingClientRect();
      mouse.x = (e.clientX - r.left) / r.width; mouse.y = 1 - (e.clientY - r.top) / r.height; mouse.tz = 1;
    }, { passive: true });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([en]) => { visible = en.isIntersecting; resume(); }).observe(canvas);
    }
    document.addEventListener('visibilitychange', resume);
    if ('ResizeObserver' in window) new ResizeObserver(() => { if (reduce) draw(0); }).observe(canvas);
    if (reduce) draw(0); else resume();
    return true;
  };
})();
