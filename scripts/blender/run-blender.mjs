#!/usr/bin/env node
/**
 * Unified Blender headless runner with RTX 5060 (sm_120) OptiX probe & fallback.
 *
 * Usage:
 *   node scripts/blender/run-blender.mjs --verify-optix
 *   node scripts/blender/run-blender.mjs -- --python scripts/blender/build_scene.py
 *   node scripts/blender/run-blender.mjs --python scripts/blender/bake_and_export.py -- --module atrium-shell
 */

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const BLENDER_44_EXE = process.env.SILVER_BLENDER_EXE || 'D:\\Tools\\blender-4.4\\blender.exe';
const BLENDER_FALLBACK_EXE = 'D:\\appprograms\\Blender\\blender.exe';

const OPTIX_PROBE_PY = `
import bpy, sys

print("[probe] Blender version:", bpy.app.version_string)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
prefs = bpy.context.preferences.addons['cycles'].preferences

# Refresh and inspect compute device types
found_optix = False
for dtype in ('OPTIX', 'CUDA'):
    try:
        prefs.compute_device_type = dtype
        prefs.get_devices()
        devs = [d for d in prefs.devices if d.type == dtype]
        if devs:
            print(f"[probe] {dtype} devices:", [(d.name, d.type, d.use) for d in devs])
            if dtype == 'OPTIX':
                found_optix = True
                for d in prefs.devices:
                    d.use = (d.type == 'OPTIX')
                break
    except Exception as e:
        print(f"[probe] {dtype} enum error:", e)

if not found_optix:
    print("[probe] ERROR: No OPTIX devices available", file=sys.stderr)
    sys.exit(2)

prefs.compute_device_type = 'OPTIX'
scene.cycles.device = 'GPU'
scene.cycles.samples = 4
scene.cycles.use_denoising = True
scene.cycles.denoiser = 'OPENIMAGEDENOISE'

# Tiny bake & render probe to trigger real OptiX kernel compilation on RTX 5060 (sm_120)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
scene.render.engine = 'CYCLES'
scene.cycles.device = 'GPU'
scene.cycles.samples = 4
scene.cycles.use_denoising = True
scene.cycles.denoiser = 'OPENIMAGEDENOISE'

bpy.ops.mesh.primitive_plane_add(size=2.0, location=(0, 0, 0))
plane = bpy.context.active_object
mat = bpy.data.materials.new("ProbeMat")
mat.use_nodes = True
img = bpy.data.images.new("ProbeBake", 32, 32)
node = mat.node_tree.nodes.new("ShaderNodeTexImage")
node.image = img
mat.node_tree.nodes.active = node
plane.data.materials.append(mat)

bpy.ops.object.light_add(type='SUN', location=(2, 2, 4))
scene.render.resolution_x = 32
scene.render.resolution_y = 32
scene.render.bake.use_pass_direct = True
scene.render.bake.use_pass_indirect = True
scene.render.bake.use_pass_color = False
bpy.ops.object.select_all(action='DESELECT')
plane.select_set(True)
bpy.context.view_layer.objects.active = plane

bpy.ops.object.bake(type='DIFFUSE')
print("[probe] OPTIX_PROBE_SUCCESS")
`;

function isSm120OptixFailure(output) {
  const patterns = [
    /sm_120/i,
    /optix/i,
    /cuda/i,
    /illegal address/i,
    /failed to load/i,
    /binary kernel/i,
    /no compatible gpus/i,
    /device_optix/i,
    /error.*kernel/i,
    /ptx/i,
    /nvrtc/i,
    /unsupported compute capability/i,
  ];
  return patterns.some((re) => re.test(output));
}

