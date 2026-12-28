#!/usr/bin/env node
/**
 * Fetches real 4K CC0 PBR texture sets and high-detail CC0 3D (.gltf) models
 * from PolyHaven into D:\AssetsCache\silver-atrium\ and writes catalog.json.
 *
 * Usage:
 *   node scripts/assets/fetch-cc0-assets.mjs
 */

import fs from 'node:fs';
import path from 'node:path';

const CACHE_ROOT = 'D:\\AssetsCache\\silver-atrium';
const TEXTURES_DIR = path.join(CACHE_ROOT, 'textures');
const MODELS_DIR = path.join(CACHE_ROOT, 'models');
const CATALOG_PATH = path.join(CACHE_ROOT, 'catalog.json');

const TEXTURE_SPECS = [
  { id: 'terrazzo_tiles', role: 'terrazzo', res: '4k' },
  { id: 'marble_01', role: 'marble', res: '4k' },
  { id: 'metal_plate', role: 'brushed_silver', res: '4k' },
  { id: 'metal_plate_02', role: 'anodized_steel', res: '4k' },
  { id: 'brushed_concrete', role: 'architectural_concrete', res: '4k' },
  { id: 'curly_teddy_natural', role: 'ivory_boucle', res: '4k' },
  { id: 'rough_linen', role: 'linen_fabric', res: '4k' },
  { id: 'bark_willow', role: 'tree_bark', res: '4k' },
  { id: 'brown_mud_leaves_01', role: 'garden_soil', res: '4k' },
  { id: 'moss_01', role: 'garden_moss', res: '4k' },
  { id: 'american_walnut_veneer', role: 'walnut_wood', res: '4k' },
];

const MODEL_SPECS = [
  { id: 'fern_02', role: 'plant_fern', res: '2k' },
  { id: 'calathea_orbifolia_01', role: 'plant_calathea', res: '2k' },
  { id: 'anthurium_botany_01', role: 'plant_anthurium', res: '2k' },
  { id: 'potted_plant_01', role: 'plant_potted_1', res: '2k' },
  { id: 'potted_plant_02', role: 'plant_potted_2', res: '2k' },
  { id: 'potted_plant_04', role: 'plant_monstera', res: '2k' },
  { id: 'pachira_aquatica_01', role: 'tree_pachira', res: '2k' },
  { id: 'tree_small_02', role: 'tree_small', res: '2k' },
  { id: 'ArmChair_01', role: 'lounge_chair', res: '2k' },
  { id: 'CoffeeTable_01', role: 'lounge_table', res: '2k' },
];

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

async function fetchJson(url) {
  const res = await fetch(url, {
    headers: { 'User-Agent': 'silver-atrium-dream-fetcher/1.0' },
  });
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} for ${url}`);
  }
  return res.json();
}

async function downloadFile(url, destPath, expectedSize = 0) {
  ensureDir(path.dirname(destPath));
  if (fs.existsSync(destPath)) {
    const sz = fs.statSync(destPath).size;
    if (sz > 512 && (!expectedSize || sz === expectedSize)) {
      return { path: destPath, size: sz, cached: true };
    }
  }
  const res = await fetch(url, {
    headers: { 'User-Agent': 'silver-atrium-dream-fetcher/1.0' },
  });
  if (!res.ok) {
    throw new Error(`Failed downloading ${url}: HTTP ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  fs.writeFileSync(destPath, buf);
  return { path: destPath, size: buf.length, cached: false };
}

function pickTexFile(mapObj, preferredRes = '4k') {
  if (!mapObj || typeof mapObj !== 'object') return null;
  const resOrder = [preferredRes, '4k', '2k', '1k'];
  for (const r of resOrder) {
    const entry = mapObj[r];
    if (!entry) continue;
    // Prefer jpg or png (fast, universally readable in Blender/Pillow without EXR tone issues)
    for (const ext of ['jpg', 'png']) {
      if (entry[ext]?.url) {
        return { url: entry[ext].url, size: entry[ext].size || 0, ext, res: r };
      }
    }
  }
  return null;
}

