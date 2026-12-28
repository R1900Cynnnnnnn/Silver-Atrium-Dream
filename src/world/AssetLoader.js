import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { DRACOLoader } from 'three/addons/loaders/DRACOLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

const DEFAULT_MANIFEST_URL = './models/scene-manifest.json';

export function resolvePublicUrl(rawUrl) {
  if (!rawUrl || typeof rawUrl !== 'string') return rawUrl;
  if (/^(?:https?:|data:|blob:|\.\.?\/)/i.test(rawUrl)) return rawUrl;
  const clean = rawUrl.replace(/^\/+/, '');
  const base = (typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL) || './';
  const prefix = base === '/' ? './' : base.endsWith('/') ? base : `${base}/`;
  return `${prefix}${clean}`;
}

const BUILTIN_DYNAMIC_PATTERNS = [
  'elevatorcab',
  'elevatorcounterweight',
  'escalatorstepprototype',
  'escalatorstepriser',
  'foliage_sway_',
  'anchor_',
  'barista',
  'patron',
  'commuter',
  'passenger',
  'couple',
  'dreamer',
  'boyfriend',
  'mangodrink',
  'strawberrydrink',
  'mangoglassshell',
  'strawberryglassshell',
  'bubble',
  'steam',
  'rider',
];

const STATIC_SHADOW_CASTER_PATTERNS = [
  'roof',
  'cutter',
  'canopy',
  'hood',
  'mezzanine',
  'slab',
  'fascia',
  'column',
  'pier',
  'arch',
  'truss',
  'cheek',
  'balustrade',
  'vitrine',
  'plinth',
  'train',
  'hull',
  'bogie',
  'bar',
  'counter',
  'credenza',
  'tree',
  'trunk',
  'planter',
];

/**
 * Patches Three.js r170 MeshStandardMaterial / MeshPhysicalMaterial for static
 * Cycles-baked lightmapped architecture:
 *  1. Suppresses direct analytical light loops & hemisphere/ambient fill to prevent double-lighting.
 *  2. Compensates Three.js `RE_IndirectDiffuse_Physical` `1/PI` (`BRDF_Lambert`) division with
 *     calibrated radiometric gain (`PI * 0.88`) so sunlit silver terrazzo sits at crisp sRGB 226–238
 *     and shaded silver sits at cool sRGB 130–155 without whiteout clipping.
 *  3. Suppresses unoccluded `getIBLIrradiance(geometryNormal)` diffuse washout (`iblIrradiance = 0`).
 *  4. Modulates IBL environment specular (`radiance` & `clearcoatRadiance`) by baked specular
 *     occlusion `clamp(dot(bakedExitance, vec3(0.333333)) * 1.6, 0.22, 1.0)` so metals/stone deep
 *     under 2F soffits never glow unnaturally.
 *  5. Samples real-time `directionalShadowMap[0]` on sunlit baked receivers (`receiveShadow = true`)
 *     gated by `sunExcessMask` so dynamic commuters, trees, elevator cab, and props cast crisp 60°
 *     grounding shadows without double-darkening static architectural shade.
 */
