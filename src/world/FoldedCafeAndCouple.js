import * as THREE from 'three';
import { loadSceneAsset } from './AssetLoader.js';

/**
 * Silver Atrium Dream — 1F Southwest Folded-Corner (折角) Coffee & Beverage Bar,
 * Modernist Conversational Lounge (9 seated patrons), 3 Animated Baristas with Palm-Mounted Props,
 * and Hero Couple + Two Crystal-Clear Signature Layered Drinks with Countertop Contact-AO & Caustics.
 *
 * Strictly owns: src/world/FoldedCafeAndCouple.js
 */

// ---------------------------------------------------------------------------
// Collider Helper (Compatible with Box3, min/max Vector3, and AABB properties)
// ---------------------------------------------------------------------------

function makeCollider(minX, minY, minZ, maxX, maxY, maxZ, label) {
  const min = new THREE.Vector3(minX, minY, minZ);
  const max = new THREE.Vector3(maxX, maxY, maxZ);
  const box = new THREE.Box3(min.clone(), max.clone());
  return {
    id: label,
    label,
    type: 'box',
    box,
    min,
    max,
    minX,
    minY,
    minZ,
    maxX,
    maxY,
    maxZ,
    x: (minX + maxX) * 0.5,
    y: (minY + maxY) * 0.5,
    z: (minZ + maxZ) * 0.5,
    width: maxX - minX,
    height: maxY - minY,
    depth: maxZ - minZ,
    halfX: (maxX - minX) * 0.5,
    halfZ: (maxZ - minZ) * 0.5,
    containsPoint: (p) => box.containsPoint(p),
  };
}

// ---------------------------------------------------------------------------
// Grounding Contact-AO & Drink Refractive Caustic Disc Shaders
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

