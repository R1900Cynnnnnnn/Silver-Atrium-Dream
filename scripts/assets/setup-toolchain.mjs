#!/usr/bin/env node
/**
 * Installs & verifies the Plan B offline asset toolchain:
 *   1. Portable Blender 4.4.3 -> D:\Tools\blender-4.4\blender.exe
 *   2. Khronos KTX-Software (toktx.exe) -> D:\Tools\ktx\toktx.exe
 *   3. Local Three.js Draco & Basis decoders -> public/draco/ & public/basis/
 *   4. Verifies RTX 5060 (sm_120) Cycles OptiX support via run-blender.mjs --verify-optix
 */

import fs from 'node:fs';
import path from 'node:path';
import { execSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..', '..');

const BLENDER_URL = 'https://download.blender.org/release/Blender4.4/blender-4.4.3-windows-x64.zip';
const BLENDER_DIR = 'D:\\Tools\\blender-4.4';
const BLENDER_EXE = path.join(BLENDER_DIR, 'blender.exe');

const KTX_DIR = 'D:\\Tools\\ktx';
const KTX_EXE = path.join(KTX_DIR, 'toktx.exe');
const DOWNLOAD_CACHE = 'D:\\AssetsCache\\silver-atrium\\downloads';

function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}

function downloadFile(url, destPath) {
  ensureDir(path.dirname(destPath));
  if (fs.existsSync(destPath) && fs.statSync(destPath).size > 1024 * 1024) {
    console.log(`[setup] Using cached download: ${destPath}`);
    return;
  }
  console.log(`[setup] Downloading ${url} -> ${destPath}`);
  const psCmd = `$ProgressPreference='SilentlyContinue'; Invoke-WebRequest -Uri '${url}' -OutFile '${destPath}' -Headers @{'User-Agent'='silver-atrium-setup'}`;
  execSync(`powershell -NoProfile -Command "${psCmd.replace(/"/g, '\\"')}"`, { stdio: 'inherit' });
  if (!fs.existsSync(destPath) || fs.statSync(destPath).size < 1024) {
    throw new Error(`Download failed or empty: ${destPath}`);
  }
}

function installBlender44() {
  if (fs.existsSync(BLENDER_EXE)) {
    console.log(`[setup] Blender 4.4 already installed at ${BLENDER_EXE}`);
    return;
  }
  const zipPath = path.join(DOWNLOAD_CACHE, 'blender-4.4.3-windows-x64.zip');
  downloadFile(BLENDER_URL, zipPath);

  const extractTmp = 'D:\\Tools\\_tmp_blender44';
  if (fs.existsSync(extractTmp)) {
    fs.rmSync(extractTmp, { recursive: true, force: true });
  }
  ensureDir(extractTmp);

  console.log(`[setup] Extracting ${zipPath} -> ${extractTmp} (this may take ~30s)...`);
  // Python zipfile is much faster than PowerShell Expand-Archive on large archives
  const pyExtract = spawnSync(
    'python',
    ['-c', `import zipfile; zipfile.ZipFile(r'${zipPath}').extractall(r'${extractTmp}')`],
    { stdio: 'inherit' }
  );
  if (pyExtract.status !== 0) {
    execSync(`powershell -NoProfile -Command "Expand-Archive -Path '${zipPath}' -DestinationPath '${extractTmp}' -Force"`, {
      stdio: 'inherit',
    });
  }

  // Locate extracted inner directory containing blender.exe
  const entries = fs.readdirSync(extractTmp, { withFileTypes: true });
  let sourceRoot = extractTmp;
  if (!fs.existsSync(path.join(extractTmp, 'blender.exe'))) {
    for (const ent of entries) {
      if (ent.isDirectory()) {
        const candidate = path.join(extractTmp, ent.name);
        if (fs.existsSync(path.join(candidate, 'blender.exe'))) {
          sourceRoot = candidate;
          break;
        }
      }
    }
  }
  if (!fs.existsSync(path.join(sourceRoot, 'blender.exe'))) {
    throw new Error(`blender.exe not found inside extracted archive at ${extractTmp}`);
  }

  if (fs.existsSync(BLENDER_DIR)) {
    fs.rmSync(BLENDER_DIR, { recursive: true, force: true });
  }
  ensureDir(path.dirname(BLENDER_DIR));
  fs.renameSync(sourceRoot, BLENDER_DIR);
  if (fs.existsSync(extractTmp)) {
    fs.rmSync(extractTmp, { recursive: true, force: true });
  }
  console.log(`[setup] Installed Blender 4.4 to ${BLENDER_EXE}`);
}

function find7ZipExe() {
  const candidates = [
    'C:\\Program Files\\7-Zip\\7z.exe',
    'C:\\Program Files (x86)\\7-Zip\\7z.exe',
    'C:\\Program Files\\NVIDIA Corporation\\NVIDIA app\\7z.exe',
    'D:\\appprograms\\vmware\\vmware workstation\\7za.exe',
  ];
  for (const p of candidates) {
    if (fs.existsSync(p)) return p;
  }
  return null;
}

