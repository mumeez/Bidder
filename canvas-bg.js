/* ════════════════════════════════════════════════════════════════
   AmbientCanvasEngine — Zero-Stacking Per-Theme Background
   - Calls ctx.clearRect(0, 0, W, H) on EVERY frame (no alpha smearing)
   - Pure time-driven geometry + age-bounded entities
   - ~30fps ambient throttle, crisp Retina DPR, visibility & motion aware
   ════════════════════════════════════════════════════════════════ */

(function (root) {
  'use strict';

  function parseCssColor(raw, fallback) {
    const str = String(raw || '').trim();
    if (/^#[0-9a-f]{6}$/i.test(str)) {
      return {
        r: parseInt(str.slice(1, 3), 16),
        g: parseInt(str.slice(3, 5), 16),
        b: parseInt(str.slice(5, 7), 16),
      };
    }
    if (/^#[0-9a-f]{3}$/i.test(str)) {
      return {
        r: parseInt(str[1] + str[1], 16),
        g: parseInt(str[2] + str[2], 16),
        b: parseInt(str[3] + str[3], 16),
      };
    }
    const rgbMatch = str.match(/^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
    if (rgbMatch) {
      return {
        r: Number(rgbMatch[1]),
        g: Number(rgbMatch[2]),
        b: Number(rgbMatch[3]),
      };
    }
    return fallback;
  }

  function rgba(c, a) {
    return `rgba(${c.r}, ${c.g}, ${c.b}, ${a.toFixed(4)})`;
  }

  class AmbientCanvasEngine {
    constructor(canvas) {
      this.canvas = canvas;
      this.ctx = canvas.getContext('2d', { alpha: true });
      this.width = 0;
      this.height = 0;
      this.dpr = 1;
      this.theme = 'eldritch';
      this.mode = 'subtle'; // 'subtle' | 'static' | 'off'
      this.elapsed = 0;
      this.lastTs = 0;
      this.lastDrawTs = 0;
      this.rafId = null;
      this.resizeTimer = null;
      this.motionQuery = window.matchMedia?.('(prefers-reduced-motion: reduce)');
      this.reducedMotion = !!this.motionQuery?.matches;

      this.colors = {
        primary: { r: 4, g: 209, b: 249 },
        secondary: { r: 55, g: 244, b: 153 },
        tertiary: { r: 135, g: 148, b: 218 },
        alpha: 0.1,
      };

      this._motionChanged = event => {
        this.reducedMotion = event.matches;
        this.setMode(this.mode);
      };
      this.motionQuery?.addEventListener('change', this._motionChanged);

      this._onFrame = this._onFrame.bind(this);
      this._onVisibility = this._onVisibility.bind(this);

      this.refreshColors();
      this.resize();
      this._bindLifecycle();
      this.start();
    }

    _bindLifecycle() {
      if (typeof ResizeObserver !== 'undefined') {
        this.resizeObserver = new ResizeObserver(() => {
          clearTimeout(this.resizeTimer);
          this.resizeTimer = setTimeout(() => this.resize(), 120);
        });
        this.resizeObserver.observe(document.documentElement);
      } else {
        window.addEventListener('resize', () => {
          clearTimeout(this.resizeTimer);
          this.resizeTimer = setTimeout(() => this.resize(), 120);
        });
      }

      document.addEventListener('visibilitychange', this._onVisibility);
    }

    _onVisibility() {
      if (document.hidden) {
        this.stop();
      } else {
        this.lastTs = 0;
        this.start();
      }
    }

    refreshColors() {
      const style = getComputedStyle(document.documentElement);
      this.colors = {
        primary: parseCssColor(style.getPropertyValue('--canvas-primary'), { r: 4, g: 209, b: 249 }),
        secondary: parseCssColor(style.getPropertyValue('--canvas-secondary'), { r: 55, g: 244, b: 153 }),
        tertiary: parseCssColor(style.getPropertyValue('--canvas-tertiary'), { r: 135, g: 148, b: 218 }),
        alpha: Math.min(0.24, Math.max(0.12, parseFloat(style.getPropertyValue('--canvas-alpha')) * 1.85 || 0.16)),
      };
    }

    setTheme(themeId) {
      this.theme = themeId || 'eldritch';
      this.refreshColors();
      this._seedEntities();
      this.renderFrame();
    }

    setMode(mode) {
      this.mode = ['subtle', 'static', 'off'].includes(mode) ? mode : 'subtle';
      this.stop();
      if (this.mode === 'off') {
        this.ctx.clearRect(0, 0, this.width, this.height);
        this.canvas.style.opacity = '0';
        return;
      }
      this.canvas.style.opacity = '1';
      this.renderFrame();
      if (this.mode === 'subtle' && !this.reducedMotion) {
        this.start();
      }
    }

    resize() {
      const w = window.innerWidth || 1200;
      const h = window.innerHeight || 800;
      this.dpr = Math.min(window.devicePixelRatio || 1, 2);
      this.width = w;
      this.height = h;
      this.canvas.width = Math.floor(w * this.dpr);
      this.canvas.height = Math.floor(h * this.dpr);
      this.canvas.style.width = `${w}px`;
      this.canvas.style.height = `${h}px`;
      this.ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
      this._seedEntities();
      this.renderFrame();
    }

    _seedEntities() {
      const w = this.width || 1200;
      const h = this.height || 800;

      // Structural truss constellation nodes (Catppuccin Mocha)
      this.trussNodes = [];
      for (let i = 0; i < 54; i++) {
        this.trussNodes.push({
          x: ((i * 197 + 53) % 1000) / 1000 * w,
          y: ((i * 313 + 97) % 1000) / 1000 * h,
          vx: (((i % 7) - 3) || 1.2) * 3.5,
          vy: ((((i * 3) % 7) - 3) || -1.2) * 3.0,
          r: 1.2 + (i % 3) * 0.5,
        });
      }

      // Sonar rings (Abyssal Diver)
      this.sonarRings = [
        { x: w * 0.14, y: h * 0.22, phase: 0.0, period: 16 },
        { x: w * 0.86, y: h * 0.78, phase: 0.52, period: 19 },
        { x: w * 0.3, y: h * 0.91, phase: 0.28, period: 23 },
      ];

      // Contour elevation markers (Eldritch)
      this.contourNodes = [];
      for (let i = 0; i < 14; i++) {
        this.contourNodes.push({
          x: ((i * 223 + 41) % 1000) / 1000 * w,
          y: ((i * 389 + 73) % 1000) / 1000 * h,
          phase: i * 0.7,
        });
      }
    }

    start() {
      if (this.rafId !== null || this.mode !== 'subtle' || this.reducedMotion || document.hidden) {
        return;
      }
      this.lastTs = 0;
      this.lastDrawTs = 0;
      this.rafId = requestAnimationFrame(this._onFrame);
    }

    stop() {
      if (this.rafId !== null) {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    destroy() {
      this.stop();
      clearTimeout(this.resizeTimer);
      this.motionQuery?.removeEventListener('change', this._motionChanged);
      if (this.resizeObserver) this.resizeObserver.disconnect();
      document.removeEventListener('visibilitychange', this._onVisibility);
    }

    _onFrame(ts) {
      this.rafId = null;
      if (this.mode !== 'subtle' || this.reducedMotion || document.hidden) return;

      if (!this.lastTs) {
        this.lastTs = ts;
        this.lastDrawTs = ts;
      }

      const dt = Math.min((ts - this.lastTs) / 1000, 0.05);
      this.lastTs = ts;
      this.elapsed += dt;
      if (this.theme === 'catppuccin-mocha') this._stepEntities(dt);

      // ~30fps throttle for calm background + low GPU/battery draw on 120Hz displays
      if (ts - this.lastDrawTs >= 32) {
        this.lastDrawTs = ts;
        this.renderFrame();
      }

      this.rafId = requestAnimationFrame(this._onFrame);
    }

    _stepEntities(dt) {
      const w = this.width;
      const h = this.height;
      for (const n of this.trussNodes) {
        n.x += n.vx * dt;
        n.y += n.vy * dt;
        if (n.x < 0) { n.x = 0; n.vx *= -1; }
        if (n.x > w) { n.x = w; n.vx *= -1; }
        if (n.y < 0) { n.y = 0; n.vy *= -1; }
        if (n.y > h) { n.y = h; n.vy *= -1; }
      }
    }

    renderFrame() {
      const ctx = this.ctx;
      const w = this.width;
      const h = this.height;
      if (!ctx || !w || !h) return;

      // ALWAYS clear the entire canvas before drawing — zero stacking/smearing
      ctx.clearRect(0, 0, w, h);
      if (this.mode === 'off') return;

      const t = this.elapsed;
      switch (this.theme) {
        case 'abyssal':
          this._drawBathymetricSonar(ctx, w, h, t);
          break;
        case 'rosepine-dawn':
          this._drawPetals(ctx, w, h, t);
          break;
        case 'rosepine':
          this._drawSilkRibbons(ctx, w, h, t);
          break;
        case 'catppuccin-mocha':
          this._drawTrussConstellation(ctx, w, h, t);
          break;
        case 'eink-paper':
          this._drawDraftingVellum(ctx, w, h, t);
          break;
        case 'eink-night':
          this._drawOrbits(ctx, w, h, t);
          break;
        case 'abyssal-daylight':
          this._drawCurrents(ctx, w, h, t);
          break;
        case 'eldritch':
        default:
          this._drawTopographicContours(ctx, w, h, t);
          break;
      }

      // Soft center vignette attenuation so estimate figures & tables stay crisp
      ctx.save();
      ctx.globalCompositeOperation = 'destination-out';
      const grad = ctx.createRadialGradient(w * 0.5, h * 0.48, Math.min(w, h) * 0.12, w * 0.5, h * 0.48, Math.max(w, h) * 0.62);
      grad.addColorStop(0, 'rgba(0, 0, 0, 0.52)');
      grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }

    _drawTopographicContours(ctx, w, h, t) {
      const { primary, secondary, tertiary, alpha } = this.colors;
      // Nested, slowly deforming contour islands along opposing edges.
      const scale = Math.min(w, h);
      for (const [cx, cy, phase] of [[0.06,0.89,0],[0.94,0.32,2],[0.65,1.08,4]]) {
        for (let i = 0; i < 15; i++) {
          const radius = scale * (0.06 + 0.037*i);
          ctx.strokeStyle = rgba(i%5 === 0 ? secondary : i%2 ? primary : tertiary, alpha*(i%5 ? 0.75 : 1.25));
          ctx.lineWidth = i%5 ? 1 : 1.5;
          ctx.beginPath();
          for (let k = 0; k <= 96; k++) {
            const a = k*Math.PI/48;
            const r = radius * (1 + 0.13*Math.sin(3*a + phase + t*0.23 + i*0.09)
              + 0.065*Math.cos(5*a - t*0.17 + phase));
            const x = w*cx + r*Math.cos(a) + 0.26*r*Math.sin(a);
            const y = h*cy + r*Math.sin(a)*0.83;
            if (k) ctx.lineTo(x,y); else ctx.moveTo(x,y);
          }
          ctx.closePath();
          ctx.stroke();
        }
      }

      // Subtle drifting elevation markers
      for (const node of this.contourNodes) {
        const pulse = 0.35 + 0.65 * (0.5 + 0.5 * Math.sin(t * 0.8 + node.phase));
        const yOff = Math.sin(t * 0.35 + node.phase) * 8;
        ctx.fillStyle = rgba(secondary, alpha * 1.15 * pulse);
        ctx.beginPath();
        ctx.arc(node.x, node.y + yOff, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _drawBathymetricSonar(ctx, w, h, t) {
      const { primary, secondary, tertiary, alpha } = this.colors;
      const step = 56;
      ctx.strokeStyle = rgba(tertiary, alpha * 0.55);
      ctx.lineWidth = 0.85;

      // Subtle survey crosshair ticks
      ctx.beginPath();
      for (let x = step; x < w; x += step) {
        for (let y = step; y < h; y += step) {
          ctx.moveTo(x - 3, y);
          ctx.lineTo(x + 3, y);
          ctx.moveTo(x, y - 3);
          ctx.lineTo(x, y + 3);
        }
      }
      ctx.stroke();

      // Slow-expanding sonar rings
      const maxR = Math.min(w, h) * 0.45;
      for (const ring of this.sonarRings) {
        for (let k = 0; k < 6; k++) {
          const p = ((t / ring.period) + ring.phase + k / 6) % 1;
          const r = 24 + p * maxR;
          const fade = Math.sin(Math.PI * p);
          ctx.strokeStyle = rgba(k === 0 ? primary : secondary, alpha * 1.1 * fade);
          ctx.lineWidth = 1;
          ctx.beginPath();
          const angle = t*0.12 + k*0.3;
          ctx.arc(ring.x + 24*Math.sin(angle), ring.y + 15*Math.cos(angle), r, 0, Math.PI * 2);
          ctx.stroke();
        }
      }
    }

    _drawSilkRibbons(ctx, w, h, t) {
      const { primary, secondary, tertiary, alpha } = this.colors;
      for (let i=0; i<24; i++) {
        const offset = (i%12 - 5.5)*12;
        const wave = Math.sin(t*0.23 + i*0.085)*h*0.16;
        const flip = i < 12;
        ctx.lineWidth = i%4 ? 1 : 1.6;
        ctx.strokeStyle = rgba(flip ? primary : i%2 ? tertiary : secondary, alpha*0.86);
        ctx.beginPath();
        ctx.moveTo(-20, h*(flip ? 0.97 : 0.22) + offset);
        ctx.bezierCurveTo(w*0.36, h*0.24+wave+offset, w*0.67, h*1.15-wave+offset,
          w+20, h*(flip ? 0.09 : 0.96) + offset);
        ctx.stroke();
      }
    }

    _drawPetals(ctx, w, h, t) {
      const { primary, secondary, alpha } = this.colors;
      const scale = Math.min(w,h);
      for (const [x,y] of [[0.15,0.93],[0.84,0.71],[0.52,0.04]]) {
        for (let i=0; i<24; i++) {
          const a = i*Math.PI/12 + t*0.055 + x;
          const r = scale*(0.16 + 0.045*Math.sin(t*0.28 + 5*a));
          ctx.beginPath();
          ctx.ellipse(w*x + r*Math.cos(a), h*y + r*Math.sin(a), r, 0.27*r, a+0.13, 0, 2*Math.PI);
          ctx.lineWidth = 1.1;
          ctx.strokeStyle = rgba(i%3 ? primary : secondary, alpha*0.86);
          ctx.stroke();
        }
      }
    }

    _drawOrbits(ctx, w, h, t) {
      const { primary, secondary, alpha } = this.colors;
      for (let i=0; i<26; i++) {
        const r = Math.min(w,h)*(0.15 + i*0.034);
        const a = i*0.083 + t*0.039;
        const x = w*0.52, y = h*0.74;
        ctx.strokeStyle = rgba(i%3 ? primary : secondary, alpha);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.ellipse(x,y,r,r*0.52,a,0,2*Math.PI);
        ctx.stroke();
        const u = t*0.2 + i*2.4;
        const dx = r*Math.cos(u), dy = r*0.52*Math.sin(u);
        ctx.beginPath();
        ctx.arc(x+dx*Math.cos(a)-dy*Math.sin(a), y+dx*Math.sin(a)+dy*Math.cos(a), 2.3, 0, 2*Math.PI);
        ctx.fillStyle = rgba(primary, alpha*2);
        ctx.fill();
      }
    }

    _drawCurrents(ctx, w, h, t) {
      const { primary, secondary, alpha } = this.colors;
      for (let i=0; i<42; i++) {
        const x = (i-6)*w/29;
        const drift = w*0.14*Math.sin(i*0.23+t*0.21);
        ctx.strokeStyle = rgba(i%4 ? primary : secondary, alpha);
        ctx.lineWidth = i%4 ? 1 : 1.65;
        ctx.beginPath();
        ctx.moveTo(x+drift,-5);
        ctx.bezierCurveTo(x-w*0.5,h*0.32, x+w*0.42+drift,h*0.66, x-w*0.1-drift,h+5);
        ctx.stroke();
      }
    }

    _drawTrussConstellation(ctx, w, h, t) {
      const { primary, secondary, alpha } = this.colors;
      const maxDist = Math.min(290, Math.max(185, w * 0.19));
      ctx.lineWidth = 0.85;

      for (let i = 0; i < this.trussNodes.length; i++) {
        const a = this.trussNodes[i];
        for (let j = i + 1; j < this.trussNodes.length; j++) {
          const b = this.trussNodes[j];
          const dx = a.x - b.x;
          const dy = a.y - b.y;
          const dist = Math.hypot(dx, dy);
          if (dist < maxDist) {
            const strength = 1 - dist / maxDist;
            ctx.strokeStyle = rgba(primary, alpha * 1.45 * strength);
            ctx.beginPath();
            ctx.moveTo(a.x, a.y);
            ctx.quadraticCurveTo((a.x+b.x)/2 + dy*0.16, (a.y+b.y)/2 - dx*0.16, b.x, b.y);
            ctx.stroke();
          }
        }
      }

      for (const n of this.trussNodes) {
        ctx.fillStyle = rgba(secondary, alpha * 1.15);
        ctx.beginPath();
        ctx.arc(n.x, n.y, n.r, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    _drawDraftingVellum(ctx, w, h, t) {
      const { primary, secondary, alpha } = this.colors;
      // A moving isometric sketch with fine compass arcs at the page margins.
      ctx.lineWidth = 1;
      const spacing = 55;
      const shift = 20*Math.sin(t*0.18);
      for (const slope of [-0.58,0.58]) {
        ctx.strokeStyle = rgba(secondary, alpha*0.7);
        ctx.beginPath();
        for (let y=-w; y<h+w; y+=spacing) {
          ctx.moveTo(0,y+shift);
          ctx.lineTo(w,y+w*slope+shift);
        }
        ctx.stroke();
      }
      for (let i=0; i<15; i++) {
        const a = t*0.09 + i*0.42;
        ctx.strokeStyle = rgba(primary, alpha*1.25);
        ctx.beginPath();
        ctx.arc(w*(i%2 ? 0.2 : 0.87), h*0.87, 48+i*30, a, a+Math.PI*1.45);
        ctx.stroke();
      }
    }
  }

  root.AmbientCanvasEngine = AmbientCanvasEngine;
})(typeof window !== 'undefined' ? window : globalThis);
