function resolvePublicUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
  if (/^(?:https?:|data:|blob:|\.\.?\/)/i.test(rawUrl)) return rawUrl;
  const clean = rawUrl.replace(/^\/+/, '');
  const base = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || './';
  const prefix = base === '/' ? './' : base.endsWith('/') ? base : `${base}/`;
  return `${prefix}${clean}`;
}

const DEFAULT_STILLS = [
  {
    id: '01-grand-silver-atrium',
    index: 'I',
    src: './gallery/01-grand-silver-atrium.png',
    caption: 'SILVER ATRIUM',
  },
  {
    id: '02-sun-split-escalators',
    index: 'II',
    src: './gallery/02-sun-split-escalators.png',
    caption: '60° SUNLIGHT',
  },
  {
    id: '03-polished-vintage-train',
    index: 'III',
    src: './gallery/03-polished-vintage-train.png',
    caption: 'CHROME EXPRESS',
  },
  {
    id: '04-folded-corner-cafe',
    index: 'IV',
    src: './gallery/04-folded-corner-cafe.png',
    caption: 'FOLDED BAR',
  },
  {
    id: '05-couple-layered-drinks',
    index: 'V',
    src: './gallery/05-couple-layered-drinks.png',
    caption: 'LAYERED GLASS',
  },
  {
    id: '06-wandering-soul-perspective',
    index: 'VI',
    src: './gallery/06-wandering-soul-perspective.png',
    caption: 'DRIFTING SOUL',
  },
];

const DEFAULT_FILM_SRC = './video/silver-atrium-dream.mp4';
const STYLE_ID = 'sad-gallery-overlay-style';