function createDrinkCausticDiscMaterial(causticColorHex, peakAlpha = 0.34) {
  const col = new THREE.Color(causticColorHex);
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
    uniforms: {
      uCausticColor: { value: col },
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
      uniform vec3 uCausticColor;
      uniform float uPeakAlpha;
      varying vec2 vUv;

      void main() {
        vec2 d = (vUv - vec2(0.5)) * 2.0;
        float r = length(d);
        if (r >= 1.0) discard;

        // Inner soft contact-AO shadow directly beneath glass foot (r < 0.52)
        float aoCore = smoothstep(0.56, 0.12, r) * 0.46;

        // Crescent refractive caustic glow shifted gently away from key light (+d.x * 0.24, +d.y * 0.18)
        vec2 cShift = d - vec2(0.22, -0.16);
        float rc = length(cShift);
        float causticRing = smoothstep(0.74, 0.30, rc) * smoothstep(0.06, 0.34, rc);
        float causticFocus = smoothstep(0.42, 0.08, length(d - vec2(0.28, -0.20)));
        float causticStrength = clamp((causticRing * 0.72 + causticFocus * 0.58) * uPeakAlpha, 0.0, 0.55);

        vec3 aoCol = vec3(0.11, 0.13, 0.17);
        float totalAlpha = clamp(aoCore + causticStrength * (1.0 - aoCore * 0.45), 0.0, 0.65);
        if (totalAlpha < 0.002) discard;

        vec3 outRgb = mix(aoCol, uCausticColor * 1.18, clamp(causticStrength / max(totalAlpha, 0.001), 0.0, 1.0));
        gl_FragColor = vec4(outRgb, totalAlpha);
      }
    `,
  });
}

/**
 * Adds a crisp Fresnel specular rim highlight & grazing edge sheen to ultra-clear
 * drink glass shells (center stays 0.09 crystal-clear while glass walls read like blown crystal).
 */
function applyFresnelGlassRimShader(material) {
  if (!material || material.userData?.hasFresnelGlassRim) return material;
  material.userData = material.userData || {};
  material.userData.hasFresnelGlassRim = true;
  material.customProgramCacheKey = () => 'hero-drink-fresnel-glass-shell-v1';

  const prevCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (typeof prevCompile === 'function') {
      prevCompile.call(material, shader, renderer);
    }
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <opaque_fragment>',
      /* glsl */ `
      #include <opaque_fragment>
      {
        vec3 viewDirGlass = ( isOrthographic ) ? vec3( 0.0, 0.0, 1.0 ) : normalize( vViewPosition );
        float ndvGlass = clamp( abs( dot( normalize( normal ), viewDirGlass ) ), 0.0, 1.0 );
        float fresnelRim = ( 1.0 - ndvGlass );
        float fresnel3 = fresnelRim * fresnelRim * fresnelRim;
        gl_FragColor.rgb += vec3( 0.96, 0.98, 1.0 ) * ( fresnel3 * 0.58 );
        gl_FragColor.a = clamp( gl_FragColor.a + fresnel3 * 0.34, 0.07, 0.48 );
      }
      `
    );
  };
  material.needsUpdate = true;
  return material;
}

// ---------------------------------------------------------------------------
// Articulated Character Pivot, Palm Prop Socket & Attire Helpers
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

function bindCharacterPivots(root) {
  return {
    root,
    spine: captureBaseRotation(findPivotBySuffix(root, 'Spine')),
    head: captureBaseRotation(findPivotBySuffix(root, 'Head')),
    leftArm: captureBaseRotation(findPivotBySuffix(root, 'LeftArm')),
    leftForearm: captureBaseRotation(findPivotBySuffix(root, 'LeftForearm')),
    leftHand: findPivotBySuffix(root, 'LeftHand'),
    rightArm: captureBaseRotation(findPivotBySuffix(root, 'RightArm')),
    rightForearm: captureBaseRotation(findPivotBySuffix(root, 'RightForearm')),
    rightHand: findPivotBySuffix(root, 'RightHand'),
  };
}

/**
 * Guarantees props sit in the character's palm/fingers, NEVER on their elbow:
 * Checks local `hand.position.length()` AND world distance between `forearm` (elbow) and `hand` pivot.
 * If `< 0.08m` (legacy elbow origin), offsets a dedicated PalmGripSocket container by `(0, -0.26, 0.02)`.
 */
const _tmpElbowPos = new THREE.Vector3();
const _tmpHandPos = new THREE.Vector3();

function resolvePalmMountSocket(handNode, forearmPivot) {
  const host = handNode || forearmPivot?.node || null;
  if (!host) return null;

  if (host.userData?.palmGripSocket) {
    return host.userData.palmGripSocket;
  }

  host.updateWorldMatrix(true, false);
  let elbowToHandDist = handNode ? handNode.position.length() : 0;
  if (handNode && forearmPivot?.node) {
    forearmPivot.node.updateWorldMatrix(true, false);
    forearmPivot.node.getWorldPosition(_tmpElbowPos);
    handNode.getWorldPosition(_tmpHandPos);
    elbowToHandDist = Math.min(elbowToHandDist || Infinity, _tmpElbowPos.distanceTo(_tmpHandPos));
    if (!Number.isFinite(elbowToHandDist)) {
      elbowToHandDist = handNode.position.length();
    }
  }

  const socket = new THREE.Group();
  socket.name = 'PalmGripSocket';
  if (!handNode || handNode.position.length() < 0.08 || elbowToHandDist < 0.08) {
    socket.position.set(0, -0.26, 0.02);
  }
  host.add(socket);
  host.userData = host.userData || {};
  host.userData.palmGripSocket = socket;
  return socket;
}

function applyCloneAttireColors(charRoot, { topHex, bottomHex, apronHex, hairHex }, trackedMaterials) {
  const cache = new Map();

  const cloneWithHex = (mat, hex) => {
    const key = `${mat.uuid}_${hex}`;
    if (cache.has(key)) return cache.get(key);
    const cloned = mat.clone();
    cloned.color.setHex(hex);
    cache.set(key, cloned);
    trackedMaterials.push(cloned);
    return cloned;
  };

  charRoot.traverse((obj) => {
    if (!obj.isMesh || !obj.material) return;
    obj.castShadow = true;
    obj.receiveShadow = true;

    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const updated = mats.map((m) => {
      if (!m) return m;
      const nm = (m.name || '').toLowerCase();
      if (topHex !== undefined && nm.includes('_top')) return cloneWithHex(m, topHex);
      if (bottomHex !== undefined && nm.includes('_bottom')) return cloneWithHex(m, bottomHex);
      if (apronHex !== undefined && nm.includes('_apron')) return cloneWithHex(m, apronHex);
      if (hairHex !== undefined && nm.includes('_hair')) return cloneWithHex(m, hairHex);
      return m;
    });
    obj.material = Array.isArray(obj.material) ? updated : updated[0];
  });
}

function calibrateCafeAndDrinkMaterials(root, envMap, trackedMaterials) {
  root.traverse((obj) => {
    if (!obj.isMesh) return;
    const meshName = (obj.name || '').toLowerCase();
    const rawMats = Array.isArray(obj.material) ? obj.material : [obj.material];

    const isDrinkShell =
      meshName.includes('mangoglassshell') || meshName.includes('strawberryglassshell');
    const isIceCube = meshName.includes('icecube');
    const isCreamCore = meshName.includes('mango_creamcore');
    const isCoconutMilkGlaze = meshName.includes('mango_coconutmilk');
    const isSyrupBase = meshName.includes('strawberry_syrupbase');
    const isStrawberrySoda =
      meshName.includes('strawberry_sparklingsoda') || meshName.includes('sparklingsoda');
    const isSagoPearls = meshName.includes('sagopearl');
    const isPureeOrCompote =
      meshName.includes('mango_pureeswirl') || meshName.includes('strawberry_compote');
    const isInnerSolid =
      !isDrinkShell &&
      !isIceCube &&
      !isCoconutMilkGlaze &&
      !isStrawberrySoda &&
      (meshName.includes('mango_') || meshName.includes('strawberry_'));
    const isCafeGlass = !isDrinkShell && !isIceCube && meshName.includes('glass');

    const updatedMats = rawMats.map((srcMat) => {
      if (!srcMat) return srcMat;
      let mat = srcMat;
      const mn = (mat.name || '').toLowerCase();

      if (envMap && 'envMap' in mat && !mat.envMap) {
        mat.envMap = envMap;
      }

      if (isDrinkShell || mn.includes('mangoglassshell') || mn.includes('strawberryglassshell')) {
        // Upgrade outer glass shell to ultra-clean Physical clearcoat crystal + Fresnel rim
        if (!mat.isMeshPhysicalMaterial) {
          const phys = new THREE.MeshPhysicalMaterial({
            name: mat.name || 'HeroDrinkGlassShell',
            color: new THREE.Color(0xffffff),
            metalness: 0.02,
            roughness: 0.02,
            clearcoat: 1.0,
            clearcoatRoughness: 0.02,
            ior: 1.52,
            transparent: true,
            opacity: 0.09,
            depthWrite: false,
            envMap,
            envMapIntensity: 2.15,
          });
          trackedMaterials.push(phys);
          mat = phys;
        } else {
          mat.transparent = true;
          mat.depthWrite = false;
          mat.transmission = 0;
          mat.opacity = 0.09;
          mat.roughness = 0.02;
          mat.clearcoat = 1.0;
          mat.clearcoatRoughness = 0.02;
          mat.ior = 1.52;
          mat.envMapIntensity = 2.15;
        }
        applyFresnelGlassRimShader(mat);
      } else if (isCreamCore || mn.includes('coconutcreamrich')) {
        // Inner creamy core (renderOrder = 1) sitting behind the 112 outer-wall sago pearls
        mat.transparent = true;
        mat.opacity = 0.96;
        mat.depthWrite = true;
        mat.roughness = 0.20;
      } else if (isSagoPearls || mn.includes('sagopearl')) {
        // 112 glossy sago pearls (renderOrder = 2) un-culled and gleaming behind CoconutMilk glaze!
        mat.transparent = true;
        mat.opacity = 0.96;
        mat.depthWrite = true;
        mat.roughness = 0.10;
      } else if (isCoconutMilkGlaze || mn.includes('coconutmilk')) {
        // Outer translucent coconut milk glaze (0.64 * 0.46 ≈ 0.30 effective glaze, renderOrder = 3, depthWrite = false)
        mat.transparent = true;
        mat.opacity = 0.64;
        mat.depthWrite = false;
        if (mat.color) mat.color.setRGB(0.99, 0.98, 0.95);
        mat.roughness = 0.18;
      } else if (isSyrupBase || mn.includes('strawberrysyrup')) {
        mat.transparent = true;
        mat.opacity = 0.90;
        mat.depthWrite = true;
        mat.roughness = 0.14;
      } else if (isStrawberrySoda || mn.includes('strawberrygrad')) {
        // Rich ruby-rose sparkling gradient liquid (opacity = 0.82 over alpha-faded gradient texture, renderOrder = 3)
        mat.transparent = true;
        mat.depthWrite = false;
        mat.opacity = 0.82;
        if (mat.color) mat.color.setRGB(1.0, 0.56, 0.68);
        mat.roughness = Math.min(mat.roughness ?? 0.08, 0.08);
      } else if (meshName.includes('strawberry_garnish') || mn.includes('strawberrywedge') || mn.includes('strawberryskin')) {
        // Keep fresh strawberry rim garnish vivid ripe crimson (never pale peach)
        if (!mat.map && mat.color) {
          mat.color.setRGB(0.86, 0.07, 0.16);
        }
        mat.transparent = false;
        mat.depthWrite = true;
        mat.roughness = 0.28;
      } else if (isPureeOrCompote || mn.includes('mangopureeswirl') || mn.includes('strawberrycompote')) {
        mat.transparent = false;
        mat.opacity = 1.0;
        mat.depthWrite = true;
        mat.roughness = 0.16;
      } else if (isIceCube || mn.includes('icecubeclear')) {
        // Ultra-clear wet refractive crystal ice so pink sparkling soda shines cleanly through
        if (!mat.isMeshPhysicalMaterial) {
          const icePhys = new THREE.MeshPhysicalMaterial({
            name: mat.name || 'IceCubeClear',
            color: new THREE.Color(0xd8f0ff),
            metalness: 0.02,
            roughness: 0.03,
            clearcoat: 0.85,
            clearcoatRoughness: 0.03,
            ior: 1.31,
            transparent: true,
            opacity: 0.14,
            depthWrite: false,
            envMap,
            envMapIntensity: 0.55,
          });
          trackedMaterials.push(icePhys);
          mat = icePhys;
        } else {
          mat.transparent = true;
          mat.depthWrite = false;
          mat.transmission = 0;
          mat.opacity = 0.14;
          mat.roughness = 0.03;
          mat.clearcoat = 0.85;
          mat.clearcoatRoughness = 0.03;
          mat.ior = 1.31;
          if (mat.color) mat.color.setHex(0xd8f0ff);
          mat.envMapIntensity = 0.55;
        }
      } else if (mn.includes('tableglass') || mn.includes('glass')) {
        mat.transparent = true;
        mat.depthWrite = false;
        mat.side = THREE.DoubleSide;
        if ('envMapIntensity' in mat) {
          mat.envMapIntensity = Math.max(mat.envMapIntensity ?? 1.25, 1.25);
        }
      } else if (mn.includes('mirror') || mn.includes('chrome')) {
        if ('envMapIntensity' in mat) {
          mat.envMapIntensity = Math.max(mat.envMapIntensity ?? 1.4, 1.4);
        }
      }

      mat.needsUpdate = true;
      return mat;
    });

    obj.material = Array.isArray(obj.material) ? updatedMats : updatedMats[0];

    if (isDrinkShell) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.renderOrder = 6;
    } else if (isIceCube) {
      obj.castShadow = false;
      obj.renderOrder = 4;
    } else if (isCoconutMilkGlaze || isStrawberrySoda) {
      obj.castShadow = false;
      obj.renderOrder = 3;
    } else if (isSagoPearls || isPureeOrCompote) {
      obj.renderOrder = 2;
    } else if (isCreamCore || isSyrupBase || isInnerSolid) {
      obj.renderOrder = 1;
    } else if (isCafeGlass) {
      obj.castShadow = false;
      obj.receiveShadow = false;
      obj.renderOrder = Math.max(obj.renderOrder || 0, 3);
    }
  });
}

// ---------------------------------------------------------------------------
// Main World Export: createFoldedCafeAndCouple(scene, shared)
// ---------------------------------------------------------------------------

export function createFoldedCafeAndCouple(scene, shared = {}) {
  const group = new THREE.Group();
  group.name = 'FoldedCafeAndCouple';
  if (scene && group.parent !== scene) {
    scene.add(group);
  }

  const envMap = shared.envMap || scene?.environment || null;

  const disposables = {
    geometries: [],
    materials: [],
  };

  // Hero Facet 2 coordinate frame (matching SPEC.md & Blender builders)
  const facetMidX = -21.10;
  const facetMidZ = 20.55;
  const fTx = 0.79498;
  const fTz = 0.60663;
  const fNx = 0.60663;
  const fNz = -0.79498;

  const facetToWorld = (t, n, y = 0) =>
    new THREE.Vector3(
      facetMidX + fTx * t + fNx * n,
      y,
      facetMidZ + fTz * t + fNz * n
    );

  // Subtle dynamic accent lights for the baristas, couple, and glass highlights
  const barGlowLight = new THREE.PointLight(0xfff3dc, 0.44, 10.0, 1.8);
  barGlowLight.position.copy(facetToWorld(0.0, -0.20, 2.75));
  group.add(barGlowLight);

  const drinksKeyLight = new THREE.PointLight(0xfff7e8, 0.36, 4.0, 1.85);
  drinksKeyLight.position.copy(facetToWorld(-0.12, -0.28, 1.58));
  group.add(drinksKeyLight);

  // -------------------------------------------------------------------------
  // 1. Smooth Watertight Folded Bar & Lounge Colliders
  // -------------------------------------------------------------------------
  const colliders = [
    makeCollider(-28.2, 0, 18.85, -22.85, 1.25, 20.35, 'cafe-bar-west-facet'),
    makeCollider(-19.95, 0, 21.90, -18.35, 1.25, 27.00, 'cafe-bar-south-facet'),
    makeCollider(-28.4, 0, 21.60, -21.30, 2.80, 27.25, 'cafe-backbar-island'),
    // Close the 1.4m south back-of-bar gap (X in [-21.5, -18.5], Z in [26.7, 27.3]) so players cannot enter barista zone
    makeCollider(-21.60, 0, 26.65, -18.35, 1.60, 27.35, 'cafe-bar-south-back-seal'),
  ];

  // 18 tight overlapping ~0.28m-stepped AABBs along the 45° hero bar facet (zero sawtooth snagging!)
  for (let s = 0; s < 18; s++) {
    const u = -2.38 + s * 0.28;
    const cx = facetMidX + fTx * u + fNx * -0.26;
    const cz = facetMidZ + fTz * u + fNz * -0.26;
    const half = 0.33;
    colliders.push(
      makeCollider(cx - half, 0, cz - half, cx + half, 1.25, cz + half, `cafe-bar-fold-step-${s + 1}`)
    );
  }

  const dreamerStoolPos = facetToWorld(-0.46, 0.36, 0);
  const boyfriendStoolPos = facetToWorld(0.46, 0.36, 0);
  colliders.push(
    makeCollider(
      dreamerStoolPos.x - 0.25,
      0,
      dreamerStoolPos.z - 0.25,
      dreamerStoolPos.x + 0.25,
      1.72,
      dreamerStoolPos.z + 0.25,
      'cafe-hero-dreamer'
    ),
    makeCollider(
      boyfriendStoolPos.x - 0.25,
      0,
      boyfriendStoolPos.z - 0.25,
      boyfriendStoolPos.x + 0.25,
      1.76,
      boyfriendStoolPos.z + 0.25,
      'cafe-hero-boyfriend'
    )
  );

  [
    { center: [-25.8, 16.0], tableRadius: 0.48 },
    { center: [-22.2, 16.4], tableRadius: 0.48 },
    { center: [-16.0, 20.6], tableRadius: 0.48 },
    { center: [-16.3, 24.8], tableRadius: 0.48 },
    { center: [-21.6, 12.6], tableRadius: 0.50 },
  ].forEach((cluster, ci) => {
    const [cx, cz] = cluster.center;
    const span = cluster.tableRadius + 0.90;
    colliders.push(
      makeCollider(
        cx - span,
        0,
        cz - span,
        cx + span,
        1.05,
        cz + span,
        `cafe-lounge-cluster-${ci + 1}`
      )
    );
  });

  // -------------------------------------------------------------------------
  // 2. Unobstructed Cinematic Landmarks 5 & 6
  // -------------------------------------------------------------------------
  // Landmark 5: Positioned clear of EscSupportCol pillars & Lounge Cluster 5
  const cafeOverviewPos = new THREE.Vector3(-14.95, 2.50, 15.85);
  const cafeOverviewLook = new THREE.Vector3(-21.50, 1.40, 21.85);

  // Landmark 6: Intimate 3/4 counter-side cinema framing with headroom for both hero faces & drinks
  const coupleCamPos = facetToWorld(-0.04, -0.74, 1.40);
  const coupleCamLook = facetToWorld(0.00, 0.12, 1.32);

  const landmarks = [
    {
      id: 'folded-cafe',
      key: '5',
      index: 5,
      mode: 'stroll',
      name: 'Folded-Corner Coffee Bar',
      title: 'Folded-Corner Coffee Bar',
      position: cafeOverviewPos.clone(),
      cameraPos: cafeOverviewPos.clone(),
      pos: cafeOverviewPos.toArray(),
      target: cafeOverviewLook.clone(),
      lookAt: cafeOverviewLook.clone(),
      look: cafeOverviewLook.toArray(),
      fov: 56,
    },
    {
      id: 'couple-drinks',
      key: '6',
      index: 6,
      // Use 'soul' mode (with SoulController's automatic suppressSoulAtLandmark = true) so camera holds
      // exact counter-level Y = 1.40m cinema composition without snapping up to 1.68m stroll eye height!
      mode: 'soul',
      name: 'Couple & Signature Layered Drinks',
      title: 'Couple & Signature Layered Drinks',
      position: coupleCamPos.clone(),
      cameraPos: coupleCamPos.clone(),
      pos: coupleCamPos.toArray(),
      target: coupleCamLook.clone(),
      lookAt: coupleCamLook.clone(),
      look: coupleCamLook.toArray(),
      fov: 46,
    },
  ];

  // -------------------------------------------------------------------------
  // 3. Dynamic Runtime Animation State
  // -------------------------------------------------------------------------
  let barista1 = null;
  let barista2 = null;
  let barista3 = null;
  let dreamer = null;
  let boyfriend = null;
  const animatedPatrons = [];

  // Espresso steam wisps
  const steamCount = 18;
  let steamMesh = null;
  const steamDummy = new THREE.Object3D();

  // Strawberry sparkling micro-bubbles
  const bubbleCount = 82;
  let bubblesMesh = null;
  const bubbleDummy = new THREE.Object3D();
  const bubbleSeeds = [];
  for (let i = 0; i < bubbleCount; i++) {
    bubbleSeeds.push({
      phase: i / bubbleCount + ((i * 17) % 23) * 0.011,
      speed: 0.19 + ((i * 13) % 19) * 0.014,
      radius: 0.003 + (((i * 29) % 23) / 23) * 0.025,
      angle: i * 2.39996,
      wobbleFreq: 2.2 + (i % 5) * 0.65,
      scale: 0.58 + ((i * 7) % 11) * 0.075,
    });
  }

  // -------------------------------------------------------------------------
  // 4. Load GLBs via AssetLoader (cloneScene: false) & Bind Anchors
  // -------------------------------------------------------------------------
  const loadOpts = {
    renderer: shared?.renderer || null,
    envMap,
    cloneScene: false,
  };

  const readyPromise = Promise.all([
    loadSceneAsset('./models/folded-cafe.glb', loadOpts),
    loadSceneAsset('./models/hero-couple-drinks.glb', loadOpts),
    loadSceneAsset('./models/characters.glb', loadOpts),
  ])
    .then(([cafeGltf, coupleGltf, charsGltf]) => {
      const cafeRoot = cafeGltf.scene;
      const coupleRoot = coupleGltf.scene;
      const charsRoot = charsGltf.scene;

      calibrateCafeAndDrinkMaterials(cafeRoot, envMap, disposables.materials);
      calibrateCafeAndDrinkMaterials(coupleRoot, envMap, disposables.materials);

      group.add(cafeRoot);
      group.add(coupleRoot);

      // Shared grounding contact-AO disc for cafe characters
      const charAoGeo = new THREE.PlaneGeometry(0.56, 0.56);
      charAoGeo.rotateX(-Math.PI * 0.5);
      const charAoMat = createContactAODiscMaterial(0.30);
      disposables.geometries.push(charAoGeo);
      disposables.materials.push(charAoMat);

      // Shared lightweight chrome/prop materials for barista & patron palm props
      const chromePropMat = new THREE.MeshStandardMaterial({
        color: 0xf0f4f8,
        metalness: 0.94,
        roughness: 0.08,
        envMap,
        envMapIntensity: 1.4,
      });
      const tabletSlateMat = new THREE.MeshStandardMaterial({
        color: 0xdce3ec,
        metalness: 0.78,
        roughness: 0.24,
        envMap,
      });
      const tabletScreenMat = new THREE.MeshStandardMaterial({
        color: 0xf4f7fb,
        emissive: 0xe4ecf7,
        emissiveIntensity: 0.35,
        roughness: 0.25,
      });
      const cupMat = new THREE.MeshStandardMaterial({
        color: 0xff6b8b,
        roughness: 0.18,
      });
      disposables.materials.push(chromePropMat, tabletSlateMat, tabletScreenMat, cupMat);

      // A. Bind 3 Baristas to Anchor_Barista1..3 (props mounted in PalmGripSocket, NEVER on elbow!)
      const baristaProto = charsRoot.getObjectByName('Barista');
      const baristaConfigs = [
        { anchorName: 'Anchor_Barista1', topHex: 0xf4f6f9, bottomHex: 0x2f343d, apronHex: 0x4b525e, hairHex: 0x1e1918, scale: 0.98, prop: 'pitcher' },
        { anchorName: 'Anchor_Barista2', topHex: 0xeef1f5, bottomHex: 0x30353e, apronHex: 0x464d59, hairHex: 0x26211e, scale: 1.02, prop: 'shaker' },
        { anchorName: 'Anchor_Barista3', topHex: 0xf2f4f8, bottomHex: 0x323741, apronHex: 0x4d5460, hairHex: 0x2c201b, scale: 0.99, prop: 'tongs' },
      ];

      if (baristaProto) {
        const boundBaristas = baristaConfigs.map((cfg, idx) => {
          const anchor = cafeRoot.getObjectByName(cfg.anchorName);
          if (!anchor) return null;

          const clone = baristaProto.clone(true);
          clone.name = `CafeBarista_${idx + 1}`;
          clone.position.set(0, 0, 0);
          clone.rotation.set(0, 0, 0);
          clone.scale.setScalar(cfg.scale);
          applyCloneAttireColors(clone, cfg, disposables.materials);

          const aoDisc = new THREE.Mesh(charAoGeo, charAoMat);
          aoDisc.position.set(0, 0.026, 0); // sits flush on CafeFloorPlinth (y = 0.024m)
          aoDisc.renderOrder = 1;
          clone.add(aoDisc);

          anchor.add(clone);

          const bound = bindCharacterPivots(clone);
          const rightPalmSocket = resolvePalmMountSocket(bound.rightHand, bound.rightForearm);
          if (rightPalmSocket) {
            if (cfg.prop === 'pitcher') {
              const pGeo = new THREE.CylinderGeometry(0.038, 0.044, 0.095, 16);
              disposables.geometries.push(pGeo);
              const pitcher = new THREE.Mesh(pGeo, chromePropMat);
              pitcher.position.set(0, -0.02, 0.03);
              pitcher.rotation.x = Math.PI * 0.42;
              rightPalmSocket.add(pitcher);
            } else if (cfg.prop === 'shaker') {
              const sGeo = new THREE.CylinderGeometry(0.022, 0.038, 0.17, 16);
              disposables.geometries.push(sGeo);
              const shaker = new THREE.Mesh(sGeo, chromePropMat);
              shaker.position.set(0.015, -0.015, 0.025);
              shaker.rotation.set(0.35, 0.15, 0.72);
              rightPalmSocket.add(shaker);
            } else if (cfg.prop === 'tongs') {
              const tGeo = new THREE.CylinderGeometry(0.004, 0.003, 0.16, 8);
              disposables.geometries.push(tGeo);
              const tongs = new THREE.Mesh(tGeo, chromePropMat);
              tongs.position.set(0, -0.02, 0.04);
              tongs.rotation.x = Math.PI * 0.36;
              rightPalmSocket.add(tongs);
            }
          }
          return bound;
        });
        [barista1, barista2, barista3] = boundBaristas;
      }

      // B. Bind 9 Seated Lounge Patrons to Anchor_Patron_0..8 (props mounted in PalmGripSocket!)
      const patronProto = charsRoot.getObjectByName('Patron');
      const patronPalette = [
        { topHex: 0xdce1e8, bottomHex: 0x3b414b, hairHex: 0x231d1a, scale: 1.02, prop: 'tablet', phase: 0.2 },
        { topHex: 0xedeae3, bottomHex: 0x4b515c, hairHex: 0x1d1716, scale: 0.97, prop: 'gesture', phase: 1.7 },
        { topHex: 0xe3e7ee, bottomHex: 0x353a44, hairHex: 0x2a1e19, scale: 0.98, prop: 'cup', phase: 0.8 },
        { topHex: 0xf1efe9, bottomHex: 0x414752, hairHex: 0x1b1716, scale: 1.01, prop: 'gesture', phase: 2.4 },
        { topHex: 0xf4f2ec, bottomHex: 0x474d58, hairHex: 0x211917, scale: 0.97, prop: 'gesture', phase: 1.1 },
        { topHex: 0xd5dbe4, bottomHex: 0x343942, hairHex: 0x1f1a18, scale: 1.02, prop: 'cup', phase: 2.9 },
        { topHex: 0xe9ecf1, bottomHex: 0x373c46, hairHex: 0x251e1b, scale: 1.01, prop: 'tablet', phase: 3.5 },
        { topHex: 0xdfe3ea, bottomHex: 0x3d434e, hairHex: 0x1b1514, scale: 0.98, prop: 'gesture', phase: 5.1 },
        { topHex: 0xcfd5df, bottomHex: 0x2f343d, hairHex: 0x2d241f, scale: 1.0, prop: 'cup', phase: 4.0 },
      ];

      if (patronProto) {
        const slateGeo = new THREE.BoxGeometry(0.17, 0.23, 0.009);
        const screenGeo = new THREE.PlaneGeometry(0.15, 0.21);
        const miniCupGeo = new THREE.CylinderGeometry(0.024, 0.022, 0.105, 14);
        disposables.geometries.push(slateGeo, screenGeo, miniCupGeo);

        for (let i = 0; i < 9; i++) {
          const anchor = cafeRoot.getObjectByName(`Anchor_Patron_${i}`);
          if (!anchor) continue;

          const cfg = patronPalette[i % patronPalette.length];
          const clone = patronProto.clone(true);
          clone.name = `CafePatron_${i}`;
          clone.position.set(0, 0, 0);
          clone.rotation.set(0, 0, 0);
          clone.scale.setScalar(cfg.scale);
          applyCloneAttireColors(clone, cfg, disposables.materials);

          const aoDisc = new THREE.Mesh(charAoGeo, charAoMat);
          aoDisc.position.set(0, 0.007, 0.12);
          aoDisc.scale.setScalar(1.25);
          aoDisc.renderOrder = 1;
          clone.add(aoDisc);

          anchor.add(clone);

          const bound = bindCharacterPivots(clone);
          if (cfg.prop === 'tablet') {
            const leftPalmSocket = resolvePalmMountSocket(bound.leftHand, bound.leftForearm);
            if (leftPalmSocket) {
              const pad = new THREE.Group();
              const slate = new THREE.Mesh(slateGeo, tabletSlateMat);
              const screen = new THREE.Mesh(screenGeo, tabletScreenMat);
              screen.position.z = 0.0055;
              pad.add(slate, screen);
              pad.position.set(0.02, -0.02, 0.035);
              pad.rotation.set(-0.78, 0.15, 0.22);
              leftPalmSocket.add(pad);
            }
          } else if (cfg.prop === 'cup') {
            const rightPalmSocket = resolvePalmMountSocket(bound.rightHand, bound.rightForearm);
            if (rightPalmSocket) {
              const heldCup = new THREE.Mesh(miniCupGeo, cupMat);
              heldCup.position.set(0, -0.02, 0.03);
              heldCup.rotation.x = 0.32;
              rightPalmSocket.add(heldCup);
            }
          }

          animatedPatrons.push({ fig: bound, prop: cfg.prop, phase: cfg.phase });
        }
      }

      // C. Bind Espresso Steam Wisps at Anchor_EspressoSteam
      const steamAnchor = cafeRoot.getObjectByName('Anchor_EspressoSteam');
      if (steamAnchor) {
        const steamGeo = new THREE.SphereGeometry(0.018, 8, 8);
        const steamMat = new THREE.MeshStandardMaterial({
          color: 0xffffff,
          transparent: true,
          opacity: 0.24,
          roughness: 0.9,
          depthWrite: false,
        });
        disposables.geometries.push(steamGeo);
        disposables.materials.push(steamMat);

        steamMesh = new THREE.InstancedMesh(steamGeo, steamMat, steamCount);
        steamMesh.name = 'EspressoSteamInstanced';
        steamMesh.castShadow = false;
        steamMesh.receiveShadow = false;
        steamMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        steamAnchor.add(steamMesh);
      }

      // D. Bind Hero Couple in hero-couple-drinks.glb + Grounding Stool Contact-AO Discs
      const dreamerNode = coupleRoot.getObjectByName('Anchor_CoupleDreamer');
      const boyfriendNode = coupleRoot.getObjectByName('Anchor_CoupleBoyfriend');
      if (dreamerNode) {
        dreamerNode.traverse((o) => {
          if (o.isMesh) {
            o.castShadow = true;
            o.receiveShadow = true;
          }
        });
        const aoDisc = new THREE.Mesh(charAoGeo, charAoMat);
        aoDisc.position.set(0, 0.026, 0);
        aoDisc.renderOrder = 1;
        dreamerNode.add(aoDisc);
        dreamer = bindCharacterPivots(dreamerNode);
      }
      if (boyfriendNode) {
        boyfriendNode.traverse((o) => {
          if (o.isMesh) {
            o.castShadow = true;
            o.receiveShadow = true;
          }
        });
        const aoDisc = new THREE.Mesh(charAoGeo, charAoMat);
        aoDisc.position.set(0, 0.026, 0);
        aoDisc.renderOrder = 1;
        boyfriendNode.add(aoDisc);
        boyfriend = bindCharacterPivots(boyfriendNode);
      }

      // E. Grounding Contact-AO + Warm Mango / Vivid Ruby Refractive Caustic Discs (y = 1.0915m)
      // directly beneath both signature glasses on the pearl-white stone bar countertop!
      const mangoAnchor = coupleRoot.getObjectByName('Anchor_MangoDrink');
      const strawAnchor = coupleRoot.getObjectByName('Anchor_StrawberryDrink');
      const causticGeo = new THREE.PlaneGeometry(0.185, 0.185);
      causticGeo.rotateX(-Math.PI * 0.5);
      disposables.geometries.push(causticGeo);

      const mangoCausticMat = createDrinkCausticDiscMaterial(0xffb428, 0.36);
      const strawCausticMat = createDrinkCausticDiscMaterial(0xff3464, 0.38);
      disposables.materials.push(mangoCausticMat, strawCausticMat);

      const mangoPos = mangoAnchor ? mangoAnchor.position : facetToWorld(-0.135, -0.02, 1.090);
      const strawPos = strawAnchor ? strawAnchor.position : facetToWorld(0.135, -0.02, 1.090);

      const mangoCausticDisc = new THREE.Mesh(causticGeo, mangoCausticMat);
      mangoCausticDisc.name = 'MangoDrinkCausticAODisc';
      mangoCausticDisc.position.set(mangoPos.x, 1.0915, mangoPos.z);
      mangoCausticDisc.renderOrder = 1;
      group.add(mangoCausticDisc);

      const strawCausticDisc = new THREE.Mesh(causticGeo, strawCausticMat);
      strawCausticDisc.name = 'StrawberryDrinkCausticAODisc';
      strawCausticDisc.position.set(strawPos.x, 1.0915, strawPos.z);
      strawCausticDisc.renderOrder = 1;
      group.add(strawCausticDisc);

      // F. Bind Rising Micro-Bubbles inside Anchor_StrawberryBubbles (inside StrawberryGlassShell)
      const bubblesAnchor = coupleRoot.getObjectByName('Anchor_StrawberryBubbles');
      if (bubblesAnchor) {
        const bubbleGeo = new THREE.SphereGeometry(0.00175, 8, 8);
        const bubbleMat = new THREE.MeshPhysicalMaterial({
          color: 0xffffff,
          emissive: 0xffffff,
          emissiveIntensity: 0.62,
          roughness: 0.03,
          metalness: 0.08,
          clearcoat: 1.0,
          transparent: true,
          opacity: 0.94,
          depthWrite: false,
          envMap,
        });
        disposables.geometries.push(bubbleGeo);
        disposables.materials.push(bubbleMat);

        bubblesMesh = new THREE.InstancedMesh(bubbleGeo, bubbleMat, bubbleCount);
        bubblesMesh.name = 'StrawberrySparklingBubbles';
        bubblesMesh.renderOrder = 4; // renders inside StrawberryGlassShell (renderOrder = 5) and above soda (renderOrder = 2)
        bubblesMesh.castShadow = false;
        bubblesMesh.receiveShadow = false;
        bubblesMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        bubblesAnchor.add(bubblesMesh);
      }

      // Prime initial pose on frame 0
      update(0.4, 0.016);
    })
    .catch((err) => {
      console.error('[FoldedCafeAndCouple] Failed loading scene assets:', err);
      throw err;
    });

  // -------------------------------------------------------------------------
  // 5. Real-Time Animation Loop
  // -------------------------------------------------------------------------
  function applyPivotOffset(piv, dx, dy, dz) {
    if (!piv) return;
    piv.node.rotation.set(piv.rx + dx, piv.ry + dy, piv.rz + dz);
  }

  function applyAbsoluteJointRotation(piv, rx, ry, rz) {
    if (!piv) return;
    piv.node.rotation.set(rx, ry, rz);
  }

  function update(elapsed = 0, _delta = 0.016) {
    const t = elapsed;

    // A. Rising sparkling micro-bubbles inside Strawberry Sparkling Drink
    if (bubblesMesh) {
      const yMin = -0.010;
      const yMax = 0.134;
      const span = yMax - yMin;
      for (let i = 0; i < bubbleCount; i++) {
        const s = bubbleSeeds[i];
        const frac = (s.phase + t * s.speed) % 1.0;
        const y = yMin + frac * span;
        const swirl = s.angle + t * 0.55 + Math.sin(t * s.wobbleFreq + i) * 0.18;
        const r = s.radius * (0.88 + 0.12 * frac);
        bubbleDummy.position.set(Math.cos(swirl) * r, y, Math.sin(swirl) * r);
        const popFade = frac > 0.93 ? (1.0 - frac) / 0.07 : 1.0;
        bubbleDummy.scale.setScalar(s.scale * (0.78 + 0.42 * frac) * Math.max(0.15, popFade));
        bubbleDummy.updateMatrix();
        bubblesMesh.setMatrixAt(i, bubbleDummy.matrix);
      }
      bubblesMesh.instanceMatrix.needsUpdate = true;
    }

    // B. Hero Couple Intimate V-Conversation
    // Upper arms relaxed naturally down beside torsos/laps (Y <= 0.98m below 1.09m counter, |t| > 0.28)
    // — ZERO hands behind/beside glasses in t in [-0.28, +0.28]!
    const dreamerSpeak = Math.sin(t * 0.65) * 0.5 + 0.5;
    const bfSpeak = 1.0 - dreamerSpeak;

    if (dreamer) {
      applyAbsoluteJointRotation(
        dreamer.spine,
        0.03 + Math.sin(t * 1.45) * 0.010,
        0.06,
        -0.020 + Math.sin(t * 0.7) * 0.010
      );
      applyAbsoluteJointRotation(
        dreamer.head,
        0.03 + Math.sin(t * 2.1) * 0.030 * (0.4 + dreamerSpeak),
        -0.22 + Math.sin(t * 0.9) * 0.060,
        0.04 + Math.cos(t * 1.1) * 0.020
      );
      // Both arms rest down beside torso/lap (t <= -0.32, Y <= 0.94m)
      applyAbsoluteJointRotation(dreamer.leftArm, 0.14, 0.0, -0.10);
      applyAbsoluteJointRotation(dreamer.leftForearm, -0.82, 0.0, 0.25);
      applyAbsoluteJointRotation(
        dreamer.rightArm,
        0.10 + Math.sin(t * 2.3) * 0.012 * dreamerSpeak,
        0.0,
        0.06
      );
      applyAbsoluteJointRotation(
        dreamer.rightForearm,
        -0.84 - Math.sin(t * 2.6 + 0.5) * 0.03 * dreamerSpeak,
        0.0,
        -0.58
      );
    }

    if (boyfriend) {
      applyAbsoluteJointRotation(
        boyfriend.spine,
        0.03 + Math.sin(t * 1.35 + 1.1) * 0.010,
        -0.06,
        0.020 + Math.cos(t * 0.65) * 0.010
      );
      applyAbsoluteJointRotation(
        boyfriend.head,
        0.04 + Math.sin(t * 2.4 + 0.8) * 0.032 * (0.5 + dreamerSpeak * 0.5),
        0.24 + Math.cos(t * 0.85) * 0.055,
        -0.03 + Math.sin(t * 0.95) * 0.018
      );
      // Both arms rest down beside torso/lap (t >= +0.30, Y <= 0.98m)
      applyAbsoluteJointRotation(boyfriend.rightArm, 0.14, 0.0, 0.10);
      applyAbsoluteJointRotation(boyfriend.rightForearm, -0.82, 0.0, -0.25);
      applyAbsoluteJointRotation(
        boyfriend.leftArm,
        0.10 + Math.cos(t * 2.1) * 0.012 * bfSpeak,
        0.0,
        -0.06
      );
      applyAbsoluteJointRotation(
        boyfriend.leftForearm,
        -0.84 - Math.cos(t * 2.4) * 0.03 * bfSpeak,
        0.0,
        0.58
      );
    }

    // C. 3 Baristas Behind the Folded Counter (relaxed natural bent elbows, zero zombie outreach)
    if (barista1) {
      applyPivotOffset(barista1.spine, 0.05 + Math.sin(t * 1.6) * 0.012, 0, 0);
      applyPivotOffset(barista1.head, 0.12 + Math.sin(t * 1.9) * 0.025, Math.sin(t * 0.7) * 0.10, 0);
      applyPivotOffset(barista1.rightArm, -0.22, -0.08, -0.08);
      applyPivotOffset(barista1.rightForearm, -1.16 + Math.sin(t * 4.2) * 0.06, Math.cos(t * 4.2) * 0.06, 0.12);
      applyPivotOffset(barista1.leftArm, -0.16 + Math.sin(t * 1.1) * 0.05, 0.10, 0.10);
      applyPivotOffset(barista1.leftForearm, -0.98, 0, -0.10);
    }

    if (steamMesh) {
      for (let i = 0; i < steamCount; i++) {
        const f = ((i / steamCount) + t * 0.48) % 1.0;
        steamDummy.position.set(
          Math.sin(t * 2.4 + i) * 0.025 * f,
          f * 0.28,
          Math.cos(t * 2.1 + i * 1.3) * 0.025 * f
        );
        const sc = (0.35 + f * 1.15) * (1.0 - f * 0.75);
        steamDummy.scale.setScalar(Math.max(0.05, sc));
        steamDummy.updateMatrix();
        steamMesh.setMatrixAt(i, steamDummy.matrix);
      }
      steamMesh.instanceMatrix.needsUpdate = true;
    }

    if (barista2) {
      const shakeWave = Math.sin(t * 5.6);
      const shakeEnv = 0.55 + 0.45 * Math.max(0, Math.sin(t * 0.75));
      applyPivotOffset(barista2.spine, 0.03 + shakeWave * 0.015 * shakeEnv, Math.sin(t * 0.85) * 0.05, 0);
      applyPivotOffset(barista2.head, 0.04 + shakeWave * 0.018 * shakeEnv, Math.sin(t * 0.65 + 0.5) * 0.12, 0);
      // Bent elbows tucked at sides so Barista 2 shakes cleanly behind counter (n <= -0.88)
      applyPivotOffset(barista2.rightArm, -0.22 + shakeWave * 0.10 * shakeEnv, -0.10, -0.10);
      applyPivotOffset(barista2.rightForearm, -1.38 - shakeWave * 0.14 * shakeEnv, 0.08, -0.20);
      applyPivotOffset(barista2.leftArm, -0.20 + shakeWave * 0.10 * shakeEnv, 0.10, 0.10);
      applyPivotOffset(barista2.leftForearm, -1.36 - shakeWave * 0.14 * shakeEnv, -0.08, 0.20);
    }

    if (barista3) {
      applyPivotOffset(barista3.spine, 0.08 + Math.sin(t * 1.3 + 2.0) * 0.015, 0, 0);
      applyPivotOffset(barista3.head, 0.15 + Math.sin(t * 1.8) * 0.025, Math.sin(t * 0.55) * 0.14, 0);
      applyPivotOffset(barista3.leftArm, -0.18, 0.08, 0.10);
      applyPivotOffset(barista3.leftForearm, -1.12, 0, -0.12);
      applyPivotOffset(barista3.rightArm, -0.20 + Math.sin(t * 2.5) * 0.05, -0.08, -0.10);
      applyPivotOffset(barista3.rightForearm, -1.18 + Math.cos(t * 2.5) * 0.08, Math.sin(t * 1.9) * 0.06, 0.12);
    }

    // D. 9 Seated Lounge Patrons Conversing & Sipping (relaxed upper arms at sides, zero zombie extension)
    for (let i = 0; i < animatedPatrons.length; i++) {
      const { fig, prop, phase } = animatedPatrons[i];
      const pt = t + phase;
      const engagedLean = 0.07 + Math.sin(pt * 0.75) * 0.025;
      applyPivotOffset(fig.spine, engagedLean, Math.sin(pt * 0.55) * 0.04, 0);
      applyPivotOffset(fig.head, 0.04 + Math.sin(pt * 2.2) * 0.035, Math.sin(pt * 0.85) * 0.14, 0);

      if (prop === 'tablet') {
        applyPivotOffset(fig.leftArm, -0.14, 0.12, 0.10);
        applyPivotOffset(fig.leftForearm, -1.12, 0.10, -0.16);
        applyPivotOffset(fig.rightArm, -0.16 + Math.sin(pt * 2.3) * 0.04, -0.14, -0.10);
        applyPivotOffset(fig.rightForearm, -1.08 + Math.cos(pt * 2.7) * 0.08, 0.16, 0.16);
      } else if (prop === 'cup') {
        const sip = Math.pow(Math.max(0, Math.sin(pt * 0.48)), 3);
        applyPivotOffset(fig.rightArm, -0.16 - sip * 0.34, -0.10, -0.08);
        applyPivotOffset(fig.rightForearm, -1.10 - sip * 0.48, 0.12, 0.14);
        applyPivotOffset(fig.leftArm, -0.08, 0.08, 0.12);
        applyPivotOffset(fig.leftForearm, -0.88, 0, -0.12);
      } else {
        const talk = Math.sin(pt * 0.8) * 0.5 + 0.5;
        applyPivotOffset(fig.rightArm, -0.14 - talk * 0.08 + Math.sin(pt * 2.6) * 0.05 * talk, -0.10, -0.10);
        applyPivotOffset(fig.rightForearm, -1.04 - Math.cos(pt * 2.9) * 0.12 * talk, 0.12, 0.16);
        applyPivotOffset(fig.leftArm, -0.10 - talk * 0.06, 0.10, 0.10);
        applyPivotOffset(fig.leftForearm, -0.94 - Math.sin(pt * 2.4) * 0.09 * talk, -0.10, -0.14);
      }
    }
  }

  function dispose() {
    steamMesh?.dispose?.();
    bubblesMesh?.dispose?.();
    steamMesh = null;
    bubblesMesh = null;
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
