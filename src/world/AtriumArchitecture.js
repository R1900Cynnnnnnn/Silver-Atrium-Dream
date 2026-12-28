import * as THREE from 'three';
import { loadSceneAsset } from './AssetLoader.js';

/**
 * Silver Atrium Dream — Blender-Baked Silver-White Geometric Architecture,
 * Restrained 60° Pale-Yellow Volumetric Sunbeams & Dust Motes,
 * Central Panoramic Glass Elevator + 3 Grounded Animated Riders,
 * and 1F Lush Botanical Oasis Garden with Defensive Transform Guard & Organic Sway.
 *
 * Strictly owns: src/world/AtriumArchitecture.js
 */

// ---------------------------------------------------------------------------
// Collider Helper (Compatible with Box3, min/max Vector3, and minX..maxZ)
// ---------------------------------------------------------------------------

function makeCollider(minX, minY, minZ, maxX, maxY, maxZ, label = '') {
  const box = new THREE.Box3(
    new THREE.Vector3(minX, minY, minZ),
    new THREE.Vector3(maxX, maxY, maxZ)
  );
  box.minX = minX;
  box.minY = minY;
  box.minZ = minZ;
  box.maxX = maxX;
  box.maxY = maxY;
  box.maxZ = maxZ;
  box.box = box;
  box.label = label;
  return box;
}

// ---------------------------------------------------------------------------
// Soft Radial Contact-AO Grounding Disc Helper
// ---------------------------------------------------------------------------

function createContactAODiscMaterial(peakAlpha = 0.30) {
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
// Character Pivot & Clothing Tint Helpers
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

function applyCloneAttireColors(charRoot, { topHex, bottomHex, hairHex }, trackedMaterials) {
  const topMatCache = new Map();
  const botMatCache = new Map();
  const hairMatCache = new Map();

  charRoot.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    obj.castShadow = true;
    obj.receiveShadow = true;

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const updated = mats.map((m) => {
      if (!m) return m;
      const nm = (m.name || '').toLowerCase();
      if (topHex !== undefined && nm.includes('_top')) {
        if (!topMatCache.has(m.uuid)) {
          const cloned = m.clone();
          cloned.color.setHex(topHex);
          topMatCache.set(m.uuid, cloned);
          trackedMaterials.push(cloned);
        }
        return topMatCache.get(m.uuid);
      }
      if (bottomHex !== undefined && nm.includes('_bottom')) {
        if (!botMatCache.has(m.uuid)) {
          const cloned = m.clone();
          cloned.color.setHex(bottomHex);
          botMatCache.set(m.uuid, cloned);
          trackedMaterials.push(cloned);
        }
        return botMatCache.get(m.uuid);
      }
      if (hairHex !== undefined && nm.includes('_hair')) {
        if (!hairMatCache.has(m.uuid)) {
          const cloned = m.clone();
          cloned.color.setHex(hairHex);
          hairMatCache.set(m.uuid, cloned);
          trackedMaterials.push(cloned);
        }
        return hairMatCache.get(m.uuid);
      }
      return m;
    });
    obj.material = Array.isArray(obj.material) ? updated : updated[0];
  });
}

// ---------------------------------------------------------------------------
// Restrained 60° Pale-Yellow Volumetric Sunbeam Shader & Sunlit Dust Motes
// (NaN-proof on D3D11 MSAA — zero pow/log2 calls; clears elevator cab & 1F floor)
// ---------------------------------------------------------------------------

function createSunbeamShaderMaterial(sunColorHex = 0xfff0b8) {
  const c = new THREE.Color(sunColorHex);
  return new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Vector3(c.r * 1.18, c.g * 1.15, c.b * 0.98) },
      uTime: { value: 0 },
      uOpacity: { value: 0.049 },
    },
    vertexShader: /* glsl */ `
      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vUv = uv;
        vec4 worldPos = modelMatrix * vec4(position, 1.0);
        vWorldPos = worldPos.xyz;
        vWorldNormal = normalize(mat3(modelMatrix) * normal);
        gl_Position = projectionMatrix * viewMatrix * worldPos;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      uniform float uTime;
      uniform float uOpacity;

      varying vec2 vUv;
      varying vec3 vWorldPos;
      varying vec3 vWorldNormal;

      void main() {
        vec2 uvSafe = clamp(vUv, 0.0, 1.0);

        float edgeX = smoothstep(0.04, 0.30, uvSafe.x) * smoothstep(0.96, 0.70, uvSafe.x);
        float edgeY = smoothstep(0.03, 0.24, uvSafe.y) * smoothstep(0.99, 0.84, uvSafe.y);

        float verticalGrad = mix(0.35, 1.0, uvSafe.y * (1.35 - 0.35 * uvSafe.y));

        // World-space clearance: keep central elevator cab (r <= 3.2m) 100% clear & fade softly near y = 1.5m
        float radialXZ = length(vWorldPos.xz);
        float cabClear = smoothstep(3.25, 4.65, radialXZ);
        float floorFade = smoothstep(1.5, 4.8, vWorldPos.y);

        float s1 = 0.5 + 0.5 * sin(uvSafe.x * 18.8495 + 0.4);
        float s2 = 0.5 + 0.5 * cos(uvSafe.x * 9.4247 - 0.7);
        float shaftRays = 0.58 + 0.42 * (0.62 * s1 + 0.38 * s2);

        vec3 toCam = cameraPosition - vWorldPos;
        float camDist = length(toCam);
        vec3 viewDir = toCam / max(camDist, 0.0001);
        vec3 nWorld = vWorldNormal / max(length(vWorldNormal), 0.0001);
        float ndotv = clamp(abs(dot(nWorld, viewDir)), 0.001, 1.0);
        float viewFade = smoothstep(0.06, 0.42, ndotv);
        float nearFade = smoothstep(1.8, 6.2, camDist);

        float shimmer = 0.93 + 0.07 * sin(uvSafe.x * 11.0 + uTime * 0.42) * cos(uvSafe.y * 6.0 - uTime * 0.26);

        float alpha = clamp(
          uOpacity * edgeX * edgeY * verticalGrad * cabClear * floorFade * shaftRays * viewFade * nearFade * shimmer,
          0.0,
          0.16
        );
        if (alpha < 0.0005) discard;

        vec3 safeCol = clamp(uColor, vec3(0.0), vec3(1.6));
        gl_FragColor = vec4(safeCol, alpha);
      }
    `,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
  });
}

