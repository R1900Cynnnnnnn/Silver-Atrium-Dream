import { createDreamSceneSetup } from './post/DreamSceneSetup.js';
import { createSoulController } from './controls/SoulController.js';
import { createDreamAudio } from './audio/DreamAudio.js';
import { createAtriumArchitecture } from './world/AtriumArchitecture.js';
import { createEscalatorsAndTrain } from './world/EscalatorsAndTrain.js';
import { createFoldedCafeAndCouple } from './world/FoldedCafeAndCouple.js';
import { getAssetLoadStatus } from './world/AssetLoader.js';
import { createGalleryOverlay } from './ui/GalleryOverlay.js';

const QUALITY_CYCLE = ['auto', 'high', 'medium', 'low'];
const QUALITY_BADGES = { auto: 'A', high: 'H', medium: 'M', low: 'L' };
const QUALITY_LABELS = { auto: 'Auto', high: 'High', medium: 'Medium', low: 'Low' };

async function bootstrapDream() {
  const container = document.getElementById('dream-canvas-root');
  const veilEl = document.getElementById('dream-veil');
  const veilBarEl = document.getElementById('dream-veil-bar');
  const reticleEl = document.getElementById('dream-reticle');
  const keyWhisperEl = document.getElementById('dream-key-whisper');
  const btnGallery = document.getElementById('btn-gallery');
  const btnAudio = document.getElementById('btn-audio');
  const btnQuality = document.getElementById('btn-quality');

  let isSceneReady = false;
  let displayProgress = 0.06;

  function setVeilProgress(p) {
    if (!veilBarEl) return;
    const clamped = Math.max(0.05, Math.min(1, p));
    veilBarEl.style.transform = `scaleX(${clamped.toFixed(4)})`;
  }
  setVeilProgress(displayProgress);

  function syncQualityButton(tierState) {
    if (!btnQuality || !tierState) return;
    const selected = tierState.selected || 'auto';
    const active = tierState.active || selected;
    const badge = QUALITY_BADGES[selected] || 'A';
    const badgeEl = btnQuality.querySelector('.quality-badge');
    if (badgeEl) {
      badgeEl.textContent = badge;
    } else {
      btnQuality.textContent = badge;
    }
    const activeLabel = QUALITY_LABELS[active] || active;
    const selectedLabel = QUALITY_LABELS[selected] || selected;
    const label =
      selected === 'auto'
        ? `Quality: Auto (${activeLabel})`
        : `Quality: ${selectedLabel}`;
    btnQuality.setAttribute('aria-label', label);
    btnQuality.setAttribute('title', label);
    btnQuality.dataset.tier = selected;
  }

  // 1. Core HDR Three.js Scene, 60° Pale-Yellow Sun, Adaptive Quality & Post-Processing
  const sceneSetup = createDreamSceneSetup(container, {
    onQualityChange: syncQualityButton
  });
  const { renderer, scene, camera, composer, shared } = sceneSetup;
  syncQualityButton(sceneSetup.getQualityTier());

  let gallery = null;

  // 2. Spatial Procedural WebAudio Dreamscape
  const audio = createDreamAudio({
    onMuteChange: (muted) => {
      if (btnAudio) btnAudio.classList.toggle('is-muted', muted);
    }
  });

  // 3. Dual-Mode Exploration (Leisurely Stroll + Third-Person Wandering Soul)
  const controls = createSoulController({
    camera,
    scene,
    domElement: container,
    shared,
    isReady: () => isSceneReady,
    isOverlayOpen: () => Boolean(gallery?.isOpen?.()),
    onFirstMove: () => {
      if (isSceneReady && keyWhisperEl) {
        keyWhisperEl.classList.add('is-faded');
      }
    },
    onModeChange: (newMode) => {
      if (reticleEl) {
        reticleEl.classList.toggle('is-hidden', newMode === 'soul' || Boolean(gallery?.isOpen?.()));
      }
    },
    onVirtualLookChange: (virtualActive) => {
      if (reticleEl) {
        reticleEl.classList.toggle('is-virtual-look', Boolean(virtualActive));
      }
    }
  });

  // 4. Mount All Three World Modules & Await Async Asset/Lightmap Readiness
  const activeWorldModules = [];
  const worldFactories = [
    ['createAtriumArchitecture', createAtriumArchitecture],
    ['createEscalatorsAndTrain', createEscalatorsAndTrain],
    ['createFoldedCafeAndCouple', createFoldedCafeAndCouple]
  ];

  for (const [name, factory] of worldFactories) {
    const instance = factory(scene, shared) || {};
    if (instance.group && instance.group.parent !== scene) {
      scene.add(instance.group);
    }
    activeWorldModules.push({ name, ...instance });
  }

  function syncGalleryAudioDucking() {
    const shouldDuck = Boolean(
      gallery &&
      gallery.isOpen() &&
      (gallery.isFilmPlaying?.() || gallery.getMode?.() === 'film')
    );
    audio.setDucked(shouldDuck);
  }

  // 5. Mount Whisper-Minimal Gallery & Film Overlay
  gallery = createGalleryOverlay({
    onOpen: () => {
      controls.clearInputKeys?.();
      controls.releasePointerLock();
      if (reticleEl) reticleEl.classList.add('is-hidden');
      syncGalleryAudioDucking();
    },
    onClose: () => {
      audio.setDucked(false);
      lastRafTime = performance.now();
      if (reticleEl) reticleEl.classList.toggle('is-hidden', controls.getMode() === 'soul');
      if (isSceneReady) {
        sceneSetup.render(1 / 60);
      }
    },
    onModeChange: () => {
      syncGalleryAudioDucking();
    },
    onFilmPlaybackChange: () => {
      syncGalleryAudioDucking();
    }
  });

  // UI & Global Shortcut Bindings (`G` for Gallery, `M` for Audio Mute, Quality cycle button)
  function handleToggleGallery() {
    if (!gallery || typeof gallery.toggle !== 'function') return;
    const wasOpen = Boolean(gallery.isOpen?.());
    if (!wasOpen) {
      controls.releasePointerLock();
    }
    gallery.toggle();
    const nowOpen = Boolean(gallery.isOpen?.());
    if (reticleEl) {
      reticleEl.classList.toggle('is-hidden', nowOpen || controls.getMode() === 'soul');
    }
  }

  if (btnGallery) {
    btnGallery.addEventListener('click', (e) => {
      e.stopPropagation();
      btnGallery.blur?.();
      handleToggleGallery();
    });
  }

  if (btnAudio) {
    btnAudio.addEventListener('click', (e) => {
      e.stopPropagation();
      btnAudio.blur?.();
      audio.toggleMute();
    });
  }

  if (btnQuality) {
    btnQuality.addEventListener('click', (e) => {
      e.stopPropagation();
      btnQuality.blur?.();
      const current = sceneSetup.getQualityTier().selected || 'auto';
      const idx = QUALITY_CYCLE.indexOf(current);
      const nextTier = QUALITY_CYCLE[(idx + 1) % QUALITY_CYCLE.length];
      const updated = sceneSetup.setQualityTier(nextTier);
      syncQualityButton(updated);
    });
  }

  window.addEventListener('keydown', (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (e.code === 'KeyG') {
      e.preventDefault();
      handleToggleGallery();
    } else if (e.code === 'KeyM') {
      e.preventDefault();
      audio.toggleMute();
    }
  });

  // Animate minimal 1px architectural hairline progress while GLBs & KTX2 lightmaps stream in
  let loadingComplete = false;
  const loadStartTs = performance.now();
  function tickLoadingVeil() {
    if (loadingComplete) return;
    const status = getAssetLoadStatus();
    const assetRatio = status.total > 0 ? status.loaded / Math.max(status.total, 6) : 0;
    const elapsedLoadSec = (performance.now() - loadStartTs) / 1000;
    const timeFloor = 0.08 + 0.36 * (1 - Math.exp(-elapsedLoadSec * 1.35));
    const targetP = Math.min(0.92, Math.max(timeFloor, 0.12 + assetRatio * 0.80));
    displayProgress += (targetP - displayProgress) * 0.18;
    setVeilProgress(displayProgress);
    requestAnimationFrame(tickLoadingVeil);
  }
  requestAnimationFrame(tickLoadingVeil);

  // Await all world module readyPromises (GLB + KTX2 lightmap loading) before ready=true
  await Promise.allSettled(
    activeWorldModules.map((m) => (m && m.readyPromise ? Promise.resolve(m.readyPromise) : Promise.resolve()))
  );
  loadingComplete = true;
  setVeilProgress(0.97);

  for (const mod of activeWorldModules) {
    if (mod.group && mod.group.parent !== scene) {
      scene.add(mod.group);
    }
    if (Array.isArray(mod.colliders) && mod.colliders.length > 0) {
      controls.addColliders(mod.colliders);
    }
    if (Array.isArray(mod.landmarks) && mod.landmarks.length > 0) {
      controls.mergeLandmarks(mod.landmarks);
    }
  }

  // 6. Simulation Loop & Deterministic `stepFrame(dt)` Hook for Cinema Capture & QA
  let elapsed = 0;
  let autoLoop = true;
  let lastRafTime = performance.now();

  function advanceSimulation(dt) {
    const safeDt = Math.min(Math.max(dt, 0.0001), 0.1);
    elapsed += safeDt;

    for (let i = 0; i < activeWorldModules.length; i++) {
      const mod = activeWorldModules[i];
      if (typeof mod.update === 'function') {
        mod.update(elapsed, safeDt);
      }
    }

    controls.update(safeDt, elapsed);
    audio.update(safeDt, camera.position);
    sceneSetup.render(safeDt);
  }

  function stepFrame(dt = 1 / 30) {
    // Pause background rAF automatically so headless cinema capture is 100% deterministic
    autoLoop = false;
    if (veilEl && !veilEl.classList.contains('is-dissolved')) {
      veilEl.classList.add('is-dissolved');
    }
    advanceSimulation(dt);
    return elapsed;
  }

  function setAutoLoop(enabled) {
    autoLoop = Boolean(enabled);
    if (autoLoop) {
      lastRafTime = performance.now();
    }
  }

  function hideUIForCinema(hidden = true) {
    const displayVal = hidden ? 'none' : '';
    if (reticleEl) reticleEl.style.display = displayVal;
    if (keyWhisperEl) keyWhisperEl.style.display = displayVal;
    const cornerEl = document.getElementById('dream-corner-glyphs');
    if (cornerEl) cornerEl.style.display = displayVal;
    if (veilEl && hidden) veilEl.style.display = 'none';
  }

  // Warm first frame before exposing ready=true & dissolving entry veil
  advanceSimulation(1 / 60);
  isSceneReady = true;
  setVeilProgress(1.0);

  // Expose deterministic inspection, quality, and asset status API on window.__DREAM_APP__
  window.__DREAM_APP__ = {
    ready: true,
    camera,
    controls,
    scene,
    renderer,
    composer,
    render: (dt = 1 / 30) => sceneSetup.render(dt),
    shared,
    audio,
    get gallery() {
      return gallery;
    },
    worldModules: activeWorldModules,
    get landmarks() {
      return controls.getLandmarks();
    },
    goToLandmark: (id, opts) => controls.goToLandmark(id, opts),
    setCameraPose: (pos, lookAt, fov) => controls.setCameraPose(pos, lookAt, fov),
    setMode: (mode, opts) => controls.setMode(mode, opts),
    setQualityTier: (tier) => sceneSetup.setQualityTier(tier),
    getQualityTier: () => sceneSetup.getQualityTier(),
    getPerformanceStats: () => sceneSetup.getPerformanceStats(),
    getAssetLoadStatus: () => getAssetLoadStatus(),
    hideUIForCinema,
    setAutoLoop,
    stepFrame,
    getElapsed: () => elapsed
  };

  requestAnimationFrame(() => {
    if (veilEl) veilEl.classList.add('is-dissolved');
  });

  function rafTick(now) {
    requestAnimationFrame(rafTick);
    if (!autoLoop) return;
    if (gallery && gallery.isOpen()) {
      // Pause heavy WebGL composer rendering while Gallery / 1080p FILM overlay is open
      lastRafTime = now;
      return;
    }
    const frameMs = now - lastRafTime;
    lastRafTime = now;
    if (frameMs > 0) {
      sceneSetup.recordFrameTime(frameMs);
      const dt = Math.min(frameMs / 1000, 0.05);
      advanceSimulation(dt);
    }
  }

  lastRafTime = performance.now();
  requestAnimationFrame(rafTick);
}

bootstrapDream().catch((err) => {
  console.error('[SilverAtrium] Bootstrap error:', err);
});