async function installKtxSoftware() {
  if (fs.existsSync(KTX_EXE)) {
    const verCheck = spawnSync(KTX_EXE, ['--version'], { encoding: 'utf8' });
    if (verCheck.status === 0) {
      console.log(`[setup] KTX-Software already installed at ${KTX_EXE} (${(verCheck.stdout || verCheck.stderr).trim()})`);
      return;
    }
  }

  // Check if an installer or zip is already cached locally to avoid GitHub API rate limits
  ensureDir(DOWNLOAD_CACHE);
  let installerPath = null;
  if (fs.existsSync(DOWNLOAD_CACHE)) {
    const cached = fs.readdirSync(DOWNLOAD_CACHE).find((f) => /^KTX-Software-.*Windows-x64\.(exe|zip)$/i.test(f));
    if (cached) {
      const candidate = path.join(DOWNLOAD_CACHE, cached);
      if (fs.statSync(candidate).size > 1024 * 1024) {
        installerPath = candidate;
        console.log(`[setup] Using cached KTX installer: ${installerPath}`);
      }
    }
  }

  if (!installerPath) {
    console.log('[setup] Fetching latest KTX-Software Windows x64 release metadata...');
    const resp = await fetch('https://api.github.com/repos/KhronosGroup/KTX-Software/releases/latest', {
      headers: { 'User-Agent': 'silver-atrium-setup' },
    });
    if (!resp.ok) {
      throw new Error(`GitHub API error: ${resp.status} ${resp.statusText}`);
    }
    const release = await resp.json();
    const asset =
      release.assets.find((a) => /Windows-x64\.(zip|exe)$/i.test(a.name)) ||
      release.assets.find((a) => /win64/i.test(a.name));
    if (!asset) {
      throw new Error('Could not find KTX-Software Windows-x64 release asset');
    }

    installerPath = path.join(DOWNLOAD_CACHE, asset.name);
    downloadFile(asset.browser_download_url, installerPath);
  }

  ensureDir(KTX_DIR);
  if (installerPath.toLowerCase().endsWith('.zip')) {
    execSync(`powershell -NoProfile -Command "Expand-Archive -Path '${installerPath}' -DestinationPath '${KTX_DIR}' -Force"`, {
      stdio: 'inherit',
    });
  } else {
    const sevenZip = find7ZipExe();
    if (sevenZip) {
      console.log(`[setup] Extracting ${path.basename(installerPath)} into ${KTX_DIR} via ${sevenZip}...`);
      const extRes = spawnSync(sevenZip, ['x', '-y', `-o${KTX_DIR}`, installerPath], { stdio: 'inherit' });
      if (extRes.status !== 0) {
        throw new Error(`7z extraction failed with code ${extRes.status}`);
      }
    } else {
      console.log(`[setup] Running silent NSIS install of ${path.basename(installerPath)} into ${KTX_DIR}...`);
      // NSIS /D= must be unquoted and last argument
      execSync(`"${installerPath}" /S /D=${KTX_DIR}`, { stdio: 'inherit' });
    }
  }

  // Ensure toktx.exe and any sibling DLLs in bin/ are directly accessible at D:\Tools\ktx\toktx.exe
  const binDir = path.join(KTX_DIR, 'bin');
  if (fs.existsSync(path.join(binDir, 'toktx.exe'))) {
    for (const file of fs.readdirSync(binDir)) {
      const src = path.join(binDir, file);
      const dst = path.join(KTX_DIR, file);
      if (fs.statSync(src).isFile()) {
        fs.copyFileSync(src, dst);
      }
    }
  }

  if (!fs.existsSync(KTX_EXE)) {
    throw new Error(`toktx.exe not found after KTX-Software install in ${KTX_DIR}`);
  }
  const verCheck = spawnSync(KTX_EXE, ['--version'], { encoding: 'utf8' });
  if (verCheck.status !== 0) {
    throw new Error(`toktx.exe --version failed with code ${verCheck.status}`);
  }
  console.log(`[setup] Installed KTX-Software: ${(verCheck.stdout || verCheck.stderr).trim()}`);
}

function copyThreeDecoders() {
  const dracoSrc = path.join(ROOT, 'node_modules', 'three', 'examples', 'jsm', 'libs', 'draco', 'gltf');
  const dracoDst = path.join(ROOT, 'public', 'draco');
  ensureDir(dracoDst);
  const dracoFiles = ['draco_decoder.js', 'draco_decoder.wasm', 'draco_wasm_wrapper.js'];
  for (const f of dracoFiles) {
    const src = path.join(dracoSrc, f);
    if (!fs.existsSync(src)) throw new Error(`Missing Three.js Draco decoder: ${src}`);
    fs.copyFileSync(src, path.join(dracoDst, f));
  }
  console.log(`[setup] Copied Draco decoders -> ${dracoDst}`);

  const basisSrc = path.join(ROOT, 'node_modules', 'three', 'examples', 'jsm', 'libs', 'basis');
  const basisDst = path.join(ROOT, 'public', 'basis');
  ensureDir(basisDst);
  const basisFiles = ['basis_transcoder.js', 'basis_transcoder.wasm'];
  for (const f of basisFiles) {
    const src = path.join(basisSrc, f);
    if (!fs.existsSync(src)) throw new Error(`Missing Three.js Basis transcoder: ${src}`);
    fs.copyFileSync(src, path.join(basisDst, f));
  }
  console.log(`[setup] Copied Basis transcoders -> ${basisDst}`);
}

function verifyOptix() {
  const runner = path.join(ROOT, 'scripts', 'blender', 'run-blender.mjs');
  console.log('[setup] Probing Cycles OptiX on RTX 5060 via run-blender.mjs --verify-optix...');
  const res = spawnSync(process.execPath, [runner, '--verify-optix'], { stdio: 'inherit' });
  if (res.status !== 0) {
    throw new Error(`OptiX probe failed with exit code ${res.status}`);
  }
}

async function main() {
  ensureDir(DOWNLOAD_CACHE);
  copyThreeDecoders();
  installBlender44();
  await installKtxSoftware();
  verifyOptix();
  console.log('[setup] Toolchain setup & verification COMPLETE.');
}

main().catch((err) => {
  console.error('[setup] FAILED:', err);
  process.exit(1);
});
