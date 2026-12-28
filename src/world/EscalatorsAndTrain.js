import * as THREE from 'three';
import { loadSceneAsset } from './AssetLoader.js';

/**
 * EscalatorsAndTrain.js
 * Blender-baked mirror-polished vintage streamliner train exhibit with crisp unobstructed
 * engraved roster & museum lectern plaque, plus 8 kinetic side escalator banks (496 instanced
 * cleated steps + risers extracted without cloning atrium-shell.glb) with 44 grounded looping
 * commuters, full comb-to-comb escalator physics lanes, and watertight multi-tier balustrades.
 *
 * Strictly owns: src/world/EscalatorsAndTrain.js
 */

// ---------------------------------------------------------------------------
// 1. Escalator Kinematic Profile & Exported Step Surface Formula
// ---------------------------------------------------------------------------

const ESC_Z_MIN = -12.4;
const ESC_Z_CURVE_BOT = -10.2;
const ESC_Z_SLOPE_BOT = -8.4;
const ESC_Z_SLOPE_TOP = 8.4;
const ESC_Z_CURVE_TOP = 10.2;
const ESC_Z_MAX = 12.4;
const ESC_SPAN = ESC_Z_MAX - ESC_Z_MIN; // 24.8m
const ESC_RISE = 8.0;
const ESC_CURVE_LEN = 1.8;
const ESC_SLOPE = ESC_RISE / (16.8 + ESC_CURVE_LEN); // 8.0 / 18.6

