(() => {
  const $ = id => document.getElementById(id);
  const story = $('story'), video = $('video'), bar = $('bar'), hint = $('hint');
  if (!story || !video) return;

  const scenes = [...document.querySelectorAll('.scene')];
  const links = [...document.querySelectorAll('nav a[data-at]')];
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const clamp = v => Math.min(1, Math.max(0, v));
  const distance = () => Math.max(1, story.offsetHeight - innerHeight);

  let shown = 0, last = 0, running = false, videoFailed = false;

  // Stream video natively (no full-file Blob download) with graceful poster fallback on failure.
  function loadVideo() {
    if (still.matches) return;
    const isLarge = Math.max(innerWidth, innerHeight) * Math.min(devicePixelRatio || 1, 2) > 1280;
    const saveData = Boolean(navigator.connection?.saveData);
    const file = isLarge && !saveData ? 'hero.mp4' : 'hero-small.mp4';
    video.src = file;
    video.preload = 'auto';
    video.load();
  }

  video.addEventListener('error', () => {
    videoFailed = true;
    video.classList.add('video-failed');
  });

  // iOS Safari paints seeked frames only after an initial play/pause gesture.
  const unlock = () => {
    if (!videoFailed) video.play().then(() => video.pause()).catch(() => {});
  };
  addEventListener('touchstart', unlock, { once: true, passive: true });

  function frame(now) {
    const target = clamp(scrollY / distance());
    const dt = Math.min(64, now - last || 16);
    last = now;
    shown += (target - shown) * (1 - Math.exp(-dt / 105));
    if (Math.abs(target - shown) < 0.0005) shown = target;

    // Seek only when ready, not currently seeking, and delta exceeds threshold.
    const duration = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
    const targetTime = shown * Math.max(0, duration - 0.06);
    if (!videoFailed && duration && video.readyState >= 2 && !video.seeking && Math.abs(video.currentTime - targetTime) > 0.025) {
      try { video.currentTime = targetTime; } catch { /* ignore decode race */ }
    }

    if (!still.matches) {
      scenes.forEach(el => {
        const a = Number(el.dataset.in) || 0;
        const b = Number(el.dataset.out) || 1;
        const fade = 0.04;
        const enter = a === 0 ? 1 : clamp((shown - a) / fade);
        const leave = b === 1 ? 0 : clamp((shown - b + fade) / fade);
        const o = enter * (1 - leave);
        el.style.opacity = o.toFixed(3);
        el.style.visibility = o > 0.01 ? 'visible' : 'hidden';
        el.style.setProperty('--y', `${((1 - enter) * 52 - leave * 52).toFixed(1)}px`);
        el.style.setProperty('--p', clamp((shown - a) / 0.08).toFixed(3));
      });
    }

    if (bar) bar.style.transform = `scaleX(${shown.toFixed(4)})`;
    if (hint) hint.style.opacity = shown < 0.035 ? '0.85' : '0';
    links.forEach(l => l.classList.toggle('on', Math.abs(shown - Number(l.dataset.at)) < 0.11));

    const needSeek = !videoFailed && duration > 0 && (video.seeking || Math.abs(video.currentTime - targetTime) > 0.025);
    running = shown !== target || needSeek;
    if (running) requestAnimationFrame(frame);
  }

  const wake = () => {
    if (!running) {
      running = true;
      last = 0;
      requestAnimationFrame(frame);
    }
  };

  document.querySelectorAll('a[data-at]').forEach(a => a.addEventListener('click', e => {
    if (still.matches) return;
    e.preventDefault();
    scrollTo({ top: Number(a.dataset.at) * distance(), behavior: 'smooth' });
  }));

  addEventListener('scroll', wake, { passive: true });
  addEventListener('resize', wake);
  video.addEventListener('loadedmetadata', wake);
  video.addEventListener('seeked', wake);
  still.addEventListener?.('change', () => location.reload());

  loadVideo();
  wake();
})();
