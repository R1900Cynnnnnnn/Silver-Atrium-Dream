#!/usr/bin/env node
/**
 * Black-box E2E WebGL2 & Visual Verification Suite (`scripts/verify-scene.mjs`).
 *
 * Workflow:
 *  1. Runs `npm run build` (unless --skip-build) and asserts dist/ exists.
 *  2. Serves built dist/ via `vite preview --host 127.0.0.1 --port <port> --strictPort`.
 *  3. Launches headless Chrome (`--headless=new --use-angle=d3d11`) via Chrome DevTools Protocol (CDP).
 *  4. Waits for `window.__DREAM_APP__ && window.__DREAM_APP__.ready === true`.
 *  5. Verifies:
 *     - Zero console.error, zero pageerror, zero failed network requests / HTTP >= 400
 *     - window.__DREAM_APP__.getAssetLoadStatus() -> failed.length === 0 && loaded > 0
 *     - Short click on <canvas> does NOT trigger Pointer Lock
 *     - Mouse-drag turning rotates camera yaw/pitch smoothly WITHOUT Pointer Lock
 *     - Keyboard WASD movement, Q/E & ArrowLeft/ArrowRight turning, and collision bounds
 *     - Quality tier switching ('low', 'medium', 'high', 'auto') + scene.environment active + responsive FPS
 *     - Audio toggle ('M' / #btn-audio) toggles isMuted() cleanly with zero autoplay errors
 *     - Minimal restrained UI text check
 *  6. Captures 8 high-res landmark PNG screenshots to --out=<dir> (defaults to OS temp/scratch dir, never inside public/ or workspace).
 */

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

const VIEWPORT_W = 1920;
const VIEWPORT_H = 1080;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function normalizeAngleDelta(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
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
  throw new Error('Headless Chrome/Edge executable not found on Windows.');
}

function runBuild() {
  console.log('[verify-scene] Running `npm run build`...');
  const isWin = process.platform === 'win32';
  const res = isWin
    ? spawnSync('cmd.exe', ['/c', 'npm', 'run', 'build'], {
        cwd: PROJECT_ROOT,
        encoding: 'utf8',
        timeout: 180_000
      })
    : spawnSync('npm', ['run', 'build'], {
        cwd: PROJECT_ROOT,
        encoding: 'utf8',
        timeout: 180_000
      });

  if (res.status !== 0) {
    throw new Error(`npm run build failed (code ${res.status}):\n${res.stdout}\n${res.stderr}`);
  }
  const distIndex = path.join(PROJECT_ROOT, 'dist', 'index.html');
  if (!fs.existsSync(distIndex)) {
    throw new Error('dist/index.html missing after npm run build');
  }
  console.log('[verify-scene] `npm run build` succeeded.');
}

async function startVitePreview(port) {
  const viteBin = path.join(PROJECT_ROOT, 'node_modules', 'vite', 'bin', 'vite.js');
  if (!fs.existsSync(viteBin)) {
    throw new Error(`Vite CLI not found at ${viteBin}`);
  }
  const proc = spawn(
    process.execPath,
    [viteBin, 'preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    {
      cwd: PROJECT_ROOT,
      stdio: ['ignore', 'pipe', 'pipe']
    }
  );

  let stderrBuf = '';
  proc.stderr.on('data', (d) => {
    stderrBuf += d.toString();
  });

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
  try {
    proc.kill();
  } catch {}
  throw new Error(`Timed out waiting for vite preview at ${url}. stderr: ${stderrBuf}`);
}

