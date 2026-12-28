#!/usr/bin/env node
/**
 * Compresses raw Blender-exported GLBs and baked 16-bit lightmaps into
 * Draco + KTX2 (BasisU / UASTC) production deliverables under `public/models/`,
 * strictly preserving `TEXCOORD_1` (`uv1`) on all static lightmapped meshes.
 *
 * Usage:
 *   node scripts/assets/compress-models.mjs
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { NodeIO, PropertyType } from '@gltf-transform/core';
import { ALL_EXTENSIONS, KHRTextureBasisu } from '@gltf-transform/extensions';
import { dedup, draco, listTextureSlots } from '@gltf-transform/functions';
import draco3d from 'draco3dgltf';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

const RAW_EXPORT_DIR = 'D:\\AssetsCache\\silver-atrium\\raw_export';
const RAW_MANIFEST_PATH = path.join(RAW_EXPORT_DIR, 'raw_manifest.json');
const TMP_TEX_DIR = 'D:\\AssetsCache\\silver-atrium\\raw_export\\_tmp_tex';
const OUT_MODELS_DIR = path.join(ROOT, 'public', 'models');
const OUT_LIGHTMAPS_DIR = path.join(OUT_MODELS_DIR, 'lightmaps');
const TOKTX_EXE = 'D:\\Tools\\ktx\\toktx.exe';

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function runToktx(args) {
  const res = spawnSync(TOKTX_EXE, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  if (res.status !== 0) {
    throw new Error(`toktx failed (${res.status}): toktx ${args.join(' ')}\n${res.stdout}\n${res.stderr}`);
  }
}

function getImageDimensions(buf, mimeType) {
  if (!buf || buf.length < 24) return null;
  // PNG
  if (mimeType === 'image/png' || (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47)) {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20), ext: 'png' };
  }
  // JPEG SOF0/SOF2
  if (mimeType === 'image/jpeg' || (buf[0] === 0xff && buf[1] === 0xd8)) {
    let i = 2;
    while (i + 9 < buf.length) {
      if (buf[i] !== 0xff) {
        i++;
        continue;
      }
      const marker = buf[i + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        return { width: buf.readUInt16BE(i + 7), height: buf.readUInt16BE(i + 5), ext: 'jpg' };
      }
      const segLen = buf.readUInt16BE(i + 2);
      if (segLen < 2) break;
      i += 2 + segLen;
    }
    return { width: 0, height: 0, ext: 'jpg' };
  }
  return null;
}

function roundTo4(n) {
  return Math.max(4, Math.round(n / 4) * 4);
}

function classifyTexture(tex, doc) {
  const name = (tex.getName() || '').toLowerCase();
  const slots = listTextureSlots(tex).map((s) => s.toLowerCase());
  const isLinearData = slots.some(
    (s) => s.includes('normal') || s.includes('metallicroughness') || s.includes('occlusion')
  );
  const isCrispDecal =
    /roster|plaque|menu|mango|strawberry|coconut|tread|rivet/.test(name) ||
    doc
      .getRoot()
      .listMaterials()
      .some((m) => {
        const mn = (m.getName() || '').toLowerCase();
        if (!/roster|plaque|menu|mango|strawberry|coconut|tread|rivet/.test(mn)) return false;
        return [
          m.getBaseColorTexture(),
          m.getNormalTexture(),
          m.getMetallicRoughnessTexture(),
          m.getEmissiveTexture(),
        ].includes(tex);
      });

  return { isLinearData, isCrispDecal, slots };
}

function encodeTextureToKtx2(tex, doc, tmpPrefix, modKey = '') {
  const rawImg = tex.getImage();
  if (!rawImg || rawImg.byteLength === 0) return false;
  const mime = tex.getMimeType();
  if (mime === 'image/ktx2') return false;

  const buf = Buffer.from(rawImg.buffer, rawImg.byteOffset, rawImg.byteLength);
  const info = getImageDimensions(buf, mime) || { width: 0, height: 0, ext: mime.includes('png') ? 'png' : 'jpg' };
  const inPath = `${tmpPrefix}.${info.ext}`;
  const outPath = `${tmpPrefix}.ktx2`;
  fs.writeFileSync(inPath, buf);

  const { isLinearData, isCrispDecal } = classifyTexture(tex, doc);
  const isGardenLinear = modKey === 'central-garden' && isLinearData && !isCrispDecal;

  const args = ['--t2', '--genmipmap'];
  if (isLinearData) {
    args.push(
      '--assign_oetf',
      'linear',
      '--encode',
      'uastc',
      '--uastc_quality',
      '2',
      '--uastc_rdo_l',
      isGardenLinear ? '2.4' : '1.5',
      '--zcmp',
      '18'
    );
  } else if (isCrispDecal) {
    args.push('--assign_oetf', 'srgb', '--encode', 'uastc', '--uastc_quality', '2', '--uastc_rdo_l', '1.0', '--zcmp', '18');
  } else {
    args.push('--assign_oetf', 'srgb', '--encode', 'etc1s', '--qlevel', '224', '--clevel', '2');
  }

  const maxDim = isCrispDecal ? 2048 : isGardenLinear ? 384 : modKey === 'central-garden' ? 768 : 1024;
  if (info.width > 0 && info.height > 0) {
    const largest = Math.max(info.width, info.height);
    if (largest > maxDim) {
      const scale = maxDim / largest;
      const rw = roundTo4(info.width * scale);
      const rh = roundTo4(info.height * scale);
      args.push('--resize', `${rw}x${rh}`);
    } else if (info.width % 4 !== 0 || info.height % 4 !== 0) {
      args.push('--resize', `${roundTo4(info.width)}x${roundTo4(info.height)}`);
    }
  }

  args.push(outPath, inPath);
  runToktx(args);

  const ktxBuf = fs.readFileSync(outPath);
  tex.setImage(new Uint8Array(ktxBuf));
  tex.setMimeType('image/ktx2');
  return true;
}

function assertUv1Preserved(glbPath, dynamicNodes) {
  const buf = fs.readFileSync(glbPath);
  const chunkLen = buf.readUInt32LE(12);
  const gltf = JSON.parse(buf.toString('utf8', 20, 20 + chunkLen));
  const baseName = path.basename(glbPath, '.glb').toLowerCase();
  const isStaticModel = ['atrium-shell', 'vintage-train', 'central-garden', 'folded-cafe'].some((h) => baseName.includes(h));
  if (!isStaticModel) return;

  const dynSet = new Set((dynamicNodes || []).map((n) => n.toLowerCase()));
  const meshNodes = new Map();
  for (const node of gltf.nodes || []) {
    if (typeof node.mesh === 'number') {
      if (!meshNodes.has(node.mesh)) meshNodes.set(node.mesh, []);
      meshNodes.get(node.mesh).push((node.name || '').toLowerCase());
    }
  }

  for (let i = 0; i < (gltf.meshes || []).length; i++) {
    const names = meshNodes.get(i) || [(gltf.meshes[i].name || '').toLowerCase()];
    const isDyn = names.some((n) => dynSet.has(n) || /^(elevatorcab|elevatorcounterweight|escalatorstep|foliage_sway_|anchor_)/.test(n));
    if (isDyn) continue;
    for (const prim of gltf.meshes[i].primitives || []) {
      if (!('TEXCOORD_1' in (prim.attributes || {}))) {
        throw new Error(`TEXCOORD_1 lost during compression in ${glbPath} on mesh "${gltf.meshes[i].name}"`);
      }
    }
  }
}

async function main() {
  if (!fs.existsSync(RAW_MANIFEST_PATH)) {
    throw new Error(`Missing raw_manifest.json at ${RAW_MANIFEST_PATH}. Run bake_and_export.py first.`);
  }
  if (!fs.existsSync(TOKTX_EXE)) {
    throw new Error(`Missing toktx.exe at ${TOKTX_EXE}. Run setup-toolchain.mjs first.`);
  }

  const rawManifest = JSON.parse(fs.readFileSync(RAW_MANIFEST_PATH, 'utf8'));
  ensureDir(OUT_MODELS_DIR);
  ensureDir(OUT_LIGHTMAPS_DIR);
  ensureDir(TMP_TEX_DIR);

  // 1. Compress all baked lightmap PNGs -> public/models/lightmaps/*.ktx2
  console.log('[compress] Encoding baked Cycles OptiX lightmaps to KTX2 (UASTC linear)...');
  const atlasUrls = {};
  for (const [atlasName, info] of Object.entries(rawManifest.atlases || {})) {
    const outKtx = path.join(OUT_LIGHTMAPS_DIR, `${atlasName}.ktx2`);
    runToktx([
      '--t2',
      '--assign_oetf',
      'linear',
      '--encode',
      'uastc',
      '--uastc_quality',
      '2',
      '--uastc_rdo_l',
      '1.5',
      '--zcmp',
      '18',
      '--genmipmap',
      outKtx,
      info.png,
    ]);
    const kb = (fs.statSync(outKtx).size / 1024).toFixed(1);
    atlasUrls[atlasName] = `/models/lightmaps/${atlasName}.ktx2`;
    console.log(`[compress]   lightmap ${atlasName}.ktx2 (${kb} KB, intensity=${info.intensity})`);
  }

  // 2. Initialize glTF-Transform NodeIO with ALL_EXTENSIONS (Draco, BasisU, KHR_texture_transform, etc.)
  const io = new NodeIO()
    .registerExtensions(ALL_EXTENSIONS)
    .registerDependencies({
      'draco3d.decoder': await draco3d.createDecoderModule(),
      'draco3d.encoder': await draco3d.createEncoderModule(),
    });

  const manifestModels = [];
  for (const [modKey, modInfo] of Object.entries(rawManifest.models || {})) {
    const rawPath = modInfo.rawGlb;
    const outPath = path.join(OUT_MODELS_DIR, `${modKey}.glb`);
    console.log(`[compress] Processing ${modKey}.raw.glb -> ${modKey}.glb...`);

    const doc = await io.read(rawPath);

    // Deduplicate redundant accessors/meshes/textures/skins WITHOUT merging distinct named Materials or stripping TEXCOORD_1
    await doc.transform(
      dedup({
        propertyTypes: [
          PropertyType.ACCESSOR,
          PropertyType.MESH,
          PropertyType.TEXTURE,
          PropertyType.SKIN,
        ],
      })
    );

    // Convert embedded textures to KTX2 via toktx.exe
    const textures = doc.getRoot().listTextures();
    let convertedCount = 0;
    for (let ti = 0; ti < textures.length; ti++) {
      const tex = textures[ti];
      const ok = encodeTextureToKtx2(tex, doc, path.join(TMP_TEX_DIR, `${modKey}_tex_${ti}`), modKey);
      if (ok) convertedCount++;
    }
    if (convertedCount > 0) {
      doc.createExtension(KHRTextureBasisu).setRequired(true);
    }

    // Apply Draco mesh compression (preserves all vertex attributes including TEXCOORD_1)
    await doc.transform(
      draco({
        method: 'edgebreaker',
        encodeSpeed: 5,
        decodeSpeed: 5,
        quantizePosition: 14,
        quantizeNormal: 14,
        quantizeTexcoord: 14,
      })
    );

    await io.write(outPath, doc);
    assertUv1Preserved(outPath, rawManifest.dynamicNodes);

    if (modKey === 'characters') {
      const matNames = new Set(doc.getRoot().listMaterials().map((m) => m.getName()));
      const requiredMats = [
        'Barista_Top',
        'Barista_Bottom',
        'Barista_Apron',
        'Barista_Hair',
        'Patron_Top',
        'Patron_Bottom',
        'Patron_Hair',
        'Commuter_Top',
        'Commuter_Bottom',
        'Commuter_Hair',
        'ElevatorRider_Top',
        'ElevatorRider_Bottom',
        'ElevatorRider_Hair',
      ];
      const missing = requiredMats.filter((name) => !matNames.has(name));
      if (missing.length > 0) {
        throw new Error(`characters.glb missing distinct character materials after dedup: ${missing.join(', ')}`);
      }
      console.log(`[compress]   verified distinct character materials (${requiredMats.length}/${requiredMats.length} present): ${[...matNames].filter((n) => /_(Top|Bottom|Apron|Hair)$/.test(n)).sort().join(', ')}`);
    }

    const sizeBytes = fs.statSync(outPath).size;
    console.log(
      `[compress]   wrote ${modKey}.glb (${(sizeBytes / (1024 * 1024)).toFixed(2)} MB, ${convertedCount} KTX2 textures)`
    );
    manifestModels.push({
      key: modKey,
      url: `/models/${modKey}.glb`,
      sizeBytes,
      dynamicNodes: modInfo.dynamicNodes || [],
    });
  }

  // 3. Build public/models/scene-manifest.json
  const lightmapsManifest = {};
  for (const [objName, binding] of Object.entries(rawManifest.lightmapBindings || {})) {
    const url = atlasUrls[binding.atlas];
    if (!url) continue;
    lightmapsManifest[objName] = {
      url,
      intensity: binding.intensity ?? 1.0,
    };
  }

  const sceneManifest = {
    version: 1,
    generatedAt: new Date().toISOString(),
    models: manifestModels,
    lightmaps: lightmapsManifest,
    dynamicNodes: rawManifest.dynamicNodes || [],
  };

  const manifestOutPath = path.join(OUT_MODELS_DIR, 'scene-manifest.json');
  fs.writeFileSync(manifestOutPath, JSON.stringify(sceneManifest, null, 2));
  console.log(`[compress] Wrote ${manifestOutPath}`);
  console.log('[compress] COMPLETE.');
}

main().catch((err) => {
  console.error('[compress] FAILED:', err);
  process.exit(1);
});
