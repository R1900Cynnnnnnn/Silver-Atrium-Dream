#!/usr/bin/env node
/**
 * Black-box verification for M1 Blender 4.4 / Cycles OptiX Bake & Asset Pipeline.
 *
 * Checks:
 *  1. Portable Blender 4.4 on D:\Tools\blender-4.4\blender.exe & Khronos toktx.exe on D:\Tools\ktx\
 *  2. `node scripts/blender/run-blender.mjs --verify-optix` (RTX 5060 Cycles OptiX probe)
 *  3. Local Draco & BasisU/KTX2 transcoders in public/draco/ and public/basis/
 *  4. public/models/scene-manifest.json validity
 *  5. Every .glb in public/models/ (valid glTF v2 header, Draco/KTX2 presence, TEXCOORD_1 preserved on static lightmapped meshes)
 *  6. Baked .ktx2 lightmaps in public/models/ (valid KTX2 magic bytes, non-empty)
 *  7. Reasonable total asset bundle size
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

const BLENDER_44_EXE = 'D:\\Tools\\blender-4.4\\blender.exe';
const TOKTX_CANDIDATES = [
  'D:\\Tools\\ktx\\toktx.exe',
  'D:\\Tools\\ktx\\bin\\toktx.exe'
];

const GLTF_MAGIC = 0x46546c67; // 'glTF'
const GLTF_JSON_CHUNK = 0x4e4f534a; // 'JSON'
const KTX2_MAGIC = Buffer.from([0xab, 0x4b, 0x54, 0x58, 0x20, 0x32, 0x30, 0xbb, 0x0d, 0x0a, 0x1a, 0x0a]);

function walkFiles(dir, extFilter = null) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, extFilter));
    } else if (!extFilter || entry.name.toLowerCase().endsWith(extFilter)) {
      out.push(full);
    }
  }
  return out;
}

function parseGlb(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 20) {
    throw new Error(`GLB too small (${buf.length} bytes): ${filePath}`);
  }
  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  const totalLen = buf.readUInt32LE(8);
  if (magic !== GLTF_MAGIC) {
    throw new Error(`Invalid GLB magic 0x${magic.toString(16)} in ${filePath}`);
  }
  if (version !== 2) {
    throw new Error(`Unexpected GLB version ${version} in ${filePath}`);
  }
  if (totalLen !== buf.length) {
    throw new Error(`GLB header length (${totalLen}) != actual size (${buf.length}) in ${filePath}`);
  }

  const chunkLen = buf.readUInt32LE(12);
  const chunkType = buf.readUInt32LE(16);
  if (chunkType !== GLTF_JSON_CHUNK) {
    throw new Error(`First GLB chunk is not JSON (0x${chunkType.toString(16)}) in ${filePath}`);
  }
  const jsonText = buf.toString('utf8', 20, 20 + chunkLen);
  const gltf = JSON.parse(jsonText);
  return { size: buf.length, gltf };
}

function verifyKtx2(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 64) {
    throw new Error(`KTX2 file too small (${buf.length} bytes): ${filePath}`);
  }
  if (!buf.subarray(0, 12).equals(KTX2_MAGIC)) {
    throw new Error(`Invalid KTX2 magic bytes in ${filePath}`);
  }
  return buf.length;
}

function main() {
  const failures = [];
  const notes = [];

  console.log('[verify-blender-bake] 1. Checking D:\\ toolchain binaries...');
  if (!fs.existsSync(BLENDER_44_EXE)) {
    failures.push(`Portable Blender 4.4 missing at ${BLENDER_44_EXE}`);
  } else {
    notes.push(`Found Blender 4.4: ${BLENDER_44_EXE}`);
  }

  const toktxExe = TOKTX_CANDIDATES.find((p) => fs.existsSync(p));
  if (!toktxExe) {
    failures.push(`Khronos toktx.exe missing (checked: ${TOKTX_CANDIDATES.join(', ')})`);
  } else {
    notes.push(`Found toktx.exe: ${toktxExe}`);
  }

  console.log('[verify-blender-bake] 2. Running Cycles OptiX verification via run-blender.mjs...');
  const runnerPath = path.join(PROJECT_ROOT, 'scripts', 'blender', 'run-blender.mjs');
  if (!fs.existsSync(runnerPath)) {
    failures.push(`Missing Blender wrapper: ${runnerPath}`);
  } else {
    const probe = spawnSync(process.execPath, [runnerPath, '--verify-optix'], {
      cwd: PROJECT_ROOT,
      encoding: 'utf8',
      timeout: 180_000
    });
    const combinedOutput = `${probe.stdout || ''}\n${probe.stderr || ''}`.trim();
    if (probe.status !== 0) {
      failures.push(
        `run-blender.mjs --verify-optix exited with code ${probe.status}:\n${combinedOutput.slice(-1200)}`
      );
    } else if (!/RTX\s*5060|OPTIX/i.test(combinedOutput)) {
      failures.push(
        `run-blender.mjs --verify-optix exited 0 but did not report RTX 5060 / OPTIX:\n${combinedOutput.slice(-800)}`
      );
    } else {
      notes.push(`Cycles OptiX probe passed (${combinedOutput.split('\n').slice(-3).join(' | ').trim()})`);
    }
  }

  console.log('[verify-blender-bake] 3. Checking local Draco & BasisU/KTX2 decoders...');
  const requiredDecoders = [
    'public/draco/draco_decoder.js',
    'public/draco/draco_decoder.wasm',
    'public/draco/draco_wasm_wrapper.js',
    'public/basis/basis_transcoder.js',
    'public/basis/basis_transcoder.wasm'
  ];
  let decoderBytes = 0;
  for (const rel of requiredDecoders) {
    const full = path.join(PROJECT_ROOT, rel);
    if (!fs.existsSync(full)) {
      failures.push(`Missing local transcoder file: ${rel}`);
    } else {
      const sz = fs.statSync(full).size;
      if (sz === 0) failures.push(`Empty local transcoder file: ${rel}`);
      decoderBytes += sz;
    }
  }

  console.log('[verify-blender-bake] 4. Checking public/models/scene-manifest.json...');
  const modelsDir = path.join(PROJECT_ROOT, 'public', 'models');
  const manifestPath = path.join(modelsDir, 'scene-manifest.json');
  let manifest = null;
  if (!fs.existsSync(manifestPath)) {
    failures.push('Missing public/models/scene-manifest.json');
  } else {
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
      if (!manifest || typeof manifest !== 'object') {
        failures.push('scene-manifest.json is not a valid JSON object');
      } else {
        const hasModels = Array.isArray(manifest.models)
          ? manifest.models.length > 0
          : Boolean(manifest.models && Object.keys(manifest.models).length > 0);
        if (!hasModels) {
          failures.push('scene-manifest.json has empty or missing "models"');
        }
        const lmCount = manifest.lightmaps ? Object.keys(manifest.lightmaps).length : 0;
        if (lmCount === 0) {
          failures.push('scene-manifest.json has empty or missing "lightmaps"');
        }
        notes.push(`scene-manifest.json loaded (${lmCount} lightmap entries)`);
      }
    } catch (err) {
      failures.push(`Failed to parse scene-manifest.json: ${err.message}`);
    }
  }

  console.log('[verify-blender-bake] 5. Inspecting .glb files and baked .ktx2 lightmaps...');
  const glbFiles = walkFiles(modelsDir, '.glb');
  const ktx2Files = walkFiles(modelsDir, '.ktx2');

  if (glbFiles.length === 0) {
    failures.push('No .glb files found under public/models/');
  }
  if (ktx2Files.length === 0) {
    failures.push('No baked .ktx2 files found under public/models/');
  }

  const dynamicNodePatterns = [
    /^ElevatorCab/i,
    /^ElevatorCounterweight/i,
    /^EscalatorStep/i,
    /^Foliage_Sway/i,
    /^Anchor_/i,
    /^Barista/i,
    /^Patron/i,
    /^Commuter/i,
    /^Rider/i,
    /^Dreamer/i,
    /^Boyfriend/i,
    /^Mango/i,
    /^Strawberry/i
  ];
  const manifestDynamic = new Set(
    Array.isArray(manifest?.dynamicNodes) ? manifest.dynamicNodes.map((n) => String(n)) : []
  );

  // GLB modules expected to carry static lightmapped geometry with TEXCOORD_1 (uv1)
  const staticLightmappedFileHints = ['atrium-shell', 'vintage-train', 'central-garden', 'folded-cafe'];

  let totalModelsBytes = 0;
  let dracoCount = 0;
  let basisuCount = 0;
  let totalStaticUv1Primitives = 0;

  for (const glbPath of glbFiles) {
    const rel = path.relative(PROJECT_ROOT, glbPath);
    try {
      const { size, gltf } = parseGlb(glbPath);
      totalModelsBytes += size;

      const meshes = gltf.meshes || [];
      if (meshes.length === 0) {
        failures.push(`${rel}: GLB contains 0 meshes`);
        continue;
      }

      const exts = new Set([...(gltf.extensionsUsed || []), ...(gltf.extensionsRequired || [])]);
      const hasDraco = exts.has('KHR_draco_mesh_compression');
      const hasBasisu =
        exts.has('KHR_texture_basisu') ||
        (gltf.images || []).some(
          (img) => img.mimeType === 'image/ktx2' || (typeof img.uri === 'string' && img.uri.endsWith('.ktx2'))
        );

      if (hasDraco) dracoCount++;
      if (hasBasisu) basisuCount++;

      // Map mesh index -> node names referencing it
      const meshToNodeNames = new Map();
      for (const node of gltf.nodes || []) {
        if (typeof node.mesh === 'number') {
          if (!meshToNodeNames.has(node.mesh)) meshToNodeNames.set(node.mesh, []);
          meshToNodeNames.get(node.mesh).push(node.name || '');
        }
      }

      const baseName = path.basename(glbPath, '.glb').toLowerCase();
      const isStaticModel = staticLightmappedFileHints.some((hint) => baseName.includes(hint));

      let fileStaticPrims = 0;
      let fileUv1Prims = 0;

      meshes.forEach((mesh, meshIdx) => {
        const nodeNames = meshToNodeNames.get(meshIdx) || [mesh.name || ''];
        const isDynamicMesh = nodeNames.some(
          (n) => manifestDynamic.has(n) || dynamicNodePatterns.some((re) => re.test(n))
        );

        for (const prim of mesh.primitives || []) {
          const attrs = prim.attributes || {};
          if (!('POSITION' in attrs)) {
            failures.push(`${rel}: mesh "${mesh.name || meshIdx}" missing POSITION attribute`);
          }
          const hasUv1 = 'TEXCOORD_1' in attrs;
          if (hasUv1) {
            fileUv1Prims++;
          }
          if (isStaticModel && !isDynamicMesh) {
            fileStaticPrims++;
            if (!hasUv1) {
              failures.push(
                `${rel}: static lightmapped mesh "${mesh.name || nodeNames.join(',') || meshIdx}" missing TEXCOORD_1 (uv1)`
              );
            }
          }
        }
      });

      totalStaticUv1Primitives += fileUv1Prims;
      notes.push(
        `GLB ${rel}: ${(size / 1024).toFixed(1)} KB, ${meshes.length} meshes, draco=${hasDraco}, ktx2=${hasBasisu}, uv1Prims=${fileUv1Prims}/${fileStaticPrims || 'dyn'}`
      );
    } catch (err) {
      failures.push(`Invalid GLB ${rel}: ${err.message}`);
    }
  }

  if (glbFiles.length > 0 && dracoCount === 0) {
    failures.push('No .glb files use KHR_draco_mesh_compression');
  }
  if (totalStaticUv1Primitives === 0) {
    failures.push('No static meshes preserved TEXCOORD_1 (uv1) lightmap coordinates');
  }

  for (const ktxPath of ktx2Files) {
    const rel = path.relative(PROJECT_ROOT, ktxPath);
    try {
      const sz = verifyKtx2(ktxPath);
      totalModelsBytes += sz;
      notes.push(`KTX2 ${rel}: ${(sz / 1024).toFixed(1)} KB (valid magic)`);
    } catch (err) {
      failures.push(`Invalid KTX2 ${rel}: ${err.message}`);
    }
  }

  // Also count manifest & any other assets under public/models/
  const totalModelsMB = totalModelsBytes / (1024 * 1024);
  const decoderKB = decoderBytes / 1024;
  if (totalModelsBytes < 50 * 1024) {
    failures.push(`Total public/models/ asset size suspiciously small (${totalModelsBytes} bytes)`);
  }
  if (totalModelsMB > 220) {
    failures.push(`Total public/models/ bundle too large (${totalModelsMB.toFixed(2)} MB > 220 MB budget)`);
  }
  if (basisuCount === 0 && ktx2Files.length === 0) {
    failures.push('Neither KHR_texture_basisu nor external .ktx2 lightmaps detected');
  }

  console.log('\n--- Verification Summary ---');
  for (const n of notes) console.log(`  [OK] ${n}`);
  console.log(
    `  [INFO] Total models+lightmaps: ${totalModelsMB.toFixed(2)} MB | Decoders: ${decoderKB.toFixed(1)} KB`
  );

  if (failures.length > 0) {
    console.error('\n[verify-blender-bake] FAILED:');
    for (const f of failures) console.error(`  [FAIL] ${f}`);
    process.exit(1);
  }

  console.log('\n[verify-blender-bake] PASS: All Blender 4.4 / OptiX / GLB / KTX2 / TEXCOORD_1 checks passed.');
}

main();
