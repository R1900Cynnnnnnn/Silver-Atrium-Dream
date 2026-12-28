import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

/**
 * Sanitize & Master HDR buffer right before UnrealBloomPass:
 * - Heals any isolated MSAA edge NaN / Inf texels using finite 4-neighbor fallback
 * - Subtle linear-HDR toe grounding so shaded architectural recesses & contact crevices
 *   hold crisp, clean cool-silver depth while sunlit highlights soar cleanly
 * - Clamps HDR peak luminance to `uMaxHdr` so FP16 (65504) never overflows on D3D11.
 */
const SanitizeHDRShader = {
  name: 'SanitizeHDRShader',
  uniforms: {
    tDiffuse: { value: null },
    uMaxHdr: { value: 5.2 },
    uTexelSize: { value: new THREE.Vector2(1 / 1920, 1 / 1080) }
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uMaxHdr;
    uniform vec2 uTexelSize;
    varying vec2 vUv;

    bool isFiniteVec3(vec3 c) {
      return (c.r >= 0.0 && c.r < 60000.0) &&
             (c.g >= 0.0 && c.g < 60000.0) &&
             (c.b >= 0.0 && c.b < 60000.0);
    }

    void main() {
      vec3 c = texture2D(tDiffuse, vUv).rgb;
      if (!isFiniteVec3(c)) {
        vec3 acc = vec3(0.0);
        float w = 0.0;
        vec3 n1 = texture2D(tDiffuse, vUv + vec2(uTexelSize.x * 1.5, 0.0)).rgb;
        vec3 n2 = texture2D(tDiffuse, vUv - vec2(uTexelSize.x * 1.5, 0.0)).rgb;
        vec3 n3 = texture2D(tDiffuse, vUv + vec2(0.0, uTexelSize.y * 1.5)).rgb;
        vec3 n4 = texture2D(tDiffuse, vUv - vec2(0.0, uTexelSize.y * 1.5)).rgb;
        if (isFiniteVec3(n1)) { acc += min(n1, vec3(uMaxHdr)); w += 1.0; }
        if (isFiniteVec3(n2)) { acc += min(n2, vec3(uMaxHdr)); w += 1.0; }
        if (isFiniteVec3(n3)) { acc += min(n3, vec3(uMaxHdr)); w += 1.0; }
        if (isFiniteVec3(n4)) { acc += min(n4, vec3(uMaxHdr)); w += 1.0; }
        c = (w > 0.0) ? (acc / w) : vec3(0.65);
      } else {
        c = clamp(c, vec3(0.0), vec3(uMaxHdr));
      }

      // Preserve linear HDR dynamic range without darkening mid-dark architectural soffits
      gl_FragColor = vec4(clamp(c, vec3(0.0), vec3(uMaxHdr)), 1.0);
    }
  `
};

/**
 * Procedural High-Chiaroscuro Architectural HDR Environment Map via PMREMGenerator.
 * Combines cool silver-pewter nadir/lower-wall bounce with gleaming silver-white skylight
 * bays and a 60° pale-yellow sun portal so:
 *  - Downward-facing silver ceilings & mirror chrome undersides reflect clean cool pewter (never muddy black)
 *  - Mirror-polished chrome (vintage train) & brushed aluminum reflect dramatic metallic structure.
 */
function buildSilverAtriumEnvMap(renderer, sunDir, sunColor) {
  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();

  const envScene = new THREE.Scene();

  // 1. High-contrast architectural HDR dome
  const domeGeo = new THREE.SphereGeometry(90, 64, 36);
  const domeMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      uSunDir: { value: sunDir.clone().normalize() },
      uSunColor: { value: new THREE.Color(sunColor) }
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldDir = normalize(wp.xyz);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: /* glsl */ `
      varying vec3 vWorldDir;
      uniform vec3 uSunDir;
      uniform vec3 uSunColor;

      void main() {
        vec3 d = normalize(vWorldDir);
        float y = d.y;

        // Rich dark charcoal-pewter nadir/lower-wall vs bright cream-white skylight zenith for liquid mirror chrome
        vec3 nadirFloor = vec3(0.08, 0.10, 0.14);      // Rich dark charcoal-pewter floor reflection
        vec3 lowerWall = vec3(0.14, 0.17, 0.22);       // Architectural charcoal-pewter lower gallery
        vec3 upperSilver = vec3(0.76, 0.81, 0.91);     // Crisp silver-white upper atrium
        vec3 zenithSkylight = vec3(2.45, 2.52, 2.65);  // Bright cream-white skylight roof vault

        vec3 col;
        if (y >= 0.0) {
          col = mix(upperSilver, zenithSkylight, pow(y, 0.58));
          col = mix(lowerWall, col, smoothstep(0.0, 0.20, y));
        } else {
          col = mix(lowerWall, nadirFloor, pow(clamp(-y, 0.0, 1.0), 0.52));
        }

        // Broad architectural skylight bays (no high-frequency checkerboard noise)
        if (y > 0.10) {
          float bayWave = 0.5 + 0.5 * cos(d.z * 5.0 + d.x * 1.2);
          float bayMask = smoothstep(0.10, 0.50, y);
          float bayBright = smoothstep(0.45, 0.92, bayWave);
          float baySoftShade = 1.0 - smoothstep(0.05, 0.45, bayWave);
          col += vec3(0.65, 0.67, 0.70) * bayBright * bayMask;
          col *= (1.0 - 0.26 * baySoftShade * bayMask);
        }

        // Smooth mezzanine soffit & gallery horizon contrast
        float bandPattern = sin(y * 8.0);
        float horizonMask = exp(-abs(y) * 3.5);
        col += vec3(0.24, 0.26, 0.30) * smoothstep(0.35, 0.95, bandPattern) * horizonMask;
        col *= (1.0 - 0.28 * smoothstep(0.30, 0.95, -bandPattern) * horizonMask);

        // Medium-contrast broad architectural vertical piers around azimuth
        float azimuthMullion = 0.5 + 0.5 * cos(atan(d.z, d.x) * 8.0);
        float wallMask = exp(-abs(y - 0.06) * 2.8);
        col *= (1.0 - 0.30 * smoothstep(0.62, 0.98, azimuthMullion) * wallMask);

        // 60-degree pale-yellow directional sun lobe
        float sunDot = max(dot(d, normalize(uSunDir)), 0.0);
        vec3 paleSun = mix(vec3(1.0, 0.955, 0.78), uSunColor, 0.85);
        col += paleSun * pow(sunDot, 5.0) * 0.52;
        col += paleSun * pow(sunDot, 32.0) * 1.65;
        col += paleSun * pow(sunDot, 180.0) * 3.6;

        // Cool skylight counterbalance opposite the sun
        float antiSun = max(dot(d, normalize(vec3(-uSunDir.x, 0.45, -uSunDir.z))), 0.0);
        col += vec3(0.10, 0.16, 0.24) * pow(antiSun, 3.0);

        gl_FragColor = vec4(clamp(col, vec3(0.06), vec3(4.5)), 1.0);
      }
    `
  });
  const domeMesh = new THREE.Mesh(domeGeo, domeMat);
  envScene.add(domeMesh);

  // 2. Crisp 3D bright cream-white skylight roof bays + rich charcoal-pewter piers for mirror chrome
  const panelGeo = new THREE.PlaneGeometry(10, 56);
  const skylightPanelMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.75, 2.82, 2.95),
    side: THREE.DoubleSide
  });

  for (let i = -2; i <= 2; i++) {
    const strip = new THREE.Mesh(panelGeo, skylightPanelMat);
    strip.position.set(i * 14, 46, 0);
    strip.rotation.x = Math.PI * 0.5;
    envScene.add(strip);
  }

  // Warm 60° pale-yellow sun window portal card
  const sunPortalGeo = new THREE.PlaneGeometry(24, 30);
  const sunPortalMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xfff2c2).multiplyScalar(3.15),
    side: THREE.DoubleSide
  });
  const sunPortal = new THREE.Mesh(sunPortalGeo, sunPortalMat);
  sunPortal.position.copy(sunDir).multiplyScalar(64);
  sunPortal.lookAt(0, 0, 0);
  envScene.add(sunPortal);

  // Broad charcoal-pewter architectural piers & mezzanine soffit rings for crisp mirror-chrome contrast
  const ribGeo = new THREE.BoxGeometry(3.4, 54, 3.4);
  const ribMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.10, 0.12, 0.16) });
  for (let k = 0; k < 10; k++) {
    const ang = (k / 10) * Math.PI * 2 + 0.22;
    const rib = new THREE.Mesh(ribGeo, ribMat);
    rib.position.set(Math.cos(ang) * 54, 6, Math.sin(ang) * 54);
    envScene.add(rib);
  }

  const mezRingGeo = new THREE.TorusGeometry(53, 1.45, 8, 48);
  mezRingGeo.rotateX(Math.PI * 0.5);
  const mezRingMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.12, 0.15, 0.20) });
  const mezRingA = new THREE.Mesh(mezRingGeo, mezRingMat);
  mezRingA.position.y = -3.0;
  const mezRingB = new THREE.Mesh(mezRingGeo, mezRingMat);
  mezRingB.position.y = 10.5;
  const mezRingC = new THREE.Mesh(mezRingGeo, mezRingMat);
  mezRingC.position.y = -14.0;
  envScene.add(mezRingA, mezRingB, mezRingC);

  const envRT = pmrem.fromScene(envScene, 0.014, 0.1, 180);
  const envMap = envRT.texture;

  domeGeo.dispose();
  domeMat.dispose();
  panelGeo.dispose();
  skylightPanelMat.dispose();
  sunPortalGeo.dispose();
  sunPortalMat.dispose();
  ribGeo.dispose();
  ribMat.dispose();
  mezRingGeo.dispose();
  mezRingMat.dispose();
  pmrem.dispose();

  return { envMap, envRT };
}

/**
 * Dual-GPU Smart Quality Tiers:
 * CRITICAL: Even on `'low'` tier (integrated 2-CU AMD Radeon 610M / Intel UHD),
 * `sunLight.castShadow` is NEVER false — instead a 1024×1024 directional shadow map
 * is rendered ONCE when scene geometry mounts (`shadowStaticOnly: true`, costing 0.00 ms/frame
 * during gameplay while preserving the core 60° architectural sunlight/shadow split!).
 */
const QUALITY_TIERS = {
  low: {
    maxDpr: 1.0,
    samples: 0,
    shadowEnabled: true,
    shadowStaticOnly: true,
    shadowSize: 1024,
    shadowInterval: 0,
    shadowBias: -0.00046,
    shadowNormalBias: 0.028,
    bloomEnabled: false,
    bloomStrength: 0.0
  },
  medium: {
    maxDpr: 1.25,
    samples: 0,
    shadowEnabled: true,
    shadowStaticOnly: false,
    shadowSize: 2048,
    shadowInterval: 4,
    shadowBias: -0.00038,
    shadowNormalBias: 0.025,
    bloomEnabled: true,
    bloomStrength: 0.12
  },
  high: {
    maxDpr: 1.5,
    samples: 2,
    shadowEnabled: true,
    shadowStaticOnly: false,
    shadowSize: 4096,
    shadowInterval: 2,
    shadowBias: -0.00030,
    shadowNormalBias: 0.024,
    bloomEnabled: true,
    bloomStrength: 0.14
  }
};

function probeInitialQualityTier(renderer) {
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const raw = dbg
      ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)
      : gl.getParameter(gl.RENDERER);
    const r = String(raw || '').toLowerCase();
    if (!r) return 'medium';
    if (/radeon\(tm\) 610m|radeon\(tm\) graphics|uhd graphics|microsoft basic/i.test(r)) return 'low';
    if (/swiftshader|llvmpipe|software|mali-4|mali-t|adreno \(tm\) [2345]|intel\(r\) hd graphics [2345]/i.test(r)) {
      return 'low';
    }
    if (/rtx|gtx|radeon rx|radeon pro|arc a\d+|apple m[234] (pro|max|ultra)/i.test(r)) return 'high';
    return 'medium';
  } catch {
    return 'medium';
  }
}

export function createDreamSceneSetup(container, options = {}) {
  const width = container.clientWidth || window.innerWidth;
  const height = Math.max(1, container.clientHeight || window.innerHeight);

  // Renderer
  const renderer = new THREE.WebGLRenderer({
    antialias: false,
    powerPreference: 'high-performance',
    stencil: false
  });
  renderer.setSize(width, height);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.90;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.autoUpdate = false;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  container.appendChild(renderer.domElement);

  // Crystal-clear interior air with negligible atmospheric haze (zero milky fog washout)
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xeef2f7);
  scene.fog = new THREE.FogExp2(0xeef2f7, 0.0009);

  // Primary perspective camera
  const camera = new THREE.PerspectiveCamera(54, width / Math.max(height, 1), 0.08, 220);
  camera.position.set(0, 1.68, 25);

  // 60-degree pale cream-yellow directional sunlight (0xFFE99C, below ACES white saturation)
  const sunPos = new THREE.Vector3(32, 55.4, 10);
  const sunTargetPos = new THREE.Vector3(0, 2, 0);
  const sunDir = new THREE.Vector3().subVectors(sunPos, sunTargetPos).normalize();
  const sunColor = new THREE.Color(0xffe99c);

  // Procedural High-Chiaroscuro HDR PMREM Environment — ALWAYS active across all tiers
  const { envMap, envRT } = buildSilverAtriumEnvMap(renderer, sunDir, sunColor);
  scene.environment = envMap;
  if ('environmentIntensity' in scene) {
    scene.environmentIntensity = 0.78;
  }

  // Main 60° Directional Sun Light with tightly fitted [-34, 34] shadow frustum (ALWAYS castShadow = true!)
  const sunLight = new THREE.DirectionalLight(sunColor, 3.8);
  sunLight.position.copy(sunPos);
  sunLight.target.position.copy(sunTargetPos);
  sunLight.castShadow = true;

  sunLight.shadow.mapSize.set(1024, 1024);
  sunLight.shadow.camera.near = 16;
  sunLight.shadow.camera.far = 108;
  sunLight.shadow.camera.left = -34;
  sunLight.shadow.camera.right = 34;
  sunLight.shadow.camera.top = 34;
  sunLight.shadow.camera.bottom = -34;
  sunLight.shadow.bias = -0.00038;
  sunLight.shadow.normalBias = 0.025;
  sunLight.shadow.radius = 1.35;

  scene.add(sunLight);
  scene.add(sunLight.target);

  // Restrained cool sky/slate hemisphere fill so shaded halves hold crisp cool-silver slate (sRGB ~95-125)
  const hemiLight = new THREE.HemisphereLight(0xc8dcf2, 0x586578, 0.18);
  hemiLight.position.set(0, 34, 0);
  scene.add(hemiLight);

  // Subtle cool architectural counter-rim from (-X/-Z)
  const coolBounceLight = new THREE.DirectionalLight(0xc0d2e8, 0.12);
  coolBounceLight.position.set(-28, 18, -22);
  scene.add(coolBounceLight);

  // Gentle local warm cove accent in Southwest folded-corner café zone
  const cafeAmbientFill = new THREE.PointLight(0xfff0d4, 0.30, 19, 1.85);
  cafeAmbientFill.position.set(-20.5, 3.3, 20.0);
  scene.add(cafeAmbientFill);

  // Adaptive Quality State
  const maxSupportedSamples = renderer.capabilities.isWebGL2
    ? (renderer.capabilities.maxSamples || 0)
    : 0;

  let selectedTier = 'auto';
  let activeTier = probeInitialQualityTier(renderer);
  const onQualityChange = typeof options.onQualityChange === 'function' ? options.onQualityChange : null;

  const frameWindow = [];
  const FRAME_WINDOW_SIZE = 60;
  const STEP_DOWN_AVG_MS = 36.0;
  const WARMUP_GRACE_MS = 2500;
  const STEP_DOWN_COOLDOWN_MS = 8000;
  let hasStartedFrameLoop = false;
  let measureGraceUntilTs = performance.now() + WARMUP_GRACE_MS;
  let lastAutoStepDownTs = performance.now();

  let internalFrameIdx = 0;
  let shadowCalledThisFrame = false;
  let forceShadowNextFrame = true;
  let lastStaticShadowTopology = -1;

  function computeShallowSceneTopology() {
    let sig = scene.children.length;
    for (let i = 0; i < scene.children.length; i++) {
      const ch = scene.children[i];
      sig += (ch.children ? ch.children.length : 0) * 17;
      for (let j = 0; j < (ch.children ? ch.children.length : 0); j++) {
        sig += (ch.children[j].children ? ch.children[j].children.length : 0) * 3;
      }
    }
    return sig;
  }

  function handleVisibilityChange() {
    frameWindow.length = 0;
    measureGraceUntilTs = performance.now() + WARMUP_GRACE_MS;
  }

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', handleVisibilityChange);
  }

  function getTargetSamplesForTier(tierName) {
    const cfg = QUALITY_TIERS[tierName] || QUALITY_TIERS.medium;
    if (cfg.samples <= 0 || maxSupportedSamples < 2) return 0;
    return Math.min(cfg.samples, maxSupportedSamples);
  }

  function getEffectiveDpr(tierName) {
    const cfg = QUALITY_TIERS[tierName] || QUALITY_TIERS.medium;
    return Math.min(window.devicePixelRatio || 1, cfg.maxDpr);
  }

  function createHalfFloatRT(w, h, pr, samples) {
    return new THREE.WebGLRenderTarget(
      Math.max(1, Math.floor(w * pr)),
      Math.max(1, Math.floor(h * pr)),
      {
        type: THREE.HalfFloatType,
        samples
      }
    );
  }

  const initPr = getEffectiveDpr(activeTier);
  renderer.setPixelRatio(initPr);

  const initialRT = createHalfFloatRT(width, height, initPr, getTargetSamplesForTier(activeTier));
  const composer = new EffectComposer(renderer, initialRT);

  let lastSceneDrawCalls = 0;
  let lastSceneTriangles = 0;

  const renderPass = new RenderPass(scene, camera);
  const origRenderPassRender = renderPass.render.bind(renderPass);
  renderPass.render = (ren, writeBuffer, readBuffer, deltaTime, maskActive) => {
    origRenderPassRender(ren, writeBuffer, readBuffer, deltaTime, maskActive);
    lastSceneDrawCalls = ren.info.render.calls;
    lastSceneTriangles = ren.info.render.triangles;
  };
  composer.addPass(renderPass);

  const sanitizePass = new ShaderPass(SanitizeHDRShader);
  composer.addPass(sanitizePass);

  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(width, height),
    0.15,
    0.46,
    0.92
  );
  composer.addPass(bloomPass);

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  let currentRTSamples = getTargetSamplesForTier(activeTier);

  function applyTierSettings(tierName, rebuildRT = true) {
    const cfg = QUALITY_TIERS[tierName] || QUALITY_TIERS.medium;
    const w = container.clientWidth || window.innerWidth;
    const h = Math.max(1, container.clientHeight || window.innerHeight);
    const pr = getEffectiveDpr(tierName);
    const nextSamples = getTargetSamplesForTier(tierName);

    // Preserve scene.environment & directional sun shadows on ALL tiers (including low!)
    scene.environment = envMap;

    sunLight.castShadow = true;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.autoUpdate = false;

    const targetShadowSize = Math.max(1024, cfg.shadowSize || 1024);
    sunLight.shadow.bias = cfg.shadowBias ?? -0.00046;
    sunLight.shadow.normalBias = cfg.shadowNormalBias ?? 0.023;

    if (
      sunLight.shadow.mapSize.width !== targetShadowSize ||
      sunLight.shadow.mapSize.height !== targetShadowSize
    ) {
      sunLight.shadow.mapSize.set(targetShadowSize, targetShadowSize);
      if (sunLight.shadow.map) {
        sunLight.shadow.map.dispose();
        sunLight.shadow.map = null;
      }
    }

    forceShadowNextFrame = true;
    lastStaticShadowTopology = -1;
    renderer.shadowMap.needsUpdate = true;

    // Bloom configuration
    bloomPass.enabled = cfg.bloomEnabled;
    bloomPass.strength = cfg.bloomStrength;

    // DPR + HalfFloatType RT sizing (never FloatType)
    renderer.setPixelRatio(pr);
    renderer.setSize(w, h);

    if (rebuildRT && nextSamples !== currentRTSamples) {
      currentRTSamples = nextSamples;
      const nextRT = createHalfFloatRT(w, h, pr, nextSamples);
      composer.reset(nextRT);
    }

    composer.setPixelRatio(pr);
    composer.setSize(w, h);

    sanitizePass.uniforms.uTexelSize.value.set(
      1 / Math.max(1, w * pr),
      1 / Math.max(1, h * pr)
    );
    bloomPass.resolution.set(w, h);
  }

  applyTierSettings(activeTier, false);

  function setQualityTier(tier) {
    const normalized = String(tier || 'auto').trim().toLowerCase();
    if (!['auto', 'low', 'medium', 'high'].includes(normalized)) {
      return getQualityTier();
    }
    selectedTier = normalized;
    const nextActive = normalized === 'auto' ? probeInitialQualityTier(renderer) : normalized;
    const changed = nextActive !== activeTier;
    activeTier = nextActive;
    frameWindow.length = 0;
    const now = performance.now();
    lastAutoStepDownTs = now;
    measureGraceUntilTs = now + WARMUP_GRACE_MS;
    applyTierSettings(activeTier, true);
    if (changed || onQualityChange) {
      onQualityChange?.(getQualityTier());
    }
    return getQualityTier();
  }

  function getQualityTier() {
    return {
      selected: selectedTier,
      active: activeTier
    };
  }

  function recordFrameTime(frameMs) {
    const now = performance.now();
    if (!hasStartedFrameLoop) {
      hasStartedFrameLoop = true;
      // Ignore the first 2.5 seconds after `ready` / rAF startup so shader compilation spikes never trigger downgrade
      measureGraceUntilTs = Math.max(measureGraceUntilTs, now + WARMUP_GRACE_MS);
      lastAutoStepDownTs = now;
      return;
    }

    if (typeof document !== 'undefined' && document.hidden) {
      frameWindow.length = 0;
      measureGraceUntilTs = now + WARMUP_GRACE_MS;
      return;
    }

    if (now < measureGraceUntilTs) {
      return;
    }

    if (typeof frameMs !== 'number' || !Number.isFinite(frameMs) || frameMs <= 0 || frameMs > 250) {
      return;
    }

    frameWindow.push(frameMs);
    if (frameWindow.length > FRAME_WINDOW_SIZE) {
      frameWindow.shift();
    }

    if (selectedTier !== 'auto' || activeTier === 'low' || frameWindow.length < FRAME_WINDOW_SIZE) {
      return;
    }

    if (now - lastAutoStepDownTs < STEP_DOWN_COOLDOWN_MS) {
      return;
    }

    let sum = 0;
    for (let i = 0; i < frameWindow.length; i++) {
      sum += frameWindow[i];
    }
    const avgMs = sum / frameWindow.length;

    // Require sustained > 36ms average over 60 frames; step down strictly one tier at a time (high -> medium -> low)
    if (avgMs > STEP_DOWN_AVG_MS) {
      const nextTier = activeTier === 'high' ? 'medium' : 'low';
      activeTier = nextTier;
      lastAutoStepDownTs = now;
      measureGraceUntilTs = now + WARMUP_GRACE_MS;
      frameWindow.length = 0;
      applyTierSettings(activeTier, true);
      onQualityChange?.(getQualityTier());
    }
  }

  function getPerformanceStats() {
    let avgFrameMs = 16.67;
    let p90FrameMs = 16.67;
    if (frameWindow.length > 0) {
      let sum = 0;
      for (let i = 0; i < frameWindow.length; i++) sum += frameWindow[i];
      avgFrameMs = sum / frameWindow.length;
      const sorted = frameWindow.slice().sort((a, b) => a - b);
      p90FrameMs = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))];
    }
    const fps = avgFrameMs > 0 ? Math.round((1000 / avgFrameMs) * 10) / 10 : 60;
    return {
      avgFrameMs: Math.round(avgFrameMs * 100) / 100,
      p90FrameMs: Math.round(p90FrameMs * 100) / 100,
      fps,
      drawCalls: lastSceneDrawCalls,
      triangles: lastSceneTriangles,
      tier: activeTier,
      selectedTier
    };
  }

  function updateShadowThrottled(frameIdx = internalFrameIdx) {
    shadowCalledThisFrame = true;
    const cfg = QUALITY_TIERS[activeTier] || QUALITY_TIERS.medium;
    if (!sunLight.castShadow) {
      sunLight.castShadow = true;
    }

    if (cfg.shadowStaticOnly) {
      // On 'low' tier (e.g. Radeon 610M), bake the 1024x1024 60° directional shadow map ONCE
      // after world assets finish mounting — 0.00 ms/frame runtime cost with full sun-split crispness!
      const topo = computeShallowSceneTopology();
      if (forceShadowNextFrame || topo !== lastStaticShadowTopology) {
        renderer.shadowMap.needsUpdate = true;
        forceShadowNextFrame = false;
        lastStaticShadowTopology = topo;
      }
      return;
    }

    const interval = Math.max(1, cfg.shadowInterval || 3);
    if (forceShadowNextFrame || frameIdx % interval === 0) {
      renderer.shadowMap.needsUpdate = true;
      forceShadowNextFrame = false;
    }
  }

  const maxAnisotropy = Math.min(renderer.capabilities.getMaxAnisotropy?.() || 8, 16);

  const shared = {
    renderer,
    camera,
    sunDir: sunDir.clone(),
    sunPos: sunPos.clone(),
    sunTarget: sunTargetPos.clone(),
    sunColor: sunColor.clone(),
    envMap,
    maxAnisotropy,
    stepPrototypes: null
  };

  function handleResize() {
    const w = container.clientWidth || window.innerWidth;
    const h = Math.max(1, container.clientHeight || window.innerHeight);
    const pr = getEffectiveDpr(activeTier);

    camera.aspect = w / h;
    camera.updateProjectionMatrix();

    renderer.setPixelRatio(pr);
    renderer.setSize(w, h);
    composer.setPixelRatio(pr);
    composer.setSize(w, h);
    sanitizePass.uniforms.uTexelSize.value.set(
      1 / Math.max(1, w * pr),
      1 / Math.max(1, h * pr)
    );
    bloomPass.resolution.set(w, h);
  }

  window.addEventListener('resize', handleResize);

  function render(dt = 0.016) {
    if (!shadowCalledThisFrame) {
      updateShadowThrottled(internalFrameIdx++);
    }
    shadowCalledThisFrame = false;
    composer.render(dt);
  }

  function dispose() {
    window.removeEventListener('resize', handleResize);
    if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
    }
    sanitizePass.dispose?.();
    bloomPass.dispose?.();
    outputPass.dispose?.();
    renderPass.dispose?.();
    composer.dispose();
    if (sunLight.shadow.map) {
      sunLight.shadow.map.dispose();
    }
    envRT.dispose();
    renderer.dispose();
  }

  return {
    renderer,
    scene,
    camera,
    composer,
    sanitizePass,
    bloomPass,
    sunLight,
    sunDir,
    sunColor,
    envMap,
    shared,
    setQualityTier,
    getQualityTier,
    getPerformanceStats,
    recordFrameTime,
    updateShadowThrottled,
    render,
    handleResize,
    dispose
  };
}
