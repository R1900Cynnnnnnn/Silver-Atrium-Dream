#!/usr/bin/env node
/**
 * Silver Atrium Dream — Deterministic 1080p 30fps 3D Cinema Director & Muxer
 * Pure Node.js + Chrome DevTools Protocol (WebGL2 D3D11) + FFmpeg H.264/AAC.
 *
 * Usage:
 *   node scripts/render-video.mjs                    # Full 1920x1080 30fps MP4 render + audio mux
 *   node scripts/render-video.mjs --inspect          # Inspect live __DREAM_APP__, landmarks & meshes
 *   node scripts/render-video.mjs --preview=<dir>    # Render key diagnostic stills across all 5 shots
 *   node scripts/render-video.mjs --shots=<jsonPath> # Override shot splines from external JSON if desired
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { synthesizeDreamScore } from './synth-audio.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

const DEFAULT_WIDTH = 1920;
const DEFAULT_HEIGHT = 1080;
const FPS = 30;
const DURATION_SEC = 43.5; // 1,305 frames @ 30fps

/**
 * Default 5-Shot Poetic Cinema Choreography ("Wandering Soul" Journey)
 * Each shot defines overlapping time bounds [tStart, tEnd] so adjacent shots
 * overlap by 1.2s for genuine moving-to-moving optical cross-dissolves
 * (except Shot 4 -> Shot 5 which can either dissolve gently or glide seamlessly).
 *
 * Points are Catmull-Rom control points: [x, y, z].
 */