function createSunMotesSystem(sunColorHex = 0xfff0b8) {
  const count = 135;
  const positions = new Float32Array(count * 3);
  const seeds = new Float32Array(count);

  let seed = 5517;
  const rand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let i = 0; i < count; i++) {
    let px = 0;
    let pz = 0;
    // Keep dust motes strictly outside the (0, *, 0) panoramic glass elevator shaft
    for (let attempt = 0; attempt < 8; attempt++) {
      px = (rand() - 0.44) * 38.0;
      pz = -15.5 + rand() * 15.8;
      if (px * px + pz * pz > 3.7 * 3.7) break;
    }
    positions[i * 3] = px;
    positions[i * 3 + 1] = 2.0 + rand() * 23.0;
    positions[i * 3 + 2] = pz;
    seeds[i] = rand() * 100.0;
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 1));

  const col = new THREE.Color(sunColorHex);
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    uniforms: {
      uTime: { value: 0 },
      uColor: { value: new THREE.Vector3(col.r * 1.18, col.g * 1.14, col.b * 0.96) },
    },
    vertexShader: /* glsl */ `
      attribute float aSeed;
      uniform float uTime;
      varying float vAlpha;

      void main() {
        vec3 p = position;
        float t = uTime * 0.28 + aSeed;
        p.x += sin(t * 1.1) * 0.42;
        p.y += sin(t * 0.7 + aSeed) * 0.50;
        p.z += cos(t * 0.9) * 0.42;

        float cabMask = smoothstep(3.3, 4.4, length(p.xz));
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        float dist = max(1.0, -mv.z);
        gl_PointSize = clamp(22.0 / dist, 1.4, 5.2);
        vAlpha = cabMask * smoothstep(46.0, 6.0, dist) * (0.55 + 0.45 * sin(uTime * 0.9 + aSeed * 3.1));
        gl_Position = projectionMatrix * mv;
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uColor;
      varying float vAlpha;

      void main() {
        vec2 uv = gl_PointCoord - vec2(0.5);
        float r2 = dot(uv, uv) * 4.0;
        if (r2 >= 1.0) discard;
        float soft = (1.0 - r2) * (1.0 - r2);
        float a = clamp(soft * vAlpha * 0.26, 0.0, 0.36);
        gl_FragColor = vec4(uColor, a);
      }
    `,
  });

  const points = new THREE.Points(geo, mat);
  points.name = 'SunbeamDustMotes';
  points.castShadow = false;
  points.receiveShadow = false;
  points.renderOrder = 9;
  return { points, geometry: geo, material: mat };
}

// ---------------------------------------------------------------------------
// Glass & Material Calibration Helper
// ---------------------------------------------------------------------------

function calibrateAtriumGlass(root, envMap) {
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    const meshName = (obj.name || '').toLowerCase();
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    let hasGlassMat = meshName.includes('glass') || meshName.includes('clerestory');

    for (const mat of mats) {
      if (!mat) continue;
      const matName = (mat.name || '').toLowerCase();
      const isGlass =
        matName.includes('elevatorglass') ||
        matName.includes('clerestoryglass') ||
        matName.includes('balustradeglass') ||
        matName.includes('glass');

      if (isGlass) {
        hasGlassMat = true;
        mat.transparent = true;
        mat.depthWrite = false;
        mat.side = THREE.DoubleSide;
        mat.opacity = Math.min(mat.opacity ?? 0.10, 0.10);
        mat.roughness = 0.03;
        if (mat.color) mat.color.setRGB(0.88, 0.94, 0.99);
        if ('clearcoat' in mat) {
          mat.clearcoat = 0.35;
          mat.clearcoatRoughness = 0.04;
        }
        if (envMap && 'envMap' in mat && !mat.envMap) {
          mat.envMap = envMap;
        }
        if ('envMapIntensity' in mat) {
          mat.envMapIntensity = 0.45;
        }
        mat.needsUpdate = true;
      }
    }

    if (hasGlassMat) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.renderOrder = Math.max(obj.renderOrder || 0, 3);
    }
  });
}