async function downloadTextureSet(spec) {
  const filesMeta = await fetchJson(`https://api.polyhaven.com/files/${spec.id}`);
  const destDir = path.join(TEXTURES_DIR, spec.id);
  ensureDir(destDir);

  const channels = {
    diffuse: ['Diffuse', 'diff', 'col'],
    normal: ['nor_gl', 'Normal'],
    roughness: ['Rough', 'roughness'],
    metalness: ['Metal', 'metalness'],
    ao: ['AO', 'ao'],
  };

  const result = { id: spec.id, role: spec.role, dir: destDir, maps: {} };
  for (const [mapKey, candidates] of Object.entries(channels)) {
    let picked = null;
    for (const cand of candidates) {
      if (filesMeta[cand]) {
        picked = pickTexFile(filesMeta[cand], spec.res);
        if (picked) break;
      }
    }
    if (!picked) continue;
    const fileName = `${spec.id}_${mapKey}_${picked.res}.${picked.ext}`;
    const outPath = path.join(destDir, fileName);
    const dl = await downloadFile(picked.url, outPath, picked.size);
    result.maps[mapKey] = outPath;
    console.log(
      `[fetch-cc0] [tex:${spec.id}] ${mapKey} (${picked.res}) -> ${fileName} (${(dl.size / 1024 / 1024).toFixed(2)} MB${dl.cached ? ', cached' : ''})`
    );
  }
  return result;
}

async function downloadModelAsset(spec) {
  const filesMeta = await fetchJson(`https://api.polyhaven.com/files/${spec.id}`);
  const gltfGroup = filesMeta.gltf;
  if (!gltfGroup) {
    throw new Error(`No gltf format available for PolyHaven model ${spec.id}`);
  }
  const resChoice = [spec.res, '2k', '1k', '4k'].find((r) => gltfGroup[r]?.gltf?.url);
  if (!resChoice) {
    throw new Error(`No suitable resolution gltf found for ${spec.id}`);
  }

  const gltfEntry = gltfGroup[resChoice].gltf;
  const destDir = path.join(MODELS_DIR, spec.id);
  ensureDir(destDir);

  const gltfFilename = path.basename(new URL(gltfEntry.url).pathname);
  const gltfLocalPath = path.join(destDir, gltfFilename);
  const dlMain = await downloadFile(gltfEntry.url, gltfLocalPath, gltfEntry.size || 0);

  let totalBytes = dlMain.size;
  let allCached = dlMain.cached;
  const includeMap = gltfEntry.include || {};
  for (const [relPath, info] of Object.entries(includeMap)) {
    const cleanRel = relPath.replace(/\//g, path.sep);
    const depPath = path.join(destDir, cleanRel);
    const dlDep = await downloadFile(info.url, depPath, info.size || 0);
    totalBytes += dlDep.size;
    if (!dlDep.cached) allCached = false;
  }

  console.log(
    `[fetch-cc0] [mod:${spec.id}] ${gltfFilename} (${resChoice}, ${Object.keys(includeMap).length} deps, ${(totalBytes / 1024 / 1024).toFixed(2)} MB${allCached ? ', cached' : ''})`
  );

  return {
    id: spec.id,
    role: spec.role,
    res: resChoice,
    gltfPath: gltfLocalPath,
    dir: destDir,
  };
}

async function runPool(items, concurrency, worker) {
  const results = new Array(items.length);
  let nextIdx = 0;
  async function runner() {
    while (nextIdx < items.length) {
      const idx = nextIdx++;
      results[idx] = await worker(items[idx], idx);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => runner()));
  return results;
}

async function main() {
  ensureDir(TEXTURES_DIR);
  ensureDir(MODELS_DIR);

  console.log(`[fetch-cc0] Downloading ${TEXTURE_SPECS.length} 4K CC0 texture sets & ${MODEL_SPECS.length} CC0 .gltf models to ${CACHE_ROOT}...`);

  const textures = await runPool(TEXTURE_SPECS, 4, downloadTextureSet);
  const models = await runPool(MODEL_SPECS, 4, downloadModelAsset);

  const catalog = {
    generatedAt: new Date().toISOString(),
    source: 'PolyHaven CC0',
    textures: Object.fromEntries(textures.map((t) => [t.role, t])),
    models: Object.fromEntries(models.map((m) => [m.role, m])),
  };

  fs.writeFileSync(CATALOG_PATH, JSON.stringify(catalog, null, 2));
  console.log(`[fetch-cc0] Saved catalog -> ${CATALOG_PATH}`);
  console.log('[fetch-cc0] COMPLETE.');
}

main().catch((err) => {
  console.error('[fetch-cc0] FAILED:', err);
  process.exit(1);
});