export const DEFAULT_SHOTS = [
  {
    id: 'shot1_atrium_sunbeams',
    label: 'Shot 1 (0-9s): High soul-glide descending through 60° pale-yellow sunbeams toward central elevator & 1F garden',
    tStart: 0.0,
    tEnd: 9.6,
    fovStart: 54,
    fovEnd: 46,
    camPoints: [
      [-7.6, 20.8, 20.2],
      [-4.2, 14.8, 17.2],
      [1.4, 8.2, 13.6],
      [6.2, 2.65, 10.4]
    ],
    lookPoints: [
      [0.8, 10.2, -2.2],
      [0.4, 7.2, -1.2],
      [0.1, 4.6, -0.4],
      [0.0, 3.3, 0.0]
    ]
  },
  {
    id: 'shot2_sun_split_escalators',
    label: 'Shot 2 (9-18s): Lateral tracking across busy escalators bisected into sunlit and cool-silver shaded halves',
    tStart: 8.4,
    tEnd: 18.6,
    fovStart: 50,
    fovEnd: 47,
    camPoints: [
      [-4.2, 7.8, 10.6],
      [-5.4, 7.4, 5.2],
      [-6.2, 7.1, -0.4],
      [-5.8, 6.9, -5.8]
    ],
    lookPoints: [
      [-15.8, 5.2, 3.2],
      [-15.8, 4.9, 0.2],
      [-15.8, 4.7, -1.8],
      [-15.8, 4.5, -4.2]
    ]
  },
  {
    id: 'shot3_polished_vintage_train',
    label: 'Shot 3 (18-27s): Slow museum dolly along mirror-polished vintage train exhibit & engraved engineer/designer names',
    tStart: 17.4,
    tEnd: 27.6,
    fovStart: 46,
    fovEnd: 40,
    camPoints: [
      [18.12, 1.92, -1.0],
      [18.28, 1.84, -5.2],
      [18.38, 1.81, -8.8],
      [18.40, 1.82, -10.35]
    ],
    lookPoints: [
      [22.25, 1.96, -7.8],
      [22.05, 1.92, -9.4],
      [21.55, 1.88, -10.25],
      [21.32, 1.87, -10.40]
    ]
  },
  {
    id: 'shot4_folded_corner_cafe',
    label: 'Shot 4 (27-35s): Smooth arc into 1F folded-corner origami silver coffee bar, 3 baristas & conversing lounge patrons',
    tStart: 26.4,
    tEnd: 35.6,
    fovStart: 54,
    fovEnd: 44,
    camPoints: [
      [-11.9, 2.18, 14.2],
      [-14.8, 1.92, 15.6],
      [-17.0, 1.74, 17.0],
      [-18.6, 1.64, 18.1]
    ],
    lookPoints: [
      [-19.4, 1.42, 18.2],
      [-21.0, 1.48, 20.1],
      [-21.5, 1.46, 20.9],
      [-21.2, 1.40, 20.9]
    ]
  },
  {
    id: 'shot5_couple_layered_drinks',
    label: 'Shot 5 (35-43.5s): Intimate glide to the dreamer, her boyfriend & Mango Coconut Dew + Strawberry Sparkling Drink',
    tStart: 34.4,
    tEnd: 43.5,
    fovStart: 42,
    fovEnd: 32,
    camPoints: [
      [-20.02, 1.56, 19.16],
      [-20.24, 1.48, 19.44],
      [-20.44, 1.40, 19.70],
      [-20.60, 1.33, 19.90]
    ],
    lookPoints: [
      [-21.11, 1.28, 20.56],
      [-21.11, 1.26, 20.56],
      [-21.11, 1.23, 20.56],
      [-21.11, 1.21, 20.56]
    ]
  }
];

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function findBrowserExecutable() {
  const candidates = [
    'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
    'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
    'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe'
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  throw new Error('Neither Chrome nor Edge executable found on Windows.');
}

function quinticSmooth(x) {
  const u = Math.max(0, Math.min(1, x));
  return u * u * u * (u * (u * 6 - 15) + 10);
}

function cosineEase(x) {
  const u = Math.max(0, Math.min(1, x));
  return 0.5 - 0.5 * Math.cos(Math.PI * u);
}

/**
 * Evaluate Catmull-Rom 3D spline over array of [x, y, z] points for u in [0, 1]
 */
function evalCatmullRom(points, uRaw) {
  const n = points.length;
  if (n === 0) return [0, 0, 0];
  if (n === 1) return [...points[0]];

  const u = Math.max(0, Math.min(1, uRaw));
  const scaled = u * (n - 1);
  const seg = Math.min(n - 2, Math.floor(scaled));
  const t = scaled - seg;

  const p0 = points[Math.max(0, seg - 1)];
  const p1 = points[seg];
  const p2 = points[Math.min(n - 1, seg + 1)];
  const p3 = points[Math.min(n - 1, seg + 2)];

  const t2 = t * t;
  const t3 = t2 * t;

  const out = [0, 0, 0];
  for (let k = 0; k < 3; k++) {
    out[k] =
      0.5 *
      (2 * p1[k] +
        (-p0[k] + p2[k]) * t +
        (2 * p0[k] - 5 * p1[k] + 4 * p2[k] - p3[k]) * t2 +
        (-p0[k] + 3 * p1[k] - 3 * p2[k] + p3[k]) * t3);
  }
  return out;
}

function evaluateShotPose(shot, tGlobal) {
  const rawU = (tGlobal - shot.tStart) / Math.max(1e-5, shot.tEnd - shot.tStart);
  // Subtle eased progress so movements breathe organically without sudden starts/stops
  const u = 0.25 * rawU + 0.75 * cosineEase(rawU);
  const pos = evalCatmullRom(shot.camPoints, u);
  const look = evalCatmullRom(shot.lookPoints, u);
  const fov = shot.fovStart + (shot.fovEnd - shot.fovStart) * cosineEase(rawU);
  return { pos, look, fov };
}

/**
 * Determine active shot (or overlapping dissolve pair) at timeline time t
 */
function resolveTimelineShots(shots, t) {
  const active = shots.filter((s) => t >= s.tStart - 1e-6 && t <= s.tEnd + 1e-6);
  if (active.length === 0) {
    const fallback = t < shots[0].tStart ? shots[0] : shots[shots.length - 1];
    return { mode: 'single', shot: fallback, pose: evaluateShotPose(fallback, t) };
  }
  if (active.length === 1) {
    return { mode: 'single', shot: active[0], pose: evaluateShotPose(active[0], t) };
  }
  // Two overlapping shots -> smooth moving optical cross-dissolve!
  const shotA = active[0];
  const shotB = active[1];
  const overlapStart = shotB.tStart;
  const overlapEnd = shotA.tEnd;
  const rawAlpha = (t - overlapStart) / Math.max(1e-5, overlapEnd - overlapStart);
  const alpha = quinticSmooth(rawAlpha);
  return {
    mode: 'dissolve',
    shotA,
    shotB,
    poseA: evaluateShotPose(shotA, t),
    poseB: evaluateShotPose(shotB, t),
    alpha
  };
}

/**
 * Start local Vite server on an ephemeral port if --url not given
 */
async function startViteServer(port = 5189) {
  const viteBin = path.join(PROJECT_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!fs.existsSync(viteBin)) {
    throw new Error(`Vite binary not found at ${viteBin}`);
  }

  // Prefer preview if dist exists and --use-preview is passed; otherwise vite dev serves live ESM cleanly
  const proc = spawn(
    process.execPath,
    [viteBin, '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: PROJECT_ROOT,
      stdio: ['ignore', 'pipe', 'pipe']
    }
  );

  const url = `http://127.0.0.1:${port}/`;
  for (let i = 0; i < 60; i++) {
    await sleep(250);
    try {
      const res = await fetch(url);
      if (res.ok) {
        return { proc, url };
      }
    } catch {}
  }
  proc.kill();
  throw new Error(`Timed out waiting for Vite server at ${url}`);
}

/**
 * Launch Chrome/Edge with hardware D3D11 WebGL2 and connect via CDP WebSocket
 */
async function launchCDPBrowser({ width = DEFAULT_WIDTH, height = DEFAULT_HEIGHT, debugPort = 9244, scratchDir }) {
  const browserExe = findBrowserExecutable();
  const userDataDir = path.join(scratchDir, `chrome-cinema-profile-${debugPort}`);
  fs.mkdirSync(userDataDir, { recursive: true });

  const proc = spawn(
    browserExe,
    [
      '--headless=new',
      `--remote-debugging-port=${debugPort}`,
      `--user-data-dir=${userDataDir}`,
      `--window-size=${width},${height}`,
      '--force-device-scale-factor=1',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--use-angle=d3d11',
      '--autoplay-policy=no-user-gesture-required',
      '--hide-scrollbars',
      '--mute-audio',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows',
      'about:blank'
    ],
    { stdio: 'ignore' }
  );

  let targets = null;
  for (let i = 0; i < 50; i++) {
    await sleep(200);
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      targets = await res.json();
      if (Array.isArray(targets) && targets.some((t) => t.type === 'page')) break;
    } catch {}
  }

  const pageTarget = targets?.find((t) => t.type === 'page');
  if (!pageTarget) {
    proc.kill();
    throw new Error('Failed to connect to headless browser CDP target.');
  }

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = rej;
  });

  let nextId = 1;
  const pending = new Map();
  const consoleErrors = [];

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method === 'Runtime.exceptionThrown') {
      consoleErrors.push(JSON.stringify(msg.params?.exceptionDetails?.text || msg.params));
    }
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) rej(new Error(JSON.stringify(msg.error)));
      else res(msg.result);
    }
  };

  const send = (method, params = {}) =>
    new Promise((res, rej) => {
      const id = nextId++;
      pending.set(id, { res, rej });
      ws.send(JSON.stringify({ id, method, params }));
    });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false
  });

  return {
    proc,
    ws,
    send,
    consoleErrors,
    async close() {
      try {
        ws.close();
      } catch {}
      try {
        proc.kill();
      } catch {}
    }
  };
}

