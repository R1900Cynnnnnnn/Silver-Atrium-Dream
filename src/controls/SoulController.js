import * as THREE from 'three';

const EYE_HEIGHT = 1.68;
const PLAYER_RADIUS = 0.30;
const SOUL_SPHERE_RADIUS = 0.38;
const SPRING_ARM_CAM_RADIUS = 0.22;
const SPRING_ARM_MIN_DIST = 0.45;

const STROLL_SPEED = 4.35;
const STROLL_SPRINT_SPEED = 7.4;
const SOUL_SPEED = 7.4;
const SOUL_VERTICAL_SPEED = 5.2;

const DEFAULT_FOV = 54;
const MIN_STROLL_FOV = 30;
const MAX_STROLL_FOV = 58;

const GRAVITY_ACCEL = 20.0;
const MAX_FALL_SPEED = 16.5;

const ESC_Z_CURVE_BOT = -10.2;
const ESC_Z_SLOPE_BOT = -8.4;
const ESC_Z_SLOPE_TOP = 8.4;
const ESC_Z_CURVE_TOP = 10.2;
const ESC_CURVE_LEN = 1.8;
const ESC_UNIT_SLOPE = 1.0 / (16.8 + ESC_CURVE_LEN); // 1 / 18.6

function smootherstep01(t) {
  const x = Math.max(0, Math.min(1, t));
  return x * x * x * (x * (x * 6 - 15) + 10);
}

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / Math.max(1e-6, edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function vec3FromAny(v, fallback = new THREE.Vector3()) {
  if (!v) return fallback ? fallback.clone() : null;
  if (v.isVector3) return v.clone();
  if (Array.isArray(v)) return new THREE.Vector3(v[0] ?? 0, v[1] ?? 0, v[2] ?? 0);
  if (typeof v === 'object' && 'x' in v) return new THREE.Vector3(v.x ?? 0, v.y ?? 0, v.z ?? 0);
  return fallback ? fallback.clone() : null;
}

/**
 * Exact piecewise parabolic escalator step-surface elevation across z in [-12.5, +12.5]:
 * - Flat horizontal runouts: [-12.5, -10.2] & [+10.2, +12.5]
 * - Smooth quadratic transitions: [-10.2, -8.4] & [+8.4, +10.2]
 * - Linear incline: [-8.4, +8.4]
 * - Step tread surface offset feathered flush to 0.0m across the comb plates (±12.55m).
 */
function evaluateEscalatorSurfaceY(lane, z) {
  if (typeof lane.getStepSurfaceY === 'function') {
    const customY = lane.getStepSurfaceY(z);
    if (typeof customY === 'number' && Number.isFinite(customY)) {
      return customY;
    }
  }

  const yNeg = lane.dirZ >= 0 ? lane.yStart : lane.yEnd;
  const yPos = lane.dirZ >= 0 ? lane.yEnd : lane.yStart;

  let u = 0;
  let slopeRatio = 0;

  if (z <= ESC_Z_CURVE_BOT) {
    u = 0;
    slopeRatio = 0;
  } else if (z >= ESC_Z_CURVE_TOP) {
    u = 1;
    slopeRatio = 0;
  } else if (z < ESC_Z_SLOPE_BOT) {
    const dz = z - ESC_Z_CURVE_BOT;
    u = 0.5 * ESC_UNIT_SLOPE * (dz * dz) / ESC_CURVE_LEN;
    slopeRatio = dz / ESC_CURVE_LEN;
  } else if (z <= ESC_Z_SLOPE_TOP) {
    u = 0.5 * ESC_UNIT_SLOPE * ESC_CURVE_LEN + ESC_UNIT_SLOPE * (z - ESC_Z_SLOPE_BOT);
    slopeRatio = 1;
  } else {
    const dz = ESC_Z_CURVE_TOP - z;
    u = 1 - 0.5 * ESC_UNIT_SLOPE * (dz * dz) / ESC_CURVE_LEN;
    slopeRatio = dz / ESC_CURVE_LEN;
  }

  const baseY = yNeg + (yPos - yNeg) * u;
  const combFeather = 1 - smoothstep(11.8, 12.55, Math.abs(z));
  const treadProudness = (0.0525 + 0.062 * slopeRatio) * combFeather;
  return baseY + treadProudness;
}

/**
 * Ray-segment [origin -> origin + dir * maxDist] vs expanded AABB slab intersection.
 * Returns clamped hit distance in [0, maxDist], or maxDist if no occlusion.
 */
function intersectSegmentExpandedBox(origin, dir, maxDist, box, pad) {
  const minX = box.minX - pad;
  const maxX = box.maxX + pad;
  const minY = box.minY - pad;
  const maxY = box.maxY + pad;
  const minZ = box.minZ - pad;
  const maxZ = box.maxZ + pad;

  let tMin = 0;
  let tMax = maxDist;

  // X slab
  if (Math.abs(dir.x) < 1e-7) {
    if (origin.x < minX || origin.x > maxX) return maxDist;
  } else {
    const inv = 1 / dir.x;
    let t1 = (minX - origin.x) * inv;
    let t2 = (maxX - origin.x) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return maxDist;
  }

  // Y slab
  if (Math.abs(dir.y) < 1e-7) {
    if (origin.y < minY || origin.y > maxY) return maxDist;
  } else {
    const inv = 1 / dir.y;
    let t1 = (minY - origin.y) * inv;
    let t2 = (maxY - origin.y) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return maxDist;
  }

  // Z slab
  if (Math.abs(dir.z) < 1e-7) {
    if (origin.z < minZ || origin.z > maxZ) return maxDist;
  } else {
    const inv = 1 / dir.z;
    let t1 = (minZ - origin.z) * inv;
    let t2 = (maxZ - origin.z) * inv;
    if (t1 > t2) {
      const tmp = t1;
      t1 = t2;
      t2 = tmp;
    }
    tMin = Math.max(tMin, t1);
    tMax = Math.min(tMax, t2);
    if (tMin > tMax) return maxDist;
  }

  // If anchor sits right on the outer padded skin of a box it was pushed out of,
  // ignore grazing outward rays where midpoint of [tMin, tMax] is behind/at 0.
  if (tMin <= 1e-4) {
    const cx = THREE.MathUtils.clamp(origin.x, box.minX, box.maxX);
    const cy = THREE.MathUtils.clamp(origin.y, box.minY, box.maxY);
    const cz = THREE.MathUtils.clamp(origin.z, box.minZ, box.maxZ);
    const toBoxX = cx - origin.x;
    const toBoxY = cy - origin.y;
    const toBoxZ = cz - origin.z;
    if (toBoxX * dir.x + toBoxY * dir.y + toBoxZ * dir.z <= 0) {
      return maxDist;
    }
  }

  return Math.max(0, tMin);
}

/**
 * Sculptural, high-readability ethereal wandering soul form (Journey / Sky gallery aesthetic):
 * - Deep-indigo / twilight-slate inner refraction core so silhouette reads unmistakably
 *   against sunlit silver walls & frosted glass (>45% contrast, zero tacky neon)
 * - Cool celeste-silver thin-film interference mid-band + warm iridescent champagne-gold Fresnel rim
 * - Faceted sapphire-slate inner harmonic crystal + champagne filigree halo & silk ribbons.
 */
function createWanderingSoulAvatar() {
  const root = new THREE.Group();
  root.name = 'WanderingSoulAvatar';
  root.visible = false;

  // 1. Tapered poised vertical spindle mantle (LatheGeometry)
  const profile = [];
  const steps = 32;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = (t - 0.5) * 1.28;
    const swell = Math.sin(Math.pow(t, 0.76) * Math.PI);
    const pinch = 1.0 - 0.20 * Math.cos(t * Math.PI * 2.0);
    const r = Math.max(0.004, 0.175 * Math.pow(swell, 1.22) * pinch);
    profile.push(new THREE.Vector2(r, y));
  }
  const vesselGeo = new THREE.LatheGeometry(profile, 40);

  const vesselUniforms = {
    uTime: { value: 0 },
    uOpacity: { value: 0 },
    uDeepCoreColor: { value: new THREE.Color(0x1f2d46) },
    uCelesteColor: { value: new THREE.Color(0x8cb8df) },
    uChampagneRim: { value: new THREE.Color(0xffe19c) }
  };

  const vesselMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
    blending: THREE.NormalBlending,
    uniforms: vesselUniforms,
    vertexShader: /* glsl */ `
      uniform float uTime;
      varying vec3 vNormalWorld;
      varying vec3 vViewDir;
      varying float vLocalY;

      void main() {
        vLocalY = position.y;
        vec3 pos = position;
        float wave = sin(position.y * 5.2 - uTime * 2.1) * 0.008;
        pos.xz *= (1.0 + wave);

        vec4 worldPos = modelMatrix * vec4(pos, 1.0);
        vNormalWorld = normalize(mat3(modelMatrix) * normal);
        vViewDir = normalize(cameraPosition - worldPos.xyz);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform float uOpacity;
      uniform vec3 uDeepCoreColor;
      uniform vec3 uCelesteColor;
      uniform vec3 uChampagneRim;
      varying vec3 vNormalWorld;
      varying vec3 vViewDir;
      varying float vLocalY;

      void main() {
        vec3 n = normalize(vNormalWorld);
        if (!gl_FrontFacing) n = -n;
        float ndv = clamp(dot(n, normalize(vViewDir)), 0.0, 1.0);
        float fresnel = pow(1.0 - ndv, 1.85);
        float midIridescence = smoothstep(0.18, 0.62, 1.0 - ndv) * (1.0 - smoothstep(0.68, 0.96, 1.0 - ndv));

        // Subtle thin-film celeste/champagne phase shimmer
        float filmWave = 0.5 + 0.5 * sin(ndv * 7.0 + vLocalY * 4.2 - uTime * 1.6);
        vec3 iridBand = mix(uCelesteColor, uChampagneRim * 1.05, filmWave * 0.45);

        // Deep indigo-slate refraction interior -> cool celeste silver -> luminous champagne-gold rim
        vec3 baseCol = mix(uDeepCoreColor, iridBand, midIridescence * 0.85);
        vec3 col = mix(baseCol, uChampagneRim * 1.32, fresnel);

        float tipFade = smoothstep(0.65, 0.24, abs(vLocalY));
        float verticalVelvet = 0.92 + 0.08 * sin(vLocalY * 7.5 - uTime * 2.2);
        col *= verticalVelvet;

        // Solid readable inner core alpha (~0.56) rising to crisp ~0.88 Fresnel rim
        float alpha = (0.54 + 0.36 * fresnel) * (0.42 + 0.58 * tipFade) * uOpacity;
        gl_FragColor = vec4(col, clamp(alpha, 0.0, 0.92));
      }
    `
  });

  const vesselMesh = new THREE.Mesh(vesselGeo, vesselMat);
  root.add(vesselMesh);

  // 2. Deep sapphire-slate inner refraction jewel + warm champagne-gold prism cage
  const coreGeo = new THREE.OctahedronGeometry(0.082, 0);
  coreGeo.scale(0.84, 1.72, 0.84);
  const coreMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0x182338),
    transparent: true,
    opacity: 0,
    depthWrite: false
  });
  const coreMesh = new THREE.Mesh(coreGeo, coreMat);
  coreMesh.position.y = 0.05;
  root.add(coreMesh);

  const prismGeo = new THREE.OctahedronGeometry(0.096, 0);
  prismGeo.scale(0.90, 1.80, 0.90);
  const prismMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xf6cf82),
    wireframe: true,
    transparent: true,
    opacity: 0,
    depthWrite: false
  });
  const prismMesh = new THREE.Mesh(prismGeo, prismMat);
  prismMesh.position.y = 0.05;
  root.add(prismMesh);

  const haloGeo = new THREE.TorusGeometry(0.17, 0.0055, 12, 64);
  const haloMat = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0xe5b968),
    transparent: true,
    opacity: 0,
    depthWrite: false
  });
  const haloMesh = new THREE.Mesh(haloGeo, haloMat);
  haloMesh.position.y = 0.43;
  haloMesh.rotation.x = Math.PI * 0.5;
  root.add(haloMesh);

  // 3. Dual counter-revolving champagne & celeste-slate helical ribbons (NormalBlending for silver contrast)
  function buildHelixRibbon(phaseOffset, radiusScale, turns, colorHex) {
    const pts = [];
    const count = 64;
    for (let i = 0; i <= count; i++) {
      const t = i / count;
      const y = (t - 0.5) * 1.34;
      const envelope = Math.sin(t * Math.PI);
      const r = (0.095 + 0.235 * envelope) * radiusScale;
      const ang = t * Math.PI * 2.0 * turns + phaseOffset;
      pts.push(new THREE.Vector3(Math.cos(ang) * r, y, Math.sin(ang) * r));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const geo = new THREE.TubeGeometry(curve, 80, 0.0085, 8, false);
    const mat = new THREE.MeshBasicMaterial({
      color: new THREE.Color(colorHex),
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.NormalBlending
    });
    return new THREE.Mesh(geo, mat);
  }

  const ribbonA = buildHelixRibbon(0, 1.0, 1.35, 0xe8be6e);
  const ribbonB = buildHelixRibbon(Math.PI, 0.88, -1.15, 0x5c7da3);
  root.add(ribbonA, ribbonB);

  // 4. Drifting champagne-gold & twilight-celeste motes
  const moteCount = 28;
  const motePositions = new Float32Array(moteCount * 3);
  const moteSeeds = new Float32Array(moteCount);
  for (let i = 0; i < moteCount; i++) {
    const a = (i / moteCount) * Math.PI * 2;
    const r = 0.19 + (i % 5) * 0.07;
    motePositions[i * 3] = Math.cos(a) * r;
    motePositions[i * 3 + 1] = ((i / moteCount) - 0.5) * 1.32;
    motePositions[i * 3 + 2] = Math.sin(a) * r;
    moteSeeds[i] = i * 1.37;
  }
  const moteGeo = new THREE.BufferGeometry();
  moteGeo.setAttribute('position', new THREE.BufferAttribute(motePositions, 3));
  moteGeo.setAttribute('aSeed', new THREE.BufferAttribute(moteSeeds, 1));

  const moteMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uTime: { value: 0 },
      uOpacity: { value: 0 },
      uPixelRatio: { value: Math.min(window.devicePixelRatio || 1, 2) }
    },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime;
      uniform float uPixelRatio;
      varying float vAlpha;
      varying float vTint;

      void main() {
        vec3 p = position;
        float t = uTime * 0.82 + aSeed;
        p.x += sin(t * 1.3) * 0.085;
        p.z += cos(t * 1.1) * 0.085;
        p.y = mod(p.y + 0.75 + uTime * 0.16 + aSeed * 0.05, 1.5) - 0.75;
        vAlpha = smoothstep(0.75, 0.2, abs(p.y));
        vTint = fract(aSeed * 0.618);

        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_PointSize = (11.5 * uPixelRatio) / max(0.4, -mv.z);
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uOpacity;
      varying float vAlpha;
      varying float vTint;
      void main() {
        vec2 uv = gl_PointCoord - 0.5;
        float d = length(uv) * 2.0;
        if (d > 1.0) discard;
        float soft = pow(1.0 - d, 1.8);
        vec3 champagne = vec3(0.88, 0.68, 0.32);
        vec3 slateCeleste = vec3(0.28, 0.42, 0.60);
        vec3 c = mix(champagne, slateCeleste, step(0.58, vTint));
        gl_FragColor = vec4(c, soft * vAlpha * uOpacity * 0.78);
      }
    `
  });
  const motes = new THREE.Points(moteGeo, moteMat);
  root.add(motes);

  // Subtle warm champagne aura light
  const soulLight = new THREE.PointLight(0xffe7ad, 0, 6.5, 1.8);
  root.add(soulLight);

  function updateAvatar(elapsed, dt, opacity, velocity) {
    const safeOpacity = opacity <= 0.006 ? 0 : opacity;
    vesselUniforms.uTime.value = elapsed;
    vesselUniforms.uOpacity.value = safeOpacity;
    moteMat.uniforms.uTime.value = elapsed;
    moteMat.uniforms.uOpacity.value = safeOpacity;

    coreMat.opacity = safeOpacity * 0.84;
    prismMat.opacity = safeOpacity * 0.58;
    haloMat.opacity = safeOpacity * 0.72;
    ribbonA.material.opacity = safeOpacity * 0.68;
    ribbonB.material.opacity = safeOpacity * 0.56;
    soulLight.intensity = safeOpacity * 0.45;

    root.visible = safeOpacity > 0;
    if (!root.visible) return;

    vesselMesh.position.y = Math.sin(elapsed * 1.9) * 0.045;
    coreMesh.position.y = 0.05 + Math.sin(elapsed * 1.9 + 0.4) * 0.05;
    coreMesh.rotation.y = elapsed * 0.9;
    prismMesh.position.copy(coreMesh.position);
    prismMesh.rotation.y = -elapsed * 0.65;

    haloMesh.position.y = 0.43 + Math.sin(elapsed * 1.9 - 0.3) * 0.04;
    haloMesh.rotation.x = Math.PI * 0.5 + Math.sin(elapsed * 1.2) * 0.14;
    haloMesh.rotation.y = Math.cos(elapsed * 0.95) * 0.14;

    ribbonA.rotation.y = elapsed * 0.68;
    ribbonB.rotation.y = -elapsed * 0.54;

    if (velocity) {
      const targetTiltZ = THREE.MathUtils.clamp(-velocity.x * 0.032, -0.18, 0.18);
      const targetTiltX = THREE.MathUtils.clamp(velocity.z * 0.032, -0.18, 0.18);
      const blend = 1 - Math.exp(-6 * dt);
      root.rotation.z = THREE.MathUtils.lerp(root.rotation.z, targetTiltZ, blend);
      root.rotation.x = THREE.MathUtils.lerp(root.rotation.x, targetTiltX, blend);
    }
  }

  function disposeAvatar() {
    vesselGeo.dispose();
    vesselMat.dispose();
    coreGeo.dispose();
    coreMat.dispose();
    prismGeo.dispose();
    prismMat.dispose();
    haloGeo.dispose();
    haloMat.dispose();
    ribbonA.geometry.dispose();
    ribbonA.material.dispose();
    ribbonB.geometry.dispose();
    ribbonB.material.dispose();
    moteGeo.dispose();
    moteMat.dispose();
    soulLight.dispose?.();
  }

  return { group: root, updateAvatar, dispose: disposeAvatar };
}

const DEFAULT_LANDMARKS = [
  {
    id: 'atrium-overview',
    key: '1',
    name: 'Grand Silver Atrium',
    position: new THREE.Vector3(0, 12.2, 31.5),
    target: new THREE.Vector3(0, 8.4, -2.5),
    fov: 54,
    mode: 'soul'
  },
  {
    id: 'sun-split-escalators',
    key: '2',
    name: 'Sun-Split Escalators',
    position: new THREE.Vector3(-5.8, 7.2, 13.8),
    target: new THREE.Vector3(-16.0, 5.6, -0.8),
    mode: 'soul'
  },
  {
    id: 'elevator-garden',
    key: '3',
    name: 'Central Elevator & Botanical Garden',
    position: new THREE.Vector3(6.8, 1.68, 9.6),
    target: new THREE.Vector3(0, 4.0, 0),
    mode: 'stroll'
  },
  {
    id: 'vintage-train',
    key: '4',
    name: 'Mirror-Polished Vintage Train',
    position: new THREE.Vector3(15.6, 1.68, -5.2),
    target: new THREE.Vector3(22.2, 2.05, -10.5),
    mode: 'stroll'
  },
  {
    id: 'folded-cafe',
    key: '5',
    name: 'Folded-Corner Coffee Bar',
    position: new THREE.Vector3(-14.95, 2.50, 15.85),
    target: new THREE.Vector3(-21.50, 1.40, 21.85),
    fov: 56,
    mode: 'stroll'
  },
  {
    id: 'couple-drinks',
    key: '6',
    name: 'Couple & Layered Drinks',
    position: new THREE.Vector3(-21.5924, 1.40, 21.1112),
    target: new THREE.Vector3(-21.0285, 1.32, 20.4535),
    fov: 46,
    mode: 'soul'
  },
  {
    id: 'train-roster',
    key: '7',
    name: 'Train Engraved Roster',
    position: new THREE.Vector3(18.45, 1.68, -10.25),
    target: new THREE.Vector3(21.31, 1.87, -10.45),
    mode: 'stroll'
  }
];

export function createSoulController({
  camera,
  scene,
  domElement,
  shared = null,
  onFirstMove = null,
  onModeChange = null,
  onVirtualLookChange = null,
  isReady = () => true,
  isOverlayOpen = () => false
}) {
  const soulAvatar = createWanderingSoulAvatar();
  scene.add(soulAvatar.group);

  let mode = 'stroll'; // 'stroll' | 'soul'
  let soulBlend = 0;
  let avatarManualVisible = true;
  let suppressSoulAtLandmark = false;
  let hasMovedOnce = false;

  // Spatial anchor & vertical physics
  const anchor = new THREE.Vector3(0, 0, 23.5);
  const velocity = new THREE.Vector3();
  let currentGroundY = 0;
  let verticalOffset = 0;
  let verticalVelY = 0;
  let currentStrollSpeed = STROLL_SPEED;
  let stridePhase = 0;

  // Seamless transition states (guaranteed 0.000m frame-1 delta)
  const SOUL_PULL_DURATION = 0.55;
  let soulPullTimer = SOUL_PULL_DURATION;
  let soulPullStartDist = 0;
  let soulLiftStart = 0;
  let springArmDist = 3.85;
  let strollTransition = null; // { elapsed, duration, offset: Vector3 }
  const cancelHorizResidue = new THREE.Vector3();

  // Look angles (YXZ order) & critically damped drag inertia
  let yaw = 0;
  let pitch = 0.04;
  let residualRoll = 0;
  let angVelYaw = 0;
  let angVelPitch = 0;
  let lastDragMoveTs = 0;

  // Optical FOV zoom state
  let targetFov = camera.fov || DEFAULT_FOV;
  let hasCustomLandmarkOrPoseFov = false;

  // Input flags
  const keys = {
    forward: false,
    backward: false,
    left: false,
    right: false,
    up: false,
    crouchDown: false,
    shift: false,
    lookLeft: false,
    lookRight: false,
    lookUp: false,
    lookDown: false
  };

  let isPointerLocked = false;
  let isVirtualFreeLook = false;
  let pointerLockFallbackTimer = null;
  let hasVirtualCursor = false;
  let lastVirtualX = 0;
  let lastVirtualY = 0;
  let virtualNormX = 0.5;
  let virtualNormY = 0.5;

  let isDragging = false;
  let activePointerId = null;
  let activeDragButton = -1;
  let captureTarget = null;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let dragMovedDistance = 0;

  let soulDistance = 3.85;
  let targetSoulDistance = 3.85;
  const SOUL_MIN_DIST = 2.4;
  const SOUL_MAX_DIST = 7.5;

  // Colliders, walkable decks, and escalator ride lanes
  const obstacleBoxes = [];
  const walkableDecks = [];
  const escalatorLanes = [
    { minX: -15.45, maxX: -14.25, minZ: -12.5, maxZ: 12.5, yStart: 0, yEnd: 8, dirZ: 1, speed: 0.65 },
    { minX: -17.75, maxX: -16.55, minZ: -12.5, maxZ: 12.5, yStart: 8, yEnd: 0, dirZ: -1, speed: 0.65 },
    { minX: 14.25, maxX: 15.45, minZ: -12.5, maxZ: 12.5, yStart: 0, yEnd: 8, dirZ: 1, speed: 0.65 },
    { minX: 16.55, maxX: 17.75, minZ: -12.5, maxZ: 12.5, yStart: 8, yEnd: 0, dirZ: -1, speed: 0.65 }
  ];
  let hasCustomEscalatorLanes = false;

  const landmarks = DEFAULT_LANDMARKS.map((l) => ({
    ...l,
    position: l.position.clone(),
    target: l.target.clone()
  }));

  let glide = null;
  let cinematicOverride = false;
  const lastAppliedPos = new THREE.Vector3();
  const lastAppliedQuat = new THREE.Quaternion();
  let hasAppliedOnce = false;

  const eulerTmp = new THREE.Euler(0, 0, 0, 'YXZ');
  const matTmp = new THREE.Matrix4();
  const vecTmpA = new THREE.Vector3();
  const vecTmpB = new THREE.Vector3();
  const vecTmpC = new THREE.Vector3();

  function applyAnglesToCamera() {
    eulerTmp.set(pitch, yaw, residualRoll, 'YXZ');
    camera.quaternion.setFromEuler(eulerTmp);
  }

  function syncAnglesFromLookTarget(fromPos, targetPos) {
    vecTmpA.subVectors(targetPos, fromPos);
    const len = vecTmpA.length();
    if (len < 1e-5) return;
    vecTmpA.divideScalar(len);
    yaw = Math.atan2(-vecTmpA.x, -vecTmpA.z);
    pitch = THREE.MathUtils.clamp(Math.asin(THREE.MathUtils.clamp(vecTmpA.y, -1, 1)), -1.36, 1.36);
    residualRoll = 0;
  }

  function syncAnglesFromCurrentQuaternion() {
    eulerTmp.setFromQuaternion(camera.quaternion, 'YXZ');
    yaw = eulerTmp.y;
    pitch = THREE.MathUtils.clamp(eulerTmp.x, -1.36, 1.36);
    residualRoll = eulerTmp.z;
  }

  // Initial pose looking inward across 1F botanical garden & soaring elevator toward sun-split atrium
  camera.position.set(anchor.x, anchor.y + EYE_HEIGHT, anchor.z);
  syncAnglesFromLookTarget(camera.position, new THREE.Vector3(0, 6.2, 0));
  applyAnglesToCamera();
  lastAppliedPos.copy(camera.position);
  lastAppliedQuat.copy(camera.quaternion);
  hasAppliedOnce = true;

  function markFirstMove() {
    if (!isReady()) return;
    if (!hasMovedOnce) {
      hasMovedOnce = true;
      if (typeof onFirstMove === 'function') onFirstMove();
    }
  }

  function setVirtualFreeLook(enabled) {
    const next = Boolean(enabled) && !isPointerLocked && !isOverlayOpen();
    if (isVirtualFreeLook === next) return;
    isVirtualFreeLook = next;
    hasVirtualCursor = false;
    domElement.classList.toggle('is-virtual-look', isVirtualFreeLook);
    if (typeof onVirtualLookChange === 'function') {
      onVirtualLookChange(isVirtualFreeLook);
    }
  }

  function hideSoulAvatarImmediate() {
    soulBlend = 0;
    soulAvatar.updateAvatar(0, 0.016, 0, velocity);
    soulAvatar.group.visible = false;
  }

  function getElevatorState() {
    const el = shared?.elevator;
    if (!el || typeof el.getCabFloorY !== 'function' || typeof el.isDockedAtFloor !== 'function') {
      return null;
    }
    const cx = el.centerX ?? 0;
    const cz = el.centerZ ?? 0;
    const cabRadius = el.cabRadius ?? 1.62;
    const shaftRadius = el.shaftRadius ?? 2.15;
    const portalHalfWidth = el.portalHalfWidth ?? 0.72;
    const cabFloorY = el.getCabFloorY();
    return { el, cx, cz, cabRadius, shaftRadius, portalHalfWidth, cabFloorY };
  }

  function isInsideElevatorCab(x, z, footY, elev = getElevatorState()) {
    if (!elev) return false;
    const r = Math.hypot(x - elev.cx, z - elev.cz);
    return r <= elev.cabRadius && Math.abs(footY - elev.cabFloorY) < 1.1;
  }

  /**
   * Resolves true physical floor below (x, z) using ONLY registered walkableDecks,
   * escalatorLanes, playable central elevator cab/portal, and ground y = 0.
   */
  function resolveFloorElevation(x, z, refY, stepUpTolerance = 0.85) {
    let bestY = 0;
    let bestEscalator = null;
    let inElevatorCab = false;

    // 1. Registered walkable mezzanine / turnaround landing / skybridge slabs
    for (let i = 0; i < walkableDecks.length; i++) {
      const deck = walkableDecks[i];
      if (x >= deck.minX && x <= deck.maxX && z >= deck.minZ && z <= deck.maxZ) {
        if (deck.surfaceY <= refY + stepUpTolerance && deck.surfaceY > bestY) {
          bestY = deck.surfaceY;
          bestEscalator = null;
        }
      }
    }

    // 2. Registered escalator step lanes (including comb-to-comb runouts & exit carry-through ±12.90m)
    const escStepUp = Math.max(stepUpTolerance, 1.15);
    for (let i = 0; i < escalatorLanes.length; i++) {
      const lane = escalatorLanes[i];
      if (x < lane.minX || x > lane.maxX) continue;

      const zMin = lane.dirZ < 0 ? Math.min(lane.minZ, -12.90) : Math.min(lane.minZ, -12.55);
      const zMax = lane.dirZ > 0 ? Math.max(lane.maxZ, 12.90) : Math.max(lane.maxZ, 12.55);
      if (z < zMin || z > zMax) continue;

      const laneY = evaluateEscalatorSurfaceY(lane, z);
      if (laneY <= refY + escStepUp && laneY >= bestY - 0.12) {
        bestY = laneY;
        bestEscalator = lane;
      }
    }

    // 3. Playable central elevator cab & North doorway threshold bridge
    const elev = getElevatorState();
    if (elev) {
      const dx = x - elev.cx;
      const dz = z - elev.cz;
      const r = Math.hypot(dx, dz);
      if (r <= elev.cabRadius && Math.abs(refY - elev.cabFloorY) < 1.1) {
        bestY = elev.cabFloorY;
        bestEscalator = null;
        inElevatorCab = true;
      } else if (
        r > elev.cabRadius &&
        r <= elev.shaftRadius + 0.35 &&
        dz < 0 &&
        Math.abs(dx) <= elev.portalHalfWidth + 0.18 &&
        elev.el.isDockedAtFloor(refY) &&
        Math.abs(refY - elev.cabFloorY) < 1.1
      ) {
        bestY = Math.max(bestY, elev.cabFloorY);
        bestEscalator = null;
      }
    }

    return { y: bestY, escalator: bestEscalator, inElevatorCab };
  }

  function resolveHorizontalCollisions(pos, groundY, prevInCab = false) {
    pos.x = THREE.MathUtils.clamp(pos.x, -36.4, 36.4);
    pos.z = THREE.MathUtils.clamp(pos.z, -42.2, 42.2);

    const bodyMinY = groundY + 0.28;
    const bodyMaxY = groundY + 1.62;

    for (let pass = 0; pass < 3; pass++) {
      for (let i = 0; i < obstacleBoxes.length; i++) {
        const b = obstacleBoxes[i];
        if (b.maxY <= bodyMinY || b.minY >= bodyMaxY) continue;

        const closestX = THREE.MathUtils.clamp(pos.x, b.minX, b.maxX);
        const closestZ = THREE.MathUtils.clamp(pos.z, b.minZ, b.maxZ);
        const dx = pos.x - closestX;
        const dz = pos.z - closestZ;
        const distSq = dx * dx + dz * dz;

        if (distSq < PLAYER_RADIUS * PLAYER_RADIUS) {
          if (distSq > 1e-8) {
            const dist = Math.sqrt(distSq);
            const push = PLAYER_RADIUS - dist;
            pos.x += (dx / dist) * push;
            pos.z += (dz / dist) * push;
          } else {
            const penLeft = Math.abs(pos.x - b.minX);
            const penRight = Math.abs(b.maxX - pos.x);
            const penFront = Math.abs(pos.z - b.minZ);
            const penBack = Math.abs(b.maxZ - pos.z);
            const minPen = Math.min(penLeft, penRight, penFront, penBack);
            if (minPen === penLeft) pos.x = b.minX - PLAYER_RADIUS;
            else if (minPen === penRight) pos.x = b.maxX + PLAYER_RADIUS;
            else if (minPen === penFront) pos.z = b.minZ - PLAYER_RADIUS;
            else pos.z = b.maxZ + PLAYER_RADIUS;
          }
        }
      }
    }

    // Playable elevator cab & North portal containment
    const elev = getElevatorState();
    if (elev) {
      const dx = pos.x - elev.cx;
      const dz = pos.z - elev.cz;
      const r = Math.hypot(dx, dz);
      const maxCabR = Math.max(0.2, elev.cabRadius - PLAYER_RADIUS);
      const inCabNow = r <= elev.cabRadius && Math.abs(groundY - elev.cabFloorY) < 1.1;

      if (prevInCab || inCabNow) {
        const cabDocked = elev.el.isDockedAtFloor(elev.cabFloorY);
        const portalExitClearWidth = Math.max(0.25, elev.portalHalfWidth - PLAYER_RADIUS * 0.35);
        const inNorthPortalCorridor = dz < -0.35 && Math.abs(dx) <= portalExitClearWidth;

        if (!cabDocked || !inNorthPortalCorridor) {
          if (r > maxCabR && r > 1e-6) {
            const scale = maxCabR / r;
            pos.x = elev.cx + dx * scale;
            pos.z = elev.cz + dz * scale;
          }
        }
      } else if (
        r > elev.cabRadius &&
        pos.z > elev.cz - 2.25 &&
        pos.z < elev.cz + elev.cabRadius &&
        Math.abs(dx) < 0.85
      ) {
        const canBoardAtFloor =
          elev.el.isDockedAtFloor(groundY) && Math.abs(groundY - elev.cabFloorY) < 1.1;
        if (!canBoardAtFloor && pos.z < elev.cz - 0.85) {
          pos.z = Math.min(pos.z, elev.cz - 2.25);
        }
      }
    }

    pos.x = THREE.MathUtils.clamp(pos.x, -36.4, 36.4);
    pos.z = THREE.MathUtils.clamp(pos.z, -42.2, 42.2);
  }

  function hasHorizontalPinchOverlap(pos, groundY, minClearance = PLAYER_RADIUS - 0.025) {
    const bodyMinY = groundY + 0.28;
    const bodyMaxY = groundY + 1.62;
    const minSq = minClearance * minClearance;
    for (let i = 0; i < obstacleBoxes.length; i++) {
      const b = obstacleBoxes[i];
      if (b.maxY <= bodyMinY || b.minY >= bodyMaxY) continue;
      const cx = THREE.MathUtils.clamp(pos.x, b.minX, b.maxX);
      const cz = THREE.MathUtils.clamp(pos.z, b.minZ, b.maxZ);
      const dx = pos.x - cx;
      const dz = pos.z - cz;
      if (dx * dx + dz * dz < minSq) {
        return true;
      }
    }
    return false;
  }

  /**
   * Ejects a 1F 'stroll' anchor out of the sealed barista pit behind the 3-segment folded bar counter
   * P0(-27.8,19.6) -> P1(-23.0,19.1) -> P2(-19.2,22.0) -> P3(-18.5,26.7) (e.g. after Landmark 6 -> Tab)
   * onto the open guest side of the counter so strollTransition glides smoothly onto walkable floor.
   */
  function ejectFromSealedBaristaPit(pos, groundY) {
    if (groundY >= 1.5) return false;
    const inBarEnvelope =
      pos.x >= -28.6 && pos.x <= -18.2 && pos.z >= 19.0 && pos.z <= 27.45;
    if (!inBarEnvelope) return false;

    // Outward guest-side signed distances to each convex folded counter segment
    // Seg 0: P0(-27.8, 19.6) -> P1(-23.0, 19.1), N0 = (0.103606, -0.994618)
    const s0 = (pos.x + 27.8) * 0.103606 + (pos.z - 19.6) * -0.994618;
    // Seg 1 (45° Hero Facet): P1(-23.0, 19.1) -> P2(-19.2, 22.0), N1 = (0.606635, -0.794980)
    const s1 = (pos.x + 23.0) * 0.606635 + (pos.z - 19.1) * -0.794980;
    // Seg 2: P2(-19.2, 22.0) -> P3(-18.5, 26.7), N2 = (0.989071, -0.147442)
    const s2 = (pos.x + 19.2) * 0.989071 + (pos.z - 22.0) * -0.147442;

    const behindCounterPolyline = s0 < 0.68 && s1 < 0.68 && s2 < 0.68;
    let ejected = false;

    if (behindCounterPolyline) {
      ejected = true;
      if (s0 > s1 && s0 >= s2 && pos.x < -23.1) {
        // Behind West bar wing -> project North onto open guest floor
        pos.z = 18.15;
        pos.x = THREE.MathUtils.clamp(pos.x, -27.2, -23.1);
      } else if (s2 > s1 && s2 > s0 && pos.z > 22.4) {
        // Behind South bar wing -> project East onto open guest floor
        pos.x = -17.60;
        pos.z = THREE.MathUtils.clamp(pos.z, 22.2, 26.4);
      } else {
        // Behind 45° Hero Facet (Landmark 6 / Couple & Drinks) -> project onto open guest floor (~-20.30, 19.45)
        const relX = pos.x - -21.10;
        const relZ = pos.z - 20.55;
        const tFacet = THREE.MathUtils.clamp(relX * 0.79498 + relZ * 0.60663, -1.65, 1.65);
        const nGuest = 1.38;
        pos.x = -21.10 + 0.79498 * tFacet + 0.60663 * nGuest;
        pos.z = 20.55 + 0.60663 * tFacet - 0.79498 * nGuest;
      }
    }

    resolveHorizontalCollisions(pos, groundY);
    if (hasHorizontalPinchOverlap(pos, groundY)) {
      ejected = true;
      pos.x = -20.30;
      pos.z = 19.45;
      resolveHorizontalCollisions(pos, groundY);
    }

    return ejected;
  }

  /**
   * 3D Sphere (radius 0.38m) collision against obstacleBoxes, walkableDecks slabs,
   * and atrium envelope X:[-36.8,36.8], Y:[0.8,31.5], Z:[-42.8,42.8].
   */
  function resolveSoulSphereCollisions(pos, vel, radius = SOUL_SPHERE_RADIUS) {
    pos.x = THREE.MathUtils.clamp(pos.x, -36.8, 36.8);
    pos.y = THREE.MathUtils.clamp(pos.y, 0.8, 31.5);
    pos.z = THREE.MathUtils.clamp(pos.z, -42.8, 42.8);

    const boxLists = [obstacleBoxes, walkableDecks];

    for (let pass = 0; pass < 3; pass++) {
      for (let listIdx = 0; listIdx < boxLists.length; listIdx++) {
        const list = boxLists[listIdx];
        for (let i = 0; i < list.length; i++) {
          const b = list[i];
          const cx = THREE.MathUtils.clamp(pos.x, b.minX, b.maxX);
          const cy = THREE.MathUtils.clamp(pos.y, b.minY, b.maxY);
          const cz = THREE.MathUtils.clamp(pos.z, b.minZ, b.maxZ);

          const dx = pos.x - cx;
          const dy = pos.y - cy;
          const dz = pos.z - cz;
          const distSq = dx * dx + dy * dy + dz * dz;

          if (distSq < radius * radius) {
            let nx = 0;
            let ny = 0;
            let nz = 0;
            if (distSq > 1e-8) {
              const dist = Math.sqrt(distSq);
              const push = radius - dist;
              nx = dx / dist;
              ny = dy / dist;
              nz = dz / dist;
              pos.x += nx * push;
              pos.y += ny * push;
              pos.z += nz * push;
            } else {
              const penMinX = Math.abs(pos.x - b.minX);
              const penMaxX = Math.abs(b.maxX - pos.x);
              const penMinY = Math.abs(pos.y - b.minY);
              const penMaxY = Math.abs(b.maxY - pos.y);
              const penMinZ = Math.abs(pos.z - b.minZ);
              const penMaxZ = Math.abs(b.maxZ - pos.z);
              const minPen = Math.min(penMinX, penMaxX, penMinY, penMaxY, penMinZ, penMaxZ);

              if (minPen === penMaxY) {
                pos.y = b.maxY + radius;
                ny = 1;
              } else if (minPen === penMinY) {
                pos.y = b.minY - radius;
                ny = -1;
              } else if (minPen === penMinX) {
                pos.x = b.minX - radius;
                nx = -1;
              } else if (minPen === penMaxX) {
                pos.x = b.maxX + radius;
                nx = 1;
              } else if (minPen === penMinZ) {
                pos.z = b.minZ - radius;
                nz = -1;
              } else {
                pos.z = b.maxZ + radius;
                nz = 1;
              }
            }

            if (vel) {
              const vn = vel.x * nx + vel.y * ny + vel.z * nz;
              if (vn < 0) {
                vel.x -= vn * nx;
                vel.y -= vn * ny;
                vel.z -= vn * nz;
              }
            }
          }
        }
      }
    }

    pos.x = THREE.MathUtils.clamp(pos.x, -36.8, 36.8);
    pos.y = THREE.MathUtils.clamp(pos.y, 0.8, 31.5);
    pos.z = THREE.MathUtils.clamp(pos.z, -42.8, 42.8);
  }

  /**
   * Casts segment from soul anchor -> desiredCamPos against obstacleBoxes, walkableDecks,
   * and atrium boundary planes to clamp effective spring-arm distance before clipping.
   */
  function computeSpringArmClearDistance(origin, desiredPos) {
    vecTmpC.subVectors(desiredPos, origin);
    const desiredLen = vecTmpC.length();
    if (desiredLen < 1e-5) return 0;

    vecTmpC.divideScalar(desiredLen);
    let safeDist = desiredLen;

    // 1. Atrium outer envelope bounds X:[-36.8,36.8], Y:[0.62,31.6], Z:[-42.8,42.8]
    if (vecTmpC.x > 1e-6) safeDist = Math.min(safeDist, Math.max(0, (36.8 - origin.x) / vecTmpC.x));
    else if (vecTmpC.x < -1e-6) safeDist = Math.min(safeDist, Math.max(0, (-36.8 - origin.x) / vecTmpC.x));

    if (vecTmpC.y > 1e-6) safeDist = Math.min(safeDist, Math.max(0, (31.6 - origin.y) / vecTmpC.y));
    else if (vecTmpC.y < -1e-6) safeDist = Math.min(safeDist, Math.max(0, (0.62 - origin.y) / vecTmpC.y));

    if (vecTmpC.z > 1e-6) safeDist = Math.min(safeDist, Math.max(0, (42.8 - origin.z) / vecTmpC.z));
    else if (vecTmpC.z < -1e-6) safeDist = Math.min(safeDist, Math.max(0, (-42.8 - origin.z) / vecTmpC.z));

    // 2. Analytical expanded-AABB ray cast against all obstacles & deck slabs
    for (let i = 0; i < obstacleBoxes.length; i++) {
      const hit = intersectSegmentExpandedBox(origin, vecTmpC, safeDist, obstacleBoxes[i], SPRING_ARM_CAM_RADIUS);
      if (hit < safeDist) safeDist = hit;
    }
    for (let i = 0; i < walkableDecks.length; i++) {
      const hit = intersectSegmentExpandedBox(origin, vecTmpC, safeDist, walkableDecks[i], SPRING_ARM_CAM_RADIUS);
      if (hit < safeDist) safeDist = hit;
    }

    const minAllowed = Math.min(SPRING_ARM_MIN_DIST, desiredLen);
    return Math.max(minAllowed, safeDist);
  }

  /**
   * Cancels any active landmark glide or cinematicOverride while locking live yaw, pitch,
   * anchor, floor elevation, and mode directly to the current world camera transform
   * with 0.000m 1-frame position delta and 0.000 rad angle snap.
   */
  function resumeManualControlFromCamera({ restoreDefaultFov = false } = {}) {
    if (!glide && !cinematicOverride) {
      if (restoreDefaultFov && hasCustomLandmarkOrPoseFov) {
        targetFov = DEFAULT_FOV;
        hasCustomLandmarkOrPoseFov = false;
      }
      return;
    }

    const prevGlide = glide;
    const wasGliding = Boolean(glide);
    glide = null;
    cinematicOverride = false;

    // 1. Extract live yaw, pitch, and roll directly from camera.quaternion
    syncAnglesFromCurrentQuaternion();

    // 2. Evaluate physical floor directly beneath current camera XZ
    const liveCamPos = camera.position.clone();
    const floorBelow = resolveFloorElevation(liveCamPos.x, liveCamPos.z, liveCamPos.y - EYE_HEIGHT);
    const heightAboveFloorEye = liveCamPos.y - (floorBelow.y + EYE_HEIGHT);

    const shouldEngageSoul =
      heightAboveFloorEye > 1.8 ||
      (wasGliding && prevGlide.targetMode === 'soul' && liveCamPos.y > EYE_HEIGHT + 1.8);

    const prevMode = mode;

    if (shouldEngageSoul) {
      mode = 'soul';
      suppressSoulAtLandmark = false;
      strollTransition = null;
      anchor.copy(liveCamPos);
      resolveSoulSphereCollisions(anchor, null, SOUL_SPHERE_RADIUS);
      cancelHorizResidue.subVectors(liveCamPos, anchor);
      soulPullStartDist = 0;
      soulLiftStart = 0;
      soulPullTimer = 0;
      springArmDist = 0;
      velocity.set(0, 0, 0);
    } else {
      mode = 'stroll';
      suppressSoulAtLandmark = false;
      anchor.set(liveCamPos.x, floorBelow.y, liveCamPos.z);
      const wasEjected = ejectFromSealedBaristaPit(anchor, floorBelow.y);
      resolveHorizontalCollisions(anchor, floorBelow.y);
      const settledFloor = resolveFloorElevation(anchor.x, anchor.z, floorBelow.y);
      currentGroundY = settledFloor.y;
      anchor.y = currentGroundY;

      stridePhase = 0;
      verticalVelY = 0;
      velocity.set(0, 0, 0);
      hideSoulAvatarImmediate();

      if (wasEjected) {
        cancelHorizResidue.set(0, 0, 0);
        verticalOffset = 0;
        const targetEye = new THREE.Vector3(anchor.x, anchor.y + EYE_HEIGHT, anchor.z);
        strollTransition = {
          elapsed: 0,
          duration: 0.60,
          offset: liveCamPos.clone().sub(targetEye)
        };
      } else {
        strollTransition = null;
        // Absorb any tiny collision push or vertical difference so frame-0 camera delta === 0.000m
        cancelHorizResidue.set(liveCamPos.x - anchor.x, 0, liveCamPos.z - anchor.z);
        verticalOffset = liveCamPos.y - (currentGroundY + EYE_HEIGHT);
      }
    }

    if (restoreDefaultFov && hasCustomLandmarkOrPoseFov) {
      targetFov = DEFAULT_FOV;
      hasCustomLandmarkOrPoseFov = false;
    }

    if (mode !== prevMode && typeof onModeChange === 'function') {
      onModeChange(mode);
    }
  }

  function cancelGlide() {
    if (glide) {
      resumeManualControlFromCamera({ restoreDefaultFov: false });
    }
  }

  function setMode(nextMode, { immediate = false } = {}) {
    if (nextMode !== 'stroll' && nextMode !== 'soul') return;
    if (glide || cinematicOverride) {
      resumeManualControlFromCamera({ restoreDefaultFov: false });
    }
    if (mode === nextMode && !immediate) {
      if (mode === 'soul' && suppressSoulAtLandmark) {
        suppressSoulAtLandmark = false;
        soulPullStartDist = 0;
        soulLiftStart = 0;
        soulPullTimer = 0;
        springArmDist = 0;
      }
      return;
    }

    const prevMode = mode;
    mode = nextMode;
    suppressSoulAtLandmark = false;

    if (mode === 'soul') {
      strollTransition = null;
      cancelHorizResidue.set(0, 0, 0);
      velocity.set(0, 0, 0);

      if (immediate) {
        soulBlend = 1;
        eulerTmp.set(pitch, yaw, 0, 'YXZ');
        vecTmpA.set(0, 0, -1).applyEuler(eulerTmp);
        anchor.copy(camera.position).addScaledVector(vecTmpA, soulDistance);
        anchor.y = Math.max(1.2, anchor.y - 0.45);
        resolveSoulSphereCollisions(anchor, null, SOUL_SPHERE_RADIUS);
        soulPullStartDist = soulDistance;
        soulLiftStart = 0.48;
        soulPullTimer = SOUL_PULL_DURATION;
        springArmDist = soulDistance;
      } else {
        // Seamless stroll -> soul: start anchor right at camera.position and ease pull-back 0 -> 3.85m over 0.55s
        anchor.copy(camera.position);
        resolveSoulSphereCollisions(anchor, null, SOUL_SPHERE_RADIUS);
        cancelHorizResidue.subVectors(camera.position, anchor);
        soulPullStartDist = 0;
        soulLiftStart = 0;
        soulPullTimer = 0;
        springArmDist = 0;
      }
    } else if (mode === 'stroll') {
      const startCamPos = camera.position.clone();
      const refX = prevMode === 'soul' ? anchor.x : startCamPos.x;
      const refZ = prevMode === 'soul' ? anchor.z : startCamPos.z;
      const refFootY = prevMode === 'soul' ? Math.max(0, anchor.y - 0.5) : Math.max(0, startCamPos.y - EYE_HEIGHT);

      const initialFloor = resolveFloorElevation(refX, refZ, refFootY);
      anchor.set(refX, initialFloor.y, refZ);
      ejectFromSealedBaristaPit(anchor, initialFloor.y);
      resolveHorizontalCollisions(anchor, initialFloor.y);
      const finalFloor = resolveFloorElevation(anchor.x, anchor.z, initialFloor.y);
      currentGroundY = finalFloor.y;
      anchor.y = currentGroundY;

      verticalOffset = 0;
      verticalVelY = 0;
      stridePhase = 0;
      velocity.set(0, 0, 0);
      cancelHorizResidue.set(0, 0, 0);
      hideSoulAvatarImmediate();

      if (immediate) {
        strollTransition = null;
        camera.position.set(anchor.x, anchor.y + EYE_HEIGHT, anchor.z);
        applyAnglesToCamera();
      } else {
        // Seamless soul -> stroll: interpolate camera over 0.60s from 3rd-person XYZ to resolved stroll eye XYZ
        const targetEye = new THREE.Vector3(anchor.x, anchor.y + EYE_HEIGHT, anchor.z);
        strollTransition = {
          elapsed: 0,
          duration: 0.60,
          offset: startCamPos.sub(targetEye)
        };
      }
    }

    if (typeof onModeChange === 'function') {
      onModeChange(mode);
    }
  }

  function toggleMode() {
    if (glide || cinematicOverride) {
      resumeManualControlFromCamera({ restoreDefaultFov: false });
    }
    markFirstMove();
    setMode(mode === 'stroll' ? 'soul' : 'stroll');
  }

  function addColliders(rawColliders = []) {
    if (!Array.isArray(rawColliders)) return;
    for (const raw of rawColliders) {
      if (!raw) continue;

      if (raw.type === 'escalator' || raw.isEscalator) {
        if (!hasCustomEscalatorLanes) {
          escalatorLanes.length = 0;
          hasCustomEscalatorLanes = true;
        }
        const minV = raw.min ? vec3FromAny(raw.min) : null;
        const maxV = raw.max ? vec3FromAny(raw.max) : null;
        if (minV && maxV) {
          escalatorLanes.push({
            minX: Math.min(minV.x, maxV.x),
            maxX: Math.max(minV.x, maxV.x),
            minZ: Math.min(minV.z, maxV.z),
            maxZ: Math.max(minV.z, maxV.z),
            yStart: raw.yStart ?? minV.y,
            yEnd: raw.yEnd ?? maxV.y,
            dirZ: raw.dirZ ?? -1,
            speed: raw.speed ?? 0.65,
            getStepSurfaceY: typeof raw.getStepSurfaceY === 'function' ? raw.getStepSurfaceY.bind(raw) : null
          });
        }
        continue;
      }

      let minV = null;
      let maxV = null;

      if (raw.isBox3) {
        minV = raw.min.clone();
        maxV = raw.max.clone();
      } else if (raw.box && raw.box.isBox3) {
        minV = raw.box.min.clone();
        maxV = raw.box.max.clone();
      } else if (raw.min && raw.max) {
        minV = vec3FromAny(raw.min);
        maxV = vec3FromAny(raw.max);
      } else if (raw.center && raw.size) {
        const c = vec3FromAny(raw.center);
        const s = vec3FromAny(raw.size);
        minV = new THREE.Vector3(c.x - s.x * 0.5, c.y - s.y * 0.5, c.z - s.z * 0.5);
        maxV = new THREE.Vector3(c.x + s.x * 0.5, c.y + s.y * 0.5, c.z + s.z * 0.5);
      } else if ('x' in raw && 'z' in raw && ('width' in raw || 'w' in raw || 'radius' in raw)) {
        if ('radius' in raw) {
          const r = raw.radius;
          const y0 = raw.minY ?? raw.y ?? 0;
          const y1 = raw.maxY ?? (y0 + (raw.height ?? 3));
          minV = new THREE.Vector3(raw.x - r, y0, raw.z - r);
          maxV = new THREE.Vector3(raw.x + r, y1, raw.z + r);
        } else {
          const hw = (raw.width ?? raw.w ?? 1) * 0.5;
          const hd = (raw.depth ?? raw.d ?? 1) * 0.5;
          const y0 = raw.minY ?? raw.y ?? 0;
          const y1 = raw.maxY ?? (y0 + (raw.height ?? raw.h ?? 2));
          minV = new THREE.Vector3(raw.x - hw, y0, raw.z - hd);
          maxV = new THREE.Vector3(raw.x + hw, y1, raw.z + hd);
        }
      } else if (raw.isObject3D) {
        const b = new THREE.Box3().setFromObject(raw);
        if (!b.isEmpty()) {
          minV = b.min;
          maxV = b.max;
        }
      }

      if (!minV || !maxV) continue;

      const box = {
        minX: Math.min(minV.x, maxV.x),
        maxX: Math.max(minV.x, maxV.x),
        minY: Math.min(minV.y, maxV.y),
        maxY: Math.max(minV.y, maxV.y),
        minZ: Math.min(minV.z, maxV.z),
        maxZ: Math.max(minV.z, maxV.z)
      };

      const thicknessY = box.maxY - box.minY;
      if (raw.walkable || raw.type === 'floor' || raw.type === 'mezzanine' || raw.type === 'platform') {
        walkableDecks.push({ ...box, surfaceY: box.maxY });
      } else if (thicknessY <= 0.65 && box.minY > 1.5 && (box.maxX - box.minX) > 3 && (box.maxZ - box.minZ) > 3) {
        walkableDecks.push({ ...box, surfaceY: box.maxY });
      } else {
        obstacleBoxes.push(box);
      }
    }
  }

  function clearColliders() {
    obstacleBoxes.length = 0;
    walkableDecks.length = 0;
  }

  function registerEscalatorLanes(lanes) {
    if (!Array.isArray(lanes) || lanes.length === 0) return;
    escalatorLanes.length = 0;
    hasCustomEscalatorLanes = true;
    for (const l of lanes) {
      escalatorLanes.push({
        ...l,
        getStepSurfaceY: typeof l.getStepSurfaceY === 'function' ? l.getStepSurfaceY.bind(l) : null
      });
    }
  }

  function mergeLandmarks(newLandmarks = []) {
    if (!Array.isArray(newLandmarks)) return;
    for (const lm of newLandmarks) {
      if (!lm) continue;
      const pos = vec3FromAny(lm.position || lm.cameraPos || lm.pos, null);
      const tgt = vec3FromAny(lm.target || lm.lookAt, null);
      if (!pos || !tgt) continue;

      const rawId = String(lm.id || lm.name || '').toLowerCase();
      let matchIdx = landmarks.findIndex((existing) => existing.id === lm.id);
      if (matchIdx === -1) {
        if (rawId.includes('roster') || rawId.includes('plaque') || rawId.includes('engineer') || rawId.includes('inscribed')) matchIdx = 6;
        else if (rawId.includes('couple') || rawId.includes('drink')) matchIdx = 5;
        else if (rawId.includes('cafe') || rawId.includes('bar') || rawId.includes('corner')) matchIdx = 4;
        else if (rawId.includes('train') || rawId.includes('vintage')) matchIdx = 3;
        else if (rawId.includes('garden') || rawId.includes('elevator')) matchIdx = 2;
        else if (rawId.includes('escalator') || rawId.includes('split')) matchIdx = 1;
        else if (rawId.includes('overview') || rawId.includes('atrium')) matchIdx = 0;
      }

      if (matchIdx >= 0) {
        landmarks[matchIdx].position.copy(pos);
        landmarks[matchIdx].target.copy(tgt);
        if (lm.name) landmarks[matchIdx].name = lm.name;
        if (lm.mode) landmarks[matchIdx].mode = lm.mode;
        if (lm.id) landmarks[matchIdx].aliasId = lm.id;
        if (typeof lm.fov === 'number') landmarks[matchIdx].fov = lm.fov;
      } else {
        landmarks.push({
          id: lm.id || `landmark-${landmarks.length + 1}`,
          name: lm.name || lm.id || `View ${landmarks.length + 1}`,
          position: pos,
          target: tgt,
          fov: typeof lm.fov === 'number' ? lm.fov : undefined,
          mode: lm.mode || (pos.y > 3.2 ? 'soul' : 'stroll')
        });
      }
    }
  }

  function finalizeLandmarkArrival(destPos, destTarget, destQuat, targetMode, destFov, showSoul = false) {
    camera.position.copy(destPos);
    camera.quaternion.copy(destQuat);
    syncAnglesFromLookTarget(destPos, destTarget);

    if (typeof destFov === 'number' && Math.abs(camera.fov - destFov) > 1e-4) {
      camera.fov = destFov;
      camera.updateProjectionMatrix();
    }
    targetFov = destFov;
    hasCustomLandmarkOrPoseFov = Math.abs(destFov - DEFAULT_FOV) > 0.05;

    const prevMode = mode;
    mode = targetMode;
    strollTransition = null;
    cancelHorizResidue.set(0, 0, 0);
    verticalOffset = 0;
    verticalVelY = 0;
    velocity.set(0, 0, 0);
    angVelYaw = 0;
    angVelPitch = 0;

    if (targetMode === 'soul') {
      if (showSoul === true) {
        suppressSoulAtLandmark = false;
        soulBlend = 1;
        eulerTmp.set(pitch, yaw, 0, 'YXZ');
        vecTmpA.set(0, 0, -1).applyEuler(eulerTmp);
        anchor.copy(destPos).addScaledVector(vecTmpA, soulDistance);
        anchor.y = Math.max(1.2, anchor.y - 0.45);
        resolveSoulSphereCollisions(anchor, null, SOUL_SPHERE_RADIUS);
        soulPullStartDist = soulDistance;
        soulLiftStart = 0.48;
        soulPullTimer = SOUL_PULL_DURATION;
        springArmDist = soulDistance;
      } else {
        // Keep overview Landmarks 1 & 2 completely free of soulAvatar photobombing and at exact composed XYZ!
        suppressSoulAtLandmark = true;
        anchor.copy(destPos);
        soulPullStartDist = 0;
        soulLiftStart = 0;
        soulPullTimer = 0;
        springArmDist = 0;
        hideSoulAvatarImmediate();
      }
    } else {
      suppressSoulAtLandmark = false;
      const floorInfo = resolveFloorElevation(destPos.x, destPos.z, destPos.y - EYE_HEIGHT);
      currentGroundY = floorInfo.y;
      anchor.set(destPos.x, currentGroundY, destPos.z);
      verticalOffset = destPos.y - (currentGroundY + EYE_HEIGHT);
      hideSoulAvatarImmediate();
    }

    lastAppliedPos.copy(camera.position);
    lastAppliedQuat.copy(camera.quaternion);
    if (prevMode !== mode && typeof onModeChange === 'function') {
      onModeChange(mode);
    }
  }

  function goToLandmark(idOrIndex, options = {}) {
    let targetLm = null;
    if (typeof idOrIndex === 'number') {
      const idx = idOrIndex >= 1 && idOrIndex <= landmarks.length ? idOrIndex - 1 : idOrIndex;
      targetLm = landmarks[idx] || null;
    } else if (typeof idOrIndex === 'string') {
      const key = idOrIndex.trim().toLowerCase();
      const numeric = parseInt(key, 10);
      if (!Number.isNaN(numeric) && String(numeric) === key && numeric >= 1 && numeric <= landmarks.length) {
        targetLm = landmarks[numeric - 1];
      } else {
        targetLm = landmarks.find(
          (l) =>
            l.id.toLowerCase() === key ||
            (l.aliasId && String(l.aliasId).toLowerCase() === key) ||
            (l.name && l.name.toLowerCase().includes(key))
        );
      }
    }

    if (!targetLm) return false;

    cinematicOverride = false;
    strollTransition = null;
    cancelHorizResidue.set(0, 0, 0);
    angVelYaw = 0;
    angVelPitch = 0;
    markFirstMove();

    const destPos = targetLm.position.clone();
    const destTarget = targetLm.target.clone();
    const rawFov = options.fov ?? targetLm.fov ?? DEFAULT_FOV;
    const destFov = THREE.MathUtils.clamp(rawFov, 24, MAX_STROLL_FOV);

    matTmp.lookAt(destPos, destTarget, camera.up);
    const destQuat = new THREE.Quaternion().setFromRotationMatrix(matTmp);

    const targetMode = options.mode || targetLm.mode || (destPos.y > 3.0 ? 'soul' : 'stroll');

    if (options.instant) {
      glide = null;
      finalizeLandmarkArrival(destPos, destTarget, destQuat, targetMode, destFov, options.showSoul === true);
      return true;
    }

    glide = {
      elapsed: 0,
      duration: options.duration ?? 2.15,
      startPos: camera.position.clone(),
      endPos: destPos,
      startQuat: camera.quaternion.clone(),
      endQuat: destQuat,
      endTarget: destTarget,
      startFov: camera.fov,
      endFov: destFov,
      targetMode,
      showSoul: options.showSoul === true
    };

    return true;
  }

  function setCameraPose(position, lookAtTarget, fov) {
    glide = null;
    strollTransition = null;
    cancelHorizResidue.set(0, 0, 0);
    angVelYaw = 0;
    angVelPitch = 0;
    cinematicOverride = true;

    const p = vec3FromAny(position, camera.position);
    camera.position.copy(p);
    if (typeof fov === 'number' && fov > 10 && fov < 130) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
      targetFov = THREE.MathUtils.clamp(fov, MIN_STROLL_FOV, MAX_STROLL_FOV);
      hasCustomLandmarkOrPoseFov = Math.abs(fov - DEFAULT_FOV) > 0.05;
    }
    if (lookAtTarget) {
      const t = vec3FromAny(lookAtTarget);
      camera.lookAt(t);
      syncAnglesFromLookTarget(p, t);
    } else {
      syncAnglesFromCurrentQuaternion();
    }

    // Keep internal anchor & floor state continuously mirrored to live pose
    const floorBelow = resolveFloorElevation(p.x, p.z, p.y - EYE_HEIGHT);
    currentGroundY = floorBelow.y;
    if (mode === 'soul') {
      anchor.copy(p);
    } else {
      anchor.set(p.x, currentGroundY, p.z);
      verticalOffset = p.y - (currentGroundY + EYE_HEIGHT);
    }

    hideSoulAvatarImmediate();
    lastAppliedPos.copy(camera.position);
    lastAppliedQuat.copy(camera.quaternion);
  }

  function clearInputKeys() {
    for (const k of Object.keys(keys)) {
      keys[k] = false;
    }
  }

  function togglePointerOrVirtualLook() {
    if (isOverlayOpen()) return;
    clearTimeout(pointerLockFallbackTimer);

    const canvasEl = domElement.querySelector('canvas') || domElement;
    const lockedHere =
      document.pointerLockElement === canvasEl || document.pointerLockElement === domElement;

    if (lockedHere) {
      try {
        document.exitPointerLock?.();
      } catch {}
      setVirtualFreeLook(false);
      return;
    }

    if (isVirtualFreeLook) {
      setVirtualFreeLook(false);
      return;
    }

    // Attempt native Pointer Lock; automatically engage Virtual Free-Look if blocked/rejected within 80ms
    let fallbackTriggered = false;
    const engageFallback = () => {
      if (fallbackTriggered) return;
      fallbackTriggered = true;
      clearTimeout(pointerLockFallbackTimer);
      const nowLocked =
        document.pointerLockElement === canvasEl || document.pointerLockElement === domElement;
      if (!nowLocked && !isOverlayOpen()) {
        setVirtualFreeLook(true);
      }
    };

    pointerLockFallbackTimer = setTimeout(engageFallback, 80);

    try {
      if (typeof canvasEl.requestPointerLock !== 'function') {
        engageFallback();
        return;
      }
      const req = canvasEl.requestPointerLock();
      if (req && typeof req.catch === 'function') {
        req.catch(() => {
          engageFallback();
        });
      }
    } catch {
      engageFallback();
    }
  }

  function wakeSoulFromLandmarkRest() {
    if (mode === 'soul' && suppressSoulAtLandmark) {
      suppressSoulAtLandmark = false;
      anchor.copy(camera.position);
      resolveSoulSphereCollisions(anchor, null, SOUL_SPHERE_RADIUS);
      cancelHorizResidue.subVectors(camera.position, anchor);
      soulPullStartDist = 0;
      soulLiftStart = 0;
      soulPullTimer = 0;
      springArmDist = 0;
    }
  }

  function onKeyDown(e) {
    if (isOverlayOpen()) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;

    if (e.key === 'Escape' && isVirtualFreeLook) {
      e.preventDefault();
      setVirtualFreeLook(false);
      return;
    }

    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        keys.forward = true;
        if (e.code === 'ArrowUp') e.preventDefault();
        resumeManualControlFromCamera({ restoreDefaultFov: true });
        wakeSoulFromLandmarkRest();
        markFirstMove();
        break;
      case 'KeyS':
      case 'ArrowDown':
        keys.backward = true;
        if (e.code === 'ArrowDown') e.preventDefault();
        resumeManualControlFromCamera({ restoreDefaultFov: true });
        wakeSoulFromLandmarkRest();
        markFirstMove();
        break;
      case 'KeyA':
        keys.left = true;
        resumeManualControlFromCamera({ restoreDefaultFov: true });
        wakeSoulFromLandmarkRest();
        markFirstMove();
        break;
      case 'KeyD':
        keys.right = true;
        resumeManualControlFromCamera({ restoreDefaultFov: true });
        wakeSoulFromLandmarkRest();
        markFirstMove();
        break;
      case 'Space':
        keys.up = true;
        e.preventDefault();
        resumeManualControlFromCamera({ restoreDefaultFov: true });
        wakeSoulFromLandmarkRest();
        markFirstMove();
        break;
      case 'KeyC':
        keys.crouchDown = true;
        if (mode === 'soul') {
          resumeManualControlFromCamera({ restoreDefaultFov: true });
          wakeSoulFromLandmarkRest();
          markFirstMove();
        }
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        keys.shift = true;
        if (mode === 'soul') {
          resumeManualControlFromCamera({ restoreDefaultFov: true });
          wakeSoulFromLandmarkRest();
        }
        break;
      case 'ArrowLeft':
      case 'KeyQ':
        keys.lookLeft = true;
        if (e.code === 'ArrowLeft') e.preventDefault();
        resumeManualControlFromCamera({ restoreDefaultFov: false });
        markFirstMove();
        break;
      case 'ArrowRight':
      case 'KeyE':
        keys.lookRight = true;
        if (e.code === 'ArrowRight') e.preventDefault();
        resumeManualControlFromCamera({ restoreDefaultFov: false });
        markFirstMove();
        break;
      case 'KeyR':
      case 'PageUp':
      case 'KeyI':
        keys.lookUp = true;
        if (e.code === 'PageUp') e.preventDefault();
        resumeManualControlFromCamera({ restoreDefaultFov: false });
        markFirstMove();
        break;
      case 'KeyV':
      case 'PageDown':
      case 'KeyK':
        keys.lookDown = true;
        if (e.code === 'PageDown') e.preventDefault();
        resumeManualControlFromCamera({ restoreDefaultFov: false });
        markFirstMove();
        break;
      case 'KeyL':
        togglePointerOrVirtualLook();
        break;
      case 'Tab':
      case 'KeyF':
        e.preventDefault();
        toggleMode();
        break;
      case 'Digit0':
      case 'Numpad0':
        targetFov = DEFAULT_FOV;
        hasCustomLandmarkOrPoseFov = false;
        if (mode === 'soul') {
          targetSoulDistance = 3.85;
        }
        break;
      case 'Digit1':
      case 'Digit2':
      case 'Digit3':
      case 'Digit4':
      case 'Digit5':
      case 'Digit6':
      case 'Digit7': {
        const idx = parseInt(e.code.replace('Digit', ''), 10);
        goToLandmark(idx);
        break;
      }
      default:
        break;
    }
  }

  function onKeyUp(e) {
    switch (e.code) {
      case 'KeyW':
      case 'ArrowUp':
        keys.forward = false;
        break;
      case 'KeyS':
      case 'ArrowDown':
        keys.backward = false;
        break;
      case 'KeyA':
        keys.left = false;
        break;
      case 'KeyD':
        keys.right = false;
        break;
      case 'Space':
        keys.up = false;
        break;
      case 'KeyC':
        keys.crouchDown = false;
        break;
      case 'ShiftLeft':
      case 'ShiftRight':
        keys.shift = false;
        break;
      case 'ArrowLeft':
      case 'KeyQ':
        keys.lookLeft = false;
        break;
      case 'ArrowRight':
      case 'KeyE':
        keys.lookRight = false;
        break;
      case 'KeyR':
      case 'PageUp':
      case 'KeyI':
        keys.lookUp = false;
        break;
      case 'KeyV':
      case 'PageDown':
      case 'KeyK':
        keys.lookDown = false;
        break;
      default:
        break;
    }
  }

  function rotateLook(deltaYaw, deltaPitch) {
    if (glide || cinematicOverride) {
      resumeManualControlFromCamera({ restoreDefaultFov: false });
    }
    const zoomScale = THREE.MathUtils.clamp((camera.fov || DEFAULT_FOV) / DEFAULT_FOV, 0.5, 1.08);
    yaw -= deltaYaw * zoomScale;
    pitch = THREE.MathUtils.clamp(pitch - deltaPitch * zoomScale, -1.36, 1.36);
  }

  function isHudTarget(target) {
    if (!target || typeof target.closest !== 'function') return false;
    return Boolean(
      target.closest('#dream-corner-glyphs') ||
      target.closest('.sad-gallery-root') ||
      target.closest('button')
    );
  }

  function onContextMenu(e) {
    if (!isOverlayOpen()) {
      e.preventDefault();
    }
  }

  function onPointerDown(e) {
    if (isOverlayOpen() || (e.button !== 0 && e.button !== 2) || isHudTarget(e.target)) return;
    if (e.button === 2) {
      e.preventDefault();
    }
    isDragging = true;
    activeDragButton = e.button;
    activePointerId = e.pointerId ?? null;
    dragMovedDistance = 0;
    lastPointerX = e.clientX;
    lastPointerY = e.clientY;
    lastDragMoveTs = performance.now();
    angVelYaw = 0;
    angVelPitch = 0;
    captureTarget = e.target;
    if (activePointerId !== null && captureTarget?.setPointerCapture) {
      try {
        captureTarget.setPointerCapture(activePointerId);
      } catch {}
    }
    domElement.classList.add('is-dragging');
  }

  function onPointerMove(e) {
    if (isOverlayOpen()) return;

    if (isPointerLocked) {
      const mx = e.movementX || 0;
      const my = e.movementY || 0;
      if (mx !== 0 || my !== 0) {
        markFirstMove();
        const stepPx = Math.hypot(mx, my);
        const flickBoost = 1.0 + 0.45 * THREE.MathUtils.clamp((stepPx - 10) / 45, 0, 1);
        rotateLook(mx * 0.0024 * flickBoost, my * 0.0022 * flickBoost);
      }
      return;
    }

    if (isDragging) {
      if (activePointerId !== null && e.pointerId !== undefined && e.pointerId !== activePointerId) {
        return;
      }
      const now = performance.now();
      const dtEv = THREE.MathUtils.clamp((now - lastDragMoveTs) / 1000, 0.004, 0.06);
      lastDragMoveTs = now;

      const dx = e.clientX - lastPointerX;
      const dy = e.clientY - lastPointerY;
      lastPointerX = e.clientX;
      lastPointerY = e.clientY;

      const stepPx = Math.hypot(dx, dy);
      if (stepPx === 0) return;

      dragMovedDistance += stepPx;
      if (dragMovedDistance >= 2) {
        markFirstMove();
      }

      // Adaptive swipe curve: 0.0044 rad/px base + gentle fast-flick boost for 1-flick 180° turns
      const flickBoost = 1.0 + 0.85 * THREE.MathUtils.clamp((stepPx - 6) / 38, 0, 1);
      const dYaw = dx * 0.0044 * flickBoost;
      const dPitch = dy * 0.0041 * flickBoost;
      rotateLook(dYaw, dPitch);

      const instVelYaw = THREE.MathUtils.clamp(dYaw / dtEv, -14.0, 14.0);
      const instVelPitch = THREE.MathUtils.clamp(dPitch / dtEv, -8.5, 8.5);
      angVelYaw = angVelYaw * 0.42 + instVelYaw * 0.58;
      angVelPitch = angVelPitch * 0.42 + instVelPitch * 0.58;
      return;
    }

    if (isVirtualFreeLook) {
      const vw = Math.max(1, window.innerWidth || domElement.clientWidth || 1);
      const vh = Math.max(1, window.innerHeight || domElement.clientHeight || 1);
      virtualNormX = THREE.MathUtils.clamp(e.clientX / vw, 0, 1);
      virtualNormY = THREE.MathUtils.clamp(e.clientY / vh, 0, 1);

      if (!hasVirtualCursor) {
        hasVirtualCursor = true;
        lastVirtualX = e.clientX;
        lastVirtualY = e.clientY;
        return;
      }

      const dx = e.clientX - lastVirtualX;
      const dy = e.clientY - lastVirtualY;
      lastVirtualX = e.clientX;
      lastVirtualY = e.clientY;

      const stepPx = Math.hypot(dx, dy);
      if (stepPx > 0) {
        markFirstMove();
        const flickBoost = 1.0 + 0.55 * THREE.MathUtils.clamp((stepPx - 8) / 42, 0, 1);
        rotateLook(dx * 0.0038 * flickBoost, dy * 0.0034 * flickBoost);
      }
    }
  }

  function endDrag() {
    if (!isDragging) return;
    // Zero out inertia if pointer stopped stationary >45ms prior to button release
    if (performance.now() - lastDragMoveTs > 45) {
      angVelYaw = 0;
      angVelPitch = 0;
    }
    if (activePointerId !== null && captureTarget?.releasePointerCapture) {
      try {
        captureTarget.releasePointerCapture(activePointerId);
      } catch {}
    }
    isDragging = false;
    activeDragButton = -1;
    activePointerId = null;
    captureTarget = null;
    domElement.classList.remove('is-dragging');
  }

  function onPointerUp(e) {
    if (activePointerId !== null && e.pointerId !== undefined && e.pointerId !== activePointerId) {
      return;
    }
    if (activeDragButton !== -1 && e.button !== undefined && e.button !== activeDragButton) {
      return;
    }
    endDrag();
  }

  function onPointerCancel() {
    angVelYaw = 0;
    angVelPitch = 0;
    endDrag();
  }

  function onDblClick(e) {
    if (isOverlayOpen() || isHudTarget(e.target)) return;
    togglePointerOrVirtualLook();
  }

  function onWheel(e) {
    if (isOverlayOpen() || isHudTarget(e.target)) return;
    const normDelta =
      e.deltaMode === 1 ? e.deltaY * 28 : e.deltaMode === 2 ? e.deltaY * 240 : e.deltaY;

    if (mode === 'soul') {
      e.preventDefault();
      if (glide || cinematicOverride) {
        resumeManualControlFromCamera({ restoreDefaultFov: false });
      }
      wakeSoulFromLandmarkRest();
      targetSoulDistance = THREE.MathUtils.clamp(
        targetSoulDistance + normDelta * 0.0035,
        SOUL_MIN_DIST,
        SOUL_MAX_DIST
      );
      markFirstMove();
    } else {
      // Stroll mode optical inspection zoom (30° macro zoom .. 58° wide, default 54°, zero fisheye)
      e.preventDefault();
      if (glide || cinematicOverride) {
        resumeManualControlFromCamera({ restoreDefaultFov: false });
      }
      hasCustomLandmarkOrPoseFov = false;
      targetFov = THREE.MathUtils.clamp(
        targetFov + normDelta * 0.022,
        MIN_STROLL_FOV,
        MAX_STROLL_FOV
      );
      markFirstMove();
    }
  }

  function onWindowBlur() {
    clearInputKeys();
    angVelYaw = 0;
    angVelPitch = 0;
    endDrag();
    releasePointerLock();
  }

  function onPointerLockChange() {
    clearTimeout(pointerLockFallbackTimer);
    const canvasEl = domElement.querySelector('canvas');
    isPointerLocked = Boolean(
      document.pointerLockElement &&
      (document.pointerLockElement === domElement || document.pointerLockElement === canvasEl)
    );
    if (isPointerLocked && isVirtualFreeLook) {
      setVirtualFreeLook(false);
    }
    domElement.classList.toggle('is-locked', isPointerLocked);
  }

  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  window.addEventListener('blur', onWindowBlur);
  domElement.addEventListener('contextmenu', onContextMenu);
  domElement.addEventListener('pointerdown', onPointerDown);
  domElement.addEventListener('dblclick', onDblClick);
  domElement.addEventListener('wheel', onWheel, { passive: false });
  window.addEventListener('pointermove', onPointerMove);
  window.addEventListener('pointerup', onPointerUp);
  window.addEventListener('pointercancel', onPointerCancel);
  document.addEventListener('pointerlockchange', onPointerLockChange);

  function update(dt, elapsed = 0) {
    const clampedDt = Math.min(Math.max(dt, 0.0001), 0.1);

    // Detect external camera pose writes (e.g. deterministic cinema-director camera choreography)
    if (hasAppliedOnce && !glide) {
      const posDrift = camera.position.distanceToSquared(lastAppliedPos);
      const quatDot = Math.abs(camera.quaternion.dot(lastAppliedQuat));
      if (posDrift > 1e-6 || 1 - quatDot > 1e-6) {
        cinematicOverride = true;
      }
    }

    if (cinematicOverride) {
      hideSoulAvatarImmediate();
      lastAppliedPos.copy(camera.position);
      lastAppliedQuat.copy(camera.quaternion);
      return;
    }

    // Smoothly damp residual roll (e.g. after canceling a mid-slerp glide)
    if (Math.abs(residualRoll) > 1e-5) {
      residualRoll *= Math.exp(-14 * clampedDt);
      if (Math.abs(residualRoll) <= 1e-5) residualRoll = 0;
    }

    // Decay any horizontal cancellation collision residue smoothly to 0
    if (cancelHorizResidue.lengthSq() > 1e-8) {
      cancelHorizResidue.multiplyScalar(Math.exp(-11 * clampedDt));
      if (cancelHorizResidue.lengthSq() <= 1e-8) cancelHorizResidue.set(0, 0, 0);
    }

    // 1. Active Poetic Landmark Glide
    if (glide) {
      glide.elapsed += clampedDt;
      const rawT = Math.min(1, glide.elapsed / Math.max(0.05, glide.duration));
      const eased = smootherstep01(rawT);

      camera.position.lerpVectors(glide.startPos, glide.endPos, eased);
      camera.quaternion.slerpQuaternions(glide.startQuat, glide.endQuat, eased);

      const nextFov = THREE.MathUtils.lerp(glide.startFov, glide.endFov, eased);
      if (Math.abs(camera.fov - nextFov) > 1e-4) {
        camera.fov = nextFov;
        camera.updateProjectionMatrix();
      }

      // Keep soul avatar cleanly hidden during glides so framing is never obstructed
      hideSoulAvatarImmediate();

      if (rawT >= 1) {
        const finished = glide;
        glide = null;
        finalizeLandmarkArrival(
          finished.endPos,
          finished.endTarget,
          finished.endQuat,
          finished.targetMode,
          finished.endFov,
          finished.showSoul
        );
      } else {
        lastAppliedPos.copy(camera.position);
        lastAppliedQuat.copy(camera.quaternion);
      }
      return;
    }

    // 2. Critically damped angular look inertia (~75ms exponential decay after drag release)
    if (!isDragging && (Math.abs(angVelYaw) > 1e-4 || Math.abs(angVelPitch) > 1e-4)) {
      const inertiaDecay = Math.exp(-clampedDt / 0.075);
      // Integrate analytical average over clampedDt for frame-rate independence
      const avgFactor = 0.075 * (1 - inertiaDecay);
      const zoomScale = THREE.MathUtils.clamp((camera.fov || DEFAULT_FOV) / DEFAULT_FOV, 0.5, 1.08);
      yaw -= angVelYaw * avgFactor * zoomScale;
      pitch = THREE.MathUtils.clamp(pitch - angVelPitch * avgFactor * zoomScale, -1.36, 1.36);
      angVelYaw *= inertiaDecay;
      angVelPitch *= inertiaDecay;
      if (Math.abs(angVelYaw) < 1e-3) angVelYaw = 0;
      if (Math.abs(angVelPitch) < 1e-3) angVelPitch = 0;
    }

    // 3. Virtual Free-Look outer 12% viewport margin continuous auto-yaw
    if (isVirtualFreeLook && !isDragging && hasVirtualCursor && !isOverlayOpen()) {
      if (virtualNormX < 0.12) {
        const edgeT = smootherstep01((0.12 - virtualNormX) / 0.12);
        yaw += edgeT * 1.45 * clampedDt;
      } else if (virtualNormX > 0.88) {
        const edgeT = smootherstep01((virtualNormX - 0.88) / 0.12);
        yaw -= edgeT * 1.45 * clampedDt;
      }
    }

    // 4. Keyboard look support (Q/E + Left/Right yaw, R/V + PageUp/PageDown + I/K pitch)
    const keyLookSpeed = 1.62 * clampedDt;
    if (keys.lookLeft) yaw += keyLookSpeed;
    if (keys.lookRight) yaw -= keyLookSpeed;
    if (keys.lookUp) pitch = THREE.MathUtils.clamp(pitch + keyLookSpeed * 0.82, -1.36, 1.36);
    if (keys.lookDown) pitch = THREE.MathUtils.clamp(pitch - keyLookSpeed * 0.82, -1.36, 1.36);

    // Input direction
    const moveZ = (keys.backward ? 1 : 0) - (keys.forward ? 1 : 0);
    const moveX = (keys.right ? 1 : 0) - (keys.left ? 1 : 0);
    const isDescendingSoul = keys.shift || keys.crouchDown;
    const moveY = (keys.up ? 1 : 0) - (isDescendingSoul ? 1 : 0);

    // Smooth optical FOV interpolation (clamped <= 58° in interactive control)
    targetFov = THREE.MathUtils.clamp(targetFov, 24, MAX_STROLL_FOV);
    if (Math.abs(camera.fov - targetFov) > 1e-4) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, 1 - Math.exp(-11 * clampedDt));
      if (Math.abs(camera.fov - targetFov) <= 1e-4) camera.fov = targetFov;
      camera.updateProjectionMatrix();
    }

    if (mode === 'stroll') {
      // Strictly hide soul avatar whenever mode === 'stroll'
      hideSoulAvatarImmediate();

      const hasMoveInput = moveX !== 0 || moveZ !== 0;
      const isSprinting = keys.shift && hasMoveInput;
      const desiredSpeed = isSprinting ? STROLL_SPRINT_SPEED : STROLL_SPEED;
      currentStrollSpeed = THREE.MathUtils.lerp(
        currentStrollSpeed,
        desiredSpeed,
        1 - Math.exp(-8.5 * clampedDt)
      );

      // Ease zoomed FOV smoothly back toward 54° when sprinting
      if (isSprinting && Math.abs(targetFov - DEFAULT_FOV) > 0.05) {
        targetFov = THREE.MathUtils.lerp(targetFov, DEFAULT_FOV, 1 - Math.exp(-5.5 * clampedDt));
      }

      const sinY = Math.sin(yaw);
      const cosY = Math.cos(yaw);

      vecTmpA.set(
        moveX * cosY + moveZ * sinY,
        0,
        -moveX * sinY + moveZ * cosY
      );
      if (vecTmpA.lengthSq() > 1e-6) {
        vecTmpA.normalize().multiplyScalar(currentStrollSpeed);
      }

      const accelBlend = 1 - Math.exp(-11.0 * clampedDt);
      velocity.x = THREE.MathUtils.lerp(velocity.x, vecTmpA.x, accelBlend);
      velocity.z = THREE.MathUtils.lerp(velocity.z, vecTmpA.z, accelBlend);
      velocity.y = 0;

      const elev = getElevatorState();
      const refFootY = currentGroundY + Math.max(0, verticalOffset);
      const wasInCab = isInsideElevatorCab(anchor.x, anchor.z, refFootY, elev);

      anchor.x += velocity.x * clampedDt;
      anchor.z += velocity.z * clampedDt;

      // Enforce elevator cab / portal containment & obstacle bounds before resolving floor height
      resolveHorizontalCollisions(anchor, currentGroundY, wasInCab);

      // Resolve multi-floor deck / escalator step height / elevator cab floor & comb-to-comb carry-through
      let floorInfo = resolveFloorElevation(anchor.x, anchor.z, refFootY);

      if (floorInfo.escalator && verticalOffset < 0.45) {
        const esc = floorInfo.escalator;
        const exitSign = esc.dirZ >= 0 ? 1 : -1;
        const signedZ = anchor.z * exitSign;

        // Taper carry-through smoothly past exit comb (±12.55m -> ±12.90m) onto landing deck
        let conveyorFactor = 1.0;
        if (signedZ > 12.50) {
          const resistingExit = vecTmpA.z * exitSign < -0.25;
          conveyorFactor = resistingExit
            ? 0.0
            : THREE.MathUtils.lerp(1.0, 0.28, THREE.MathUtils.clamp((signedZ - 12.50) / 0.40, 0, 1));
        }

        anchor.z += esc.dirZ * esc.speed * conveyorFactor * clampedDt;

        // Subtle lane-centering assist while riding passively so player never snags a comb divider
        if (!hasMoveInput) {
          const laneCenterX = 0.5 * (esc.minX + esc.maxX);
          anchor.x = THREE.MathUtils.lerp(anchor.x, laneCenterX, 1 - Math.exp(-2.8 * clampedDt));
        }

        floorInfo = resolveFloorElevation(anchor.x, anchor.z, floorInfo.y);
        resolveHorizontalCollisions(anchor, floorInfo.y, false);
      }

      // Vertical physics: direct cab floor lock inside ElevatorCab, smooth tracking on decks/escalators, natural gravity on ledge drops
      if (floorInfo.inElevatorCab) {
        currentGroundY = floorInfo.y;
        verticalOffset = 0;
        verticalVelY = 0;
      } else {
        const dropDelta = currentGroundY - floorInfo.y;
        if (!floorInfo.escalator && dropDelta > 0.38) {
          // Stepped off an elevated edge: transfer height into verticalOffset for smooth gravity descent
          verticalOffset += dropDelta;
          currentGroundY = floorInfo.y;
        } else {
          const trackRate = floorInfo.escalator ? 28 : 16;
          currentGroundY = THREE.MathUtils.lerp(
            currentGroundY,
            floorInfo.y,
            1 - Math.exp(-trackRate * clampedDt)
          );
        }
      }
      anchor.y = currentGroundY;

      if (verticalOffset > 0.02) {
        verticalVelY = Math.max(-MAX_FALL_SPEED, verticalVelY - GRAVITY_ACCEL * clampedDt);
        verticalOffset += verticalVelY * clampedDt;
        // Soft architectural knee-cushion near landing so landing has zero harsh snap
        if (verticalOffset < 0.28 && verticalVelY < 0) {
          verticalVelY *= Math.exp(-12 * clampedDt);
        }
        if (verticalOffset <= 0) {
          verticalOffset = 0;
          verticalVelY = 0;
        }
      } else if (Math.abs(verticalOffset) > 1e-5) {
        verticalOffset *= Math.exp(-14 * clampedDt);
        verticalVelY = 0;
        if (Math.abs(verticalOffset) <= 1e-5) verticalOffset = 0;
      }

      resolveHorizontalCollisions(anchor, currentGroundY, wasInCab || floorInfo.inElevatorCab);

      // Organic walking/sprinting stride cadence
      const horizSpeed = Math.hypot(velocity.x, velocity.z);
      const speedRatio = THREE.MathUtils.clamp(horizSpeed / STROLL_SPRINT_SPEED, 0, 1.15);
      if (horizSpeed > 0.12 && verticalOffset < 0.1) {
        stridePhase += clampedDt * (4.8 + speedRatio * 4.4);
      }
      const bobAmp = THREE.MathUtils.clamp(horizSpeed / STROLL_SPEED, 0, 1.35);
      const bobY = Math.sin(stridePhase * 2.0) * 0.015 * bobAmp;
      const swayX = Math.cos(stridePhase) * 0.010 * bobAmp;
      const microRoll = Math.cos(stridePhase) * 0.0028 * bobAmp;

      const sinYaw = Math.sin(yaw);
      const cosYaw = Math.cos(yaw);

      let camX = anchor.x + cosYaw * swayX + cancelHorizResidue.x;
      let camY = anchor.y + EYE_HEIGHT + bobY + verticalOffset;
      let camZ = anchor.z - sinYaw * swayX + cancelHorizResidue.z;

      // Apply 0.60s seamless soul -> stroll interpolation offset if active
      if (strollTransition) {
        strollTransition.elapsed += clampedDt;
        const rawT = Math.min(1, strollTransition.elapsed / strollTransition.duration);
        const remain = 1 - smootherstep01(rawT);
        camX += strollTransition.offset.x * remain;
        camY += strollTransition.offset.y * remain;
        camZ += strollTransition.offset.z * remain;
        if (rawT >= 1) {
          strollTransition = null;
        }
      }

      camera.position.set(camX, camY, camZ);
      eulerTmp.set(pitch, yaw, residualRoll + microRoll, 'YXZ');
      camera.quaternion.setFromEuler(eulerTmp);
    } else {
      // MODE 2: THIRD-PERSON WANDERING SOUL (Weightless 3D flight with sphere & spring-arm collisions)
      strollTransition = null;

      if (suppressSoulAtLandmark) {
        // Resting cleanly at aerial overview Landmark 1 or 2 with unobstructed framing
        hideSoulAvatarImmediate();
        camera.position.copy(anchor).add(cancelHorizResidue);
        eulerTmp.set(pitch, yaw, residualRoll, 'YXZ');
        camera.quaternion.setFromEuler(eulerTmp);
        lastAppliedPos.copy(camera.position);
        lastAppliedQuat.copy(camera.quaternion);
        return;
      }

      soulBlend = THREE.MathUtils.lerp(soulBlend, 1, 1 - Math.exp(-6.5 * clampedDt));

      eulerTmp.set(pitch * 0.68, yaw, 0, 'YXZ');
      const forwardDir = vecTmpA.set(0, 0, -1).applyEuler(eulerTmp);
      const rightDir = vecTmpB.set(Math.cos(yaw), 0, -Math.sin(yaw));

      const desiredVel = vecTmpC.set(0, 0, 0);
      desiredVel.addScaledVector(forwardDir, -moveZ * SOUL_SPEED);
      desiredVel.addScaledVector(rightDir, moveX * SOUL_SPEED);
      desiredVel.y += moveY * SOUL_VERTICAL_SPEED;

      const floatDamp = 1 - Math.exp(-6.0 * clampedDt);
      velocity.lerp(desiredVel, floatDamp);

      anchor.addScaledVector(velocity, clampedDt);
      resolveSoulSphereCollisions(anchor, velocity, SOUL_SPHERE_RADIUS);

      // Ease soulPullBack from 0 -> targetSoulDistance over 0.55s (0.000m frame-1 jump)
      soulDistance = THREE.MathUtils.lerp(soulDistance, targetSoulDistance, 1 - Math.exp(-10 * clampedDt));
      if (soulPullTimer < SOUL_PULL_DURATION) {
        soulPullTimer = Math.min(SOUL_PULL_DURATION, soulPullTimer + clampedDt);
      }
      const pullAlpha = smootherstep01(soulPullTimer / SOUL_PULL_DURATION);
      const desiredPullDist = THREE.MathUtils.lerp(soulPullStartDist, soulDistance, pullAlpha);
      const desiredLiftY = THREE.MathUtils.lerp(soulLiftStart, 0.48, pullAlpha);

      eulerTmp.set(pitch, yaw, residualRoll, 'YXZ');
      const camBack = vecTmpA.set(0, 0, 1).applyEuler(eulerTmp);

      const desiredCamPos = vecTmpB.set(
        anchor.x + camBack.x * desiredPullDist,
        anchor.y + camBack.y * desiredPullDist + desiredLiftY,
        anchor.z + camBack.z * desiredPullDist
      );

      // Spring-arm ray cast along anchor -> desiredCamPos
      const desiredTotalOffset = desiredCamPos.distanceTo(anchor);
      const clearDist = computeSpringArmClearDistance(anchor, desiredCamPos);

      if (clearDist < springArmDist) {
        // Immediate inward clamp so camera NEVER clips 1 frame inside train hull or walls
        springArmDist = clearDist;
      } else {
        springArmDist = THREE.MathUtils.lerp(springArmDist, clearDist, 1 - Math.exp(-11 * clampedDt));
      }

      const armScale = desiredTotalOffset > 1e-5 ? Math.min(1, springArmDist / desiredTotalOffset) : 0;
      camera.position.set(
        anchor.x + (desiredCamPos.x - anchor.x) * armScale + cancelHorizResidue.x,
        anchor.y + (desiredCamPos.y - anchor.y) * armScale + cancelHorizResidue.y,
        anchor.z + (desiredCamPos.z - anchor.z) * armScale + cancelHorizResidue.z
      );
      camera.quaternion.setFromEuler(eulerTmp);

      // Position floating spirit silhouette at anchor; fade in cleanly once camera clears 0.95m
      soulAvatar.group.position.copy(anchor);
      soulAvatar.group.rotation.y = THREE.MathUtils.lerp(
        soulAvatar.group.rotation.y,
        yaw,
        1 - Math.exp(-8 * clampedDt)
      );

      const camToAvatarDist = camera.position.distanceTo(anchor);
      const clearanceFade = smoothstep(0.95, 1.75, camToAvatarDist);
      const effectiveAvatarOpacity = avatarManualVisible ? soulBlend * clearanceFade : 0;
      soulAvatar.updateAvatar(elapsed, clampedDt, effectiveAvatarOpacity, velocity);
    }

    lastAppliedPos.copy(camera.position);
    lastAppliedQuat.copy(camera.quaternion);
  }

  function releasePointerLock() {
    clearTimeout(pointerLockFallbackTimer);
    setVirtualFreeLook(false);
    const canvasEl = domElement.querySelector('canvas');
    if (
      document.pointerLockElement === domElement ||
      (canvasEl && document.pointerLockElement === canvasEl)
    ) {
      try {
        document.exitPointerLock?.();
      } catch {}
    }
  }

  function dispose() {
    clearTimeout(pointerLockFallbackTimer);
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
    window.removeEventListener('blur', onWindowBlur);
    domElement.removeEventListener('contextmenu', onContextMenu);
    domElement.removeEventListener('pointerdown', onPointerDown);
    domElement.removeEventListener('dblclick', onDblClick);
    domElement.removeEventListener('wheel', onWheel);
    window.removeEventListener('pointermove', onPointerMove);
    window.removeEventListener('pointerup', onPointerUp);
    window.removeEventListener('pointercancel', onPointerCancel);
    document.removeEventListener('pointerlockchange', onPointerLockChange);
    soulAvatar.dispose();
    scene.remove(soulAvatar.group);
  }

  return {
    soulGroup: soulAvatar.group,
    update,
    setMode,
    setSoulMode: (enabled) => setMode(enabled ? 'soul' : 'stroll', { immediate: true }),
    toggleMode,
    getMode: () => mode,
    isGliding: () => Boolean(glide),
    cancelGlide,
    goToLandmark,
    mergeLandmarks,
    getLandmarks: () => landmarks,
    addColliders,
    clearColliders,
    registerEscalatorLanes,
    setCameraPose,
    setCinematicOverride: (val) => {
      if (!val && cinematicOverride) {
        resumeManualControlFromCamera({ restoreDefaultFov: true });
      } else {
        cinematicOverride = Boolean(val);
      }
    },
    setSoulVisible: (visible) => {
      avatarManualVisible = Boolean(visible);
      if (!avatarManualVisible) {
        soulAvatar.group.visible = false;
      }
    },
    isVirtualFreeLook: () => isVirtualFreeLook,
    setVirtualFreeLook,
    getFov: () => camera.fov,
    getTargetFov: () => targetFov,
    setTargetFov: (fov) => {
      targetFov = THREE.MathUtils.clamp(fov, MIN_STROLL_FOV, MAX_STROLL_FOV);
      hasCustomLandmarkOrPoseFov = false;
    },
    releasePointerLock,
    clearInputKeys,
    getAnchorPosition: () => anchor.clone(),
    getYawPitch: () => ({ yaw, pitch }),
    dispose
  };
}