function smoothstep01(edge0, edge1, x) {
  const t = THREE.MathUtils.clamp((x - edge0) / Math.max(1e-6, edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

function escalatorYAtZ(z, yBase = 0) {
  if (z <= ESC_Z_CURVE_BOT) return yBase;
  if (z >= ESC_Z_CURVE_TOP) return yBase + ESC_RISE;

  if (z < ESC_Z_SLOPE_BOT) {
    const dz = z - ESC_Z_CURVE_BOT;
    return yBase + 0.5 * ESC_SLOPE * (dz * dz) / ESC_CURVE_LEN;
  }
  if (z <= ESC_Z_SLOPE_TOP) {
    return yBase + 0.5 * ESC_SLOPE * ESC_CURVE_LEN + ESC_SLOPE * (z - ESC_Z_SLOPE_BOT);
  }
  const dz = ESC_Z_CURVE_TOP - z;
  return yBase + ESC_RISE - 0.5 * ESC_SLOPE * (dz * dz) / ESC_CURVE_LEN;
}

function escalatorSlopeAtZ(z) {
  if (z <= ESC_Z_CURVE_BOT || z >= ESC_Z_CURVE_TOP) return 0;
  if (z < ESC_Z_SLOPE_BOT) {
    return ESC_SLOPE * ((z - ESC_Z_CURVE_BOT) / ESC_CURVE_LEN);
  }
  if (z <= ESC_Z_SLOPE_TOP) {
    return ESC_SLOPE;
  }
  return ESC_SLOPE * ((ESC_Z_CURVE_TOP - z) / ESC_CURVE_LEN);
}

function escalatorStepOriginY(z, yBase = 0) {
  const slopeRatio = Math.min(1, escalatorSlopeAtZ(z) / ESC_SLOPE);
  return escalatorYAtZ(z, yBase) + 0.025 + 0.062 * slopeRatio;
}

function escalatorStepTreadTopY(z, yBase = 0) {
  return escalatorStepOriginY(z, yBase) + 0.0275;
}

/**
 * Exact piecewise flat + parabolic transition + incline step-tread top surface elevation
 * matching the visual instanced treads across the full comb-to-comb span [-12.45, +12.45]
 * to < 1 cm accuracy, smoothly feathering flush into the comb plates at z = ±12.45.
 */
export function getStepSurfaceY(z, yBase = 0) {
  const slopeRatio = Math.min(1, escalatorSlopeAtZ(z) / ESC_SLOPE);
  const combFeather = 1.0 - smoothstep01(11.8048, 12.45, Math.abs(z));
  const treadProudness = (0.0525 + 0.062 * slopeRatio) * combFeather;
  return escalatorYAtZ(z, yBase) + treadProudness;
}

function evaluatePassengerClosedLoop(uNorm, loopCfg, outState) {
  const rideLen = ESC_SPAN; // 24.8m
  const turnRadius = Math.abs(loopCfg.xDown - loopCfg.xUp) * 0.5; // 1.15m
  const turnLen = Math.PI * turnRadius + 0.9; // ~4.51m
  const totalLen = 2 * rideLen + 2 * turnLen; // ~58.62m

  let s = (((uNorm % 1) + 1) % 1) * totalLen;
  const xMid = 0.5 * (loopCfg.xUp + loopCfg.xDown);

  if (s < rideLen) {
    const t = s / rideLen;
    const z = THREE.MathUtils.lerp(ESC_Z_MIN, ESC_Z_MAX, t);
    outState.x = loopCfg.xUp + loopCfg.lateralOffset;
    outState.z = z;
    outState.y = getStepSurfaceY(z, loopCfg.yBase);
    outState.yaw = 0; // facing +Z
    outState.isWalking = t < 0.05 || t > 0.95;
    outState.onRail = !outState.isWalking;
    return;
  }
  s -= rideLen;

  if (s < turnLen) {
    const t = s / turnLen;
    const theta = t * Math.PI;
    const startSign = loopCfg.xUp < loopCfg.xDown ? -1 : 1;
    outState.x = xMid + startSign * Math.cos(theta) * turnRadius;
    outState.z = ESC_Z_MAX + 0.35 + Math.sin(theta) * 1.15;
    outState.y = loopCfg.yBase + ESC_RISE;

    const dx = -startSign * Math.sin(theta) * turnRadius;
    const dz = Math.cos(theta) * 1.15;
    outState.yaw = Math.atan2(dx, dz);
    outState.isWalking = true;
    outState.onRail = false;
    return;
  }
  s -= turnLen;

  if (s < rideLen) {
    const t = s / rideLen;
    const z = THREE.MathUtils.lerp(ESC_Z_MAX, ESC_Z_MIN, t);
    outState.x = loopCfg.xDown - loopCfg.lateralOffset;
    outState.z = z;
    outState.y = getStepSurfaceY(z, loopCfg.yBase);
    outState.yaw = Math.PI; // facing -Z
    outState.isWalking = t < 0.05 || t > 0.95;
    outState.onRail = !outState.isWalking;
    return;
  }
  s -= rideLen;

  const t = s / turnLen;
  const theta = t * Math.PI;
  const startSign = loopCfg.xDown < loopCfg.xUp ? -1 : 1;
  outState.x = xMid + startSign * Math.cos(theta) * turnRadius;
  outState.z = ESC_Z_MIN - 0.35 - Math.sin(theta) * 1.15;
  outState.y = loopCfg.yBase;

  const dx = -startSign * Math.sin(theta) * turnRadius;
  const dz = -Math.cos(theta) * 1.15;
  outState.yaw = Math.atan2(dx, dz);
  outState.isWalking = true;
  outState.onRail = false;
}

// ---------------------------------------------------------------------------
// 2. Soft Radial Contact-AO Grounding Disc Helper
// ---------------------------------------------------------------------------

function createContactAODiscMaterial(peakAlpha = 0.28) {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1,
    uniforms: {
      uPeakAlpha: { value: peakAlpha },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      void main() {
        vUv = uv;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform float uPeakAlpha;
      varying vec2 vUv;
      void main() {
        vec2 d = (vUv - vec2(0.5)) * 2.0;
        float r2 = dot(d, d);
        if (r2 >= 1.0) discard;
        float falloff = (1.0 - r2) * (1.0 - r2);
        gl_FragColor = vec4(vec3(0.08, 0.10, 0.14), falloff * uPeakAlpha);
      }
    `,
  });
}

// ---------------------------------------------------------------------------
// 3. Character & Train Calibration Helpers
// ---------------------------------------------------------------------------

function findPivotBySuffix(root, suffix) {
  if (!root) return null;
  const target = `_${suffix}`.toLowerCase();
  const exact = suffix.toLowerCase();
  let found = null;
  root.traverse((obj) => {
    if (found) return;
    const raw = (obj.name || '').replace(/\.\d+$/, '').toLowerCase();
    if (raw === exact || raw.endsWith(target)) {
      found = obj;
    }
  });
  return found;
}

function captureBaseRotation(node) {
  if (!node) return null;
  return {
    node,
    rx: node.rotation.x,
    ry: node.rotation.y,
    rz: node.rotation.z,
  };
}

function calibrateTrainMaterials(trainRoot, envMap, maxAnisotropy) {
  trainRoot.traverse((obj) => {
    if (!obj.isMesh) return;
    const meshName = (obj.name || '').toLowerCase();
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    let isGlassMesh = meshName.includes('glass');

    for (const mat of mats) {
      if (!mat) continue;
      const mn = (mat.name || '').toLowerCase();

      if (envMap && 'envMap' in mat && !mat.envMap) {
        mat.envMap = envMap;
      }

      // Crisp anisotropic filtering across TrainHull, TrainMirrorRivets, TrainEngravedRoster & TrainMuseumPlaque
      for (const texKey of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) {
        if (mat[texKey]) {
          mat[texKey].anisotropy = maxAnisotropy;
          mat[texKey].needsUpdate = true;
        }
      }

      if (mn.includes('vitrineglass') || mn.includes('trainwindowglass') || mn.includes('glass')) {
        isGlassMesh = true;
        mat.transparent = true;
        mat.depthWrite = false;
        mat.side = THREE.DoubleSide;
        if ('envMapIntensity' in mat) {
          mat.envMapIntensity = Math.max(mat.envMapIntensity ?? 1.35, 1.35);
        }
        mat.needsUpdate = true;
      } else if (
        mn.includes('trainmirrorrivets') ||
        mn.includes('mirrorchrome') ||
        meshName.includes('trainhull')
      ) {
        // Smooth mirror-polished stainless streamliner reflections without roughness banding
        mat.metalness = Math.max(mat.metalness ?? 0.96, 0.96);
        if (!mat.roughnessMap) {
          mat.roughness = Math.min(mat.roughness ?? 0.06, 0.07);
        }
        if ('clearcoat' in mat) {
          mat.clearcoat = Math.max(mat.clearcoat ?? 0.35, 0.40);
          mat.clearcoatRoughness = 0.04;
        }
        if ('envMapIntensity' in mat) {
          mat.envMapIntensity = 1.38;
        }
        mat.needsUpdate = true;
      } else if (
        (mat.metalness ?? 0) >= 0.5 ||
        mn.includes('mirror') ||
        mn.includes('chrome') ||
        mn.includes('rail') ||
        mn.includes('brass') ||
        mn.includes('bogie') ||
        mn.includes('steel')
      ) {
        if ('envMapIntensity' in mat) {
          mat.envMapIntensity = Math.max(mat.envMapIntensity ?? 1.45, 1.40);
        }
        mat.needsUpdate = true;
      }

      if (mn.includes('roster') || mn.includes('plaque')) {
        if ('envMapIntensity' in mat) {
          mat.envMapIntensity = Math.max(mat.envMapIntensity ?? 1.35, 1.35);
        }
        mat.needsUpdate = true;
      }
    }

    if (isGlassMesh) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.renderOrder = Math.max(obj.renderOrder || 0, 3);
    }
  });
}

// ---------------------------------------------------------------------------
// 4. Collider & Landmark Normalization Helpers
// ---------------------------------------------------------------------------

function makeCollider(minX, minY, minZ, maxX, maxY, maxZ, label) {
  const min = new THREE.Vector3(minX, minY, minZ);
  const max = new THREE.Vector3(maxX, maxY, maxZ);
  return {
    label,
    id: label,
    type: 'aabb',
    min,
    max,
    minX,
    minY,
    minZ,
    maxX,
    maxY,
    maxZ,
    box: new THREE.Box3(min.clone(), max.clone()),
  };
}

function makeEscalatorCollider({ label, minX, maxX, yBase, dirZ, speed }) {
  const minZ = -12.45;
  const maxZ = 12.45;
  const yStart = dirZ >= 0 ? yBase : yBase + ESC_RISE;
  const yEnd = dirZ >= 0 ? yBase + ESC_RISE : yBase;
  return {
    type: 'escalator',
    label,
    id: label,
    min: new THREE.Vector3(minX, yBase, minZ),
    max: new THREE.Vector3(maxX, yBase + ESC_RISE, maxZ),
    minX,
    maxX,
    minZ,
    maxZ,
    yBase,
    yStart,
    yEnd,
    dirZ,
    speed,
    getStepSurfaceY: (z, yb = yBase) => getStepSurfaceY(z, yb),
  };
}

function makeLandmark({ id, name, position, lookAt, key, fov }) {
  const posVec = new THREE.Vector3(...position);
  const lookVec = new THREE.Vector3(...lookAt);
  const lm = {
    id,
    name,
    label: name,
    key,
    position: posVec,
    pos: posVec.clone(),
    lookAt: lookVec,
    target: lookVec.clone(),
  };
  if (typeof fov === 'number') {
    lm.fov = fov;
  }
  return lm;
}

// ---------------------------------------------------------------------------
// 5. Main Export: createEscalatorsAndTrain(scene, shared)
// ---------------------------------------------------------------------------

export function createEscalatorsAndTrain(scene, shared = {}) {
  const group = new THREE.Group();
  group.name = 'EscalatorsAndTrain';
  if (scene && group.parent !== scene) {
    scene.add(group);
  }

  const maxAnisotropy = shared.maxAnisotropy || 8;

  const disposables = {
    geometries: [],
    materials: [],
  };

  // -------------------------------------------------------------------------
  // A. Escalator Flight Specifications & Step Instancing State
  // -------------------------------------------------------------------------
  const escalatorSpecs = [
    { id: 'west_1f_2f_up', x: -14.85, yBase: 0.0, dir: 1 },
    { id: 'west_2f_1f_down', x: -17.15, yBase: 0.0, dir: -1 },
    { id: 'west_2f_3f_up', x: -14.85, yBase: 8.0, dir: 1 },
    { id: 'west_3f_2f_down', x: -17.15, yBase: 8.0, dir: -1 },
    { id: 'east_1f_2f_up', x: 14.85, yBase: 0.0, dir: 1 },
    { id: 'east_2f_1f_down', x: 17.15, yBase: 0.0, dir: -1 },
    { id: 'east_2f_3f_up', x: 14.85, yBase: 8.0, dir: 1 },
    { id: 'east_3f_2f_down', x: 17.15, yBase: 8.0, dir: -1 },
  ];

  const stepsPerEscalator = 62;
  const totalSteps = stepsPerEscalator * escalatorSpecs.length;
  const stepSpeedMetersPerSec = 0.62;

  let stepsInstanced = null;
  let risersInstanced = null;
  const riserLocalMatrix = new THREE.Matrix4();
  const riserWorldMatrix = new THREE.Matrix4();
  const stepDummy = new THREE.Object3D();

  // -------------------------------------------------------------------------
  // B. 44 Looping Commuters State
  // -------------------------------------------------------------------------
  const passengersGroup = new THREE.Group();
  passengersGroup.name = 'EscalatorPassengers';
  group.add(passengersGroup);

  const closedLoops = [
    { xUp: -14.85, xDown: -17.15, yBase: 0.0, count: 14 },
    { xUp: 14.85, xDown: 17.15, yBase: 0.0, count: 14 },
    { xUp: -14.85, xDown: -17.15, yBase: 8.0, count: 8 },
    { xUp: 14.85, xDown: 17.15, yBase: 8.0, count: 8 },
  ];

  const passengers = [];
  const loopLengthMeters = 2 * ESC_SPAN + 2 * (Math.PI * 1.15 + 0.9);
  const loopState = { x: 0, y: 0, z: 0, yaw: 0, isWalking: false, onRail: true };

  // -------------------------------------------------------------------------
  // C. Load GLBs via AssetLoader (cloneScene: false — zero 89 MB heap bloat!)
  // -------------------------------------------------------------------------
  const loadOpts = {
    renderer: shared?.renderer || null,
    envMap: shared?.envMap || null,
    cloneScene: false,
  };

  const readyPromise = Promise.all([
    loadSceneAsset('./models/vintage-train.glb', loadOpts),
    loadSceneAsset('./models/atrium-shell.glb', loadOpts),
    loadSceneAsset('./models/characters.glb', loadOpts),
  ])
    .then(([trainGltf, shellGltf, charsGltf]) => {
      // 1. Mount Vintage Train Exhibit
      const trainRoot = trainGltf.scene;
      calibrateTrainMaterials(trainRoot, shared?.envMap || null, maxAnisotropy);
      group.add(trainRoot);

      // 2. Extract EscalatorStepPrototype + EscalatorStepRiser via shared.stepPrototypes (zero cloning!)
      const shellScene = shellGltf.scene;
      const stepNode =
        shared?.stepPrototypes?.stepNode ||
        shellScene.getObjectByName('EscalatorStepPrototype');
      const riserNode =
        shared?.stepPrototypes?.riserNode ||
        stepNode?.getObjectByName('EscalatorStepRiser') ||
        shellScene.getObjectByName('EscalatorStepRiser');

      if (shared && !shared.stepPrototypes && (stepNode || riserNode)) {
        shared.stepPrototypes = {
          stepNode: stepNode || null,
          riserNode: riserNode || null,
        };
      }

      const stepMesh = stepNode?.isMesh ? stepNode : stepNode?.getObjectByProperty('isMesh', true);
      const riserMesh = riserNode?.isMesh ? riserNode : riserNode?.getObjectByProperty('isMesh', true);

      if (stepMesh) {
        const stepMat = stepMesh.material ? stepMesh.material.clone() : new THREE.MeshStandardMaterial();
        if (stepMat.color) stepMat.color.setHex(0x6e7782);
        stepMat.roughness = 0.36;
        stepMat.metalness = 0.55;
        if ('envMapIntensity' in stepMat) stepMat.envMapIntensity = 0.65;
        stepMat.needsUpdate = true;
        disposables.materials.push(stepMat);

        stepsInstanced = new THREE.InstancedMesh(stepMesh.geometry, stepMat, totalSteps);
        stepsInstanced.name = 'EscalatorStepsInstanced';
        stepsInstanced.castShadow = true;
        stepsInstanced.receiveShadow = true;
        stepsInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        group.add(stepsInstanced);
      }

      if (riserMesh) {
        riserLocalMatrix.compose(riserNode.position, riserNode.quaternion, riserNode.scale);
        risersInstanced = new THREE.InstancedMesh(riserMesh.geometry, riserMesh.material, totalSteps);
        risersInstanced.name = 'EscalatorRisersInstanced';
        risersInstanced.castShadow = true;
        risersInstanced.receiveShadow = true;
        risersInstanced.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        group.add(risersInstanced);
      }

      // 3. Build 44 Grounded Cloned Commuters from characters.glb
      const charsRoot = charsGltf.scene;
      const commuterProto = charsRoot.getObjectByName('Commuter');
      const riderProto = charsRoot.getObjectByName('ElevatorRider');

      if (commuterProto || riderProto) {
        const commuterAoGeo = new THREE.PlaneGeometry(0.50, 0.50);
        commuterAoGeo.rotateX(-Math.PI * 0.5);
        const commuterAoMat = createContactAODiscMaterial(0.28);
        disposables.geometries.push(commuterAoGeo);
        disposables.materials.push(commuterAoMat);

        const coatColors = [0xedeae3, 0x434a54, 0xc9c2b6, 0x2a2f37, 0xd0d7df, 0x9aa4ad];
        const trouserColors = [0x2c313a, 0xdcd8cf, 0x565e68];
        const hairColors = [0x1c1816, 0x2f2520, 0x4a3b31, 0xbec5ce];

        const buildPalettePool = (proto) => {
          if (!proto) return null;
          let baseTop = null;
          let baseBot = null;
          let baseHair = null;
          proto.traverse((o) => {
            if (!o.isMesh) return;
            const mats = Array.isArray(o.material) ? o.material : [o.material];
            for (const m of mats) {
              if (!m) continue;
              const nm = (m.name || '').toLowerCase();
              if (!baseTop && nm.includes('_top')) baseTop = m;
              if (!baseBot && nm.includes('_bottom')) baseBot = m;
              if (!baseHair && nm.includes('_hair')) baseHair = m;
            }
          });
          const tops = coatColors.map((hex) => {
            const c = baseTop ? baseTop.clone() : new THREE.MeshStandardMaterial({ roughness: 0.65 });
            c.color.setHex(hex);
            disposables.materials.push(c);
            return c;
          });
          const bots = trouserColors.map((hex) => {
            const c = baseBot ? baseBot.clone() : new THREE.MeshStandardMaterial({ roughness: 0.72 });
            c.color.setHex(hex);
            disposables.materials.push(c);
            return c;
          });
          const hairs = hairColors.map((hex) => {
            const c = baseHair ? baseHair.clone() : new THREE.MeshStandardMaterial({ roughness: 0.46 });
            c.color.setHex(hex);
            disposables.materials.push(c);
            return c;
          });
          return { tops, bots, hairs };
        };

        const commuterPool = buildPalettePool(commuterProto);
        const riderPool = buildPalettePool(riderProto);

        let pGlobalIdx = 0;
        for (const loopDef of closedLoops) {
          for (let i = 0; i < loopDef.count; i++) {
            const useRider = Boolean(riderProto) && (pGlobalIdx % 3 === 2 || !commuterProto);
            const proto = useRider ? riderProto : commuterProto;
            const pool = useRider ? riderPool : commuterPool;

            const figRoot = proto.clone(true);
            figRoot.name = `EscalatorCommuter_${pGlobalIdx}`;
            figRoot.position.set(0, 0, 0);
            figRoot.rotation.set(0, 0, 0);

            const heightScale = 0.94 + ((pGlobalIdx * 37) % 13) * 0.01;
            figRoot.scale.setScalar(heightScale);

            const topMat = pool.tops[pGlobalIdx % pool.tops.length];
            const botMat = pool.bots[(pGlobalIdx * 2 + 1) % pool.bots.length];
            const hairMat = pool.hairs[pGlobalIdx % pool.hairs.length];

            figRoot.traverse((o) => {
              if (!o.isMesh) return;
              o.castShadow = true;
              o.receiveShadow = true;
              const mats = Array.isArray(o.material) ? o.material : [o.material];
              const mapped = mats.map((m) => {
                if (!m) return m;
                const nm = (m.name || '').toLowerCase();
                if (nm.includes('_top')) return topMat;
                if (nm.includes('_bottom')) return botMat;
                if (nm.includes('_hair')) return hairMat;
                return m;
              });
              o.material = Array.isArray(o.material) ? mapped : mapped[0];
            });

            // Soft contact-AO disc under feet for 100% grounding on steps & landings
            const aoDisc = new THREE.Mesh(commuterAoGeo, commuterAoMat);
            aoDisc.position.set(0, 0.006, 0);
            aoDisc.renderOrder = 1;
            figRoot.add(aoDisc);

            passengersGroup.add(figRoot);

            const baseSide = pGlobalIdx % 2 === 0 ? 1 : -1;
            const isCompanion = i % 3 === 1;
            // Each rider (including companions) holds the nearest outer handrail (±0.61m) on their own side of the step!
            const railSide = isCompanion ? -baseSide : baseSide;
            // Companion pair spacing >= 0.025 (~1.48m longitudinal stagger + ±0.17m lateral stagger — zero shoulder overlap!)
            const leaderJitter = ((pGlobalIdx * 7) % 4) * 0.0018;
            const basePhase = isCompanion
              ? (i - 1) / loopDef.count + 0.0255
              : i / loopDef.count + leaderJitter;
            const lateralOffset = railSide * 0.18;

            const leftArm = captureBaseRotation(findPivotBySuffix(figRoot, 'LeftArm'));
            const leftForearm = captureBaseRotation(findPivotBySuffix(figRoot, 'LeftForearm'));
            const rightArm = captureBaseRotation(findPivotBySuffix(figRoot, 'RightArm'));
            const rightForearm = captureBaseRotation(findPivotBySuffix(figRoot, 'RightForearm'));

            passengers.push({
              root: figRoot,
              spine: captureBaseRotation(findPivotBySuffix(figRoot, 'Spine')),
              head: captureBaseRotation(findPivotBySuffix(figRoot, 'Head')),
              leftLeg: captureBaseRotation(findPivotBySuffix(figRoot, 'LeftLeg')),
              leftShin: captureBaseRotation(findPivotBySuffix(figRoot, 'LeftShin')),
              rightLeg: captureBaseRotation(findPivotBySuffix(figRoot, 'RightLeg')),
              rightShin: captureBaseRotation(findPivotBySuffix(figRoot, 'RightShin')),
              railArm: railSide > 0 ? rightArm : leftArm,
              railForearm: railSide > 0 ? rightForearm : leftForearm,
              freeArm: railSide > 0 ? leftArm : rightArm,
              freeForearm: railSide > 0 ? leftForearm : rightForearm,
              railSide,
              seed: pGlobalIdx * 1.718,
              loopCfg: {
                xUp: loopDef.xUp,
                xDown: loopDef.xDown,
                yBase: loopDef.yBase,
                lateralOffset,
              },
              basePhase,
              chatTurn: isCompanion ? -0.38 : i % 3 === 0 ? 0.32 : 0.0,
            });

            pGlobalIdx++;
          }
        }
      }

      // Prime frame 0 immediately
      update(0, 0.016);
    })
    .catch((err) => {
      console.error('[EscalatorsAndTrain] Failed loading scene assets:', err);
      throw err;
    });

  // -------------------------------------------------------------------------
  // D. Animation Update Functions
  // -------------------------------------------------------------------------
  function updateEscalatorSteps(elapsed) {
    if (!stepsInstanced && !risersInstanced) return;
    const uOffset = (elapsed * stepSpeedMetersPerSec) / ESC_SPAN;
    let instanceIdx = 0;

    for (let e = 0; e < escalatorSpecs.length; e++) {
      const spec = escalatorSpecs[e];
      for (let s = 0; s < stepsPerEscalator; s++) {
        let u = (s / stepsPerEscalator + spec.dir * uOffset) % 1;
        if (u < 0) u += 1;

        const z = THREE.MathUtils.lerp(ESC_Z_MIN, ESC_Z_MAX, u);
        let y = escalatorStepOriginY(z, spec.yBase);

        if (u < 0.024) {
          y -= (1 - u / 0.024) * 0.068;
        } else if (u > 0.976) {
          y -= ((u - 0.976) / 0.024) * 0.068;
        }

        stepDummy.position.set(spec.x, y, z);
        stepDummy.rotation.set(0, 0, 0);
        stepDummy.updateMatrix();

        if (stepsInstanced) {
          stepsInstanced.setMatrixAt(instanceIdx, stepDummy.matrix);
        }
        if (risersInstanced) {
          riserWorldMatrix.multiplyMatrices(stepDummy.matrix, riserLocalMatrix);
          risersInstanced.setMatrixAt(instanceIdx, riserWorldMatrix);
        }
        instanceIdx++;
      }
    }

    if (stepsInstanced) stepsInstanced.instanceMatrix.needsUpdate = true;
    if (risersInstanced) risersInstanced.instanceMatrix.needsUpdate = true;
  }

  function updatePassengers(elapsed) {
    if (passengers.length === 0) return;
    const loopAdvance = (elapsed * stepSpeedMetersPerSec) / loopLengthMeters;

    for (let i = 0; i < passengers.length; i++) {
      const p = passengers[i];
      const u = p.basePhase + loopAdvance;

      evaluatePassengerClosedLoop(u, p.loopCfg, loopState);

      // Stand shoes cleanly ON TOP of escalator step treads (+0.055m on step run, feathered flush at landings)
      const stepRideFeather = 1.0 - smoothstep01(11.35, 12.40, Math.abs(loopState.z));
      const shoeClearanceY = loopState.onRail ? stepRideFeather * 0.055 : 0.0;
      p.root.position.set(loopState.x, loopState.y + shoeClearanceY, loopState.z);
      p.root.rotation.y = loopState.yaw;

      const t = elapsed * 1.8 + p.seed;

      if (loopState.isWalking) {
        const stride = Math.sin(elapsed * 4.4 + p.seed) * 0.30;
        if (p.leftLeg) p.leftLeg.node.rotation.x = p.leftLeg.rx + stride;
        if (p.rightLeg) p.rightLeg.node.rotation.x = p.rightLeg.rx - stride;
        if (p.leftShin) p.leftShin.node.rotation.x = p.leftShin.rx + Math.max(0, -stride) * 0.45;
        if (p.rightShin) p.rightShin.node.rotation.x = p.rightShin.rx + Math.max(0, stride) * 0.45;
        p.root.position.y += Math.abs(Math.cos(elapsed * 4.4 + p.seed)) * 0.016;

        if (p.spine) {
          p.spine.node.rotation.y = p.spine.ry;
          p.spine.node.rotation.x = p.spine.rx + 0.03;
        }
        if (p.head) {
          p.head.node.rotation.y = p.head.ry + Math.sin(t * 0.5) * 0.12;
          p.head.node.rotation.x = p.head.rx + 0.03;
        }
        if (p.railArm) {
          p.railArm.node.rotation.set(p.railArm.rx - stride * 0.24, p.railArm.ry, p.railArm.rz + p.railSide * 0.08);
        }
        if (p.railForearm) {
          p.railForearm.node.rotation.set(p.railForearm.rx - 0.24, p.railForearm.ry, p.railForearm.rz);
        }
        if (p.freeArm) {
          p.freeArm.node.rotation.set(p.freeArm.rx + stride * 0.24, p.freeArm.ry, p.freeArm.rz - p.railSide * 0.08);
        }
        if (p.freeForearm) {
          p.freeForearm.node.rotation.set(p.freeForearm.rx - 0.24, p.freeForearm.ry, p.freeForearm.rz);
        }
      } else {
        if (p.leftLeg) p.leftLeg.node.rotation.x = p.leftLeg.rx + 0.02;
        if (p.rightLeg) p.rightLeg.node.rotation.x = p.rightLeg.rx - 0.03;
        if (p.leftShin) p.leftShin.node.rotation.x = p.leftShin.rx;
        if (p.rightShin) p.rightShin.node.rotation.x = p.rightShin.rx;

        if (p.spine) {
          p.spine.node.rotation.y = p.spine.ry + p.chatTurn * 0.45 + Math.sin(t * 0.45) * 0.035;
          p.spine.node.rotation.x = p.spine.rx + Math.sin(t * 0.7) * 0.015;
        }
        if (p.head) {
          p.head.node.rotation.y = p.head.ry + p.chatTurn * 0.55 + Math.sin(t * 0.72) * (p.chatTurn !== 0 ? 0.16 : 0.11);
          p.head.node.rotation.x = p.head.rx + (p.chatTurn !== 0 ? Math.sin(t * 1.15) * 0.055 : Math.sin(t * 0.4) * 0.035);
        }
        if (p.railArm) {
          p.railArm.node.rotation.set(
            p.railArm.rx + 0.02,
            p.railArm.ry + p.railSide * 0.04,
            p.railArm.rz + p.railSide * 0.16
          );
        }
        if (p.railForearm) {
          p.railForearm.node.rotation.set(
            p.railForearm.rx - 0.82,
            p.railForearm.ry - p.railSide * 0.04,
            p.railForearm.rz + p.railSide * 0.08
          );
        }
        if (p.freeArm) {
          if (p.chatTurn !== 0) {
            p.freeArm.node.rotation.set(
              p.freeArm.rx - 0.02 + Math.sin(t * 1.3) * 0.04,
              p.freeArm.ry,
              p.freeArm.rz - p.railSide * 0.08
            );
          } else {
            p.freeArm.node.rotation.set(p.freeArm.rx + 0.08, p.freeArm.ry, p.freeArm.rz - p.railSide * 0.08);
          }
        }
        if (p.freeForearm) {
          if (p.chatTurn !== 0) {
            p.freeForearm.node.rotation.set(
              p.freeForearm.rx - 0.52 + Math.cos(t * 1.3) * 0.06,
              p.freeForearm.ry,
              p.freeForearm.rz
            );
          } else {
            p.freeForearm.node.rotation.set(p.freeForearm.rx - 0.32, p.freeForearm.ry, p.freeForearm.rz);
          }
        }
      }
    }
  }

  // -------------------------------------------------------------------------
  // E. Watertight Colliders & Unobstructed Landmarks
  // -------------------------------------------------------------------------
  const colliders = [
    // 1F Vintage Train Museum Vitrine Plinth & Glass Enclosure
    makeCollider(20.45, 0.0, -22.25, 25.15, 4.35, 2.25, 'vintage-train-vitrine'),
    // Angled Brushed-Steel Museum Lectern Plaque
    makeCollider(19.82, 0.0, -8.0, 20.45, 1.45, -7.2, 'vintage-train-plaque'),

    // Full Comb-to-Comb Rideable Escalator Lanes (z in [-12.45, +12.45] + exact getStepSurfaceY)
    makeEscalatorCollider({ label: 'west-1f-2f-up', minX: -15.45, maxX: -14.25, yBase: 0.0, dirZ: 1, speed: stepSpeedMetersPerSec }),
    makeEscalatorCollider({ label: 'east-1f-2f-up', minX: 14.25, maxX: 15.45, yBase: 0.0, dirZ: 1, speed: stepSpeedMetersPerSec }),
    makeEscalatorCollider({ label: 'west-2f-3f-up', minX: -15.45, maxX: -14.25, yBase: 8.0, dirZ: 1, speed: stepSpeedMetersPerSec }),
    makeEscalatorCollider({ label: 'east-2f-3f-up', minX: 14.25, maxX: 15.45, yBase: 8.0, dirZ: 1, speed: stepSpeedMetersPerSec }),
    makeEscalatorCollider({ label: 'west-2f-1f-down', minX: -17.75, maxX: -16.55, yBase: 0.0, dirZ: -1, speed: stepSpeedMetersPerSec }),
    makeEscalatorCollider({ label: 'east-2f-1f-down', minX: 16.55, maxX: 17.75, yBase: 0.0, dirZ: -1, speed: stepSpeedMetersPerSec }),
    makeEscalatorCollider({ label: 'west-3f-2f-down', minX: -17.75, maxX: -16.55, yBase: 8.0, dirZ: -1, speed: stepSpeedMetersPerSec }),
    makeEscalatorCollider({ label: 'east-3f-2f-down', minX: 16.55, maxX: 17.75, yBase: 8.0, dirZ: -1, speed: stepSpeedMetersPerSec }),

    // Walkable 2F & 3F Escalator Mezzanine Turnaround Landing Decks
    { ...makeCollider(-18.45, 7.62, 10.3, -13.55, 8.0, 16.1, 'west-2f-south-deck'), walkable: true, type: 'platform' },
    { ...makeCollider(-18.45, 7.62, -16.1, -13.55, 8.0, -10.3, 'west-2f-north-deck'), walkable: true, type: 'platform' },
    { ...makeCollider(-18.45, 15.62, 10.3, -13.55, 16.0, 16.1, 'west-3f-south-deck'), walkable: true, type: 'platform' },
    { ...makeCollider(13.55, 7.62, 10.3, 18.45, 8.0, 16.1, 'east-2f-south-deck'), walkable: true, type: 'platform' },
    { ...makeCollider(13.55, 7.62, -16.1, 18.45, 8.0, -10.3, 'east-2f-north-deck'), walkable: true, type: 'platform' },
    { ...makeCollider(13.55, 15.62, 10.3, 18.45, 16.0, 16.1, 'east-3f-south-deck'), walkable: true, type: 'platform' },

    // 1F Low-Headroom Under-Truss Blockers (z in [-3.8, +9.5], y in [0, 2.2])
    // Prevents 1F walkers from entering the solid sloped escalator belly while staying below escalator riders (y >= 2.48m at z >= -3.8)
    makeCollider(-17.92, 0.0, -3.8, -14.08, 2.2, 9.5, 'west-1f-under-truss'),
    makeCollider(14.08, 0.0, -3.8, 17.92, 2.2, 9.5, 'east-1f-under-truss'),

    // Full-height bay support columns (EscSupportCol: North y=0..16.4, South y=0..18.6)
    makeCollider(-18.45, 0.0, -15.6, -18.05, 16.4, -15.2, 'west-col-nw'),
    makeCollider(-13.95, 0.0, -15.6, -13.55, 16.4, -15.2, 'west-col-ne'),
    makeCollider(-18.45, 0.0, 15.2, -18.05, 18.6, 15.6, 'west-col-sw'),
    makeCollider(-13.95, 0.0, 15.2, -13.55, 18.6, 15.6, 'west-col-se'),

    makeCollider(13.55, 0.0, -15.6, 13.95, 16.4, -15.2, 'east-col-nw'),
    makeCollider(18.05, 0.0, -15.6, 18.45, 16.4, -15.2, 'east-col-ne'),
    makeCollider(13.55, 0.0, 15.2, 13.95, 18.6, 15.6, 'east-col-sw'),
    makeCollider(18.05, 0.0, 15.2, 18.45, 18.6, 15.6, 'east-col-se'),
  ];

  // Full-length Escalator Outer/Inner Glass Balustrades & Center Dividers across z in [-12.6, +12.6]
  // Stepped along the true incline for both 1F-2F (y in [0, 9.65]) and 2F-3F (y in [8.0, 17.65])
  // so riders never fall sideways while keeping high-headroom underpasses (1F south & 2F south deck) clear!
  for (const yBase of [0.0, 8.0]) {
    const tierTag = yBase < 1 ? '1f2f' : '2f3f';
    for (let seg = 0; seg < 4; seg++) {
      const z0 = -12.6 + seg * 6.3;
      const z1 = z0 + 6.3;
      const yMin = Math.max(yBase, escalatorYAtZ(z0, yBase) - 0.35);
      const yMax = escalatorYAtZ(z1, yBase) + 1.65;

      colliders.push(
        makeCollider(-17.94, yMin, z0, -17.74, yMax, z1, `west-${tierTag}-outer-balustrade-${seg}`),
        makeCollider(-16.56, yMin, z0, -15.44, yMax, z1, `west-${tierTag}-center-divider-${seg}`),
        makeCollider(-14.26, yMin, z0, -14.06, yMax, z1, `west-${tierTag}-inner-balustrade-${seg}`),

        makeCollider(14.06, yMin, z0, 14.26, yMax, z1, `east-${tierTag}-inner-balustrade-${seg}`),
        makeCollider(15.44, yMin, z0, 16.56, yMax, z1, `east-${tierTag}-center-divider-${seg}`),
        makeCollider(17.74, yMin, z0, 17.94, yMax, z1, `east-${tierTag}-outer-balustrade-${seg}`)
      );
    }
  }

  // 2F (Y=8) and 3F (Y=16) Mezzanine Glass Balustrade Void Colliders (synced to closed X = ±18.45 slabs!)
  [
    { y: 8.0, hasNorthEsc: true },
    { y: 16.0, hasNorthEsc: false },
  ].forEach(({ y, hasNorthEsc }) => {
    const y0 = y;
    const y1 = y + 1.45;
    const tag = `${y}f`;

    // North & South central void balustrades (X in [-11, 11], Z = ±22, gapped across North skybridge X in [-1.30, +1.30])
    colliders.push(
      makeCollider(-11.0, y0, -22.08, -1.30, y1, -21.92, `mezz-${tag}-void-north-west`),
      makeCollider(1.30, y0, -22.08, 11.0, y1, -21.92, `mezz-${tag}-void-north-east`),
      makeCollider(-11.0, y0, 21.92, 11.0, y1, 22.08, `mezz-${tag}-void-south`)
    );

    // 45-degree corner chamfers (±11..±14, ±19..±22) approximated with 6 tight overlapping AABBs
    for (let s = 0; s < 6; s++) {
      const t = (s + 0.5) / 6;
      const dx = THREE.MathUtils.lerp(11.0, 14.0, t);
      const dz = THREE.MathUtils.lerp(22.0, 19.0, t);
      const r = 0.34;
      colliders.push(
        makeCollider(-dx - r, y0, -dz - r, -dx + r, y1, -dz + r, `mezz-${tag}-chamfer-nw-${s}`),
        makeCollider(dx - r, y0, -dz - r, dx + r, y1, -dz + r, `mezz-${tag}-chamfer-ne-${s}`),
        makeCollider(-dx - r, y0, dz - r, -dx + r, y1, dz + r, `mezz-${tag}-chamfer-sw-${s}`),
        makeCollider(dx - r, y0, dz - r, dx + r, y1, dz + r, `mezz-${tag}-chamfer-se-${s}`)
      );
    }

    // Inner necks at X = ±14 (Z in [-19,-16] and [16,19])
    colliders.push(
      makeCollider(-14.08, y0, -19.0, -13.92, y1, -16.0, `mezz-${tag}-neck-nw`),
      makeCollider(-14.08, y0, 16.0, -13.92, y1, 19.0, `mezz-${tag}-neck-sw`),
      makeCollider(13.92, y0, -19.0, 14.08, y1, -16.0, `mezz-${tag}-neck-ne`),
      makeCollider(13.92, y0, 16.0, 14.08, y1, 19.0, `mezz-${tag}-neck-se`)
    );

    // Outer West & East escalator-slot balustrades right along the new X = ±18.45 slab edge (Z in [-16.04, 16.04])
    // Zero phantom cross-walls outside |X| > 18.46 so 2F/3F outer galleries are 100% open!
    colliders.push(
      makeCollider(-18.46, y0, -16.04, -18.30, y1, 16.04, `mezz-${tag}-well-west`),
      makeCollider(18.30, y0, -16.04, 18.46, y1, 16.04, `mezz-${tag}-well-east`),

      // South inner return lip (±13.56..±14.08 at Z = +16) + landing inner side guardrails & center dividers
      makeCollider(-14.08, y0, 15.92, -13.56, y1, 16.08, `mezz-${tag}-well-sw-inner`),
      makeCollider(13.56, y0, 15.92, 14.08, y1, 16.08, `mezz-${tag}-well-se-inner`),
      makeCollider(-13.70, y0, 10.2, -13.54, y1, 16.04, `mezz-${tag}-deck-sw-inner`),
      makeCollider(13.54, y0, 10.2, 13.70, y1, 16.04, `mezz-${tag}-deck-se-inner`),
      makeCollider(-16.56, y0, 10.2, -15.44, y1, 12.6, `mezz-${tag}-div-sw`),
      makeCollider(15.44, y0, 10.2, 16.56, y1, 12.6, `mezz-${tag}-div-se`)
    );

    if (hasNorthEsc) {
      // 2F North escalator landing inner guardrails & center dividers (no cross-walls outside |X| > 18.46!)
      colliders.push(
        makeCollider(-14.08, y0, -16.08, -13.56, y1, -15.92, `mezz-${tag}-well-nw-inner`),
        makeCollider(13.56, y0, -16.08, 14.08, y1, -15.92, `mezz-${tag}-well-ne-inner`),
        makeCollider(-13.70, y0, -16.04, -13.54, y1, -10.2, `mezz-${tag}-deck-nw-inner`),
        makeCollider(13.54, y0, -16.04, 13.70, y1, -10.2, `mezz-${tag}-deck-ne-inner`),
        makeCollider(-16.56, y0, -12.6, -15.44, y1, -10.2, `mezz-${tag}-div-nw`),
        makeCollider(15.44, y0, -12.6, 16.56, y1, -10.2, `mezz-${tag}-div-ne`)
      );
    } else {
      // 3F North has no escalator landing deck — seal Z = -16.0 strictly across the escalator slot [±13.92, ±18.46]
      colliders.push(
        makeCollider(-18.46, y0, -16.08, -13.92, y1, -15.92, `mezz-${tag}-well-nw-closed`),
        makeCollider(13.92, y0, -16.08, 18.46, y1, -15.92, `mezz-${tag}-well-ne-closed`)
      );
    }
  });

  // 4F (Y = 24.0) Atrium Void Glass Balustrade Colliders (matching void_4f polygon in atrium-shell.glb)
  {
    const y0 = 24.0;
    const y1 = 25.45;
    colliders.push(
      makeCollider(-12.05, y0, -24.58, -1.30, y1, -24.42, 'mezz-24f-void-north-west'),
      makeCollider(1.30, y0, -24.58, 12.05, y1, -24.42, 'mezz-24f-void-north-east'),
      makeCollider(-12.05, y0, 24.42, 12.05, y1, 24.58, 'mezz-24f-void-south'),
      makeCollider(-15.58, y0, -21.05, -15.42, y1, 21.05, 'mezz-24f-void-west'),
      makeCollider(15.42, y0, -21.05, 15.58, y1, -16.15, 'mezz-24f-neck-ne'),
      makeCollider(15.42, y0, 16.15, 15.58, y1, 21.05, 'mezz-24f-neck-se'),
      makeCollider(15.42, y0, -16.28, 33.88, y1, -16.12, 'mezz-24f-well-ne'),
      makeCollider(15.42, y0, 16.12, 33.88, y1, 16.28, 'mezz-24f-well-se'),
      makeCollider(33.72, y0, -16.25, 33.88, y1, 16.25, 'mezz-24f-well-east')
    );
    for (let s = 0; s < 6; s++) {
      const t = (s + 0.5) / 6;
      const dx = THREE.MathUtils.lerp(12.0, 15.5, t);
      const dz = THREE.MathUtils.lerp(24.5, 21.0, t);
      const r = 0.36;
      colliders.push(
        makeCollider(-dx - r, y0, -dz - r, -dx + r, y1, -dz + r, `mezz-24f-chamfer-nw-${s}`),
        makeCollider(dx - r, y0, -dz - r, dx + r, y1, -dz + r, `mezz-24f-chamfer-ne-${s}`),
        makeCollider(-dx - r, y0, dz - r, -dx + r, y1, dz + r, `mezz-24f-chamfer-sw-${s}`),
        makeCollider(dx - r, y0, dz - r, dx + r, y1, dz + r, `mezz-24f-chamfer-se-${s}`)
      );
    }
  }

  const landmarks = [
    {
      ...makeLandmark({
        id: 'sun-split-escalators',
        name: '60° Sun-Bisected Escalators',
        key: '2',
        position: [-2.8, 7.2, 9.6],
        lookAt: [-15.8, 4.8, -0.8],
        fov: 48,
      }),
      mode: 'soul',
    },
    {
      ...makeLandmark({
        id: 'vintage-train',
        name: 'Mirror-Polished Vintage Train & Engraved Roster',
        key: '4',
        position: [18.30, 1.84, -3.45],
        lookAt: [22.25, 1.94, -9.35],
        fov: 48,
      }),
      mode: 'stroll',
    },
    {
      ...makeLandmark({
        id: 'engraved-engineers-roster',
        name: 'Engraved Engineers & Designers Close-Up',
        key: '7',
        // Frames 100% of all 3 columns + "1938 SILVER ZEPHYR..." unclipped while keeping the y=1.24m rail below the plate
        position: [18.36, 2.08, -10.46],
        lookAt: [21.31, 1.86, -10.45],
        fov: 54,
      }),
      mode: 'stroll',
    },
  ];

  function update(elapsed = 0, _delta = 0.016) {
    updateEscalatorSteps(elapsed);
    updatePassengers(elapsed);
  }

  function dispose() {
    stepsInstanced?.dispose?.();
    risersInstanced?.dispose?.();
    stepsInstanced = null;
    risersInstanced = null;
    group.traverse((obj) => {
      if (obj.isInstancedMesh) {
        obj.dispose?.();
      }
    });
    group.removeFromParent();
    for (const g of disposables.geometries) g?.dispose?.();
    for (const m of disposables.materials) m?.dispose?.();
    disposables.geometries.length = 0;
    disposables.materials.length = 0;
  }

  return {
    group,
    readyPromise,
    update,
    colliders,
    landmarks,
    getStepSurfaceY,
    dispose,
  };
}