function calibrateAtriumStructure(shellRoot, envMap) {
  let hasSeparateBlades = false;
  shellRoot.traverse((obj) => {
    if (!obj.isMesh) return;
    const nm = (obj.name || '').toLowerCase();
    if (nm.includes('skylightblade') || nm.includes('louver')) {
      hasSeparateBlades = true;
      obj.castShadow = false;
    }
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    for (const mat of mats) {
      if (!mat) continue;
      const mn = (mat.name || '').toLowerCase();
      if (envMap && 'envMap' in mat && !mat.envMap) {
        mat.envMap = envMap;
      }
      if (nm.includes('elevmullion')) {
        if (mat.color) mat.color.setHex(0xdce2ea);
        mat.metalness = 0.88;
        mat.roughness = 0.18;
        if ('envMapIntensity' in mat) mat.envMapIntensity = 1.5;
        mat.needsUpdate = true;
      } else if (mn.includes('satinsteel') && (nm.includes('atriumstructure') || nm.includes('elevator'))) {
        if (mat.color) mat.color.lerp(new THREE.Color(0xdbe1ea), 0.35);
        mat.metalness = Math.max(mat.metalness ?? 0.45, 0.72);
        mat.roughness = Math.min(mat.roughness ?? 0.32, 0.24);
        if ('envMapIntensity' in mat) {
          mat.envMapIntensity = Math.max(mat.envMapIntensity ?? 1.2, 1.45);
        }
        mat.needsUpdate = true;
      }
    }
  });

  // If thin SkylightBlade60 louvers are still merged inside AtriumStructure_Static,
  // detach only those louver triangles into a non-shadow-casting sibling mesh so
  // SunCutterBeam & canopies cast crisp 60° chiaroscuro without sawtooth louver teeth.
  if (!hasSeparateBlades) {
    const structMesh = shellRoot.getObjectByName('AtriumStructure_Static');
    const geo = structMesh?.geometry;
    const posAttr = geo?.attributes?.position;
    const idxAttr = geo?.index;
    if (structMesh && geo && posAttr && idxAttr && Array.isArray(structMesh.material) && geo.groups?.length) {
      const matteGroupIdx = structMesh.material.findIndex((m) =>
        (m?.name || '').toLowerCase().includes('mattewhitearch')
      );
      if (matteGroupIdx >= 0) {
        const idxArr = idxAttr.array;
        const bladeIndices = [];
        const newAllIndices = [];
        const newGroups = [];

        for (let g = 0; g < geo.groups.length; g++) {
          const grp = geo.groups[g];
          const start = grp.start;
          const end = grp.start + grp.count;
          const outStart = newAllIndices.length;

          if (grp.materialIndex === matteGroupIdx) {
            for (let i = start; i + 2 < end; i += 3) {
              const a = idxArr[i];
              const b = idxArr[i + 1];
              const c = idxArr[i + 2];
              const ya = posAttr.getY(a);
              const yb = posAttr.getY(b);
              const yc = posAttr.getY(c);
              const za = posAttr.getZ(a);
              const zb = posAttr.getZ(b);
              const zc = posAttr.getZ(c);
              const xa = posAttr.getX(a);
              const xb = posAttr.getX(b);
              const xc = posAttr.getX(c);

              const inBladeBox =
                ya >= 30.2 && ya <= 33.4 && yb >= 30.2 && yb <= 33.4 && yc >= 30.2 && yc <= 33.4 &&
                za >= -18.3 && za <= 3.9 && zb >= -18.3 && zb <= 3.9 && zc >= -18.3 && zc <= 3.9 &&
                Math.abs(xa) <= 34.0 && Math.abs(xb) <= 34.0 && Math.abs(xc) <= 34.0;

              if (inBladeBox) {
                bladeIndices.push(a, b, c);
              } else {
                newAllIndices.push(a, b, c);
              }
            }
          } else {
            for (let i = start; i < end; i++) {
              newAllIndices.push(idxArr[i]);
            }
          }

          const outCount = newAllIndices.length - outStart;
          if (outCount > 0) {
            newGroups.push({
              start: outStart,
              count: outCount,
              materialIndex: grp.materialIndex,
            });
          }
        }

        if (bladeIndices.length > 0 && newAllIndices.length > 0) {
          const IndexCtor = idxArr.constructor;
          geo.setIndex(new THREE.BufferAttribute(new IndexCtor(newAllIndices), 1));
          geo.clearGroups();
          for (const ng of newGroups) {
            geo.addGroup(ng.start, ng.count, ng.materialIndex);
          }

          const bladeGeo = new THREE.BufferGeometry();
          for (const attrName of Object.keys(geo.attributes)) {
            bladeGeo.setAttribute(attrName, geo.attributes[attrName]);
          }
          bladeGeo.setIndex(new THREE.BufferAttribute(new IndexCtor(bladeIndices), 1));
          const bladeMesh = new THREE.Mesh(bladeGeo, structMesh.material[matteGroupIdx]);
          bladeMesh.name = 'SkylightBlade60_NoShadow';
          bladeMesh.position.copy(structMesh.position);
          bladeMesh.rotation.copy(structMesh.rotation);
          bladeMesh.scale.copy(structMesh.scale);
          bladeMesh.castShadow = false;
          bladeMesh.receiveShadow = structMesh.receiveShadow;
          structMesh.parent?.add(bladeMesh);
        }
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Main Exported World Builder
// ---------------------------------------------------------------------------

export function createAtriumArchitecture(scene, shared = {}) {
  const group = new THREE.Group();
  group.name = 'AtriumArchitecture';
  if (scene && group.parent !== scene) {
    scene.add(group);
  }

  const sunVec = shared.sunDir
    ? shared.sunDir.clone().normalize()
    : new THREE.Vector3(32, 53.4, 10).normalize();

  const disposables = {
    geometries: [],
    materials: [],
  };

  // -------------------------------------------------------------------------
  // 0. Synchronous Central Panoramic Elevator State Contract (shared.elevator)
  // -------------------------------------------------------------------------
  const elevatorFloors = [0.0, 8.0, 16.0, 24.0];
  const elevatorStops = [-0.20, 7.80, 15.80, 23.80];
  const elevatorWaypoints = [-0.20, 7.80, 15.80, 23.80, 15.80, 7.80];
  const segmentTravelSec = 4.4;
  const segmentDwellSec = 3.2;
  const stepPeriod = segmentTravelSec + segmentDwellSec;
  const totalCycle = stepPeriod * elevatorWaypoints.length;
  let currentCabY = elevatorStops[0];

  function nearestFloor(floorY) {
    if (typeof floorY !== 'number' || !Number.isFinite(floorY)) {
      const cabFloor = currentCabY + 0.22;
      let best = elevatorFloors[0];
      let bestDist = Math.abs(cabFloor - best);
      for (let i = 1; i < elevatorFloors.length; i++) {
        const d = Math.abs(cabFloor - elevatorFloors[i]);
        if (d < bestDist) {
          bestDist = d;
          best = elevatorFloors[i];
        }
      }
      return best;
    }
    let nearest = elevatorFloors[0];
    let minDist = Math.abs(floorY - nearest);
    for (let i = 1; i < elevatorFloors.length; i++) {
      const d = Math.abs(floorY - elevatorFloors[i]);
      if (d < minDist) {
        minDist = d;
        nearest = elevatorFloors[i];
      }
    }
    return nearest;
  }

  if (shared) {
    shared.elevator = {
      centerX: 0,
      centerZ: 0,
      cabRadius: 1.62,
      shaftRadius: 2.15,
      portalSide: 'north',
      portalHalfWidth: 0.72,
      stops: elevatorStops.slice(),
      getCabY: () => currentCabY,
      getCabFloorY: () => currentCabY + 0.22,
      isDockedAtFloor: (floorY) => {
        const targetFloor = nearestFloor(floorY);
        return Math.abs((currentCabY + 0.22) - targetFloor) < 0.45;
      },
    };
  }

  // -------------------------------------------------------------------------
  // 1. Watertight Multi-Tier Colliders (Full-Height Columns & Crescent Arcs)
  // -------------------------------------------------------------------------
  const colliders = [];

  // Central panoramic elevator shaft perimeter walls leaving North (-Z) doorway slot (x in [-0.72, +0.72], z ~ -2.12) open
  colliders.push(
    makeCollider(-2.15, 0, 1.65, 2.15, 33, 2.15, 'central-elevator-shaft-south'),
    makeCollider(-2.15, 0, -2.15, -1.65, 33, 2.15, 'central-elevator-shaft-west'),
    makeCollider(1.65, 0, -2.15, 2.15, 33, 2.15, 'central-elevator-shaft-east'),
    makeCollider(-2.15, 0, -2.15, -0.72, 33, -1.65, 'central-elevator-shaft-nw'),
    makeCollider(0.72, 0, -2.15, 2.15, 33, -1.65, 'central-elevator-shaft-ne'),
    makeCollider(-1.95, 0, 1.22, -1.22, 33, 1.95, 'central-elevator-shaft-corner-sw'),
    makeCollider(1.22, 0, 1.22, 1.95, 33, 1.95, 'central-elevator-shaft-corner-se'),
    makeCollider(-1.95, 0, -1.95, -1.22, 33, -1.22, 'central-elevator-shaft-corner-nw'),
    makeCollider(1.22, 0, -1.95, 1.95, 33, -1.22, 'central-elevator-shaft-corner-ne'),
    makeCollider(-0.72, 2.75, -2.15, 0.72, 7.90, -1.65, 'central-elevator-portal-lintel-1f2f'),
    makeCollider(-0.72, 10.75, -2.15, 0.72, 15.90, -1.65, 'central-elevator-portal-lintel-2f3f'),
    makeCollider(-0.72, 18.75, -2.15, 0.72, 23.90, -1.65, 'central-elevator-portal-lintel-3f4f'),
    makeCollider(-0.72, 26.75, -2.15, 0.72, 33.0, -1.65, 'central-elevator-portal-lintel-4f')
  );

  // Walkable North (-Z) skybridge decks & balustrades (2F y=8, 3F y=16, 4F y=24)
  [
    { y: 8.0, northZ: -22.15, tag: '2f' },
    { y: 16.0, northZ: -22.15, tag: '3f' },
    { y: 24.0, northZ: -24.65, tag: '4f' },
  ].forEach(({ y, northZ, tag }) => {
    const bridgeDeck = makeCollider(-1.30, y - 0.35, northZ, 1.30, y, -1.62, `north-skybridge-deck-${tag}`);
    bridgeDeck.walkable = true;
    bridgeDeck.type = 'mezzanine';
    colliders.push(
      bridgeDeck,
      makeCollider(-1.42, y, northZ + 0.10, -1.26, y + 1.45, -2.05, `north-skybridge-rail-west-${tag}`),
      makeCollider(1.26, y, northZ + 0.10, 1.42, y + 1.45, -2.05, `north-skybridge-rail-east-${tag}`)
    );
  });

  // 1F East & West crescent botanical planters: tight stepped arc-AABBs matching r in [2.75, 8.15],
  // theta in [-0.35*PI, +0.35*PI] (eliminating the 2.04m protruding empty corners & keeping walkways open)
  const eastArcSlices = [
    { z0: -6.85, z1: -4.25, xIn: 2.90, xOut: 5.15 },
    { z0: -4.25, z1: -1.80, xIn: 2.52, xOut: 6.95 },
    { z0: -1.80, z1: 1.80, xIn: 2.72, xOut: 8.04 },
    { z0: 1.80, z1: 4.25, xIn: 2.52, xOut: 6.95 },
    { z0: 4.25, z1: 6.85, xIn: 2.90, xOut: 5.15 },
  ];
  eastArcSlices.forEach((s, idx) => {
    colliders.push(
      makeCollider(s.xIn, 0, s.z0, s.xOut, 0.58, s.z1, `garden-planter-east-${idx + 1}`),
      makeCollider(-s.xOut, 0, s.z0, -s.xIn, 0.58, s.z1, `garden-planter-west-${idx + 1}`)
    );
  });

  // Full-height nave mega-Y-piers (all 4 corners ±14.2, ±22.75..23.0 raised to maxY = 33.0!)
  [
    { x: -14.2, z0: -24.05, z1: -21.45, y0: 0.0 },
    { x: 14.2, z0: -24.05, z1: -21.95, y0: 0.0 },
    { x: 14.2, z0: 21.95, z1: 24.05, y0: 0.0 },
    // SW pier is cantilevered above 1F Folded Cafe (start_y = 8.0) and solid across 2F/3F/4F (y = 7.8..33.0)
    { x: -14.2, z0: 21.45, z1: 24.05, y0: 7.8 },
  ].forEach((p) => {
    colliders.push(makeCollider(p.x - 1.08, p.y0, p.z0, p.x + 1.08, 33.0, p.z1, 'nave-y-column'));
  });

  // Grand North & South hall Y-columns raised to maxY = 33.0
  [
    { x: -14.2, z: -34.5 },
    { x: 14.2, z: -34.5 },
    { x: -14.2, z: 34.5 },
    { x: 14.2, z: 34.5 },
  ].forEach((p) => {
    colliders.push(makeCollider(p.x - 1.05, 0, p.z - 1.05, p.x + 1.05, 33.0, p.z + 1.05, 'hall-y-column'));
  });

  // Perimeter Boundary Envelope Colliders
  colliders.push(
    makeCollider(-39, 0, -45, 39, 34, -43.2, 'wall-north'),
    makeCollider(-39, 0, 43.2, 39, 34, 45, 'wall-south'),
    makeCollider(-39, 0, -45, -37.2, 34, 45, 'wall-west'),
    makeCollider(37.2, 0, -45, 39, 34, 45, 'wall-east')
  );

  // Walkable mezzanine floor decks (2F y=8, 3F y=16 closed inward to X = ±18.45; 4F y=24) for SoulController
  [
    { y: 8.0, westX: -18.45, eastX: 18.45, northZ: -22.0, southZ: 22.0, hasWings: true, chamfer: [11.0, 14.0, 19.0, 22.0] },
    { y: 16.0, westX: -18.45, eastX: 18.45, northZ: -22.0, southZ: 22.0, hasWings: true, chamfer: [11.0, 14.0, 19.0, 22.0] },
    { y: 24.0, westX: -15.5, eastX: 33.8, northZ: -24.5, southZ: 24.5, hasWings: false, chamfer: [12.0, 15.5, 21.0, 24.5] },
  ].forEach(({ y, westX, eastX, northZ, southZ, hasWings, chamfer }) => {
    const addDeck = (x0, z0, x1, z1) => {
      const d = makeCollider(x0, y - 0.5, z0, x1, y, z1, `mezzanine-${y}`);
      d.walkable = true;
      d.type = 'mezzanine';
      colliders.push(d);
    };
    addDeck(-37.5, -43.5, 37.5, northZ);  // North gallery bridge
    addDeck(-37.5, southZ, 37.5, 43.5);   // South gallery bridge
    addDeck(-37.5, northZ, westX, southZ); // West outer gallery (closed inward to -18.45 on 2F/3F!)
    addDeck(eastX, northZ, 37.5, southZ);  // East outer gallery (closed inward to +18.45 on 2F/3F!)
    if (hasWings) {
      addDeck(-18.45, -22.0, -14.0, -16.0);
      addDeck(-18.45, 16.0, -14.0, 22.0);
      addDeck(14.0, -22.0, 18.45, -16.0);
      addDeck(14.0, 16.0, 18.45, 22.0);
    } else {
      // 4F East recessed shoulders outside void_4f (x in [15.5, 33.8], |z| in [16.2, 24.5])
      addDeck(15.5, -24.5, eastX, -16.2);
      addDeck(15.5, 16.2, eastX, 24.5);
    }

    // 2 stepped AABB deck pads per 45° chamfer corner so solid marble corner triangles never fall through to y=0
    const [cx0, cx1, cz0, cz1] = chamfer;
    const xStepA = THREE.MathUtils.lerp(cx0, cx1, 0.28);
    const zStepA = THREE.MathUtils.lerp(cz0, cz1, 0.64);
    const xStepB = THREE.MathUtils.lerp(cx0, cx1, 0.64);
    const zStepB = THREE.MathUtils.lerp(cz0, cz1, 0.28);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        addDeck(
          Math.min(sx * xStepA, sx * cx1),
          Math.min(sz * zStepA, sz * cz1),
          Math.max(sx * xStepA, sx * cx1),
          Math.max(sz * zStepA, sz * cz1)
        );
        addDeck(
          Math.min(sx * xStepB, sx * cx1),
          Math.min(sz * zStepB, sz * cz1),
          Math.max(sx * xStepB, sx * cx1),
          Math.max(sz * zStepB, sz * cz1)
        );
      }
    }
  });

  // -------------------------------------------------------------------------
  // 2. Landmarks (1: Grand Silver Atrium, 3: Central Elevator & Garden)
  // -------------------------------------------------------------------------
  const landmarks = [
    {
      id: 'atrium-overview',
      name: 'Grand Silver Atrium',
      position: new THREE.Vector3(0, 12.2, 31.5),
      target: new THREE.Vector3(0, 8.4, -2.5),
      lookAt: new THREE.Vector3(0, 8.4, -2.5),
      mode: 'soul',
    },
    {
      id: 'elevator-garden',
      name: 'Central Elevator & Botanical Garden',
      position: new THREE.Vector3(6.8, 1.68, 9.8),
      target: new THREE.Vector3(0, 3.6, 0),
      lookAt: new THREE.Vector3(0, 3.6, 0),
      mode: 'stroll',
    },
  ];

  // -------------------------------------------------------------------------
  // 3. Restrained 60° Pale-Yellow Volumetric Sunbeams (7 Well-Separated Shafts)
  // -------------------------------------------------------------------------
  const beamColorHex = 0xfff0b8;
  const sunbeamMat = createSunbeamShaderMaterial(beamColorHex);
  const sunMotes = createSunMotesSystem(beamColorHex);
  disposables.materials.push(sunbeamMat, sunMotes.material);
  disposables.geometries.push(sunMotes.geometry);

  const sunbeamGroup = new THREE.Group();
  sunbeamGroup.name = 'VolumetricSunbeams60Deg';
  sunbeamGroup.add(sunMotes.points);

  function addVolumetricSunbeam(targetPos, rayLength, beamWidth, yawAroundRay = 0) {
    const geo = new THREE.PlaneGeometry(beamWidth, rayLength, 1, 1);
    disposables.geometries.push(geo);
    const mesh = new THREE.Mesh(geo, sunbeamMat);

    const center = targetPos.clone().addScaledVector(sunVec, rayLength * 0.5);
    mesh.position.copy(center);

    const quatAlign = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), sunVec);
    const quatSpin = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yawAroundRay);
    mesh.quaternion.copy(quatAlign).multiply(quatSpin);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.renderOrder = 8;
    sunbeamGroup.add(mesh);
  }

  // 7 well-separated architectural sunbeams — all clear of the (0, *, 0) elevator shaft (r > 5.4m)
  const beamTargets = [
    { pos: new THREE.Vector3(-16.0, 2.4, -7.8), len: 31.0, w: 7.4, yaw: 0.14 },
    { pos: new THREE.Vector3(-10.8, 2.0, -4.6), len: 32.0, w: 7.0, yaw: 0.28 },
    { pos: new THREE.Vector3(-5.8, 1.9, -2.6), len: 33.0, w: 7.2, yaw: 0.18 },
    { pos: new THREE.Vector3(0.4, 2.2, -7.2), len: 32.5, w: 7.4, yaw: 0.08 },
    { pos: new THREE.Vector3(6.0, 1.9, -2.4), len: 33.0, w: 7.2, yaw: -0.16 },
    { pos: new THREE.Vector3(11.2, 2.1, -4.8), len: 32.0, w: 7.0, yaw: -0.24 },
    { pos: new THREE.Vector3(16.0, 2.4, -7.6), len: 31.0, w: 7.4, yaw: -0.12 },
  ];

  beamTargets.forEach((b) => {
    addVolumetricSunbeam(b.pos, b.len, b.w, b.yaw);
  });

  group.add(sunbeamGroup);

  // -------------------------------------------------------------------------
  // 4. Dynamic Runtime Animation State (Elevator, Riders, Foliage Sway)
  // -------------------------------------------------------------------------
  let elevatorCab = null;
  let elevatorCounterweight = null;
  const elevatorRiders = [];
  const foliageSwayTargets = [];

  const loadOpts = {
    renderer: shared?.renderer || null,
    envMap: shared?.envMap || null,
  };

  const readyPromise = Promise.all([
    loadSceneAsset('./models/atrium-shell.glb', { ...loadOpts, cloneScene: false }),
    loadSceneAsset('./models/central-garden.glb', { ...loadOpts, cloneScene: false }),
    loadSceneAsset('./models/characters.glb', { ...loadOpts, cloneScene: false }),
  ])
    .then(([shellGltf, gardenGltf, charsGltf]) => {
      const shellRoot = shellGltf.scene;
      const gardenRoot = gardenGltf.scene;
      const charsRoot = charsGltf.scene;

      // Extract & cache EscalatorStepPrototype + EscalatorStepRiser onto shared.stepPrototypes
      // BEFORE detaching from shellRoot so EscalatorsAndTrain never deep-clones atrium-shell.glb!
      const stepProto = shellRoot.getObjectByName('EscalatorStepPrototype');
      const riserProto =
        stepProto?.getObjectByName('EscalatorStepRiser') ||
        shellRoot.getObjectByName('EscalatorStepRiser');

      if (shared && !shared.stepPrototypes && (stepProto || riserProto)) {
        shared.stepPrototypes = {
          stepNode: stepProto || null,
          riserNode: riserProto || null,
        };
      }

      if (stepProto) {
        stepProto.visible = false;
        stepProto.removeFromParent();
      }
      if (riserProto && riserProto.parent === shellRoot) {
        riserProto.visible = false;
        riserProto.removeFromParent();
      }

      // Calibrate glass materials & structural metallic sheen / louver shadows on atrium shell
      calibrateAtriumGlass(shellRoot, shared?.envMap || null);
      calibrateAtriumStructure(shellRoot, shared?.envMap || null);

      // Bind dynamic elevator cab & counterweight
      elevatorCab = shellRoot.getObjectByName('ElevatorCab');
      elevatorCounterweight = shellRoot.getObjectByName('ElevatorCounterweight');

      // Mount 3 cloned ElevatorRiders inside ElevatorCab with grounding contact-AO discs
      const riderProto = charsRoot.getObjectByName('ElevatorRider') || charsRoot.getObjectByName('Commuter');
      if (elevatorCab && riderProto) {
        const riderAoGeo = new THREE.PlaneGeometry(0.54, 0.54);
        riderAoGeo.rotateX(-Math.PI * 0.5);
        const riderAoMat = createContactAODiscMaterial(0.28);
        disposables.geometries.push(riderAoGeo);
        disposables.materials.push(riderAoMat);

        const riderConfigs = [
          { x: 0.56, y: 0.22, z: 0.62, yaw: 0.55, scale: 0.98, topHex: 0xd8dee7, bottomHex: 0x3b424d, hairHex: 0x221b18 },
          { x: -0.60, y: 0.22, z: 0.46, yaw: -0.85, scale: 1.03, topHex: 0x56606e, bottomHex: 0x2a2f38, hairHex: 0x1a1615 },
          { x: 0.78, y: 0.22, z: -0.42, yaw: 2.35, scale: 0.96, topHex: 0xeae5dc, bottomHex: 0x4b515c, hairHex: 0x342822 },
        ];

        riderConfigs.forEach((cfg, idx) => {
          const rider = riderProto.clone(true);
          rider.name = `AtriumElevatorRider_${idx}`;
          rider.position.set(cfg.x, cfg.y, cfg.z);
          rider.rotation.set(0, cfg.yaw, 0);
          rider.scale.setScalar(cfg.scale);
          applyCloneAttireColors(rider, cfg, disposables.materials);

          const aoDisc = new THREE.Mesh(riderAoGeo, riderAoMat);
          aoDisc.position.set(0, 0.006, 0);
          aoDisc.renderOrder = 1;
          rider.add(aoDisc);

          elevatorCab.add(rider);
          elevatorRiders.push({
            root: rider,
            head: captureBaseRotation(findPivotBySuffix(rider, 'Head')),
            spine: captureBaseRotation(findPivotBySuffix(rider, 'Spine')),
            leftArm: captureBaseRotation(findPivotBySuffix(rider, 'LeftArm')),
            rightArm: captureBaseRotation(findPivotBySuffix(rider, 'RightArm')),
            phase: idx * 2.1,
          });
        });
      }

      group.add(shellRoot);
      group.add(gardenRoot);

      // Defensive Transform Guard on central-garden.glb:
      // If Foliage_Sway_EastGarden / Foliage_Sway_WestGarden carries a non-zero parent offset (> 1.0m)
      // while its children ALREADY carry world coordinates (causing child world |X| > 8.15m),
      // reset parent offset to (0, 0, 0) so plants are 100% guaranteed to stay inside r in [2.8, 8.0m] at Y ~ 0.44m!
      gardenRoot.updateMatrixWorld(true);
      const tmpWorldPos = new THREE.Vector3();
      for (const containerName of ['Foliage_Sway_EastGarden', 'Foliage_Sway_WestGarden']) {
        const container = gardenRoot.getObjectByName(containerName);
        if (container && container.position.length() > 1.0 && container.children.length > 0) {
          container.updateMatrixWorld(true);
          let maxChildAbsX = 0;
          for (let i = 0; i < container.children.length; i++) {
            container.children[i].getWorldPosition(tmpWorldPos);
            maxChildAbsX = Math.max(maxChildAbsX, Math.abs(tmpWorldPos.x));
          }
          if (maxChildAbsX > 8.15) {
            container.position.set(0, 0, 0);
            container.updateMatrixWorld(true);
          }
        }
      }

      // Collect Foliage_Sway_* targets for organic breeze sway
      const seenFoliage = new Set();
      gardenRoot.traverse((obj) => {
        const nm = obj.name || '';
        if (nm.startsWith('Foliage_Sway_Tree_')) {
          if (!seenFoliage.has(obj.uuid)) {
            seenFoliage.add(obj.uuid);
            foliageSwayTargets.push({
              ...captureBaseRotation(obj),
              amp: 0.030,
              speed: 1.12,
              phase: obj.position.x * 0.45 + obj.position.z * 0.35,
            });
          }
        } else if (nm === 'Foliage_Sway_EastGarden' || nm === 'Foliage_Sway_WestGarden') {
          for (const child of obj.children) {
            if (seenFoliage.has(child.uuid)) continue;
            seenFoliage.add(child.uuid);
            const isTree = child.name.toLowerCase().includes('tree_pachira');
            foliageSwayTargets.push({
              ...captureBaseRotation(child),
              amp: isTree ? 0.020 : 0.032,
              speed: isTree ? 0.92 : 1.30,
              phase: child.position.x * 0.7 + child.position.z * 0.5,
            });
          }
        }
      });

      // Prime frame 0 state immediately after async mount
      update(0, 0.016);
    })
    .catch((err) => {
      console.error('[AtriumArchitecture] Failed loading scene assets:', err);
      throw err;
    });

  // -------------------------------------------------------------------------
  // 5. Smooth Elevator S-Curve Schedule & Botanical Breeze Update
  // -------------------------------------------------------------------------
  function smootherstep01(t) {
    const x = Math.max(0, Math.min(1, t));
    return x * x * x * (x * (x * 6 - 15) + 10);
  }

  function updateElevator(elapsed) {
    const cycleT = ((elapsed % totalCycle) + totalCycle) % totalCycle;
    const idx = Math.floor(cycleT / stepPeriod);
    const localT = cycleT - idx * stepPeriod;

    const fromY = elevatorWaypoints[idx];
    const toY = elevatorWaypoints[(idx + 1) % elevatorWaypoints.length];

    let cabY = fromY;
    if (localT > segmentDwellSec) {
      const moveFrac = (localT - segmentDwellSec) / segmentTravelSec;
      cabY = fromY + (toY - fromY) * smootherstep01(moveFrac);
    }

    currentCabY = cabY;
    if (!elevatorCab) return;

    elevatorCab.position.y = cabY;
    if (elevatorCounterweight) {
      elevatorCounterweight.position.y = 24.0 - cabY;
    }

    for (let i = 0; i < elevatorRiders.length; i++) {
      const r = elevatorRiders[i];
      if (r.head) {
        r.head.node.rotation.y = r.head.ry + Math.sin(elapsed * 0.55 + r.phase) * 0.24;
        r.head.node.rotation.x = r.head.rx + Math.sin(elapsed * 0.38 + r.phase) * 0.06;
      }
      if (r.spine) {
        r.spine.node.rotation.x = r.spine.rx + Math.sin(elapsed * 1.1 + r.phase) * 0.018;
      }
      if (r.leftArm) {
        r.leftArm.node.rotation.z = r.leftArm.rz + 0.06;
      }
      if (r.rightArm) {
        r.rightArm.node.rotation.z = r.rightArm.rz - 0.06;
      }
    }
  }

  function updateBotanicalSway(elapsed) {
    for (let i = 0; i < foliageSwayTargets.length; i++) {
      const f = foliageSwayTargets[i];
      const s1 = Math.sin(elapsed * f.speed + f.phase);
      const s2 = Math.cos(elapsed * (f.speed * 0.78) + f.phase * 1.3);
      f.node.rotation.x = f.rx + s1 * f.amp;
      f.node.rotation.z = f.rz + s2 * f.amp * 0.85;
    }
  }

  function update(elapsed = 0, _delta = 0.016) {
    sunbeamMat.uniforms.uTime.value = elapsed;
    sunMotes.material.uniforms.uTime.value = elapsed;
    updateElevator(elapsed);
    updateBotanicalSway(elapsed);
  }

  function dispose() {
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
    dispose,
  };
}