export function applyBakedLightmapShader(material) {
  if (!material || material.userData?.isLightmapBaked) return material;
  if (!material.isMeshStandardMaterial && !material.isMeshLambertMaterial) return material;

  material.userData = material.userData || {};
  material.userData.isLightmapBaked = true;
  const matName = material.name || '';
  const applySilverStoneTint = /terrazzo|mezzanine|pearlstone/i.test(matName)
    ? 1.0
    : /mattewhitearch|brushedsilver/i.test(matName)
      ? 2.0
      : 0.0;
  material.userData.applySilverStoneTint = applySilverStoneTint;
  material.customProgramCacheKey = () => `lightmap-baked-static-radiometric-v4-${applySilverStoneTint}`;

  const prevOnBeforeCompile = material.onBeforeCompile;
  material.onBeforeCompile = (shader, renderer) => {
    if (typeof prevOnBeforeCompile === 'function') {
      prevOnBeforeCompile.call(material, shader, renderer);
    }

    shader.uniforms.uApplySilverStoneTint = { value: applySilverStoneTint };
    shader.fragmentShader = `uniform float uApplySilverStoneTint;\n` + shader.fragmentShader;

    if (shader.fragmentShader.includes('#include <map_fragment>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        /* glsl */ `
        #include <map_fragment>
        if ( uApplySilverStoneTint > 1.5 ) {
          // Preserve crisp cool architectural silver-white on MatteWhiteArch & BrushedSilver walls/fins
          float warmCastArch = diffuseColor.r - diffuseColor.b;
          float archWarmMask = smoothstep( 0.012, 0.055, warmCastArch );
          if ( archWarmMask > 0.001 ) {
            float archLuma = dot( diffuseColor.rgb, vec3( 0.2126, 0.7152, 0.0722 ) );
            vec3 coolArchSilver = vec3( archLuma * 0.96, archLuma * 0.99, min( 1.0, archLuma * 1.045 ) );
            diffuseColor.rgb = mix( diffuseColor.rgb, coolArchSilver, archWarmMask * 0.92 );
          }
        } else if ( uApplySilverStoneTint > 0.5 ) {
          // Restore architectural cool silver-white terrazzo / pearl-marble tint on Terrazzo/Mezzanine/PearlStone
          float warmCast = diffuseColor.r - diffuseColor.b;
          float untintedStoneMask = smoothstep( 0.035, 0.095, warmCast );
          if ( untintedStoneMask > 0.001 ) {
            float stoneGrain = dot( diffuseColor.rgb, vec3( 0.299, 0.587, 0.114 ) );
            vec3 coolSilverStone = mix(
              vec3( 0.58, 0.62, 0.68 ),
              vec3( 0.78, 0.82, 0.87 ),
              clamp( stoneGrain * 2.55, 0.0, 1.0 )
            );
            diffuseColor.rgb = mix( diffuseColor.rgb, coolSilverStone, untintedStoneMask * 0.92 );
          }
        }
        `
      );
    }

    if (shader.fragmentShader.includes('#include <lights_fragment_begin>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_fragment_begin>',
        /* glsl */ `
        vec3 geometryPosition = - vViewPosition;
        vec3 geometryNormal = normal;
        vec3 geometryViewDir = ( isOrthographic ) ? vec3( 0, 0, 1 ) : normalize( vViewPosition );

        vec3 geometryClearcoatNormal = vec3( 0.0 );
        #ifdef USE_CLEARCOAT
          geometryClearcoatNormal = clearcoatNormal;
        #endif

        #ifdef USE_IRIDESCENCE
          float dotNVi = saturate( dot( normal, geometryViewDir ) );
          if ( material.iridescenceThickness == 0.0 ) {
            material.iridescence = 0.0;
          } else {
            material.iridescence = saturate( material.iridescence );
          }
          if ( material.iridescence > 0.0 ) {
            material.iridescenceFresnel = evalIridescence( 1.0, material.iridescenceIOR, dotNVi, material.iridescenceThickness, material.specularColor );
            material.iridescenceF0 = Schlick_to_F0( material.iridescenceFresnel, 1.0, dotNVi );
          }
        #endif

        #if defined( RE_IndirectDiffuse )
          vec3 iblIrradiance = vec3( 0.0 );
          vec3 irradiance = vec3( 0.0 );
        #endif

        #if defined( RE_IndirectSpecular )
          vec3 radiance = vec3( 0.0 );
          vec3 clearcoatRadiance = vec3( 0.0 );
        #endif
        `
      );
    }

    if (shader.fragmentShader.includes('#include <lights_fragment_maps>')) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <lights_fragment_maps>',
        /* glsl */ `
        vec3 bakedExitance = vec3( 0.55 );

        #if defined( RE_IndirectDiffuse )
          #ifdef USE_LIGHTMAP
            vec4 lightMapTexel = texture2D( lightMap, vLightMapUv );
            bakedExitance = max( lightMapTexel.rgb * lightMapIntensity, vec3( 0.0 ) );

            #if defined( USE_SHADOWMAP ) && ( NUM_DIR_LIGHT_SHADOWS > 0 ) && ( NUM_DIR_LIGHTS > 0 )
              if ( receiveShadow ) {
                DirectionalLightShadow dirShadowCfg = directionalLightShadows[ 0 ];
                float rtSunShadow = getShadow(
                  directionalShadowMap[ 0 ],
                  dirShadowCfg.shadowMapSize,
                  dirShadowCfg.shadowIntensity,
                  dirShadowCfg.shadowBias,
                  dirShadowCfg.shadowRadius,
                  vDirectionalShadowCoord[ 0 ]
                );
                float ndotlSun = smoothstep( 0.02, 0.24, dot( geometryNormal, directionalLights[ 0 ].direction ) );
                float bakedLuma = dot( bakedExitance, vec3( 0.2126, 0.7152, 0.0722 ) );
                float sunExcessMask = smoothstep( 0.72, 1.48, bakedLuma ) * ndotlSun;
                bakedExitance *= mix( 1.0, mix( 0.22, 1.0, rtSunShadow ), sunExcessMask );
                // Normalized pale cream-yellow 60° sunlit reinforcement for >= 2.3x sun/shade contrast
                float dirColLen = length( directionalLights[ 0 ].color );
                vec3 sunTint = ( dirColLen > 0.0001 ) ? ( directionalLights[ 0 ].color / dirColLen ) : vec3( 1.0, 0.91, 0.61 );
                bakedExitance += sunTint * ( 0.28 * ndotlSun * rtSunShadow );
              }
            #endif

            // Crisp cool slate-pewter recess floor so shaded escalators & soffits hold distinct silver-slate (sRGB ~95-125)
            float rawExitLuma = dot( bakedExitance, vec3( 0.2126, 0.7152, 0.0722 ) );
            bakedExitance += vec3( 0.11, 0.13, 0.18 ) * ( 1.0 - smoothstep( 0.04, 0.36, rawExitLuma ) );

            // Compensate Three.js BRDF_Lambert (1/PI) calibrated to OptiX lightmap intensities (2.41–4.02)
            vec3 lightMapIrradiance = bakedExitance * ( PI * 0.64 );
            irradiance += lightMapIrradiance;
          #endif

          // Suppress unoccluded getIBLIrradiance diffuse double-lighting on lightmapped static meshes
          iblIrradiance = vec3( 0.0 );
        #endif

        #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular )
          float bakedSpecOcclusion = 1.0;
          #ifdef USE_LIGHTMAP
            bakedSpecOcclusion = clamp( dot( bakedExitance, vec3( 0.333333 ) ) * 1.6, 0.24, 1.0 );
          #endif

          #ifdef USE_ANISOTROPY
            radiance += getIBLAnisotropyRadiance( geometryViewDir, geometryNormal, material.roughness, material.anisotropyB, material.anisotropy ) * bakedSpecOcclusion;
          #else
            radiance += getIBLRadiance( geometryViewDir, geometryNormal, material.roughness ) * bakedSpecOcclusion;
          #endif

          #ifdef USE_CLEARCOAT
            clearcoatRadiance += getIBLRadiance( geometryViewDir, geometryClearcoatNormal, material.clearcoatRoughness ) * bakedSpecOcclusion;
          #endif
        #endif
        `
      );
    }
  };

  material.needsUpdate = true;
  return material;
}

function normalizeName(v) {
  return String(v || '').trim().toLowerCase();
}

function matchesDynamicPattern(name, dynamicList = []) {
  const n = normalizeName(name);
  if (!n) return false;

  for (let i = 0; i < BUILTIN_DYNAMIC_PATTERNS.length; i++) {
    if (n.includes(BUILTIN_DYNAMIC_PATTERNS[i])) return true;
  }
  if (Array.isArray(dynamicList)) {
    for (let i = 0; i < dynamicList.length; i++) {
      const d = normalizeName(dynamicList[i]);
      if (!d) continue;
      if (n === d || n.startsWith(d) || n.includes(d)) return true;
    }
  }
  return false;
}

function isNodeDynamic(obj, dynamicList = []) {
  let cur = obj;
  while (cur) {
    if (cur.userData?.isDynamic === true) return true;
    if (matchesDynamicPattern(cur.name, dynamicList)) return true;
    cur = cur.parent;
  }
  return false;
}

function isUnderAncestorNamed(obj, pattern) {
  const p = pattern.toLowerCase();
  let cur = obj;
  while (cur) {
    if (normalizeName(cur.name).includes(p)) return true;
    cur = cur.parent;
  }
  return false;
}

function shouldStaticMeshCastShadow(mesh, url) {
  const n = normalizeName(mesh.name);
  const u = normalizeName(url);
  if (
    n.includes('rivet') ||
    n.includes('glass') ||
    n.includes('window') ||
    n.includes('foliage') ||
    n.includes('skylightblade') ||
    n.includes('louver') ||
    n.includes('slat')
  ) {
    return false;
  }
  for (let i = 0; i < STATIC_SHADOW_CASTER_PATTERNS.length; i++) {
    if (n.includes(STATIC_SHADOW_CASTER_PATTERNS[i])) return true;
  }
  if (
    u.includes('atrium-shell') ||
    u.includes('folded-cafe') ||
    u.includes('vintage-train') ||
    u.includes('central-garden')
  ) {
    return true;
  }
  return false;
}

function shouldStaticMeshReceiveShadow(mesh) {
  const n = normalizeName(mesh.name);
  if (n.includes('glass') || n.includes('window') || n.includes('clerestory')) {
    return false;
  }
  const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
  for (let i = 0; i < mats.length; i++) {
    const m = mats[i];
    if (!m) continue;
    const mn = normalizeName(m.name);
    if (mn.includes('glass')) return false;
  }
  return true;
}

function resolveLightmapEntry(mesh, material, manifest, modelKey) {
  if (!manifest) return null;
  const mapDict = manifest.lightmaps || {};
  const candidates = [
    mesh.name,
    material?.name,
    mesh.parent?.name,
    modelKey ? `${modelKey}:${mesh.name}` : null,
    modelKey ? `${modelKey}:${material?.name}` : null,
    modelKey,
  ].filter(Boolean);

  for (const key of candidates) {
    if (mapDict[key]) return mapDict[key];
  }

  // Case-insensitive & prefix lookup fallback
  const entries = Object.entries(mapDict);
  for (const key of candidates) {
    const kLow = normalizeName(key);
    for (const [mKey, mVal] of entries) {
      const mLow = normalizeName(mKey);
      if (mLow === kLow) return mVal;
    }
  }
  for (const key of candidates) {
    const kLow = normalizeName(key);
    for (const [mKey, mVal] of entries) {
      const mLow = normalizeName(mKey);
      if (kLow.startsWith(mLow) || mLow.startsWith(kLow)) return mVal;
    }
  }

  if (Array.isArray(manifest.models) && modelKey) {
    const modelEntry = manifest.models.find((m) => {
      const mName = normalizeName(m.key || m.name || m.url || m.file);
      return mName.includes(normalizeName(modelKey));
    });
    if (modelEntry?.lightmap) {
      return typeof modelEntry.lightmap === 'string'
        ? { url: modelEntry.lightmap, intensity: modelEntry.lightmapIntensity ?? 1.0 }
        : modelEntry.lightmap;
    }
  }

  return null;
}

function createSingletonManager() {
  let gltfLoader = null;
  let dracoLoader = null;
  let ktx2Loader = null;
  let textureLoader = null;
  let supportDetected = false;
  let manifestPromise = null;
  let cachedManifest = null;

  const glbCache = new Map();
  const textureCache = new Map();
  const statusMap = new Map();

  function recordStatus(url, type, status, error = null) {
    const entry = { url, type, status };
    if (error) entry.error = String(error?.message || error);
    statusMap.set(url, entry);
  }

  function ensureLoaders(renderer = null) {
    if (!gltfLoader) {
      dracoLoader = new DRACOLoader();
      dracoLoader.setDecoderPath(resolvePublicUrl('./draco/'));
      dracoLoader.setDecoderConfig({ type: 'wasm' });

      ktx2Loader = new KTX2Loader();
      ktx2Loader.setTranscoderPath(resolvePublicUrl('./basis/'));

      gltfLoader = new GLTFLoader();
      gltfLoader.setDRACOLoader(dracoLoader);
      gltfLoader.setKTX2Loader(ktx2Loader);
      if (MeshoptDecoder) {
        gltfLoader.setMeshoptDecoder(MeshoptDecoder);
      }

      textureLoader = new THREE.TextureLoader();
    }

    if (renderer && !supportDetected && ktx2Loader) {
      try {
        ktx2Loader.detectSupport(renderer);
        supportDetected = true;
      } catch (err) {
        console.warn('[AssetLoader] KTX2Loader.detectSupport warning:', err);
      }
    }

    return { gltfLoader, dracoLoader, ktx2Loader, textureLoader };
  }

  async function loadManifest(url = DEFAULT_MANIFEST_URL) {
    const resolvedUrl = resolvePublicUrl(url);
    if (cachedManifest) return cachedManifest;
    if (manifestPromise) return manifestPromise;

    manifestPromise = (async () => {
      try {
        const res = await fetch(resolvedUrl, { cache: 'no-cache' });
        if (!res.ok) {
          throw new Error(`HTTP ${res.status} fetching ${resolvedUrl}`);
        }
        const json = await res.json();
        cachedManifest = json;
        return json;
      } catch (err) {
        console.warn(`[AssetLoader] Could not load manifest (${resolvedUrl}):`, err?.message || err);
        return null;
      }
    })();

    return manifestPromise;
  }

  function loadLightmapTexture(url, renderer = null) {
    if (!url) return Promise.resolve(null);
    const resolvedUrl = resolvePublicUrl(url);
    if (textureCache.has(resolvedUrl)) return textureCache.get(resolvedUrl);

    const { ktx2Loader: ktx2, textureLoader: texLdr } = ensureLoaders(renderer);
    recordStatus(resolvedUrl, 'lightmap', 'pending');

    const isKtx2 = resolvedUrl.toLowerCase().endsWith('.ktx2');
    const promise = (isKtx2 ? ktx2.loadAsync(resolvedUrl) : texLdr.loadAsync(resolvedUrl))
      .then((tex) => {
        tex.channel = 1; // UV1 / TEXCOORD_1
        if (!isKtx2) {
          tex.flipY = false;
        }
        // Strictly linear raw exitance values across both KTX2 and PNG lightmaps
        tex.colorSpace = THREE.NoColorSpace;
        tex.wrapS = THREE.ClampToEdgeWrapping;
        tex.wrapT = THREE.ClampToEdgeWrapping;
        tex.needsUpdate = true;
        recordStatus(resolvedUrl, 'lightmap', 'loaded');
        return tex;
      })
      .catch((err) => {
        recordStatus(resolvedUrl, 'lightmap', 'failed', err);
        console.error(`[AssetLoader] Failed to load lightmap ${resolvedUrl}:`, err);
        return null;
      });

    textureCache.set(resolvedUrl, promise);
    return promise;
  }

  function configureMaterialAndMesh({
    renderer = null,
    mesh,
    url,
    modelKey,
    manifest,
    envMap,
    envMapIntensity,
    isDynamic,
    lightmapPromises,
    bakedMaterialClones,
  }) {
    const rawMats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
    const meshNameLow = normalizeName(mesh.name);
    const isDrinkGlassShell =
      meshNameLow.includes('mangoglassshell') ||
      meshNameLow.includes('strawberryglassshell');
    const isInnerDrink =
      !isDrinkGlassShell &&
      (isUnderAncestorNamed(mesh, 'anchor_mangodrink') ||
        isUnderAncestorNamed(mesh, 'anchor_strawberrydrink') ||
        meshNameLow.includes('sago') ||
        meshNameLow.includes('mango') ||
        meshNameLow.includes('coconut') ||
        meshNameLow.includes('strawberry') ||
        meshNameLow.includes('compote') ||
        meshNameLow.includes('soda') ||
        meshNameLow.includes('icecube'));
    const isFoliage =
      isUnderAncestorNamed(mesh, 'foliage_sway_') ||
      meshNameLow.includes('leaf') ||
      meshNameLow.includes('leaves') ||
      meshNameLow.includes('fern') ||
      meshNameLow.includes('monstera') ||
      meshNameLow.includes('palm') ||
      meshNameLow.includes('canopy');
    const isTrainAsset = normalizeName(url).includes('vintage-train') || isUnderAncestorNamed(mesh, 'train');

    if (isDrinkGlassShell) {
      mesh.renderOrder = 6;
    } else if (isInnerDrink) {
      mesh.renderOrder = 1;
    }

    const updatedMats = rawMats.map((srcMat) => {
      if (!srcMat) return srcMat;
      let mat = srcMat;
      const matNameLow = normalizeName(mat.name);

      // Ultra-clean crystal glass shell contract for Mango & Strawberry signature drinks
      if (isDrinkGlassShell || matNameLow.includes('mangoglassshell') || matNameLow.includes('strawberryglassshell')) {
        mat.transparent = true;
        mat.depthWrite = false;
        if ('transmission' in mat) mat.transmission = 0;
        if ('clearcoat' in mat) mat.clearcoat = 1.0;
        if ('clearcoatRoughness' in mat) mat.clearcoatRoughness = 0.02;
        if ('ior' in mat) mat.ior = 1.52;
        mat.roughness = 0.02;
        mat.opacity = 0.09;
        mat.envMapIntensity = Math.max(mat.envMapIntensity ?? 2.0, 2.0);
        mesh.renderOrder = 6;
        mesh.castShadow = false;
        mesh.receiveShadow = false;
      }

      // Foliage alphaTest + DoubleSide + shadow casting contract
      if (
        isFoliage ||
        matNameLow.includes('foliage') ||
        matNameLow.includes('leaf') ||
        matNameLow.includes('fern') ||
        matNameLow.includes('monstera') ||
        matNameLow.includes('palm')
      ) {
        mat.alphaTest = 0.45;
        mat.side = THREE.DoubleSide;
        if (!mat.isMeshPhysicalMaterial || !mat.transmission) {
          mat.transparent = false;
        }
      }

      // EnvMap & mirror-chrome calibration
      if (envMap && 'envMap' in mat && !mat.envMap) {
        mat.envMap = envMap;
      }
      if ('envMapIntensity' in mat) {
        const isMirrorMetal =
          (mat.metalness ?? 0) >= 0.72 ||
          matNameLow.includes('chrome') ||
          matNameLow.includes('mirror') ||
          matNameLow.includes('stainless') ||
          (isTrainAsset && (mat.metalness ?? 0) >= 0.5);

        if (isMirrorMetal) {
          mat.envMapIntensity = Math.max(mat.envMapIntensity ?? 1.45, 1.35);
        } else if (typeof envMapIntensity === 'number') {
          mat.envMapIntensity = envMapIntensity;
        }
      }

      // Static baked lightmap binding vs Dynamic live lighting
      if (!isDynamic && !isDrinkGlassShell && (mat.isMeshStandardMaterial || mat.isMeshLambertMaterial)) {
        const lmEntry = resolveLightmapEntry(mesh, mat, manifest, modelKey);
        const hasUv1 = Boolean(mesh.geometry?.attributes?.uv1);

        if (lmEntry && hasUv1) {
          const lmUrl = typeof lmEntry === 'string' ? lmEntry : lmEntry.url;
          const lmIntensity = typeof lmEntry === 'object' ? (lmEntry.intensity ?? 1.0) : 1.0;

          if (lmUrl) {
            const cloneKey = `${mat.uuid}::${lmUrl}`;
            if (bakedMaterialClones.has(cloneKey)) {
              mat = bakedMaterialClones.get(cloneKey);
            } else if (mat.userData?.isLightmapBaked && mat.userData?.boundLightmapUrl === lmUrl) {
              bakedMaterialClones.set(cloneKey, mat);
            } else {
              mat = mat.clone();
              mat.userData = { ...(mat.userData || {}), boundLightmapUrl: lmUrl };
              bakedMaterialClones.set(cloneKey, mat);
            }

            mat.lightMapIntensity = lmIntensity;
            applyBakedLightmapShader(mat);

            lightmapPromises.push(
              loadLightmapTexture(lmUrl, renderer).then((lmTex) => {
                if (lmTex) {
                  mat.lightMap = lmTex;
                  mat.needsUpdate = true;
                }
              })
            );
          }
        }
      }

      return mat;
    });

    mesh.material = Array.isArray(mesh.material) ? updatedMats : updatedMats[0];

    // Shadow configuration: keep receiveShadow = true on architectural floor/mezzanine/escalator/counter surfaces!
    if (isDynamic) {
      mesh.castShadow = !isDrinkGlassShell && !(updatedMats[0]?.transparent && !isFoliage);
      mesh.receiveShadow = !isDrinkGlassShell;
    } else {
      mesh.receiveShadow = shouldStaticMeshReceiveShadow(mesh);
      mesh.castShadow = shouldStaticMeshCastShadow(mesh, url);
    }
  }

  async function loadSceneAsset(rawUrl, options = {}) {
    const url = resolvePublicUrl(rawUrl);
    const {
      renderer = null,
      manifest: passedManifest = null,
      envMap = null,
      envMapIntensity = undefined,
      onLoad = null,
      modelKey = null,
      cloneScene = false,
    } = options;

    const { gltfLoader: loader } = ensureLoaders(renderer);
    const derivedKey =
      modelKey ||
      url
        .split('/')
        .pop()
        .replace(/\.(glb|gltf)$/i, '');

    if (!statusMap.has(url)) {
      recordStatus(url, 'glb', 'pending');
    }

    try {
      let baseGltfPromise = glbCache.get(url);
      if (!baseGltfPromise) {
        baseGltfPromise = loader.loadAsync(url);
        glbCache.set(url, baseGltfPromise);
      }

      const [rawGltf, resolvedManifest] = await Promise.all([
        baseGltfPromise,
        passedManifest ? Promise.resolve(passedManifest) : loadManifest(),
      ]);

      if (!cloneScene && rawGltf.__configuredPromise) {
        await rawGltf.__configuredPromise;
        recordStatus(url, 'glb', 'loaded');
        if (typeof onLoad === 'function') {
          onLoad(rawGltf);
        }
        return rawGltf;
      }

      const sceneRoot = cloneScene ? rawGltf.scene.clone(true) : rawGltf.scene;
      const gltf = cloneScene ? { ...rawGltf, scene: sceneRoot } : rawGltf;

      const configTask = (async () => {
        const dynamicNodes = resolvedManifest?.dynamicNodes || [];
        const lightmapPromises = [];
        const bakedMaterialClones = new Map();

        sceneRoot.traverse((obj) => {
          if (!obj.isMesh) return;
          const dynamic = isNodeDynamic(obj, dynamicNodes);
          configureMaterialAndMesh({
            renderer,
            mesh: obj,
            url,
            modelKey: derivedKey,
            manifest: resolvedManifest,
            envMap,
            envMapIntensity,
            isDynamic: dynamic,
            lightmapPromises,
            bakedMaterialClones,
          });
        });

        if (lightmapPromises.length > 0) {
          await Promise.all(lightmapPromises);
        }
      })();

      if (!cloneScene) {
        rawGltf.__configuredPromise = configTask;
      }

      await configTask;
      recordStatus(url, 'glb', 'loaded');

      if (typeof onLoad === 'function') {
        onLoad(gltf);
      }

      return gltf;
    } catch (err) {
      recordStatus(url, 'glb', 'failed', err);
      console.error(`[AssetLoader] Failed to load scene asset ${url}:`, err);
      throw err;
    }
  }

  function getAssetLoadStatus() {
    const assets = Array.from(statusMap.values());
    let loaded = 0;
    let pending = 0;
    const failed = [];

    for (let i = 0; i < assets.length; i++) {
      const a = assets[i];
      if (a.status === 'loaded') loaded++;
      else if (a.status === 'pending') pending++;
      else if (a.status === 'failed') failed.push({ url: a.url, type: a.type, error: a.error || 'load failed' });
    }

    return {
      total: assets.length,
      loaded,
      failed,
      pending,
      assets,
    };
  }

  function dispose() {
    for (const p of textureCache.values()) {
      Promise.resolve(p).then((tex) => tex?.dispose?.()).catch(() => {});
    }
    textureCache.clear();
    glbCache.clear();
    statusMap.clear();
    manifestPromise = null;
    cachedManifest = null;
    if (dracoLoader) dracoLoader.dispose();
    if (ktx2Loader) ktx2Loader.dispose();
    gltfLoader = null;
    dracoLoader = null;
    ktx2Loader = null;
    supportDetected = false;
  }

  return {
    ensureLoaders,
    loadManifest,
    loadLightmapTexture,
    loadSceneAsset,
    applyBakedLightmapShader,
    getAssetLoadStatus,
    dispose,
  };
}

let singletonInstance = null;

export function getAssetLoader(renderer = null) {
  if (!singletonInstance) {
    singletonInstance = createSingletonManager();
  }
  if (renderer) {
    singletonInstance.ensureLoaders(renderer);
  }
  return singletonInstance;
}

export function createAssetLoader(renderer = null) {
  return getAssetLoader(renderer);
}

export function loadManifest(url = DEFAULT_MANIFEST_URL) {
  return getAssetLoader().loadManifest(url);
}

export function loadSceneAsset(url, options = {}) {
  return getAssetLoader(options.renderer || null).loadSceneAsset(url, options);
}

export function getAssetLoadStatus() {
  return getAssetLoader().getAssetLoadStatus();
}

export function disposeAssetLoader() {
  if (singletonInstance) {
    singletonInstance.dispose();
    singletonInstance = null;
  }
}

export default getAssetLoader;