/**
 * Inject cinema director harness into the loaded page:
 * - Freezes background rAF so only deterministic stepWorld() advances animations
 * - Hides any UI/HUD hints, reticles, cursors, or floating soul avatar mesh
 * - Installs optical cross-dissolve <img> & fade curtain overlays
 */
async function installCinemaHarness(send, url) {
  await send('Page.navigate', { url });

  // Wait for window.__DREAM_APP__ to be populated and ready
  let ready = false;
  for (let i = 0; i < 80; i++) {
    await sleep(250);
    const check = await send('Runtime.evaluate', {
      expression: `Boolean(window.__DREAM_APP__ && window.__DREAM_APP__.scene && window.__DREAM_APP__.camera && window.__DREAM_APP__.renderer)`,
      returnByValue: true
    });
    if (check?.result?.value === true) {
      ready = true;
      break;
    }
  }
  if (!ready) {
    throw new Error('Timed out waiting for window.__DREAM_APP__ to initialize.');
  }

  // Give async module imports / textures / PMREM 1.2s to finish settling
  await sleep(1200);

  const initRes = await send('Runtime.evaluate', {
    expression: `(() => {
      const app = window.__DREAM_APP__;

      // Stop free-running autoLoop cleanly via app API without breaking native rAF
      if (typeof app.setAutoLoop === 'function') {
        app.setAutoLoop(false);
      }

      // Hide any UI overlays, buttons, reticles, hints, or scrollbars for pure cinema frame
      if (typeof app.hideUIForCinema === 'function') {
        app.hideUIForCinema(true);
      }
      document.documentElement.style.overflow = 'hidden';
      document.body.style.overflow = 'hidden';
      document.body.style.cursor = 'none';

      const canvasEl = app.renderer.domElement;
      for (const el of Array.from(document.body.querySelectorAll('*'))) {
        if (el === canvasEl || el.contains(canvasEl)) continue;
        if (el.id && el.id.startsWith('__cinema_')) continue;
        const tag = el.tagName.toLowerCase();
        if (tag !== 'script' && tag !== 'style') {
          el.style.opacity = '0';
          el.style.visibility = 'hidden';
          el.style.pointerEvents = 'none';
        }
      }

      // Ensure SoulController stays in ground/first-person hidden-avatar state if applicable
      if (app.controls) {
        if (typeof app.controls.setSoulMode === 'function') app.controls.setSoulMode(false);
        if (typeof app.controls.setMode === 'function') app.controls.setMode('stroll');
        if (app.controls.soulGroup) app.controls.soulGroup.visible = false;
        if (app.controls.soulMesh) app.controls.soulMesh.visible = false;
        if (app.controls.avatar) app.controls.avatar.visible = false;
      }

      // Offscreen 1920x1080 2D compositor canvas for synchronous WebGL buffer readback,
      // moving-to-moving optical cross-dissolves, and cinema fade-in/fade-out (bypasses 1s headless Page.captureScreenshot throttle!)
      const compCanvas = document.createElement('canvas');
      compCanvas.width = canvasEl.width || window.innerWidth || 1920;
      compCanvas.height = canvasEl.height || window.innerHeight || 1080;
      const compCtx = compCanvas.getContext('2d', { alpha: false });

      // Helper to render current camera pose cleanly through EffectComposer or renderer
      function renderPoseNow(pose, dt = 1 / 30) {
        if (typeof app.setCameraPose === 'function') {
          app.setCameraPose(pose.pos, pose.look, pose.fov);
        }
        const cam = app.camera;
        cam.fov = pose.fov;
        cam.position.set(pose.pos[0], pose.pos[1], pose.pos[2]);
        cam.up.set(0, 1, 0);
        cam.lookAt(pose.look[0], pose.look[1], pose.look[2]);
        cam.updateProjectionMatrix();
        cam.updateMatrixWorld(true);

        if (typeof app.render === 'function') {
          app.render(dt);
        } else if (app.composer && typeof app.composer.render === 'function') {
          app.composer.render(dt);
        } else {
          app.renderer.render(app.scene, app.camera);
        }
      }

      // Deterministic simulation step (advances world modules without redundant render)
      let cinemaElapsed = typeof app.getElapsed === 'function' ? app.getElapsed() : 0;
      window.__CINEMA_DIRECTOR__ = {
        stepWorld(dt, count = 1) {
          const mods = app.worldModules || [];
          for (let c = 0; c < count; c++) {
            cinemaElapsed += dt;
            for (let i = 0; i < mods.length; i++) {
              if (typeof mods[i].update === 'function') {
                mods[i].update(cinemaElapsed, dt);
              }
            }
          }
          if (app.controls) {
            if (app.controls.soulGroup) app.controls.soulGroup.visible = false;
            if (app.controls.soulMesh) app.controls.soulMesh.visible = false;
            if (app.controls.avatar) app.controls.avatar.visible = false;
          }
        },

        captureCompositedFrame({ stepDt = 0, mode = 'single', pose = null, poseA = null, poseB = null, alpha = 0, fadeOpacity = 0, mime = 'image/jpeg', quality = 0.96, alsoPng = false }) {
          if (stepDt > 0) {
            this.stepWorld(stepDt, 1);
          }

          const W = compCanvas.width;
          const H = compCanvas.height;

          if (mode === 'single') {
            renderPoseNow(pose, 1 / 30);
            compCtx.globalAlpha = 1.0;
            compCtx.drawImage(canvasEl, 0, 0, W, H);
          } else {
            // Moving optical cross-dissolve: draw outgoing Shot A, then blend incoming Shot B on top
            renderPoseNow(poseA, 1 / 30);
            compCtx.globalAlpha = 1.0;
            compCtx.drawImage(canvasEl, 0, 0, W, H);

            renderPoseNow(poseB, 1 / 30);
            compCtx.globalAlpha = Math.max(0, Math.min(1, alpha));
            compCtx.drawImage(canvasEl, 0, 0, W, H);
          }

          if (fadeOpacity > 0.001) {
            compCtx.globalAlpha = Math.max(0, Math.min(1, fadeOpacity));
            compCtx.fillStyle = '#0b0e13';
            compCtx.fillRect(0, 0, W, H);
          }
          compCtx.globalAlpha = 1.0;

          const dataUrl = compCanvas.toDataURL(mime, quality);
          const commaIdx = dataUrl.indexOf(',');
          const b64 = dataUrl.slice(commaIdx + 1);

          let pngB64 = null;
          if (alsoPng) {
            const pUrl = compCanvas.toDataURL('image/png');
            pngB64 = pUrl.slice(pUrl.indexOf(',') + 1);
          }
          return { b64, pngB64 };
        },

        inspectScene() {
          const landmarks = app.landmarks || app.getLandmarks?.() || [];
          const appKeys = Object.keys(app);
          const children = app.scene.children.map((c) => {
            return {
              name: c.name || c.type,
              type: c.type,
              pos: [
                Number(c.position.x.toFixed(2)),
                Number(c.position.y.toFixed(2)),
                Number(c.position.z.toFixed(2))
              ],
              childCount: c.children?.length || 0
            };
          });
          return {
            appKeys,
            landmarks,
            sceneChildCount: app.scene.children.length,
            children
          };
        }
      };

      // Warm up simulation 25 steps so escalators, commuters, elevator, baristas & bubbles are alive
      for (let i = 0; i < 25; i++) {
        window.__CINEMA_DIRECTOR__.stepWorld(1 / 30);
      }

      return window.__CINEMA_DIRECTOR__.inspectScene();
    })()`,
    awaitPromise: true,
    returnByValue: true
  });

  return initRes?.result?.value;
}