async function launchCDPBrowser({ width, height, debugPort, userDataDir }) {
  const browserExe = findBrowserExecutable();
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
  for (let i = 0; i < 60; i++) {
    await sleep(200);
    try {
      const res = await fetch(`http://127.0.0.1:${debugPort}/json/list`);
      targets = await res.json();
      if (Array.isArray(targets) && targets.some((t) => t.type === 'page')) break;
    } catch {}
  }

  const pageTarget = targets?.find((t) => t.type === 'page');
  if (!pageTarget) {
    try {
      proc.kill();
    } catch {}
    throw new Error('Failed to discover CDP page target.');
  }

  const ws = new WebSocket(pageTarget.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = reject;
  });

  let nextId = 1;
  const pending = new Map();
  const consoleErrors = [];
  const pageErrors = [];
  const networkFailures = [];
  const requestUrlById = new Map();

  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.method === 'Runtime.exceptionThrown') {
      const details = msg.params?.exceptionDetails;
      const text = details?.exception?.description || details?.text || JSON.stringify(msg.params);
      pageErrors.push(text);
    } else if (msg.method === 'Runtime.consoleAPICalled') {
      if (msg.params?.type === 'error') {
        const argsText = (msg.params.args || [])
          .map((a) => a.description || a.value || a.type)
          .join(' ');
        consoleErrors.push(argsText);
      }
    } else if (msg.method === 'Network.requestWillBeSent') {
      requestUrlById.set(msg.params.requestId, msg.params.request?.url || '');
    } else if (msg.method === 'Network.responseReceived') {
      const status = msg.params?.response?.status ?? 0;
      const url = msg.params?.response?.url || '';
      if (status >= 400 && !url.endsWith('/favicon.ico')) {
        networkFailures.push(`HTTP ${status} ${url}`);
      }
    } else if (msg.method === 'Network.loadingFailed') {
      const canceled = msg.params?.canceled;
      const url = requestUrlById.get(msg.params?.requestId) || '';
      if (!canceled && !url.endsWith('/favicon.ico')) {
        networkFailures.push(`FAILED ${url}: ${msg.params?.errorText || 'unknown'}`);
      }
    }

    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    }
  };

  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, { resolve, reject });
      ws.send(JSON.stringify({ id, method, params }));
    });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: false
  });

  return {
    proc,
    send,
    consoleErrors,
    pageErrors,
    networkFailures,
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

async function evalJs(send, expression) {
  const res = await send('Runtime.evaluate', {
    expression,
    awaitPromise: true,
    returnByValue: true
  });
  if (res?.exceptionDetails) {
    throw new Error(
      `Eval exception: ${res.exceptionDetails.exception?.description || res.exceptionDetails.text}`
    );
  }
  return res?.result?.value;
}

async function getCameraState(send) {
  return evalJs(
    send,
    `(() => {
      const app = window.__DREAM_APP__;
      const cam = app.camera;
      // Extract world look direction cleanly without mutating anything
      const m = cam.matrixWorld.elements;
      // Three.js camera looks down -Z in local space => -col2 of matrixWorld
      const dx = -m[8], dy = -m[9], dz = -m[10];
      const len = Math.hypot(dx, dy, dz) || 1;
      const nx = dx / len, ny = dy / len, nz = dz / len;
      return {
        x: cam.position.x,
        y: cam.position.y,
        z: cam.position.z,
        yaw: Math.atan2(-nx, -nz),
        pitch: Math.asin(Math.max(-1, Math.min(1, ny))),
        pointerLocked: Boolean(document.pointerLockElement),
        mode: app.controls?.getMode?.() || 'unknown'
      };
    })()`
  );
}

async function dispatchKey(send, type, { key, code, keyCode }) {
  await send('Input.dispatchKeyEvent', {
    type,
    key,
    code,
    windowsVirtualKeyCode: keyCode,
    nativeVirtualKeyCode: keyCode
  });
}

async function holdKey(send, keyDef, ms = 360) {
  await dispatchKey(send, 'rawKeyDown', keyDef);
  await sleep(ms);
  await dispatchKey(send, 'keyUp', keyDef);
  await sleep(120);
}

const KEYS = {
  W: { key: 'w', code: 'KeyW', keyCode: 87 },
  S: { key: 's', code: 'KeyS', keyCode: 83 },
  A: { key: 'a', code: 'KeyA', keyCode: 65 },
  D: { key: 'd', code: 'KeyD', keyCode: 68 },
  Q: { key: 'q', code: 'KeyQ', keyCode: 81 },
  E: { key: 'e', code: 'KeyE', keyCode: 69 },
  G: { key: 'g', code: 'KeyG', keyCode: 71 },
  M: { key: 'm', code: 'KeyM', keyCode: 77 },
  Tab: { key: 'Tab', code: 'Tab', keyCode: 9 },
  Escape: { key: 'Escape', code: 'Escape', keyCode: 27 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', keyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', keyCode: 39 }
};

function assert(cond, msg, failures) {
  if (!cond) {
    failures.push(msg);
    console.error(`  [FAIL] ${msg}`);
    return false;
  }
  console.log(`  [PASS] ${msg}`);
  return true;
}

async function main() {
  const args = process.argv.slice(2);
  let skipBuild = false;
  let port = 4193;
  let debugPort = 9277;
  let outDir = path.join(os.tmpdir(), `silver-atrium-verify-${Date.now()}`);

  for (const arg of args) {
    if (arg === '--skip-build') skipBuild = true;
    else if (arg.startsWith('--port=')) port = Number(arg.slice('--port='.length));
    else if (arg.startsWith('--debug-port=')) debugPort = Number(arg.slice('--debug-port='.length));
    else if (arg.startsWith('--out=')) outDir = path.resolve(arg.slice('--out='.length));
  }

  // Guard: never write temporary verification screenshots inside repo public/ or src/
  const relToPublic = path.relative(path.join(PROJECT_ROOT, 'public'), outDir);
  if (!relToPublic.startsWith('..') && !path.isAbsolute(relToPublic)) {
    throw new Error(`Refusing to write verification screenshots inside public/: ${outDir}`);
  }

  const scratchProfileDir = path.join(os.tmpdir(), `silver-atrium-cdp-profile-${Date.now()}`);
  fs.mkdirSync(outDir, { recursive: true });

  if (!skipBuild) {
    runBuild();
  }

  let preview = null;
  let browser = null;
  const failures = [];

  try {
    preview = await startVitePreview(port);
    console.log(`[verify-scene] Vite preview serving dist/ at ${preview.url}`);

    browser = await launchCDPBrowser({
      width: VIEWPORT_W,
      height: VIEWPORT_H,
      debugPort,
      userDataDir: scratchProfileDir
    });

    await browser.send('Page.navigate', { url: preview.url });

    console.log('[verify-scene] Waiting for window.__DREAM_APP__.ready === true...');
    let ready = false;
    for (let i = 0; i < 180; i++) {
      await sleep(250);
      ready = await evalJs(
        browser.send,
        `Boolean(window.__DREAM_APP__ && window.__DREAM_APP__.ready === true)`
      );
      if (ready) break;
    }
    assert(ready, 'window.__DREAM_APP__.ready becomes true within 45s', failures);
    if (!ready) {
      throw new Error('App did not reach ready state');
    }

    // Settle a few animation frames
    await sleep(600);

    // 1. Asset Load Status
    console.log('[verify-scene] Checking asset load status...');
    const assetStatus = await evalJs(
      browser.send,
      `typeof window.__DREAM_APP__.getAssetLoadStatus === 'function' ? window.__DREAM_APP__.getAssetLoadStatus() : null`
    );
    assert(Boolean(assetStatus), 'getAssetLoadStatus() is exposed on window.__DREAM_APP__', failures);
    if (assetStatus) {
      assert(
        Array.isArray(assetStatus.failed) && assetStatus.failed.length === 0,
        `Zero failed asset loads (failed=${JSON.stringify(assetStatus.failed)})`,
        failures
      );
      assert(
        Number(assetStatus.loaded) > 0,
        `Loaded > 0 assets (loaded=${assetStatus.loaded}, total=${assetStatus.total})`,
        failures
      );
      assert(
        Number(assetStatus.pending ?? 0) === 0,
        `Zero pending assets after ready (pending=${assetStatus.pending})`,
        failures
      );
    }

    // 2. Minimal UI text check
    console.log('[verify-scene] Checking minimal restrained UI...');
    const uiInfo = await evalJs(
      browser.send,
      `(() => {
        const btnAudio = document.getElementById('btn-audio');
        const btnGallery = document.getElementById('btn-gallery');
        const whisper = document.getElementById('dream-key-whisper');
        const bodyText = (document.body.innerText || '').trim();
        return {
          hasAudioBtn: Boolean(btnAudio && btnAudio.offsetWidth > 0),
          hasGalleryBtn: Boolean(btnGallery && btnGallery.offsetWidth > 0),
          whisperText: whisper ? whisper.textContent.trim() : '',
          bodyTextLen: bodyText.length,
          bodyTextSample: bodyText.slice(0, 140)
        };
      })()`
    );
    assert(uiInfo.hasAudioBtn, '#btn-audio is present and visible', failures);
    assert(uiInfo.hasGalleryBtn, '#btn-gallery is present and visible', failures);
    assert(
      uiInfo.bodyTextLen < 180,
      `Minimal UI text without text walls (visible text length=${uiInfo.bodyTextLen})`,
      failures
    );

    // 3. Short click on <canvas> must NOT trigger Pointer Lock
    console.log('[verify-scene] Testing short click (no Pointer Lock) and mouse-drag look...');
    const canvasCenter = await evalJs(
      browser.send,
      `(() => {
        const c = document.querySelector('#dream-canvas-root canvas') || document.querySelector('canvas');
        const r = c.getBoundingClientRect();
        return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
      })()`
    );

    await browser.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: canvasCenter.x,
      y: canvasCenter.y,
      button: 'left',
      buttons: 1,
      clickCount: 1
    });
    await sleep(40);
    await browser.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: canvasCenter.x + 1,
      y: canvasCenter.y + 1,
      button: 'left',
      buttons: 0,
      clickCount: 1
    });
    await sleep(120);

    const afterShortClick = await getCameraState(browser.send);
    assert(
      afterShortClick.pointerLocked === false,
      'Short click on <canvas> does NOT trigger Pointer Lock',
      failures
    );

    // 4. Mouse-drag turning without Pointer Lock
    const beforeDrag = await getCameraState(browser.send);
    await browser.send('Input.dispatchMouseEvent', {
      type: 'mousePressed',
      x: canvasCenter.x,
      y: canvasCenter.y,
      button: 'left',
      buttons: 1,
      clickCount: 1
    });
    const dragSteps = 12;
    for (let s = 1; s <= dragSteps; s++) {
      await browser.send('Input.dispatchMouseEvent', {
        type: 'mouseMoved',
        x: canvasCenter.x + (240 * s) / dragSteps,
        y: canvasCenter.y - (70 * s) / dragSteps,
        button: 'left',
        buttons: 1
      });
      await sleep(16);
    }
    await browser.send('Input.dispatchMouseEvent', {
      type: 'mouseReleased',
      x: canvasCenter.x + 240,
      y: canvasCenter.y - 70,
      button: 'left',
      buttons: 0,
      clickCount: 1
    });
    await sleep(150);

    const afterDrag = await getCameraState(browser.send);
    const dragDeltaYaw = Math.abs(normalizeAngleDelta(afterDrag.yaw, beforeDrag.yaw));
    const dragDeltaPitch = Math.abs(afterDrag.pitch - beforeDrag.pitch);
    assert(
      dragDeltaYaw > 0.08 && dragDeltaPitch > 0.02,
      `Mouse-drag smoothly rotated camera (dYaw=${dragDeltaYaw.toFixed(3)} rad, dPitch=${dragDeltaPitch.toFixed(3)} rad)`,
      failures
    );
    assert(
      afterDrag.pointerLocked === false,
      'Mouse-drag turning keeps document.pointerLockElement === null',
      failures
    );

    // 5. Keyboard movement (WASD) and turning (Q/E, ArrowLeft/ArrowRight)
    console.log('[verify-scene] Testing keyboard WASD movement & Q/E/Arrow turning...');
    const pose0 = await getCameraState(browser.send);
    await holdKey(browser.send, KEYS.W, 380);
    const poseAfterW = await getCameraState(browser.send);
    const distW = Math.hypot(poseAfterW.x - pose0.x, poseAfterW.z - pose0.z);
    assert(distW > 0.35, `KeyW moves camera forward (moved ${distW.toFixed(2)}m)`, failures);

    await holdKey(browser.send, KEYS.S, 380);
    const poseAfterS = await getCameraState(browser.send);
    const distS = Math.hypot(poseAfterS.x - poseAfterW.x, poseAfterS.z - poseAfterW.z);
    assert(distS > 0.35, `KeyS moves camera backward (moved ${distS.toFixed(2)}m)`, failures);

    await holdKey(browser.send, KEYS.A, 320);
    const poseAfterA = await getCameraState(browser.send);
    const distA = Math.hypot(poseAfterA.x - poseAfterS.x, poseAfterA.z - poseAfterS.z);
    assert(distA > 0.25, `KeyA strafes left (moved ${distA.toFixed(2)}m)`, failures);

    await holdKey(browser.send, KEYS.D, 320);
    const poseAfterD = await getCameraState(browser.send);
    const distD = Math.hypot(poseAfterD.x - poseAfterA.x, poseAfterD.z - poseAfterA.z);
    assert(distD > 0.25, `KeyD strafes right (moved ${distD.toFixed(2)}m)`, failures);

    await holdKey(browser.send, KEYS.ArrowLeft, 280);
    const poseAfterArrowL = await getCameraState(browser.send);
    const dYawArrowL = Math.abs(normalizeAngleDelta(poseAfterArrowL.yaw, poseAfterD.yaw));
    assert(dYawArrowL > 0.08, `ArrowLeft turns camera yaw (dYaw=${dYawArrowL.toFixed(3)} rad)`, failures);

    await holdKey(browser.send, KEYS.ArrowRight, 280);
    const poseAfterArrowR = await getCameraState(browser.send);
    const dYawArrowR = Math.abs(normalizeAngleDelta(poseAfterArrowR.yaw, poseAfterArrowL.yaw));
    assert(dYawArrowR > 0.08, `ArrowRight turns camera yaw (dYaw=${dYawArrowR.toFixed(3)} rad)`, failures);

    await holdKey(browser.send, KEYS.Q, 280);
    const poseAfterQ = await getCameraState(browser.send);
    const dYawQ = Math.abs(normalizeAngleDelta(poseAfterQ.yaw, poseAfterArrowR.yaw));
    assert(dYawQ > 0.08, `KeyQ turns camera yaw (dYaw=${dYawQ.toFixed(3)} rad)`, failures);

    await holdKey(browser.send, KEYS.E, 280);
    const poseAfterE = await getCameraState(browser.send);
    const dYawE = Math.abs(normalizeAngleDelta(poseAfterE.yaw, poseAfterQ.yaw));
    assert(dYawE > 0.08, `KeyE turns camera yaw (dYaw=${dYawE.toFixed(3)} rad)`, failures);

    // 6. Collision bounds: verify player is clamped at train vitrine / bar / atrium walls
    console.log('[verify-scene] Testing collision bounds...');
    // Snap to train landmark (view looking at train plinth) and walk into it
    await evalJs(
      browser.send,
      `(() => {
        const app = window.__DREAM_APP__;
        const lms = app.landmarks || [];
        const trainIdx = lms.findIndex(l => /train/i.test(l.id || '') || /train/i.test(l.name || ''));
        if (trainIdx >= 0) app.goToLandmark(trainIdx + 1, { instant: true });
      })()`
    );
    await sleep(100);
    await holdKey(browser.send, KEYS.W, 1400);
    const afterTrainWalk = await getCameraState(browser.send);
    const insideTrainPlinth =
      afterTrainWalk.x > 20.65 &&
      afterTrainWalk.x < 24.95 &&
      afterTrainWalk.z > -22.0 &&
      afterTrainWalk.z < 2.0 &&
      afterTrainWalk.y < 3.0;
    assert(
      !insideTrainPlinth,
      `Collision blocks walking through train vitrine (pos=[${afterTrainWalk.x.toFixed(2)}, ${afterTrainWalk.z.toFixed(2)}])`,
      failures
    );

    // Snap to cafe/couple landmark and walk toward bar counter
    await evalJs(
      browser.send,
      `(() => {
        const app = window.__DREAM_APP__;
        const lms = app.landmarks || [];
        const cafeIdx = lms.findIndex(l => /couple|cafe|bar/i.test(l.id || '') || /couple|cafe|bar/i.test(l.name || ''));
        if (cafeIdx >= 0) app.goToLandmark(cafeIdx + 1, { instant: true });
      })()`
    );
    await sleep(100);
    await holdKey(browser.send, KEYS.W, 1400);
    const afterBarWalk = await getCameraState(browser.send);
    assert(
      Math.abs(afterBarWalk.x) <= 36.8 && Math.abs(afterBarWalk.z) <= 42.4,
      `Camera clamped within outer atrium walls (pos=[${afterBarWalk.x.toFixed(2)}, ${afterBarWalk.z.toFixed(2)}])`,
      failures
    );

    // 7. Quality Tier Switching & Frame Pacing
    console.log('[verify-scene] Testing adaptive quality tiers & frame pacing...');
    for (const tier of ['low', 'medium', 'high', 'auto']) {
      const qState = await evalJs(
        browser.send,
        `(() => {
          const app = window.__DREAM_APP__;
          app.setQualityTier(${JSON.stringify(tier)});
          return {
            tier: app.getQualityTier(),
            hasEnv: Boolean(app.scene.environment)
          };
        })()`
      );
      await sleep(300);
      assert(
        qState.tier?.selected === tier,
        `Quality tier "${tier}" selected cleanly (active=${qState.tier?.active})`,
        failures
      );
      assert(
        qState.hasEnv === true,
        `scene.environment stays active on tier "${tier}"`,
        failures
      );
    }

    const perfStats = await evalJs(
      browser.send,
      `window.__DREAM_APP__.getPerformanceStats()`
    );
    assert(
      perfStats && Number.isFinite(perfStats.avgFrameMs) && perfStats.avgFrameMs > 0 && perfStats.avgFrameMs < 150,
      `Frame pacing responsive (avgFrameMs=${perfStats?.avgFrameMs?.toFixed?.(1)}, fps=${perfStats?.fps?.toFixed?.(1)}, draws=${perfStats?.drawCalls}, tris=${perfStats?.triangles}, tier=${perfStats?.tier})`,
      failures
    );
    assert(
      perfStats && Number(perfStats.drawCalls) > 50 && Number(perfStats.triangles) > 10000,
      `Real scene telemetry reported (drawCalls=${perfStats?.drawCalls} > 50, triangles=${perfStats?.triangles} > 10000)`,
      failures
    );

    // 8. Audio Toggle (M key & #btn-audio)
    console.log('[verify-scene] Testing audio toggle (M key & #btn-audio)...');
    const mutedInit = await evalJs(browser.send, `window.__DREAM_APP__.audio.isMuted()`);
    await dispatchKey(browser.send, 'rawKeyDown', KEYS.M);
    await dispatchKey(browser.send, 'keyUp', KEYS.M);
    await sleep(120);
    const mutedAfterKey = await evalJs(browser.send, `window.__DREAM_APP__.audio.isMuted()`);
    assert(
      mutedAfterKey === !mutedInit,
      `KeyM toggles audio mute (${mutedInit} -> ${mutedAfterKey})`,
      failures
    );

    await evalJs(browser.send, `document.getElementById('btn-audio').click()`);
    await sleep(120);
    const mutedAfterBtn = await evalJs(browser.send, `window.__DREAM_APP__.audio.isMuted()`);
    assert(
      mutedAfterBtn === mutedInit,
      `#btn-audio click toggles audio mute (${mutedAfterKey} -> ${mutedAfterBtn})`,
      failures
    );

    // 8b. Tab (soul mode toggle) & G (Gallery overlay toggle)
    console.log('[verify-scene] Testing Tab (soul mode) & G (Gallery overlay) toggles...');
    await evalJs(browser.send, `window.__DREAM_APP__.setMode('stroll', { immediate: true }); window.__DREAM_APP__.setAutoLoop(true);`);
    await sleep(120);
    await dispatchKey(browser.send, 'rawKeyDown', KEYS.Tab);
    await dispatchKey(browser.send, 'keyUp', KEYS.Tab);
    await sleep(220);
    const modeAfterTab1 = await evalJs(browser.send, `window.__DREAM_APP__.controls.getMode()`);
    assert(modeAfterTab1 === 'soul', `Tab switches mode stroll -> soul (got ${modeAfterTab1})`, failures);

    await dispatchKey(browser.send, 'rawKeyDown', KEYS.Tab);
    await dispatchKey(browser.send, 'keyUp', KEYS.Tab);
    await sleep(220);
    const modeAfterTab2 = await evalJs(browser.send, `window.__DREAM_APP__.controls.getMode()`);
    assert(modeAfterTab2 === 'stroll', `Tab switches mode soul -> stroll (got ${modeAfterTab2})`, failures);

    await dispatchKey(browser.send, 'rawKeyDown', KEYS.G);
    await dispatchKey(browser.send, 'keyUp', KEYS.G);
    await sleep(220);
    const galleryOpenState = await evalJs(
      browser.send,
      `({ open: Boolean(window.__DREAM_APP__.gallery?.isOpen?.()), cls: Boolean(document.querySelector('.sad-gallery-root.is-open')) })`
    );
    assert(
      galleryOpenState.open && galleryOpenState.cls,
      `KeyG opens Gallery overlay cleanly`,
      failures
    );

    await dispatchKey(browser.send, 'rawKeyDown', KEYS.G);
    await dispatchKey(browser.send, 'keyUp', KEYS.G);
    await sleep(220);
    const galleryClosedState = await evalJs(
      browser.send,
      `({ open: Boolean(window.__DREAM_APP__.gallery?.isOpen?.()), cls: Boolean(document.querySelector('.sad-gallery-root.is-open')) })`
    );
    assert(
      !galleryClosedState.open && !galleryClosedState.cls,
      `KeyG closes Gallery overlay cleanly`,
      failures
    );

    // 8c. Deterministic Multi-Floor Traversal: Escalator (1F -> 2F)
    console.log('[verify-scene] Testing deterministic escalator traversal (1F -> 2F)...');
    await evalJs(
      browser.send,
      `(() => {
        const app = window.__DREAM_APP__;
        app.setAutoLoop(false);
        app.setMode('stroll', { immediate: true });
        app.setCameraPose([14.85, 1.68, -13.1], [14.85, 1.68, 5.0], 54);
        app.controls.setCinematicOverride(false);
        app.stepFrame(1 / 30);
      })()`
    );
    await dispatchKey(browser.send, 'rawKeyDown', KEYS.W);
    const escResult = await evalJs(
      browser.send,
      `(() => {
        const app = window.__DREAM_APP__;
        let maxAnchorY = -1;
        for (let i = 0; i < 185; i++) {
          app.stepFrame(1 / 30);
          const a = app.controls.getAnchorPosition();
          if (a.y > maxAnchorY) maxAnchorY = a.y;
          if (a.y >= 7.95 && a.z >= 12.6) break;
        }
        const finalA = app.controls.getAnchorPosition();
        return { x: finalA.x, y: finalA.y, z: finalA.z, maxAnchorY, camY: app.camera.position.y };
      })()`
    );
    await dispatchKey(browser.send, 'keyUp', KEYS.W);
    await evalJs(browser.send, `for (let i = 0; i < 8; i++) window.__DREAM_APP__.stepFrame(1 / 30);`);
    assert(
      escResult.y >= 7.5 && escResult.camY >= 9.1,
      `Escalator carries player cleanly from 1F (y=0) to 2F (anchorY=${escResult.y.toFixed(2)}, camY=${escResult.camY.toFixed(2)})`,
      failures
    );

    // 8d. Deterministic Central Elevator Traversal (1F -> 4F) + Mid-Shaft Containment + 4F Exit
    console.log('[verify-scene] Testing deterministic Central Elevator traversal (1F -> 4F)...');
    const elevPrep = await evalJs(
      browser.send,
      `(() => {
        const app = window.__DREAM_APP__;
        app.setAutoLoop(false);
        const el = app.shared?.elevator;
        if (!el) return { ok: false, reason: 'missing shared.elevator' };
        // Advance deterministically until a fresh 1F dock begins
        let steps = 0;
        if (el.isDockedAtFloor(0)) {
          while (el.isDockedAtFloor(0) && steps < 300) {
            app.stepFrame(1 / 20);
            steps++;
          }
        }
        while (!el.isDockedAtFloor(0) && steps < 1200) {
          app.stepFrame(1 / 20);
          steps++;
        }
        if (!el.isDockedAtFloor(0)) {
          return { ok: false, reason: 'elevator never returned to 1F dock', cabFloorY: el.getCabFloorY() };
        }
        app.setMode('stroll', { immediate: true });
        app.setCameraPose([0, 1.68, -3.2], [0, 1.68, 0], 54);
        app.controls.setCinematicOverride(false);
        app.stepFrame(1 / 30);
        return { ok: true, cabFloorY: el.getCabFloorY(), steps };
      })()`
    );
    assert(
      elevPrep.ok === true,
      `Central elevator docked cleanly at 1F (cabFloorY=${elevPrep.cabFloorY?.toFixed?.(2)})`,
      failures
    );

    if (elevPrep.ok) {
      // Board 1F-docked cab via North portal
      await dispatchKey(browser.send, 'rawKeyDown', KEYS.W);
      const boardRes = await evalJs(
        browser.send,
        `(() => {
          const app = window.__DREAM_APP__;
          const el = app.shared.elevator;
          for (let i = 0; i < 45; i++) {
            app.stepFrame(1 / 30);
            const a = app.controls.getAnchorPosition();
            if (Math.hypot(a.x, a.z) <= 0.55) break;
          }
          const a = app.controls.getAnchorPosition();
          return {
            x: a.x,
            y: a.y,
            z: a.z,
            r: Math.hypot(a.x, a.z),
            cabFloorY: el.getCabFloorY(),
            docked1F: el.isDockedAtFloor(0)
          };
        })()`
      );
      await dispatchKey(browser.send, 'keyUp', KEYS.W);

      assert(
        boardRes.r <= (boardRes.cabRadius ?? 1.62) && Math.abs(boardRes.y - boardRes.cabFloorY) < 0.2,
        `Player boarded 1F-docked ElevatorCab via North portal (r=${boardRes.r.toFixed(2)}, y=${boardRes.y.toFixed(2)}, cabFloorY=${boardRes.cabFloorY.toFixed(2)})`,
        failures
      );

      // Step deterministically until elevator ascends mid-shaft (y > 2.0) and verify smooth tracking
      const ascendRes = await evalJs(
        browser.send,
        `(() => {
          const app = window.__DREAM_APP__;
          const el = app.shared.elevator;
          let maxTrackErr = 0;
          let reachedMid = false;
          for (let i = 0; i < 400; i++) {
            app.stepFrame(1 / 20);
            const a = app.controls.getAnchorPosition();
            const cabFloorY = el.getCabFloorY();
            const err = Math.abs(a.y - cabFloorY);
            if (err > maxTrackErr) maxTrackErr = err;
            if (cabFloorY > 2.0 && !el.isDockedAtFloor(cabFloorY)) {
              reachedMid = true;
              break;
            }
          }
          const a = app.controls.getAnchorPosition();
          return {
            reachedMid,
            maxTrackErr,
            anchorY: a.y,
            cabFloorY: el.getCabFloorY(),
            camY: app.camera.position.y
          };
        })()`
      );
      assert(
        ascendRes.reachedMid && ascendRes.anchorY > 2.0 && ascendRes.maxTrackErr < 0.12,
        `Elevator ascends smoothly with locked cab floor tracking (anchorY=${ascendRes.anchorY.toFixed(2)}, cabFloorY=${ascendRes.cabFloorY.toFixed(2)}, maxErr=${ascendRes.maxTrackErr.toFixed(3)}m)`,
        failures
      );

      // Mid-shaft horizontal containment: attempt walking North out of the cab while undocked
      await evalJs(
        browser.send,
        `(() => {
          const app = window.__DREAM_APP__;
          const a = app.controls.getAnchorPosition();
          app.setCameraPose([a.x, a.y + 1.68, a.z], [0, a.y + 1.68, -10], 54);
          app.controls.setCinematicOverride(false);
          app.stepFrame(1 / 30);
        })()`
      );
      await dispatchKey(browser.send, 'rawKeyDown', KEYS.W);
      const midContainRes = await evalJs(
        browser.send,
        `(() => {
          const app = window.__DREAM_APP__;
          const el = app.shared.elevator;
          let maxR = 0;
          for (let i = 0; i < 20; i++) {
            app.stepFrame(1 / 30);
            const a = app.controls.getAnchorPosition();
            const r = Math.hypot(a.x, a.z);
            if (r > maxR) maxR = r;
          }
          const a = app.controls.getAnchorPosition();
          return { maxR, anchorY: a.y, cabFloorY: el.getCabFloorY() };
        })()`
      );
      await dispatchKey(browser.send, 'keyUp', KEYS.W);
      assert(
        midContainRes.maxR <= 1.62 && Math.abs(midContainRes.anchorY - midContainRes.cabFloorY) < 0.15,
        `Mid-shaft containment keeps player inside cab (maxR=${midContainRes.maxR.toFixed(2)} <= 1.62)`,
        failures
      );

      // Continue ascending to 4F (y ~ 24.0) and exit onto 4F North skybridge
      const arrive4F = await evalJs(
        browser.send,
        `(() => {
          const app = window.__DREAM_APP__;
          const el = app.shared.elevator;
          let reached4F = false;
          for (let i = 0; i < 800; i++) {
            app.stepFrame(1 / 20);
            const cabFloorY = el.getCabFloorY();
            if (el.isDockedAtFloor(24.0) && cabFloorY >= 23.8) {
              reached4F = true;
              break;
            }
          }
          const a = app.controls.getAnchorPosition();
          return { reached4F, anchorY: a.y, cabFloorY: el.getCabFloorY() };
        })()`
      );
      assert(
        arrive4F.reached4F && arrive4F.anchorY >= 23.8,
        `Elevator reaches 4F skybridge level (anchorY=${arrive4F.anchorY.toFixed(2)})`,
        failures
      );

      if (arrive4F.reached4F) {
        await evalJs(
          browser.send,
          `(() => {
            const app = window.__DREAM_APP__;
            const a = app.controls.getAnchorPosition();
            app.setCameraPose([0, a.y + 1.68, a.z], [0, a.y + 1.68, -12], 54);
            app.controls.setCinematicOverride(false);
            app.stepFrame(1 / 30);
          })()`
        );
        await dispatchKey(browser.send, 'rawKeyDown', KEYS.W);
        const exit4F = await evalJs(
          browser.send,
          `(() => {
            const app = window.__DREAM_APP__;
            for (let i = 0; i < 45; i++) {
              app.stepFrame(1 / 30);
              const a = app.controls.getAnchorPosition();
              if (a.z <= -3.5) break;
            }
            const a = app.controls.getAnchorPosition();
            return { x: a.x, y: a.y, z: a.z };
          })()`
        );
        await dispatchKey(browser.send, 'keyUp', KEYS.W);
        assert(
          exit4F.z <= -2.6 && exit4F.y >= 23.5,
          `Player exits 4F-docked cab cleanly onto 4F North skybridge (pos=[${exit4F.x.toFixed(2)}, ${exit4F.y.toFixed(2)}, ${exit4F.z.toFixed(2)}])`,
          failures
        );
      }
    }

    // 8e. 2F & 4F Balustrade Boundary Containment
    console.log('[verify-scene] Testing 2F & 4F balustrade collision containment...');
    await evalJs(
      browser.send,
      `(() => {
        const app = window.__DREAM_APP__;
        app.setAutoLoop(false);
        app.setMode('stroll', { immediate: true });
        app.setCameraPose([0, 25.68, -5.0], [10, 25.68, -5.0], 54);
        app.controls.setCinematicOverride(false);
        app.stepFrame(1 / 30);
      })()`
    );
    await dispatchKey(browser.send, 'rawKeyDown', KEYS.W);
    const skybridgeBalRes = await evalJs(
      browser.send,
      `(() => {
        const app = window.__DREAM_APP__;
        for (let i = 0; i < 45; i++) app.stepFrame(1 / 30);
        const a = app.controls.getAnchorPosition();
        return { x: a.x, y: a.y, z: a.z };
      })()`
    );
    await dispatchKey(browser.send, 'keyUp', KEYS.W);
    assert(
      Math.abs(skybridgeBalRes.x) <= 1.35 && skybridgeBalRes.y >= 23.5,
      `4F skybridge balustrade contains player (x=${skybridgeBalRes.x.toFixed(2)}, y=${skybridgeBalRes.y.toFixed(2)})`,
      failures
    );

    await evalJs(
      browser.send,
      `(() => {
        const app = window.__DREAM_APP__;
        app.setMode('stroll', { immediate: true });
        app.setCameraPose([0, 9.68, 24.5], [0, 9.68, 0], 54);
        app.controls.setCinematicOverride(false);
        app.stepFrame(1 / 30);
      })()`
    );
    await dispatchKey(browser.send, 'rawKeyDown', KEYS.W);
    const mezz2FBalRes = await evalJs(
      browser.send,
      `(() => {
        const app = window.__DREAM_APP__;
        for (let i = 0; i < 45; i++) app.stepFrame(1 / 30);
        const a = app.controls.getAnchorPosition();
        return { x: a.x, y: a.y, z: a.z };
      })()`
    );
    await dispatchKey(browser.send, 'keyUp', KEYS.W);
    assert(
      mezz2FBalRes.z >= 21.6 && mezz2FBalRes.y >= 7.5,
      `2F void balustrade contains player (z=${mezz2FBalRes.z.toFixed(2)}, y=${mezz2FBalRes.y.toFixed(2)})`,
      failures
    );

    // 9. Capture 8 High-Res Landmark Screenshots for Visual Audit
    console.log(`[verify-scene] Capturing 8 landmark screenshots -> ${outDir}`);
    await evalJs(
      browser.send,
      `(() => {
        const app = window.__DREAM_APP__;
        app.setQualityTier('high');
        if (typeof app.setAutoLoop === 'function') app.setAutoLoop(false);
        if (typeof app.hideUIForCinema === 'function') app.hideUIForCinema(true);
        if (app.controls?.soulGroup) app.controls.soulGroup.visible = false;
      })()`
    );

    const landmarkViews = [
      {
        file: '01-atrium.png',
        pos: [0, 12.2, 31.5],
        look: [0, 8.4, -2.5],
        fov: 54
      },
      {
        file: '02-escalators.png',
        pos: [-5.6, 7.2, 4.8],
        look: [-15.8, 4.8, -0.5],
        fov: 48
      },
      {
        file: '03-garden.png',
        pos: [6.8, 3.2, 11.2],
        look: [0.0, 2.2, 0.0],
        fov: 50
      },
      {
        file: '04-train_roster.png',
        pos: [18.10, 1.82, -10.45],
        look: [21.31, 1.87, -10.45],
        fov: 62
      },
      {
        file: '05-cafe_bar.png',
        pos: [-14.95, 2.50, 15.85],
        look: [-21.50, 1.40, 21.85],
        fov: 56
      },
      {
        file: '06-couple_drinks.png',
        pos: [-21.5924, 1.40, 21.1112],
        look: [-21.0285, 1.32, 20.4535],
        fov: 46
      },
      {
        file: '07-drinks_closeup.png',
        pos: [-20.42, 1.38, 19.68],
        look: [-21.11, 1.24, 20.56],
        fov: 35
      },
      {
        file: '08-train_showcase.png',
        pos: [19.1, 2.30, 4.4],
        look: [22.8, 1.95, -5.0],
        fov: 48
      }
    ];

    for (const view of landmarkViews) {
      await evalJs(
        browser.send,
        `(() => {
          const app = window.__DREAM_APP__;
          app.setCameraPose(${JSON.stringify(view.pos)}, ${JSON.stringify(view.look)}, ${view.fov});
          if (typeof app.stepFrame === 'function') {
            app.stepFrame(1 / 30);
          } else {
            app.render(1 / 30);
          }
        })()`
      );
      await sleep(120);
      const shot = await browser.send('Page.captureScreenshot', { format: 'png' });
      const dest = path.join(outDir, view.file);
      fs.writeFileSync(dest, Buffer.from(shot.data, 'base64'));
      assert(fs.statSync(dest).size > 20_000, `Captured screenshot ${view.file} (${dest})`, failures);
    }

    // 10. Zero console/page/network errors throughout entire run
    assert(
      browser.consoleErrors.length === 0,
      `Zero console.error messages (count=${browser.consoleErrors.length}: ${browser.consoleErrors.slice(0, 3).join(' | ')})`,
      failures
    );
    assert(
      browser.pageErrors.length === 0,
      `Zero uncaught pageerror exceptions (count=${browser.pageErrors.length}: ${browser.pageErrors.slice(0, 3).join(' | ')})`,
      failures
    );
    assert(
      browser.networkFailures.length === 0,
      `Zero failed network requests / HTTP >= 400 (count=${browser.networkFailures.length}: ${browser.networkFailures.slice(0, 5).join(' | ')})`,
      failures
    );

    if (failures.length > 0) {
      console.error(`\n[verify-scene] FAILED (${failures.length} check(s) failed). Screenshots at: ${outDir}`);
      process.exitCode = 1;
    } else {
      console.log(`\n[verify-scene] PASS! All E2E checks passed. Screenshots saved to: ${outDir}`);
    }
  } finally {
    if (browser) await browser.close();
    if (preview) {
      try {
        preview.proc.kill();
      } catch {}
    }
    try {
      fs.rmSync(scratchProfileDir, { recursive: true, force: true });
    } catch {}
  }
}

main().catch((err) => {
  console.error('[verify-scene] FATAL:', err);
  process.exit(1);
});