function injectGalleryStyles() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;

  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
    .sad-gallery-root {
      position: fixed;
      inset: 0;
      z-index: 9500;
      display: flex;
      flex-direction: column;
      justify-content: space-between;
      padding: clamp(18px, 3vh, 34px) clamp(22px, 3.6vw, 52px);
      box-sizing: border-box;
      background: rgba(13, 16, 20, 0.84);
      backdrop-filter: blur(28px) saturate(110%);
      -webkit-backdrop-filter: blur(28px) saturate(110%);
      color: rgba(242, 245, 249, 0.86);
      font-family: "Inter", "Helvetica Neue", -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transition: opacity 340ms cubic-bezier(0.22, 1, 0.36, 1), visibility 340ms linear;
      user-select: none;
    }

    .sad-gallery-root:not(.is-open),
    .sad-gallery-root:not(.is-open) * {
      pointer-events: none;
    }

    .sad-gallery-root.is-open {
      opacity: 1;
      visibility: visible;
      pointer-events: auto;
    }

    .sad-gallery-topbar,
    .sad-gallery-bottombar {
      display: grid;
      grid-template-columns: 1fr auto 1fr;
      align-items: center;
      width: 100%;
      flex-shrink: 0;
      letter-spacing: 0.24em;
      font-size: 11px;
      font-weight: 300;
      text-transform: uppercase;
    }

    .sad-gallery-counter {
      color: rgba(232, 237, 243, 0.56);
      font-variant-numeric: tabular-nums;
      justify-self: start;
    }

    .sad-gallery-tabs {
      display: inline-flex;
      align-items: center;
      gap: 18px;
      justify-self: center;
    }

    .sad-gallery-tab-sep {
      width: 1px;
      height: 11px;
      background: rgba(236, 241, 246, 0.18);
    }

    .sad-gallery-tab {
      appearance: none;
      background: none;
      border: 0;
      padding: 6px 2px;
      margin: 0;
      cursor: pointer;
      color: rgba(232, 237, 243, 0.44);
      font: inherit;
      letter-spacing: 0.26em;
      text-transform: uppercase;
      position: relative;
      transition: color 220ms ease;
    }

    .sad-gallery-tab:hover {
      color: rgba(245, 247, 250, 0.82);
    }

    .sad-gallery-tab.is-active {
      color: #fff6de;
    }

    .sad-gallery-tab.is-active::after {
      content: "";
      position: absolute;
      left: 0;
      right: 0;
      bottom: 0;
      height: 1px;
      background: rgba(255, 245, 214, 0.72);
    }

    .sad-gallery-close {
      appearance: none;
      background: none;
      border: 0;
      padding: 8px;
      margin: -8px;
      justify-self: end;
      cursor: pointer;
      color: rgba(236, 241, 246, 0.56);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: color 200ms ease, transform 240ms ease;
    }

    .sad-gallery-close:hover {
      color: #fff8e6;
      transform: scale(1.06);
    }

    .sad-gallery-stage {
      position: relative;
      flex: 1;
      min-height: 0;
      width: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
      margin: clamp(10px, 1.8vh, 22px) 0;
    }

    .sad-gallery-viewport {
      position: relative;
      width: min(88vw, 1520px);
      height: 100%;
      max-height: min(78vh, 855px);
      display: flex;
      align-items: center;
      justify-content: center;
    }

    .sad-gallery-still-wrap,
    .sad-gallery-film-wrap {
      position: absolute;
      inset: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      opacity: 0;
      visibility: hidden;
      pointer-events: none;
      transition: opacity 280ms ease, visibility 280ms linear;
    }

    .sad-gallery-still-wrap.is-active,
    .sad-gallery-film-wrap.is-active {
      opacity: 1;
      visibility: visible;
    }

    .sad-gallery-root.is-open .sad-gallery-still-wrap.is-active,
    .sad-gallery-root.is-open .sad-gallery-film-wrap.is-active {
      pointer-events: auto;
    }

    .sad-gallery-img {
      max-width: 100%;
      max-height: 100%;
      width: auto;
      height: auto;
      object-fit: contain;
      display: block;
      box-shadow: 0 28px 80px rgba(0, 0, 0, 0.42), 0 0 0 1px rgba(240, 244, 248, 0.12);
      opacity: 1;
      transform: scale(1);
      transition: opacity 260ms cubic-bezier(0.22, 1, 0.36, 1), transform 420ms cubic-bezier(0.22, 1, 0.36, 1);
    }

    .sad-gallery-img.is-fading {
      opacity: 0.14;
      transform: scale(0.994);
    }

    .sad-gallery-nav {
      position: absolute;
      top: 50%;
      transform: translateY(-50%);
      appearance: none;
      background: none;
      border: 0;
      width: 52px;
      height: 76px;
      cursor: pointer;
      color: rgba(238, 242, 246, 0.46);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      transition: color 200ms ease, transform 240ms ease, opacity 200ms ease;
      z-index: 3;
    }

    .sad-gallery-nav:hover {
      color: #fff6de;
    }

    .sad-gallery-nav.is-hidden {
      opacity: 0;
      pointer-events: none;
    }

    .sad-gallery-nav--prev {
      left: clamp(2px, 0.8vw, 18px);
    }

    .sad-gallery-nav--prev:hover {
      transform: translate(-3px, -50%);
    }

    .sad-gallery-nav--next {
      right: clamp(2px, 0.8vw, 18px);
    }

    .sad-gallery-nav--next:hover {
      transform: translate(3px, -50%);
    }

    .sad-gallery-video {
      max-width: 100%;
      max-height: 100%;
      width: min(100%, 1380px);
      aspect-ratio: 16 / 9;
      background: rgba(8, 10, 13, 0.92);
      box-shadow: 0 28px 80px rgba(0, 0, 0, 0.48), 0 0 0 1px rgba(240, 244, 248, 0.14);
      outline: none;
    }

    .sad-gallery-film-status {
      position: absolute;
      letter-spacing: 0.28em;
      font-size: 11px;
      font-weight: 300;
      text-transform: uppercase;
      color: rgba(238, 242, 246, 0.52);
      pointer-events: none;
      opacity: 0;
      transition: opacity 220ms ease;
    }

    .sad-gallery-film-status.is-visible {
      opacity: 1;
    }

    .sad-gallery-caption {
      justify-self: start;
      color: rgba(244, 246, 250, 0.66);
      letter-spacing: 0.26em;
    }

    .sad-gallery-ticks {
      display: inline-flex;
      align-items: center;
      gap: 10px;
      justify-self: center;
    }

    .sad-gallery-tick {
      appearance: none;
      background: none;
      border: 0;
      padding: 10px 0;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
    }

    .sad-gallery-tick-bar {
      display: block;
      width: 18px;
      height: 1px;
      background: rgba(236, 241, 246, 0.24);
      transition: width 260ms cubic-bezier(0.22, 1, 0.36, 1), background-color 220ms ease;
    }

    .sad-gallery-tick:hover .sad-gallery-tick-bar {
      background: rgba(245, 247, 250, 0.62);
    }

    .sad-gallery-tick.is-active .sad-gallery-tick-bar {
      width: 36px;
      background: #fff5d6;
    }

    .sad-gallery-hint {
      justify-self: end;
      color: rgba(232, 237, 243, 0.36);
      letter-spacing: 0.22em;
      font-size: 10px;
    }

    @media (max-width: 760px) {
      .sad-gallery-hint {
        display: none;
      }
      .sad-gallery-bottombar {
        grid-template-columns: 1fr auto;
      }
      .sad-gallery-nav {
        width: 38px;
      }
    }
  `;
  document.head.appendChild(style);
}

export function createGalleryOverlay(options = {}) {
  injectGalleryStyles();

  const mountTarget = options.container || options.mount || options.parent || document.body;
  const manifestUrl = resolvePublicUrl(options.manifestUrl || './gallery/manifest.json');

  const state = {
    open: false,
    mode: 'stills', // 'stills' | 'film'
    index: 0,
    stills: (Array.isArray(options.stills) && options.stills.length > 0
      ? options.stills
      : DEFAULT_STILLS
    ).map((s) => ({ ...s, src: resolvePublicUrl(s.src) })),
    filmSrc: resolvePublicUrl(options.videoUrl || options.filmSrc || DEFAULT_FILM_SRC),
    filmCaption: 'SILVER ATRIUM',
    filmReady: false,
    filmError: false,
    filmPlaying: false,
    lastToggleTs: 0,
    fadeTimer: null,
  };

  const root = document.createElement('div');
  root.className = 'sad-gallery-root';
  root.setAttribute('role', 'dialog');
  root.setAttribute('aria-modal', 'true');
  root.setAttribute('aria-hidden', 'true');

  root.innerHTML = `
    <header class="sad-gallery-topbar">
      <div class="sad-gallery-counter" data-role="counter">01 / 06</div>
      <nav class="sad-gallery-tabs" aria-label="Gallery mode">
        <button type="button" class="sad-gallery-tab is-active" data-mode="stills">STILLS</button>
        <span class="sad-gallery-tab-sep" aria-hidden="true"></span>
        <button type="button" class="sad-gallery-tab" data-mode="film">FILM</button>
      </nav>
      <button type="button" class="sad-gallery-close" data-role="close" aria-label="Close">
        <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" stroke-width="1.15">
          <line x1="3.5" y1="3.5" x2="14.5" y2="14.5"></line>
          <line x1="14.5" y1="3.5" x2="3.5" y2="14.5"></line>
        </svg>
      </button>
    </header>

    <div class="sad-gallery-stage" data-role="backdrop">
      <button type="button" class="sad-gallery-nav sad-gallery-nav--prev" data-role="prev" aria-label="Previous">
        <svg width="24" height="44" viewBox="0 0 24 44" fill="none" stroke="currentColor" stroke-width="1.1">
          <polyline points="17 6 5 22 17 38"></polyline>
        </svg>
      </button>

      <div class="sad-gallery-viewport">
        <div class="sad-gallery-still-wrap is-active" data-role="still-wrap">
          <img class="sad-gallery-img" data-role="img" alt="" decoding="async" />
        </div>

        <div class="sad-gallery-film-wrap" data-role="film-wrap">
          <video class="sad-gallery-video" data-role="video" src="${state.filmSrc}" controls playsinline preload="metadata"></video>
          <div class="sad-gallery-film-status" data-role="film-status">REEL STANDBY</div>
        </div>
      </div>

      <button type="button" class="sad-gallery-nav sad-gallery-nav--next" data-role="next" aria-label="Next">
        <svg width="24" height="44" viewBox="0 0 24 44" fill="none" stroke="currentColor" stroke-width="1.1">
          <polyline points="7 6 19 22 7 38"></polyline>
        </svg>
      </button>
    </div>

    <footer class="sad-gallery-bottombar">
      <div class="sad-gallery-caption" data-role="caption">I · SILVER ATRIUM</div>
      <div class="sad-gallery-ticks" data-role="ticks"></div>
      <div class="sad-gallery-hint" data-role="hint">← → · ESC</div>
    </footer>
  `;

  mountTarget.appendChild(root);

  const counterEl = root.querySelector('[data-role="counter"]');
  const captionEl = root.querySelector('[data-role="caption"]');
  const ticksEl = root.querySelector('[data-role="ticks"]');
  const stillWrapEl = root.querySelector('[data-role="still-wrap"]');
  const filmWrapEl = root.querySelector('[data-role="film-wrap"]');
  const imgEl = root.querySelector('[data-role="img"]');
  const videoEl = root.querySelector('[data-role="video"]');
  const filmStatusEl = root.querySelector('[data-role="film-status"]');
  const prevBtn = root.querySelector('[data-role="prev"]');
  const nextBtn = root.querySelector('[data-role="next"]');
  const closeBtn = root.querySelector('[data-role="close"]');
  const tabBtns = Array.from(root.querySelectorAll('.sad-gallery-tab'));

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function preloadNeighbors(idx) {
    const total = state.stills.length;
    if (!total) return;
    [(idx + 1) % total, (idx - 1 + total) % total].forEach((neighborIdx) => {
      const item = state.stills[neighborIdx];
      if (item && item.src) {
        const pre = new Image();
        pre.src = item.src;
      }
    });
  }

  function buildTicks() {
    ticksEl.innerHTML = '';
    state.stills.forEach((item, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'sad-gallery-tick' + (idx === state.index ? ' is-active' : '');
      btn.setAttribute('aria-label', item.caption || `Still ${idx + 1}`);
      const bar = document.createElement('span');
      bar.className = 'sad-gallery-tick-bar';
      btn.appendChild(bar);
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.mode !== 'stills') setMode('stills');
        goTo(idx);
      });
      ticksEl.appendChild(btn);
    });
  }

  function syncHud() {
    const total = state.stills.length;
    const current = state.stills[state.index] || DEFAULT_STILLS[0];

    tabBtns.forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.mode === state.mode);
    });

    const isFilm = state.mode === 'film';
    stillWrapEl.classList.toggle('is-active', !isFilm);
    filmWrapEl.classList.toggle('is-active', isFilm);
    prevBtn.classList.toggle('is-hidden', isFilm || total <= 1);
    nextBtn.classList.toggle('is-hidden', isFilm || total <= 1);
    ticksEl.style.visibility = isFilm ? 'hidden' : 'visible';

    if (isFilm) {
      counterEl.textContent = 'REEL';
      captionEl.textContent = state.filmCaption || 'SILVER ATRIUM';
    } else {
      counterEl.textContent = `${pad2(state.index + 1)} / ${pad2(total)}`;
      const roman = current.index ? `${current.index} · ` : '';
      captionEl.textContent = `${roman}${current.caption || ''}`.trim();
    }

    Array.from(ticksEl.children).forEach((child, idx) => {
      child.classList.toggle('is-active', idx === state.index);
    });
  }

  function renderStill(immediate = false) {
    const current = state.stills[state.index];
    if (!current) return;

    syncHud();
    clearTimeout(state.fadeTimer);

    if (immediate || !imgEl.getAttribute('src')) {
      imgEl.classList.remove('is-fading');
      imgEl.src = current.src;
      imgEl.alt = current.caption || '';
      preloadNeighbors(state.index);
      return;
    }

    imgEl.classList.add('is-fading');
    const nextImg = new Image();
    const swap = () => {
      imgEl.src = current.src;
      imgEl.alt = current.caption || '';
      requestAnimationFrame(() => {
        imgEl.classList.remove('is-fading');
      });
      preloadNeighbors(state.index);
    };
    nextImg.onload = swap;
    nextImg.onerror = swap;
    nextImg.src = current.src;
  }

  function notifyFilmPlayback(playing) {
    const nextPlaying = Boolean(playing && state.open && state.mode === 'film');
    if (state.filmPlaying === nextPlaying) return;
    state.filmPlaying = nextPlaying;
    if (typeof options.onFilmPlaybackChange === 'function') {
      options.onFilmPlaybackChange(nextPlaying);
    }
  }

  function ensureFilmActive() {
    if (videoEl.getAttribute('src') !== state.filmSrc) {
      state.filmError = false;
      filmStatusEl.classList.remove('is-visible');
      videoEl.style.opacity = '1';
      videoEl.setAttribute('src', state.filmSrc);
    } else if (state.filmError) {
      // Retry cleanly once if previous attempt errored before asset became available
      state.filmError = false;
      filmStatusEl.classList.remove('is-visible');
      videoEl.style.opacity = '1';
      try {
        videoEl.load();
      } catch {}
    }

    if (state.open && state.mode === 'film' && !state.filmError) {
      const playPromise = videoEl.play();
      if (playPromise && typeof playPromise.catch === 'function') {
        playPromise.catch(() => {
          notifyFilmPlayback(!videoEl.paused && !videoEl.ended);
        });
      }
    }
  }

  function pauseFilm() {
    try {
      if (!videoEl.paused) {
        videoEl.pause();
      }
    } catch {}
    notifyFilmPlayback(false);
  }

  function setMode(nextMode) {
    const normalized = nextMode === 'film' ? 'film' : 'stills';
    if (state.mode === normalized && state.open) {
      if (normalized === 'film') ensureFilmActive();
      return;
    }
    state.mode = normalized;
    syncHud();
    if (typeof options.onModeChange === 'function') {
      options.onModeChange(state.mode);
    }
    if (normalized === 'film') {
      ensureFilmActive();
    } else {
      pauseFilm();
      renderStill(true);
    }
  }

  function goTo(index) {
    const total = state.stills.length;
    if (!total) return;
    const normalized = ((index % total) + total) % total;
    if (normalized === state.index && imgEl.getAttribute('src')) {
      syncHud();
      return;
    }
    state.index = normalized;
    renderStill(false);
  }

  function next() {
    if (state.mode === 'film') return;
    goTo(state.index + 1);
  }

  function prev() {
    if (state.mode === 'film') return;
    goTo(state.index - 1);
  }

  function open(target) {
    const now = performance.now();
    if (typeof target === 'number') {
      state.mode = 'stills';
      state.index = ((target % state.stills.length) + state.stills.length) % state.stills.length;
    } else if (target === 'film' || target === 'stills') {
      state.mode = target;
    }

    if (typeof document !== 'undefined' && document.pointerLockElement && document.exitPointerLock) {
      try {
        document.exitPointerLock();
      } catch {}
    }

    const wasOpen = state.open;
    state.open = true;
    state.lastToggleTs = now;
    root.classList.add('is-open');
    root.setAttribute('aria-hidden', 'false');

    if (state.mode === 'film') {
      syncHud();
      ensureFilmActive();
    } else {
      pauseFilm();
      renderStill(!wasOpen);
    }

    if (!wasOpen && typeof options.onOpen === 'function') {
      options.onOpen();
    }
    if (!wasOpen && typeof options.onChange === 'function') {
      options.onChange(true);
    }
  }

  function close() {
    if (!state.open) return;
    state.open = false;
    state.lastToggleTs = performance.now();
    pauseFilm();
    if (typeof document !== 'undefined' && document.activeElement && root.contains(document.activeElement)) {
      document.activeElement.blur?.();
    }
    root.classList.remove('is-open');
    root.setAttribute('aria-hidden', 'true');

    if (typeof options.onClose === 'function') {
      options.onClose();
    }
    if (typeof options.onChange === 'function') {
      options.onChange(false);
    }
  }

  function toggle() {
    const now = performance.now();
    if (now - state.lastToggleTs < 45) return state.open;
    if (state.open) {
      close();
    } else {
      open();
    }
    return state.open;
  }

  function isOpen() {
    return state.open;
  }

  async function loadManifest() {
    try {
      const resp = await fetch(manifestUrl, { cache: 'no-cache' });
      if (!resp.ok) return;
      const data = await resp.json();
      if (Array.isArray(data.stills) && data.stills.length > 0) {
        state.stills = data.stills.map((s) => ({ ...s, src: resolvePublicUrl(s.src) }));
        if (state.index >= state.stills.length) state.index = 0;
        buildTicks();
      }
      if (data.film && data.film.src) {
        const nextFilmSrc = resolvePublicUrl(data.film.src);
        if (nextFilmSrc !== state.filmSrc) {
          state.filmSrc = nextFilmSrc;
          videoEl.setAttribute('src', state.filmSrc);
        }
      }
      if (data.film && data.film.caption) {
        state.filmCaption = data.film.caption;
      }
      if (state.open && state.mode === 'stills') {
        renderStill(true);
      } else {
        syncHud();
      }
    } catch {
      // Built-in fallback stills list remains active.
    }
  }

  function onKeyDown(e) {
    if (!state.open) {
      if (options.enableHotkey && e.code === 'KeyG' && !e.repeat && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        open();
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      close();
      return;
    }

    if (e.key === 'ArrowRight' || e.code === 'KeyD') {
      if (state.mode === 'stills') {
        e.preventDefault();
        e.stopPropagation();
        next();
      }
      return;
    }

    if (e.key === 'ArrowLeft' || e.code === 'KeyA') {
      if (state.mode === 'stills') {
        e.preventDefault();
        e.stopPropagation();
        prev();
      }
      return;
    }

    if (e.key >= '1' && e.key <= '6' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const idx = Number(e.key) - 1;
      if (idx < state.stills.length) {
        e.preventDefault();
        e.stopPropagation();
        if (state.mode !== 'stills') setMode('stills');
        goTo(idx);
      }
    }
  }

  prevBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    prev();
  });

  nextBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    next();
  });

  closeBtn.addEventListener('click', (e) => {
    e.stopPropagation();
    close();
  });

  tabBtns.forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      setMode(btn.dataset.mode);
    });
  });

  root.addEventListener('click', (e) => {
    if (
      e.target === root ||
      e.target.dataset.role === 'backdrop' ||
      e.target.dataset.role === 'still-wrap' ||
      e.target.dataset.role === 'film-wrap'
    ) {
      close();
    }
  });

  videoEl.addEventListener('loadedmetadata', () => {
    state.filmReady = true;
    state.filmError = false;
    videoEl.style.opacity = '1';
    filmStatusEl.classList.remove('is-visible');
  });

  videoEl.addEventListener('canplay', () => {
    state.filmReady = true;
    state.filmError = false;
    videoEl.style.opacity = '1';
    filmStatusEl.classList.remove('is-visible');
  });

  videoEl.addEventListener('play', () => {
    notifyFilmPlayback(true);
  });

  videoEl.addEventListener('playing', () => {
    notifyFilmPlayback(true);
  });

  videoEl.addEventListener('pause', () => {
    notifyFilmPlayback(false);
  });

  videoEl.addEventListener('ended', () => {
    notifyFilmPlayback(false);
  });

  videoEl.addEventListener('error', () => {
    state.filmReady = false;
    state.filmError = true;
    videoEl.style.opacity = '0.28';
    filmStatusEl.classList.add('is-visible');
    notifyFilmPlayback(false);
  });

  window.addEventListener('keydown', onKeyDown, true);

  buildTicks();
  syncHud();
  loadManifest();

  return {
    open,
    close,
    toggle,
    isOpen,
    getMode: () => state.mode,
    isFilmPlaying: () => state.filmPlaying,
    setMode,
    goTo,
    next,
    prev,
    element: root,
    destroy() {
      pauseFilm();
      window.removeEventListener('keydown', onKeyDown, true);
      root.remove();
    },
  };
}

export default createGalleryOverlay;