function computeFadeCurtainOpacity(t, totalDuration) {
  const fadeInDur = 1.05;
  const fadeOutDur = 1.45;
  if (t < fadeInDur) {
    return 1 - cosineEase(t / fadeInDur);
  }
  if (t > totalDuration - fadeOutDur) {
    return cosineEase((t - (totalDuration - fadeOutDur)) / fadeOutDur);
  }
  return 0;
}

/**
 * Render one timeline frame at time t (optionally stepping simulation forward by dt)
 * Returns PNG Buffer.
 */
async function renderFrameBuffer(send, shots, t, totalDuration, shouldStep = true, imgFormat = 'jpeg', alsoPng = false) {
  const stepDt = shouldStep ? 1 / FPS : 0;
  const fadeOpacity = computeFadeCurtainOpacity(t, totalDuration);
  const state = resolveTimelineShots(shots, t);
  const mime = imgFormat === 'png' ? 'image/png' : 'image/jpeg';

  const payload = JSON.stringify({
    stepDt,
    mode: state.mode,
    pose: state.pose || null,
    poseA: state.poseA || null,
    poseB: state.poseB || null,
    alpha: state.alpha || 0,
    fadeOpacity,
    mime,
    quality: 0.96,
    alsoPng
  });

  const evalRes = await send('Runtime.evaluate', {
    expression: `window.__CINEMA_DIRECTOR__.captureCompositedFrame(${payload})`,
    returnByValue: true
  });

  const val = evalRes.result.value;
  return {
    buf: Buffer.from(val.b64, 'base64'),
    pngBuf: val.pngB64 ? Buffer.from(val.pngB64, 'base64') : null
  };
}

