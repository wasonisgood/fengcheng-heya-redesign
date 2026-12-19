/* 風城的彩帶：首頁頂端，六條彩虹旗色的遊行彩帶在風裡飄。
 * - 純 canvas，不載任何外部資源。
 * - 彩帶會翻面（寬度隨波起伏、背面顏色較深），游標靠近時被風吹開。
 * - 看不到畫面（捲走、切到別的分頁）時暫停；「減少動態」時只畫一張靜止的畫面。 */
(function () {
  'use strict';
  const COLORS = [
    ['#E40303', '#A80000'], ['#FF8C00', '#C46800'], ['#FFED00', '#C9B800'],
    ['#008026', '#005A1A'], ['#004DFF', '#0033AA'], ['#750787', '#4E0459'],
  ];
  function mount(canvas) {
    const ctx = canvas.getContext('2d');
    const reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    let W = 0; let H = 0; let dpr = 1; let raf = 0; let visible = true; let t0 = performance.now();
    const pointer = { x: -9999, y: -9999, f: 0 };
    function size() {
      const r = canvas.getBoundingClientRect();
      dpr = Math.min(2, window.devicePixelRatio || 1);
      W = r.width; H = r.height;
      canvas.width = Math.round(W * dpr); canvas.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    function frame(now) {
      const t = (now - t0) / 1000;
      ctx.clearRect(0, 0, W, H);
      const narrow = W < 720;
      const band = narrow ? 0.62 : 0.5;
      const top = H * (1 - band);
      const gap = (H * band) / (COLORS.length + 1);
      const step = narrow ? 10 : 12;
      const w0 = narrow ? 16 : Math.min(34, gap * 0.55);
      pointer.f *= 0.96;
      COLORS.forEach(([face, back], i) => {
        const base = top + gap * (i + 1);
        const ph = i * 0.9;
        const pts = [];
        for (let x = -60; x <= W + 60; x += step) {
          let y = base
            + Math.sin(x * 0.006 - t * 1.1 + ph) * gap * 0.9
            + Math.sin(x * 0.017 + t * 0.7 + ph * 1.7) * gap * 0.25;
          const dx = x - pointer.x; const dy = y - pointer.y;
          const d2 = dx * dx + dy * dy;
          if (pointer.f > 0.01) y += Math.sign(dy || 1) * 90 * pointer.f * Math.exp(-d2 / 14000);
          const twist = Math.cos(x * 0.011 - t * 1.6 + ph * 2.3);
          pts.push([x, y, w0 * (0.22 + 0.78 * Math.abs(twist)), twist]);
        }
        for (let k = 0; k < pts.length - 1; k++) {
          const [x1, y1, h1, s1] = pts[k];
          const [x2, y2, h2] = pts[k + 1];
          ctx.fillStyle = s1 >= 0 ? face : back;
          ctx.beginPath();
          ctx.moveTo(x1, y1 - h1 / 2); ctx.lineTo(x2 + 0.6, y2 - h2 / 2);
          ctx.lineTo(x2 + 0.6, y2 + h2 / 2); ctx.lineTo(x1, y1 + h1 / 2);
          ctx.closePath(); ctx.fill();
        }
      });
      if (!reduce && visible) raf = requestAnimationFrame(frame);
    }
    function start() { cancelAnimationFrame(raf); raf = requestAnimationFrame(frame); }
    size();
    if (reduce) { frame(t0 + 2600); } else start();
    const ro = new ResizeObserver(() => { size(); if (reduce) frame(t0 + 2600); });
    ro.observe(canvas);
    const io = new IntersectionObserver(([e]) => { visible = e.isIntersecting && !document.hidden; if (visible && !reduce) start(); });
    io.observe(canvas);
    const host = canvas.parentElement;
    host.addEventListener('pointermove', (e) => { const r = canvas.getBoundingClientRect(); pointer.x = e.clientX - r.left; pointer.y = e.clientY - r.top; pointer.f = Math.min(1, pointer.f + 0.25); });
    host.addEventListener('pointerleave', () => { pointer.f = 0; });
    document.addEventListener('visibilitychange', () => { visible = !document.hidden; if (visible && !reduce) start(); });
    return () => { cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); };
  }
  window.mountWind = mount;
})();
