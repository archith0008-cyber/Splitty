/* =====================================================================
   SPLITTY — ADVANCED LIQUID-GLASS MOTION ENGINE
   GPU-composited · requestAnimationFrame · Respects prefers-reduced-motion
   & Settings -> Animations (html[data-animations="off"])
   ===================================================================== */
(function () {
  'use strict';

  const reduceQuery = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const isTouch = window.matchMedia ? window.matchMedia('(pointer: coarse)').matches : false;

  let fxCanvas = null;
  let fxCtx = null;
  let fxParticles = [];
  let fxRaf = 0;

  let reactorRaf = 0;
  let reactorCleanup = null;

  let pointerX = 0;
  let pointerY = 0;
  let bgRaf = 0;
  let bgBound = false;

  const celebratedGroups = new Set();

  function isEnabled() {
    if (reduceQuery.matches) return false;
    return document.documentElement.getAttribute('data-animations') !== 'off';
  }

  function syncEnabled(enabled) {
    document.documentElement.setAttribute('data-animations', enabled ? 'on' : 'off');
    if (!enabled) {
      stopReactor();
      clearFx();
    }
  }

  /* 9. Living Background subtle cursor parallax */
  function initLivingBg() {
    if (bgBound || isTouch) return;
    bgBound = true;
    const onMove = (e) => {
      if (!isEnabled()) return;
      const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 34;
      const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 34;
      pointerX = nx;
      pointerY = ny;
      if (!bgRaf) {
        bgRaf = requestAnimationFrame(() => {
          document.documentElement.style.setProperty('--mx', pointerX.toFixed(1) + 'px');
          document.documentElement.style.setProperty('--my', pointerY.toFixed(1) + 'px');
          bgRaf = 0;
        });
      }
    };
    window.addEventListener('pointermove', onMove, { passive: true });
  }

  /* Shared particle FX canvas */
  function ensureFxCanvas() {
    if (fxCanvas && document.body.contains(fxCanvas)) return fxCanvas;
    fxCanvas = document.createElement('canvas');
    fxCanvas.className = 'fx-canvas';
    fxCanvas.setAttribute('aria-hidden', 'true');
    document.body.appendChild(fxCanvas);
    fxCtx = fxCanvas.getContext('2d');
    const resize = () => {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      fxCanvas.width = Math.floor(window.innerWidth * dpr);
      fxCanvas.height = Math.floor(window.innerHeight * dpr);
      fxCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener('resize', resize, { passive: true });
    return fxCanvas;
  }

  function clearFx() {
    if (fxRaf) { cancelAnimationFrame(fxRaf); fxRaf = 0; }
    fxParticles = [];
    if (fxCtx && fxCanvas) fxCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
  }

  function tickFx() {
    if (!fxCtx) return;
    fxCtx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    const next = [];
    for (let i = 0; i < fxParticles.length; i++) {
      const p = fxParticles[i];
      p.life += p.decay;
      if (p.life >= 1) continue;
      p.x += p.vx;
      p.y += p.vy;
      p.vx *= p.drag;
      p.vy = p.vy * p.drag + p.gravity;
      const alpha = (1 - p.life) * p.alpha;
      fxCtx.save();
      fxCtx.globalAlpha = Math.max(0, alpha);
      fxCtx.fillStyle = p.color;
      fxCtx.shadowColor = p.color;
      fxCtx.shadowBlur = 10;
      fxCtx.beginPath();
      fxCtx.arc(p.x, p.y, p.size * (1 - p.life * 0.45), 0, Math.PI * 2);
      fxCtx.fill();
      fxCtx.restore();
      next.push(p);
    }
    fxParticles = next;
    if (fxParticles.length > 0) {
      fxRaf = requestAnimationFrame(tickFx);
    } else {
      fxRaf = 0;
    }
  }

  /* 5. Expense Explosion (monochrome frost / silver / subtle emerald sparks) */
  function burstParticles(originEl, options = {}) {
    if (!isEnabled()) return;
    ensureFxCanvas();
    let x = window.innerWidth * 0.5;
    let y = window.innerHeight * 0.42;
    if (originEl && typeof originEl.getBoundingClientRect === 'function') {
      const r = originEl.getBoundingClientRect();
      if (r.width || r.height) {
        x = r.left + r.width / 2;
        y = r.top + r.height / 2;
      }
    }
    const count = isTouch ? (options.mobileCount || 18) : (options.count || 32);
    const palette = options.palette || ['#FFFFFF', '#E2E8F0', '#94A3B8', '#34D399'];
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 2 * i) / count + (Math.random() - 0.5) * 0.35;
      const speed = (options.speed || 4.8) * (0.45 + Math.random() * 0.9);
      fxParticles.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 1.2,
        drag: 0.94,
        gravity: options.gravity ?? 0.14,
        size: 2.2 + Math.random() * 2.8,
        color: palette[i % palette.length],
        alpha: 0.95,
        life: 0,
        decay: 0.018 + Math.random() * 0.016
      });
    }
    if (!fxRaf) fxRaf = requestAnimationFrame(tickFx);
  }

  /* 10. Debt-Free Celebration (fires once per group settlement transition) */
  function markGroupSettledState(groupId, isSettled, groupName) {
    if (!groupId) return;
    if (!isSettled) {
      celebratedGroups.delete(groupId);
      return;
    }
    if (celebratedGroups.has(groupId)) return;
    celebratedGroups.add(groupId);
    if (!isEnabled()) return;

    // Expanding concentric rings
    const r1 = document.createElement('div');
    r1.className = 'celebrate-ring';
    const r2 = document.createElement('div');
    r2.className = 'celebrate-ring r2';
    document.body.appendChild(r1);
    document.body.appendChild(r2);
    setTimeout(() => { r1.remove(); r2.remove(); }, 1350);

    // Floating celebratory burst
    ensureFxCanvas();
    const cx = window.innerWidth * 0.5;
    const cy = window.innerHeight * 0.46;
    const palette = ['#34D399', '#6EE7B7', '#FFFFFF', '#E2E8F0'];
    const count = isTouch ? 26 : 52;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = 2.6 + Math.random() * 5.8;
      fxParticles.push({
        x: cx, y: cy,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 2.1,
        drag: 0.955,
        gravity: 0.09,
        size: 2.5 + Math.random() * 3.2,
        color: palette[i % palette.length],
        alpha: 1,
        life: 0,
        decay: 0.011 + Math.random() * 0.012
      });
    }
    if (!fxRaf) fxRaf = requestAnimationFrame(tickFx);

    if (typeof window.showToast === 'function') {
      window.showToast(`${groupName || 'Group'} is completely settled`, 'success');
    }
  }

  /* Seed initial settled groups so existing settled groups don't celebrate on page load */
  function seedSettledGroups(groupPairs) {
    for (const [gid, isSettled] of groupPairs) {
      if (isSettled) celebratedGroups.add(gid);
    }
  }

  /* 1. Liquid Morph Page Transition */
  function liquidMorph(el) {
    if (!el || !isEnabled()) return;
    el.classList.remove('morph-enter');
    void el.offsetWidth;
    el.classList.add('morph-enter');
  }

  /* Gliding Navigation Indicator */
  function updateNavGlide() {
    const list = document.querySelector('.sidebar .nav-list');
    if (!list) return;
    let glide = list.querySelector('.nav-glide');
    if (!glide) {
      glide = document.createElement('div');
      glide.className = 'nav-glide';
      glide.setAttribute('aria-hidden', 'true');
      list.insertBefore(glide, list.firstChild);
    }
    const active = list.querySelector('.nav-item.active');
    list.querySelectorAll('.nav-item').forEach(b => b.classList.remove('gliding'));
    if (!active) {
      glide.style.opacity = '0';
      return;
    }
    active.classList.add('gliding');
    const y = active.offsetTop;
    const h = active.offsetHeight;
    glide.style.opacity = '1';
    glide.style.height = h + 'px';
    glide.style.transform = `translate3d(0, ${y}px, 0)`;
  }

  /* 2. Balance Reactor interactive orbiting canvas */
  function stopReactor() {
    if (reactorRaf) { cancelAnimationFrame(reactorRaf); reactorRaf = 0; }
    if (reactorCleanup) { reactorCleanup(); reactorCleanup = null; }
  }

  function mountReactor(canvas, balanceMode) {
    stopReactor();
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const size = 120;
    canvas.width = size * dpr;
    canvas.height = size * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    const colorMap = {
      positive: { stroke: 'rgba(52, 211, 153, 0.72)', dot: '#6EE7B7', faint: 'rgba(52, 211, 153, 0.16)' },
      negative: { stroke: 'rgba(248, 113, 113, 0.72)', dot: '#FCA5A5', faint: 'rgba(248, 113, 113, 0.16)' },
      zero:     { stroke: 'rgba(226, 232, 240, 0.6)', dot: '#FFFFFF', faint: 'rgba(255, 255, 255, 0.12)' }
    };
    const c = colorMap[balanceMode] || colorMap.zero;
    const particles = Array.from({ length: isTouch ? 4 : 7 }, (_, i) => ({
      angle: (Math.PI * 2 * i) / (isTouch ? 4 : 7),
      radius: 40 + (i % 2) * 11,
      speed: (i % 2 === 0 ? 1 : -0.72) * (0.014 + (i % 3) * 0.004),
      size: 1.8 + (i % 2) * 0.9
    }));

    let mx = 0, my = 0;
    const card = canvas.closest('.reactor-card');
    const onMove = (e) => {
      if (!card || !isEnabled()) return;
      const r = card.getBoundingClientRect();
      mx = ((e.clientX - r.left) / Math.max(1, r.width) - 0.5) * 6;
      my = ((e.clientY - r.top) / Math.max(1, r.height) - 0.5) * 6;
    };
    const onLeave = () => { mx = 0; my = 0; };
    if (card && !isTouch) {
      card.addEventListener('pointermove', onMove, { passive: true });
      card.addEventListener('pointerleave', onLeave, { passive: true });
      reactorCleanup = () => {
        card.removeEventListener('pointermove', onMove);
        card.removeEventListener('pointerleave', onLeave);
      };
    }

    let t = 0;
    const draw = () => {
      ctx.clearRect(0, 0, size, size);
      const cx = size / 2 + mx * 0.6;
      const cy = size / 2 + my * 0.6;

      // Outer orbit ring
      ctx.strokeStyle = c.faint;
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.arc(cx, cy, 51, 0, Math.PI * 2);
      ctx.stroke();

      // Rotating segmented energy arc
      ctx.strokeStyle = c.stroke;
      ctx.lineWidth = 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.arc(cx, cy, 40, t, t + Math.PI * 0.65);
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(cx, cy, 40, t + Math.PI, t + Math.PI * 1.45);
      ctx.stroke();

      // Orbiting particles
      for (const p of particles) {
        if (isEnabled()) p.angle += p.speed;
        const px = cx + Math.cos(p.angle) * p.radius;
        const py = cy + Math.sin(p.angle) * p.radius;
        ctx.fillStyle = c.dot;
        ctx.beginPath();
        ctx.arc(px, py, p.size, 0, Math.PI * 2);
        ctx.fill();
      }

      if (isEnabled()) {
        t += 0.018;
        reactorRaf = requestAnimationFrame(draw);
      }
    };
    draw();
  }

  /* 4 & 6. Magnetic Glass Cards + Liquid Glass Cursor Specular Glint */
  function attachMagneticAndGlint(root = document) {
    if (isTouch) return;
    const cards = root.querySelectorAll('.kpi-card, .group-card, .panel, .glass, .reactor-card');
    cards.forEach(card => {
      if (card.dataset.fxBound === '1') return;
      card.dataset.fxBound = '1';
      const allowTilt = card.matches('.kpi-card, .group-card, .reactor-card');
      card.addEventListener('pointermove', (e) => {
        if (!isEnabled()) return;
        const r = card.getBoundingClientRect();
        const px = e.clientX - r.left;
        const py = e.clientY - r.top;
        card.style.setProperty('--glint-x', `${px}px`);
        card.style.setProperty('--glint-y', `${py}px`);
        card.style.setProperty('--glint-o', '1');
        if (allowTilt) {
          const rx = ((py / Math.max(1, r.height)) - 0.5) * -5.2;
          const ry = ((px / Math.max(1, r.width)) - 0.5) * 5.2;
          const tx = ((px / Math.max(1, r.width)) - 0.5) * 3.5;
          const ty = ((py / Math.max(1, r.height)) - 0.5) * 3.5;
          card.classList.add('is-magnet');
          card.style.transform = `perspective(900px) translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg)`;
        }
      }, { passive: true });
      card.addEventListener('pointerleave', () => {
        card.style.setProperty('--glint-o', '0');
        card.classList.remove('is-magnet');
        card.style.transform = '';
      }, { passive: true });
    });
  }

  /* Smooth counting animation for numeric KPIs */
  function animateCounters(root = document, formatFn) {
    if (!isEnabled() || typeof formatFn !== 'function') return;
    const els = root.querySelectorAll('[data-count-to]');
    els.forEach(el => {
      const target = Number(el.dataset.countTo);
      if (!Number.isFinite(target)) return;
      const prefix = el.dataset.countPrefix || '';
      const dur = 520;
      const start = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - start) / dur);
        const eased = 1 - Math.pow(1 - t, 3);
        const val = target * eased;
        el.textContent = prefix + formatFn(val);
        if (t < 1) requestAnimationFrame(step);
        else el.textContent = prefix + formatFn(target);
      };
      requestAnimationFrame(step);
    });
  }

  /* 3. Animate Settlement Flow line dissolving */
  function dissolveFlowRow(el, cb) {
    if (!el || !isEnabled()) { cb?.(); return; }
    el.classList.add('flow-dissolve');
    setTimeout(() => cb?.(), 300);
  }

  window.SplittyMotion = {
    isEnabled,
    syncEnabled,
    initLivingBg,
    liquidMorph,
    updateNavGlide,
    mountReactor,
    stopReactor,
    attachMagneticAndGlint,
    burstParticles,
    markGroupSettledState,
    seedSettledGroups,
    animateCounters,
    dissolveFlowRow
  };
})();