async function main() {
  const args = process.argv.slice(2);
  let mode = 'render';
  let previewDir = null;
  let customUrl = null;
  let shotsPath = null;
  let stillsDir = null;
  let outMp4 = path.join(PROJECT_ROOT, 'public', 'video', 'silver-atrium-dream.mp4');
  let scratchDir = path.join(os.tmpdir(), 'silver-atrium-cinema');

  for (const arg of args) {
    if (arg === '--inspect') mode = 'inspect';
    else if (arg.startsWith('--preview=')) {
      mode = 'preview';
      previewDir = arg.slice('--preview='.length);
    } else if (arg.startsWith('--url=')) {
      customUrl = arg.slice('--url='.length);
    } else if (arg.startsWith('--shots=')) {
      shotsPath = arg.slice('--shots='.length);
    } else if (arg.startsWith('--stills-dir=')) {
      stillsDir = arg.slice('--stills-dir='.length);
    } else if (arg.startsWith('--out=')) {
      outMp4 = arg.slice('--out='.length);
    } else if (arg.startsWith('--scratch=')) {
      scratchDir = arg.slice('--scratch='.length);
    }
  }

  fs.mkdirSync(scratchDir, { recursive: true });
  const shots = shotsPath
    ? JSON.parse(fs.readFileSync(shotsPath, 'utf8'))
    : DEFAULT_SHOTS;

  let viteServer = null;
  let browser = null;

  try {
    const targetUrl = customUrl || (viteServer = await startViteServer(5197)).url;
    console.log(`[render-video] Connected to Three.js app URL: ${targetUrl}`);

    browser = await launchCDPBrowser({
      width: DEFAULT_WIDTH,
      height: DEFAULT_HEIGHT,
      debugPort: 9262,
      scratchDir
    });

    const sceneInfo = await installCinemaHarness(browser.send, targetUrl);
    console.log(`[render-video] Harness ready. App keys: ${JSON.stringify(sceneInfo?.appKeys)}`);

    if (mode === 'inspect') {
      console.log(JSON.stringify(sceneInfo, null, 2));
      return;
    }

    if (mode === 'preview') {
      fs.mkdirSync(previewDir, { recursive: true });
      const sampleTimes = [
        { name: '01_shot1_start.png', t: 1.8 },
        { name: '02_shot1_end.png', t: 7.5 },
        { name: '03_shot2_escalators_a.png', t: 11.0 },
        { name: '04_shot2_escalators_b.png', t: 15.8 },
        { name: '05_shot3_train_a.png', t: 19.8 },
        { name: '06_shot3_train_names.png', t: 25.4 },
        { name: '07_shot4_folded_cafe_a.png', t: 28.8 },
        { name: '08_shot4_folded_cafe_b.png', t: 33.4 },
        { name: '09_shot5_couple_drinks_a.png', t: 36.8 },
        { name: '10_shot5_couple_drinks_closeup.png', t: 40.8 }
      ];

      let prevT = 0;
      for (const s of sampleTimes) {
        const steps = Math.max(1, Math.round((s.t - prevT) * FPS));
        if (steps > 1) {
          await browser.send('Runtime.evaluate', {
            expression: `window.__CINEMA_DIRECTOR__.stepWorld(${1 / FPS}, ${steps - 1})`,
            returnByValue: true
          });
        }
        const { buf: pngBuf } = await renderFrameBuffer(browser.send, shots, s.t, DURATION_SEC, true, 'png');
        const dest = path.join(previewDir, s.name);
        fs.writeFileSync(dest, pngBuf);
        console.log(`[render-video] Saved calibration still (${s.t}s) -> ${dest}`);
        prevT = s.t;
      }
      return;
    }

    // -----------------------------------------------------------------------
    // FULL PRODUCTION RENDER: Synthesize 48kHz WAV + Capture 1,305 1080p Frames + FFmpeg Mux
    // -----------------------------------------------------------------------
    const wavPath = path.join(scratchDir, 'silver-atrium-score.wav');
    console.log(`[render-video] Synthesizing ${DURATION_SEC}s stereo 48kHz ambient score...`);
    synthesizeDreamScore({ durationSec: DURATION_SEC, outPath: wavPath });

    fs.mkdirSync(path.dirname(outMp4), { recursive: true });
    if (stillsDir) {
      fs.mkdirSync(stillsDir, { recursive: true });
    }

    const totalFrames = Math.round(DURATION_SEC * FPS);
    console.log(
      `[render-video] Capturing ${totalFrames} deterministic frames @ ${DEFAULT_WIDTH}x${DEFAULT_HEIGHT} ${FPS}fps -> ${outMp4}`
    );

    const ffArgs = [
      '-y',
      '-f', 'image2pipe',
      '-vcodec', 'mjpeg',
      '-framerate', String(FPS),
      '-i', '-',
      '-i', wavPath,
      '-vf', 'scale=in_range=pc:out_range=tv,format=yuv420p',
      '-c:v', 'libx264',
      '-preset', 'fast',
      '-crf', '17',
      '-pix_fmt', 'yuv420p',
      '-colorspace', 'bt709',
      '-color_primaries', 'bt709',
      '-color_trc', 'bt709',
      '-color_range', 'tv',
      '-profile:v', 'high',
      '-level', '4.1',
      '-r', String(FPS),
      '-c:a', 'aac',
      '-b:a', '192k',
      '-ar', '48000',
      '-ac', '2',
      '-shortest',
      '-movflags', '+faststart',
      outMp4
    ];

    const ffmpegProc = spawn('ffmpeg', ffArgs, {
      stdio: ['pipe', 'ignore', 'pipe']
    });

    let ffStderr = '';
    ffmpegProc.stderr.on('data', (chunk) => {
      ffStderr += chunk.toString();
    });

    const ffmpegDone = new Promise((res, rej) => {
      ffmpegProc.on('close', (code) => {
        if (code === 0) res();
        else rej(new Error(`FFmpeg exited with code ${code}:\n${ffStderr.slice(-1500)}`));
      });
      ffmpegProc.on('error', rej);
    });

    // Optional representative full-frame cinema stills saved directly during render
    const stillMap = new Map([
      [Math.round(5.2 * FPS), 'cinema-still-01-atrium-sunbeams.png'],
      [Math.round(13.2 * FPS), 'cinema-still-02-sun-split-escalators.png'],
      [Math.round(24.0 * FPS), 'cinema-still-03-polished-vintage-train.png'],
      [Math.round(31.2 * FPS), 'cinema-still-04-folded-corner-cafe.png'],
      [Math.round(39.6 * FPS), 'cinema-still-05-couple-layered-drinks.png']
    ]);

    const tStartWall = performance.now();
    for (let f = 0; f < totalFrames; f++) {
      const t = f / FPS;
      const needStill = Boolean(stillsDir && stillMap.has(f));
      const { buf: frameBuf, pngBuf } = await renderFrameBuffer(
        browser.send,
        shots,
        t,
        DURATION_SEC,
        true,
        'jpeg',
        needStill
      );

      if (needStill && pngBuf) {
        fs.writeFileSync(path.join(stillsDir, stillMap.get(f)), pngBuf);
      }

      const canWrite = ffmpegProc.stdin.write(frameBuf);
      if (!canWrite) {
        await new Promise((r) => ffmpegProc.stdin.once('drain', r));
      }

      if ((f + 1) % 150 === 0 || f === totalFrames - 1) {
        const elapsedSec = ((performance.now() - tStartWall) / 1000).toFixed(1);
        console.log(
          `[render-video] Frame ${f + 1}/${totalFrames} (t=${t.toFixed(2)}s) [${elapsedSec}s elapsed]`
        );
      }
    }

    ffmpegProc.stdin.end();
    await ffmpegDone;

    const stat = fs.statSync(outMp4);
    console.log(
      `[render-video] SUCCESS! Rendered ${(stat.size / 1024 / 1024).toFixed(2)} MB H.264/AAC cinema film -> ${outMp4}`
    );
    if (browser.consoleErrors.length > 0) {
      console.warn(`[render-video] Page runtime exceptions observed:`, browser.consoleErrors);
    }
  } finally {
    if (browser) await browser.close();
    if (viteServer) {
      try {
        viteServer.proc.kill();
      } catch {}
    }
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename)) {
  main()
    .then(() => process.exit(0))
    .catch((err) => {
      console.error('[render-video] FATAL:', err);
      process.exit(1);
    });
}