function invokeBlender(exePath, blenderArgs) {
  const fullArgs = ['--factory-startup', '-b', ...blenderArgs];
  console.log(`[run-blender] Executing: "${exePath}" ${fullArgs.join(' ')}`);
  const res = spawnSync(exePath, fullArgs, {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  if (res.stdout) process.stdout.write(res.stdout);
  if (res.stderr) process.stderr.write(res.stderr);
  return {
    status: res.status ?? (res.error ? 1 : 0),
    output: `${res.stdout || ''}\n${res.stderr || ''}\n${res.error ? res.error.message : ''}`,
    error: res.error,
  };
}

export function runBlender(blenderArgs) {
  const candidates = [];
  if (fs.existsSync(BLENDER_44_EXE)) {
    candidates.push({ exe: BLENDER_44_EXE, label: 'Blender 4.4 (portable)' });
  } else {
    console.warn(`[run-blender] Primary Blender 4.4 not found at ${BLENDER_44_EXE}`);
  }

  const primary = candidates[0];
  if (primary) {
    const res = invokeBlender(primary.exe, blenderArgs);
    if (res.status === 0) {
      console.log(`[run-blender] Succeeded with ${primary.label}: ${primary.exe}`);
      return { exe: primary.exe, fallbackUsed: false, status: 0, output: res.output };
    }
    const sm120Fail = isSm120OptixFailure(res.output);
    console.warn(
      `[run-blender] ${primary.label} exited with code ${res.status}` +
        (sm120Fail ? ' (detected RTX 5060 sm_120 CUDA/OptiX compilation failure).' : '.')
    );
    if (!sm120Fail && !fs.existsSync(BLENDER_FALLBACK_EXE)) {
      return { exe: primary.exe, fallbackUsed: false, status: res.status, output: res.output };
    }
    if (sm120Fail && fs.existsSync(BLENDER_FALLBACK_EXE)) {
      console.log(`[run-blender] Falling back to ${BLENDER_FALLBACK_EXE} due to Blender 4.4 sm_120 CUDA/OptiX failure.`);
      const fbRes = invokeBlender(BLENDER_FALLBACK_EXE, blenderArgs);
      if (fbRes.status === 0) {
        console.log(`[run-blender] Succeeded with fallback Blender: ${BLENDER_FALLBACK_EXE}`);
      } else {
        console.error(`[run-blender] Fallback Blender also failed with code ${fbRes.status}`);
      }
      return { exe: BLENDER_FALLBACK_EXE, fallbackUsed: true, status: fbRes.status, output: fbRes.output };
    }
    return { exe: primary.exe, fallbackUsed: false, status: res.status, output: res.output };
  }

  if (fs.existsSync(BLENDER_FALLBACK_EXE)) {
    console.log(`[run-blender] Using fallback Blender: ${BLENDER_FALLBACK_EXE}`);
    const fbRes = invokeBlender(BLENDER_FALLBACK_EXE, blenderArgs);
    return { exe: BLENDER_FALLBACK_EXE, fallbackUsed: true, status: fbRes.status, output: fbRes.output };
  }

  console.error('[run-blender] No Blender executable found.');
  return { exe: null, fallbackUsed: false, status: 1, output: 'No Blender executable found' };
}

// CLI entry point
const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1'));
if (isMain) {
  const argv = process.argv.slice(2);
  if (argv.includes('--verify-optix')) {
    const res = runBlender(['--python-expr', OPTIX_PROBE_PY]);
    if (res.status !== 0 || !res.output.includes('OPTIX_PROBE_SUCCESS')) {
      console.error('[run-blender] --verify-optix FAILED');
      process.exit(res.status || 1);
    }
    console.log(`[run-blender] --verify-optix PASSED using ${res.exe} (fallbackUsed=${res.fallbackUsed})`);
    process.exit(0);
  }

  const dashIdx = argv.indexOf('--');
  const blenderArgs = dashIdx >= 0 ? argv.slice(dashIdx + 1) : argv;
  if (blenderArgs.length === 0) {
    console.error('Usage: node scripts/blender/run-blender.mjs --verify-optix | -- <blender args>');
    process.exit(1);
  }
  const res = runBlender(blenderArgs);
  process.exit(res.status);
}
