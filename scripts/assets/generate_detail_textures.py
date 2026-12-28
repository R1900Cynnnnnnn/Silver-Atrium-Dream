#!/usr/bin/env python3
r"""
Generates crisp, high-DPI procedural detail textures into D:\AssetsCache\silver-atrium\generated\
AND pre-bakes color-graded & roughness-calibrated 2K PBR textures directly into
D:\AssetsCache\silver-atrium\processed_textures\ using Pillow + NumPy.

Why pre-bake CC0 textures on disk?
Khronos Blender glTF 2.0 exporter silently drops `ShaderNodeMix` and `ShaderNodeMath`,
which previously exported raw terracotta-brown `terrazzo_tiles_diffuse_4k.jpg` (#896C57)
with `roughnessFactor = 1.0`. Pre-baking exact sRGB & linear roughness maps on disk lets
Blender wire `ShaderNodeTexImage -> Principled BSDF` DIRECTLY with 100% glTF fidelity.
"""

import json
import math
import os
import numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter

CACHE_ROOT = r"D:\AssetsCache\silver-atrium"
CATALOG_PATH = os.path.join(CACHE_ROOT, "catalog.json")
OUT_DIR = os.path.join(CACHE_ROOT, "generated")
PROC_DIR = os.path.join(CACHE_ROOT, "processed_textures")
os.makedirs(OUT_DIR, exist_ok=True)
os.makedirs(PROC_DIR, exist_ok=True)

FONT_SERIF = r"C:\Windows\Fonts\georgiab.ttf"
FONT_SERIF_REG = r"C:\Windows\Fonts\georgia.ttf"
FONT_SANS_BOLD = r"C:\Windows\Fonts\segoeuib.ttf"
FONT_SANS = r"C:\Windows\Fonts\segoeui.ttf"


def height_to_normal(height_u8: np.ndarray, strength: float = 1.5) -> Image.Image:
    h = height_u8.astype(np.float32) / 255.0
    dx = np.roll(h, -1, axis=1) - np.roll(h, 1, axis=1)
    dy = np.roll(h, -1, axis=0) - np.roll(h, 1, axis=0)
    nx = -dx * strength
    ny = dy * strength  # OpenGL +Y up normal map
    nz = np.ones_like(h)
    norm = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-6
    rgb = np.stack([
        ((nx / norm) * 0.5 + 0.5) * 255.0,
        ((ny / norm) * 0.5 + 0.5) * 255.0,
        ((nz / norm) * 0.5 + 0.5) * 255.0,
    ], axis=-1).clip(0, 255).astype(np.uint8)
    return Image.fromarray(rgb, mode="RGB")


def _load_resized_rgb(path: str, size: int = 2048) -> np.ndarray:
    im = Image.open(path).convert("RGB")
    if im.size != (size, size):
        im = im.resize((size, size), Image.Resampling.LANCZOS)
    return np.asarray(im, dtype=np.float32)


def _load_resized_gray(path: str, size: int = 2048) -> np.ndarray:
    im = Image.open(path).convert("L")
    if im.size != (size, size):
        im = im.resize((size, size), Image.Resampling.LANCZOS)
    return np.asarray(im, dtype=np.float32)


def _copy_resized_normal(src_path: str, dst_path: str, size: int = 2048, strength_scale: float = 1.0):
    arr = _load_resized_rgb(src_path, size=size)
    if abs(strength_scale - 1.0) > 1e-3:
        nx = ((arr[:, :, 0] / 255.0) * 2.0 - 1.0) * strength_scale
        ny = ((arr[:, :, 1] / 255.0) * 2.0 - 1.0) * strength_scale
        nz = np.maximum(0.05, (arr[:, :, 2] / 255.0) * 2.0 - 1.0)
        norm = np.sqrt(nx * nx + ny * ny + nz * nz) + 1e-6
        arr = np.stack([
            ((nx / norm) * 0.5 + 0.5) * 255.0,
            ((ny / norm) * 0.5 + 0.5) * 255.0,
            ((nz / norm) * 0.5 + 0.5) * 255.0,
        ], axis=-1)
    Image.fromarray(arr.clip(0, 255).astype(np.uint8), mode="RGB").save(dst_path, quality=93)


def _grade_to_target_srgb(
    rgb: np.ndarray,
    target_rgb: tuple[float, float, float],
    contrast: float = 0.42,
    chroma_keep: float = 0.08,
) -> np.ndarray:
    """
    Re-grades an arbitrary CC0 diffuse texture to an exact architectural target mean sRGB
    while preserving natural fine aggregate/grain/vein detail and subtle color variation.
    """
    lum = 0.2126 * rgb[:, :, 0] + 0.7152 * rgb[:, :, 1] + 0.0722 * rgb[:, :, 2]
    lum_mean = float(lum.mean())
    lum_centered = (lum - lum_mean) * contrast

    # Subtle zero-mean chroma residual so aggregate chips aren't dead monochrome
    chroma = rgb - lum[:, :, None]
    chroma_centered = (chroma - chroma.mean(axis=(0, 1), keepdims=True)) * chroma_keep

    out = np.empty_like(rgb)
    for c in range(3):
        out[:, :, c] = target_rgb[c] + lum_centered + chroma_centered[:, :, c]
    out = np.clip(out, 0.0, 255.0)

    # Fine iterative shift so post-clipping mean hits target_rgb within +-0.4 sRGB units
    for _ in range(3):
        diff = np.array(target_rgb, dtype=np.float32) - out.mean(axis=(0, 1))
        out = np.clip(out + diff[None, None, :], 0.0, 255.0)
    return out


def _calibrate_roughness(
    rough_u8: np.ndarray,
    target_mean: float,
    contrast: float = 0.35,
    min_r: float = 0.06,
    max_r: float = 0.96,
) -> np.ndarray:
    r = rough_u8 / 255.0
    r_centered = (r - float(r.mean())) * contrast
    out = np.clip(target_mean + r_centered, min_r, max_r)
    for _ in range(3):
        out = np.clip(out + (target_mean - float(out.mean())), min_r, max_r)
    return (out * 255.0 + 0.5).clip(0, 255).astype(np.uint8)


def generate_processed_cc0_textures():
    """Pre-bakes all silver-white architectural & organic CC0 PBR maps directly on disk."""
    with open(CATALOG_PATH, "r", encoding="utf-8") as f:
        catalog = json.load(f)
    tex = catalog["textures"]

    # 1. Silver-Pearl Terrazzo (1F Floor #E4E9F0 ~ [228, 233, 240], roughness ~0.24)
    #    & Mezzanine Terrazzo (#DFE5EE ~ [223, 229, 238], roughness ~0.25)
    t_maps = tex["terrazzo"]["maps"]
    t_rgb = _load_resized_rgb(t_maps["diffuse"], 2048)
    t_rgh = _load_resized_gray(t_maps["roughness"], 2048)

    terr_1f = _grade_to_target_srgb(t_rgb, (228.0, 233.0, 240.0), contrast=0.38, chroma_keep=0.06)
    terr_mz = _grade_to_target_srgb(t_rgb, (223.0, 229.0, 238.0), contrast=0.36, chroma_keep=0.06)
    terr_rough = _calibrate_roughness(t_rgh, target_mean=0.24, contrast=0.35, min_r=0.14, max_r=0.40)

    Image.fromarray(terr_1f.astype(np.uint8), "RGB").save(os.path.join(PROC_DIR, "terrazzo_silver_albedo.jpg"), quality=94)
    Image.fromarray(terr_mz.astype(np.uint8), "RGB").save(os.path.join(PROC_DIR, "terrazzo_mezz_albedo.jpg"), quality=94)
    Image.fromarray(terr_rough, "L").save(os.path.join(PROC_DIR, "terrazzo_silver_rough.png"))
    _copy_resized_normal(t_maps["normal"], os.path.join(PROC_DIR, "terrazzo_silver_normal.jpg"), 2048, strength_scale=0.45)

    # 2. Honed Pearl Stone (#ECEFF4 ~ [236, 239, 244], roughness ~0.20)
    m_maps = tex["marble"]["maps"]
    m_rgb = _load_resized_rgb(m_maps["diffuse"], 2048)
    m_rgh = _load_resized_gray(m_maps["roughness"], 2048)
    pearl_alb = _grade_to_target_srgb(m_rgb, (236.0, 239.0, 244.0), contrast=0.28, chroma_keep=0.04)
    pearl_rgh = _calibrate_roughness(m_rgh, target_mean=0.20, contrast=0.25, min_r=0.12, max_r=0.32)

    Image.fromarray(pearl_alb.astype(np.uint8), "RGB").save(os.path.join(PROC_DIR, "pearl_stone_albedo.jpg"), quality=94)
    Image.fromarray(pearl_rgh, "L").save(os.path.join(PROC_DIR, "pearl_stone_rough.png"))
    _copy_resized_normal(m_maps["normal"], os.path.join(PROC_DIR, "pearl_stone_normal.jpg"), 2048, strength_scale=0.38)

    # 3. Ivory Bouclé (#EAE6DF ~ [234, 230, 223], tactile soft roughness ~0.78)
    b_maps = tex["ivory_boucle"]["maps"]
    b_rgb = _load_resized_rgb(b_maps["diffuse"], 2048)
    b_rgh = _load_resized_gray(b_maps["roughness"], 2048)
    boucle_alb = _grade_to_target_srgb(b_rgb, (234.0, 230.0, 223.0), contrast=0.48, chroma_keep=0.10)
    boucle_rgh = _calibrate_roughness(b_rgh, target_mean=0.78, contrast=0.35, min_r=0.58, max_r=0.95)

    Image.fromarray(boucle_alb.astype(np.uint8), "RGB").save(os.path.join(PROC_DIR, "ivory_boucle_albedo.jpg"), quality=93)
    Image.fromarray(boucle_rgh, "L").save(os.path.join(PROC_DIR, "ivory_boucle_rough.png"))
    _copy_resized_normal(b_maps["normal"], os.path.join(PROC_DIR, "ivory_boucle_normal.jpg"), 2048, strength_scale=0.70)

    # 4. Rich Architectural Dark Walnut (mean ~ [78, 50, 34], satin lacquer roughness ~0.30)
    w_maps = tex["walnut_wood"]["maps"]
    w_rgb = _load_resized_rgb(w_maps["diffuse"], 2048)
    w_rgh = _load_resized_gray(w_maps["roughness"], 2048)
    walnut_alb = _grade_to_target_srgb(w_rgb, (78.0, 50.0, 34.0), contrast=0.68, chroma_keep=0.22)
    walnut_rgh = _calibrate_roughness(w_rgh, target_mean=0.30, contrast=0.32, min_r=0.18, max_r=0.46)

    Image.fromarray(walnut_alb.astype(np.uint8), "RGB").save(os.path.join(PROC_DIR, "walnut_dark_albedo.jpg"), quality=93)
    Image.fromarray(walnut_rgh, "L").save(os.path.join(PROC_DIR, "walnut_dark_rough.png"))
    _copy_resized_normal(w_maps["normal"], os.path.join(PROC_DIR, "walnut_dark_normal.jpg"), 2048, strength_scale=0.55)

    # 5. Fine Dark Organic Botanical Garden Soil (mean ~ [54, 43, 35], roughness ~0.86)
    s_maps = tex["garden_soil"]["maps"]
    s_rgb = _load_resized_rgb(s_maps["diffuse"], 2048)
    s_rgh = _load_resized_gray(s_maps["roughness"], 2048)
    soil_alb = _grade_to_target_srgb(s_rgb, (54.0, 43.0, 35.0), contrast=0.52, chroma_keep=0.18)
    soil_rgh = _calibrate_roughness(s_rgh, target_mean=0.86, contrast=0.28, min_r=0.68, max_r=0.98)

    Image.fromarray(soil_alb.astype(np.uint8), "RGB").save(os.path.join(PROC_DIR, "garden_soil_albedo.jpg"), quality=92)
    Image.fromarray(soil_rgh, "L").save(os.path.join(PROC_DIR, "garden_soil_rough.png"))
    _copy_resized_normal(s_maps["normal"], os.path.join(PROC_DIR, "garden_soil_normal.jpg"), 2048, strength_scale=0.75)

    # 6. Smooth Multi-Tone Grey/Slate River Cobble (from brushed_concrete, mean ~ [142, 147, 153], roughness ~0.40)
    c_maps = tex["architectural_concrete"]["maps"]
    c_rgb = _load_resized_rgb(c_maps["diffuse"], 1024)
    c_rgh = _load_resized_gray(c_maps["roughness"], 1024)
    cobble_alb = _grade_to_target_srgb(c_rgb, (142.0, 147.0, 153.0), contrast=0.62, chroma_keep=0.12)
    cobble_rgh = _calibrate_roughness(c_rgh, target_mean=0.40, contrast=0.35, min_r=0.24, max_r=0.58)

    Image.fromarray(cobble_alb.astype(np.uint8), "RGB").save(os.path.join(PROC_DIR, "river_cobble_albedo.jpg"), quality=92)
    Image.fromarray(cobble_rgh, "L").save(os.path.join(PROC_DIR, "river_cobble_rough.png"))
    _copy_resized_normal(c_maps["normal"], os.path.join(PROC_DIR, "river_cobble_normal.jpg"), 1024, strength_scale=0.45)

    # 7. Tailored Woven Linen Fabric Textures for Characters (neutral white for JS-tinted clones + pre-dyed hero attire)
    l_maps = tex["linen_fabric"]["maps"]
    l_rgb = _load_resized_rgb(l_maps["diffuse"], 1024)
    l_rgh = _load_resized_gray(l_maps["roughness"], 1024)
    linen_rough = _calibrate_roughness(l_rgh, target_mean=0.72, contrast=0.30, min_r=0.52, max_r=0.88)
    Image.fromarray(linen_rough, "L").save(os.path.join(PROC_DIR, "linen_rough.png"))
    _copy_resized_normal(l_maps["normal"], os.path.join(PROC_DIR, "linen_normal.jpg"), 1024, strength_scale=0.65)

    fabric_swatches = {
        "linen_neutral_albedo.jpg": (244.0, 245.0, 247.0),        # Cloned archetypes (multiplied by JS setHex)
        "linen_dreamer_top.jpg": (236.0, 231.0, 222.0),           # Warm pearl-ivory linen overshirt
        "linen_dreamer_skirt.jpg": (188.0, 180.0, 170.0),         # Soft taupe-silver midi skirt
        "linen_boyfriend_top.jpg": (198.0, 184.0, 165.0),         # Tailored warm sand-taupe overshirt (matches 05-couple!)
        "linen_boyfriend_trousers.jpg": (56.0, 61.0, 70.0),       # Deep charcoal tailored trousers
        "linen_inner_tee.jpg": (240.0, 238.0, 233.0),             # Crisp ivory cotton inner tee
        "linen_barista_apron.jpg": (76.0, 83.0, 95.0),            # Slate-charcoal barista bib apron
        "linen_commuter_coat.jpg": (74.0, 82.0, 94.0),            # Architectural slate coat
        "linen_dark_trousers.jpg": (48.0, 53.0, 62.0),            # Tailored dark slate trousers
    }
    for fname, target in fabric_swatches.items():
        sw = _grade_to_target_srgb(l_rgb, target, contrast=0.38, chroma_keep=0.0)
        Image.fromarray(sw.astype(np.uint8), "RGB").save(os.path.join(PROC_DIR, fname), quality=92)

    # 8. Re-upholstered CC0 ArmChair_01 (architectural ivory bouclé) & CoffeeTable_01 (silver-walnut)
    armchair_diff = os.path.join(CACHE_ROOT, "models", "ArmChair_01", "textures", "Armchair_01_diff_2k.jpg")
    if os.path.exists(armchair_diff):
        ac_rgb = _load_resized_rgb(armchair_diff, 1024)
        ac_ivory = _grade_to_target_srgb(ac_rgb, (230.0, 226.0, 218.0), contrast=0.65, chroma_keep=0.08)
        Image.fromarray(ac_ivory.astype(np.uint8), "RGB").save(os.path.join(PROC_DIR, "armchair_ivory_albedo.jpg"), quality=93)

    ctable_diff = os.path.join(CACHE_ROOT, "models", "CoffeeTable_01", "textures", "CoffeeTable_01_diff_2k.jpg")
    if os.path.exists(ctable_diff):
        ct_rgb = _load_resized_rgb(ctable_diff, 1024)
        ct_silver = _grade_to_target_srgb(ct_rgb, (198.0, 203.0, 210.0), contrast=0.62, chroma_keep=0.04)
        Image.fromarray(ct_silver.astype(np.uint8), "RGB").save(os.path.join(PROC_DIR, "coffeetable_silver_albedo.jpg"), quality=93)

    # 9. Rich Evergreen Emerald-Olive Foliage Maps for Specimen Atrium Trees & Monsteras
    tree_lf_diff = os.path.join(CACHE_ROOT, "models", "tree_small_02", "textures", "tree_small_02_leaves_diff_2k.jpg")
    if os.path.exists(tree_lf_diff):
        tl_rgb = _load_resized_rgb(tree_lf_diff, 1024)
        # Shift from brownish winter olive [54, 63, 31] to lush evergreen emerald-olive [48, 86, 42]
        tl_evergreen = _grade_to_target_srgb(tl_rgb, (48.0, 86.0, 42.0), contrast=0.85, chroma_keep=0.35)
        Image.fromarray(tl_evergreen.astype(np.uint8), "RGB").save(os.path.join(PROC_DIR, "tree_leaves_evergreen.jpg"), quality=92)

    monst_diff = os.path.join(CACHE_ROOT, "models", "potted_plant_04", "textures", "potted_plant_04_diff_2k.jpg")
    if os.path.exists(monst_diff):
        mo_rgb = _load_resized_rgb(monst_diff, 1024)
        mo_green = _grade_to_target_srgb(mo_rgb, (46.0, 92.0, 48.0), contrast=0.75, chroma_keep=0.25)
        Image.fromarray(mo_green.astype(np.uint8), "RGB").save(os.path.join(PROC_DIR, "monstera_evergreen.jpg"), quality=92)

    # 10. Lush Evergreen Botanical Moss Groundcover (for dense >=85% soil bed carpeting)
    if "garden_moss" in tex:
        gm_maps = tex["garden_moss"]["maps"]
        gm_rgb = _load_resized_rgb(gm_maps["diffuse"], 1024)
        gm_rgh = _load_resized_gray(gm_maps["roughness"], 1024)
        moss_alb = _grade_to_target_srgb(gm_rgb, (42.0, 82.0, 38.0), contrast=0.72, chroma_keep=0.25)
        moss_rgh = _calibrate_roughness(gm_rgh, target_mean=0.84, contrast=0.28, min_r=0.64, max_r=0.96)
        Image.fromarray(moss_alb.astype(np.uint8), "RGB").save(os.path.join(PROC_DIR, "moss_evergreen_albedo.jpg"), quality=92)
        Image.fromarray(moss_rgh, "L").save(os.path.join(PROC_DIR, "moss_evergreen_rough.png"))
        _copy_resized_normal(gm_maps["normal"], os.path.join(PROC_DIR, "moss_evergreen_normal.jpg"), 1024, strength_scale=0.65)


def generate_train_roster():
    """
    Laser-etched stainless roster with ZERO white drop-shadow ghosting and gentle 0.55 normal strength
    so all 12 engineer & designer names read razor-sharp on the West & East streamliner flanks.
    """
    w, h = 2048, 512
    y_grad = np.linspace(0, 1, h, dtype=np.float32)[:, None]
    bg_lum = 232.0 + 10.0 * np.sin(y_grad * math.pi)
    albedo_arr = np.zeros((h, w, 3), dtype=np.uint8)
    albedo_arr[:, :, 0] = np.clip(bg_lum - 3, 0, 255).astype(np.uint8)
    albedo_arr[:, :, 1] = np.clip(bg_lum + 1, 0, 255).astype(np.uint8)
    albedo_arr[:, :, 2] = np.clip(bg_lum + 6, 0, 255).astype(np.uint8)

    albedo = Image.fromarray(albedo_arr, mode="RGB")
    rough = Image.new("L", (w, h), 18)   # ~0.07 mirror chrome plate
    metal = Image.new("L", (w, h), 242)  # ~0.95 metalness
    height = Image.new("L", (w, h), 180)

    da = ImageDraw.Draw(albedo)
    dr = ImageDraw.Draw(rough)
    dm = ImageDraw.Draw(metal)
    dh = ImageDraw.Draw(height)

    for pad, lw in [(22, 4), (34, 2)]:
        da.rectangle([pad, pad, w - pad, h - pad], outline=(18, 24, 32), width=lw)
        dr.rectangle([pad, pad, w - pad, h - pad], outline=212, width=lw)
        dm.rectangle([pad, pad, w - pad, h - pad], outline=38, width=lw)
        dh.rectangle([pad, pad, w - pad, h - pad], outline=96, width=lw)

    def draw_etched(text, x, y, font, anchor="lm", col=(12, 17, 24)):
        # Pure high-contrast dark laser-etched ink (NO (x+1, y+1) white shadow ghosting!)
        da.text((x, y), text, font=font, fill=col, anchor=anchor)
        dr.text((x, y), text, font=font, fill=216, anchor=anchor)
        dm.text((x, y), text, font=font, fill=34, anchor=anchor)
        dh.text((x, y), text, font=font, fill=104, anchor=anchor)

    f_title = ImageFont.truetype(FONT_SERIF, 35)
    f_sub = ImageFont.truetype(FONT_SANS_BOLD, 20)
    f_role = ImageFont.truetype(FONT_SANS_BOLD, 20)
    f_name = ImageFont.truetype(FONT_SERIF, 22)

    draw_etched("1938  SILVER  ZEPHYR  STREAMLINER  —  DESIGN  &  ENGINEERING  ROSTER", w // 2, 72, f_title, anchor="mm", col=(10, 15, 22))
    draw_etched("STAINLESS  MONOCOQUE  HERITAGE  EXHIBITION  ·  VITRINE  01", w // 2, 108, f_sub, anchor="mm", col=(34, 44, 56))

    da.line([(80, 132), (w - 80, 132)], fill=(22, 30, 40), width=2)
    dh.line([(80, 132), (w - 80, 132)], fill=110, width=2)

    columns = [
        (84, "CHIEF MECHANICAL ENGINEERS", [
            "ARTHUR H. VANCE  —  Lead Traction & Frame",
            "ERIK K. LINDQVIST  —  Bogie & Suspension",
            "MASAO SATO  —  Pneumatic & Brake Systems",
            "THOMAS R. MERCER  —  Thermodynamics",
        ]),
        (732, "AERODYNAMIC & INDUSTRIAL DESIGN", [
            "CLAIRE R. MOREAU  —  Streamline Hull Form",
            "ALISTAIR V. STERLING  —  Nose & Clerestory",
            "LINNEA CHEN  —  Observation Saloon",
            "JULIAN M. HARGREAVES  —  Lighting & Trim",
        ]),
        (1370, "MONOCOQUE & MIRROR FABRICATION", [
            "ROMAN T. KOWALSKI  —  Master Rivet Wright",
            "WILHELM H. BECKER  —  Stainless Sheet Work",
            "MATEO J. ALVAREZ  —  Cast Steel Wheelsets",
            "SOREN LINDHOLM  —  Mirror Metallurgical Polish",
        ]),
    ]

    for cx, role, names in columns:
        draw_etched(role, cx, 172, f_role, anchor="lm", col=(28, 38, 50))
        for idx, line in enumerate(names):
            draw_etched(line, cx, 232 + idx * 56, f_name, anchor="lm", col=(10, 15, 22))

    for sx in (702, 1342):
        da.line([(sx, 152), (sx, 458)], fill=(54, 64, 78), width=2)

    albedo.save(os.path.join(OUT_DIR, "train_roster_albedo.png"))
    rough.save(os.path.join(OUT_DIR, "train_roster_rough.png"))
    metal.save(os.path.join(OUT_DIR, "train_roster_metal.png"))
    height_to_normal(np.array(height), strength=0.55).save(os.path.join(OUT_DIR, "train_roster_normal.png"))


def generate_train_plaque():
    """Museum lectern plaque with ZERO white drop-shadow ghosting and crisp 0.55 normal relief."""
    w, h = 1024, 1024
    rng = np.random.default_rng(42)
    base = np.linspace(228, 241, h, dtype=np.float32)[:, None] + rng.normal(0, 1.4, (h, w))
    arr = np.stack([
        np.clip(base - 3, 0, 255),
        np.clip(base + 1, 0, 255),
        np.clip(base + 6, 0, 255),
    ], axis=-1).astype(np.uint8)
    img = Image.fromarray(arr, mode="RGB")
    height = Image.new("L", (w, h), 175)
    d = ImageDraw.Draw(img)
    dh = ImageDraw.Draw(height)

    d.rectangle([36, 36, w - 36, h - 36], outline=(20, 28, 38), width=5)
    d.rectangle([50, 50, w - 50, h - 50], outline=(42, 52, 64), width=2)

    for bx, by in [(68, 68), (w - 68, 68), (68, h - 68), (w - 68, h - 68)]:
        d.ellipse([bx - 10, by - 10, bx + 10, by + 10], fill=(166, 176, 188), outline=(34, 44, 56), width=3)

    f_tag = ImageFont.truetype(FONT_SANS_BOLD, 24)
    f_h1 = ImageFont.truetype(FONT_SERIF, 42)
    f_sub = ImageFont.truetype(FONT_SANS_BOLD, 21)
    f_sec = ImageFont.truetype(FONT_SANS_BOLD, 22)
    f_person = ImageFont.truetype(FONT_SERIF, 26)
    f_role = ImageFont.truetype(FONT_SANS, 22)

    def write(txt, x, y, font, anchor="lm", col=(14, 20, 28)):
        # No white drop-shadow offset!
        d.text((x, y), txt, font=font, fill=col, anchor=anchor)
        dh.text((x, y), txt, font=font, fill=108, anchor=anchor)

    write("HERITAGE ARCHIVE  ·  VITRINE 01", w // 2, 108, f_tag, "mm", (44, 56, 70))
    write("NO. 1938  SILVER ZEPHYR COACH", w // 2, 164, f_h1, "mm", (12, 17, 24))
    write("RIVETED STAINLESS MONOCOQUE  ·  MIRROR RESTORATION", w // 2, 216, f_sub, "mm", (36, 46, 58))
    d.line([(92, 256), (w - 92, 256)], fill=(36, 46, 58), width=3)

    sections = [
        (308, "ENGINEERING DIRECTORATE", [
            ("Arthur H. Vance", "Chief Locomotive & Frame Engineer"),
            ("Erik K. Lindqvist", "Commonwealth Bogie & Springing"),
            ("Masao Sato & Thomas R. Mercer", "Braking & Thermodynamics"),
        ]),
        (536, "INDUSTRIAL & AERODYNAMIC DESIGN", [
            ("Claire R. Moreau", "Lead Streamline Form Designer"),
            ("Alistair V. Sterling", "Riveted Bonnet & Clerestory"),
            ("Linnea Chen & Julian M. Hargreaves", "Observation Interior & Trim"),
        ]),
        (764, "MASTER FABRICATION & MIRROR FINISH", [
            ("Roman T. Kowalski & Wilhelm H. Becker", "Monocoque Rivet & Sheet"),
            ("Mateo J. Alvarez & Soren Lindholm", "Wheelsets & Mirror Polish"),
        ]),
    ]

    for sy, head, entries in sections:
        write(head, 92, sy, f_sec, "lm", (34, 44, 58))
        for i, (p, t) in enumerate(entries):
            ry = sy + 48 + i * 46
            write(p, 92, ry, f_person, "lm", (12, 17, 24))
            write(t, w - 92, ry, f_role, "rm", (36, 46, 60))

    img.save(os.path.join(OUT_DIR, "train_plaque_albedo.png"))
    height_to_normal(np.array(height), strength=0.55).save(os.path.join(OUT_DIR, "train_plaque_normal.png"))


def generate_rivets():
    w, h = 2048, 1024
    height = Image.new("L", (w, h), 128)
    rough = Image.new("L", (w, h), 13)  # ~0.05 mirror metallurgical polish
    dh = ImageDraw.Draw(height)
    dr = ImageDraw.Draw(rough)

    rng = np.random.default_rng(1938)
    for _ in range(1400):
        x = int(rng.integers(0, w - 140))
        y = int(rng.integers(0, h))
        ln = int(rng.integers(40, 140))
        dr.line([(x, y), (x + ln, y)], fill=int(rng.integers(18, 28)), width=1)

    def rivet(cx, cy, r=3):
        dh.ellipse([cx - r, cy - r, cx + r, cy + r], fill=198, outline=104)
        dr.ellipse([cx - r - 1, cy - r - 1, cx + r + 1, cy + r + 1], outline=44, width=1)

    cols = 16
    for c in range(cols):
        x = int(round((c + 0.5) * w / cols))
        dh.line([(x, 0), (x, h)], fill=96, width=2)
        dr.line([(x, 0), (x, h)], fill=38, width=2)
        for y in range(16, h - 8, 24):
            rivet(x - 8, y, 3)
            rivet(x + 8, y, 3)

    for ry in (140, 290, 480, 690, 860):
        dh.line([(0, ry), (w, ry)], fill=94, width=2)
        for x in range(14, w - 8, 24):
            rivet(x, ry - 8, 3)
            rivet(x, ry + 8, 3)

    h_arr = np.array(height.filter(ImageFilter.GaussianBlur(radius=0.85)))
    height_to_normal(h_arr, strength=0.75).save(os.path.join(OUT_DIR, "train_rivets_normal.png"))
    rough.save(os.path.join(OUT_DIR, "train_rivets_rough.png"))


def generate_escalator_tread():
    size = 512
    albedo = Image.new("RGB", (size, size), (96, 105, 116))
    height = Image.new("L", (size, size), 128)
    da = ImageDraw.Draw(albedo)
    dh = ImageDraw.Draw(height)

    grooves = 48
    pitch = size / grooves
    for i in range(grooves):
        x0 = int(round(i * pitch))
        x1 = int(round(i * pitch + pitch * 0.54))
        x2 = int(round((i + 1) * pitch))
        da.rectangle([x0, 0, x1, size], fill=(108, 117, 129))
        da.rectangle([x1, 0, x2, size], fill=(44, 50, 59))
        dh.rectangle([x0, 0, x1, size], fill=220)
        dh.rectangle([x1, 0, x2, size], fill=52)

    da.rectangle([0, 0, size, 12], fill=(162, 171, 182))
    da.rectangle([0, size - 10, size, size], fill=(162, 171, 182))

    albedo.save(os.path.join(OUT_DIR, "escalator_tread_albedo.png"))
    height_to_normal(np.array(height), strength=2.2).save(os.path.join(OUT_DIR, "escalator_tread_normal.png"))


def generate_clean_architectural_metals():
    """Generates clean 2K brushed-aluminum & architectural silver-white panel grid maps."""
    size = 2048
    rng = np.random.default_rng(2027)

    # 1. Brushed Silver / Satin Titanium (2048x2048)
    row_noise = rng.normal(0.0, 2.0, (size, 1)).astype(np.float32)
    fine_grain = rng.normal(0.0, 1.0, (size, size)).astype(np.float32)
    grain = 0.7 * row_noise + 0.3 * np.roll(fine_grain, 1, axis=1)
    base = 235.0 + grain  # luminous silver #ebeef3
    alb = np.stack([
        np.clip(base - 3, 0, 255),
        np.clip(base + 1, 0, 255),
        np.clip(base + 6, 0, 255),
    ], axis=-1).astype(np.uint8)
    rough = np.clip(68.0 - grain * 1.3, 46, 98).astype(np.uint8)  # ~0.27
    height = np.full((size, size), 180, dtype=np.uint8)

    albedo_img = Image.fromarray(alb, mode="RGB")
    rough_img = Image.fromarray(rough, mode="L")
    height_img = Image.fromarray(height, mode="L")
    da = ImageDraw.Draw(albedo_img)
    dr = ImageDraw.Draw(rough_img)
    dh = ImageDraw.Draw(height_img)

    for px in range(0, size, size // 2):
        da.line([(px, 0), (px, size)], fill=(200, 207, 216), width=3)
        dr.line([(px, 0), (px, size)], fill=112, width=3)
        dh.line([(px, 0), (px, size)], fill=112, width=3)
    for py in range(0, size, size // 4):
        da.line([(0, py), (size, py)], fill=(204, 211, 220), width=2)
        dr.line([(0, py), (size, py)], fill=108, width=2)
        dh.line([(0, py), (size, py)], fill=120, width=2)

    albedo_img.save(os.path.join(OUT_DIR, "brushed_silver_albedo.png"))
    rough_img.save(os.path.join(OUT_DIR, "brushed_silver_rough.png"))
    height_to_normal(np.array(height_img), strength=1.1).save(os.path.join(OUT_DIR, "brushed_silver_normal.png"))

    # 2. Architectural Silver-White Cladding Panel Grid (2048x2048)
    micro = rng.normal(0.0, 1.3, (size, size)).astype(np.float32)
    p_base = 242.0 + micro  # #f2f4f8
    p_alb = np.stack([
        np.clip(p_base - 2, 0, 255),
        np.clip(p_base + 0.5, 0, 255),
        np.clip(p_base + 4, 0, 255),
    ], axis=-1).astype(np.uint8)
    p_rough = np.clip(92.0 + micro * 1.4, 72, 116).astype(np.uint8)  # ~0.36
    p_height = np.full((size, size), 190, dtype=np.uint8)

    p_albedo_img = Image.fromarray(p_alb, mode="RGB")
    p_rough_img = Image.fromarray(p_rough, mode="L")
    p_height_img = Image.fromarray(p_height, mode="L")
    pda = ImageDraw.Draw(p_albedo_img)
    pdr = ImageDraw.Draw(p_rough_img)
    pdh = ImageDraw.Draw(p_height_img)

    step = size // 4
    for g in range(0, size, step):
        pda.line([(g, 0), (g, size)], fill=(206, 212, 220), width=4)
        pda.line([(0, g), (size, g)], fill=(206, 212, 220), width=4)
        pdr.line([(g, 0), (g, size)], fill=132, width=4)
        pdr.line([(0, g), (size, g)], fill=132, width=4)
        pdh.line([(g, 0), (g, size)], fill=104, width=4)
        pdh.line([(0, g), (size, g)], fill=104, width=4)

    p_albedo_img.save(os.path.join(OUT_DIR, "arch_panel_albedo.png"))
    p_rough_img.save(os.path.join(OUT_DIR, "arch_panel_rough.png"))
    height_to_normal(np.array(p_height_img), strength=1.3).save(os.path.join(OUT_DIR, "arch_panel_normal.png"))


def generate_drink_textures():
    """
    1. Mango Coconut Dew swirl (1024x512): saturated golden-amber (#FFA200-#FFC400) with creamy
       ivory coconut ribbons at the lower fold boundary.
    2. Strawberry Sparkling RGBA gradient (512x1024): ruby-crimson macerated base (#B80624)
       fading smoothly to translucent blush-clear sparkling soda (effective alpha ~0.24).
    3. Realistic sliced strawberry wedge texture (256x256): ruby flesh, white heart pith,
       radiating vascular lines & tiny golden achenes.
    """
    # 1. Mango Puree Swirl (1024x512)
    w, h = 1024, 512
    # Note: in Blender/glTF lathe UV, v=0 is bottom of puree (touching coconut cream), v=1 is top!
    # Image row 0 is top (v=1), row h-1 is bottom (v=0).
    y = np.linspace(1.0, 0.0, h, dtype=np.float32)[:, None]
    stops = [0.0, 0.08, 0.24, 0.58, 0.86, 1.0]
    colors = np.array([
        [252, 249, 240],  # #FCF9F0 velvety cream fold at bottom seam
        [255, 198,   8],  # #FFC608 bright golden mango
        [255, 174,   0],  # #FFAE00 rich Alfonso mango
        [255, 162,   0],  # #FFA200 deep saturated golden-amber core
        [255, 186,   6],  # #FFBA06 sunlit golden top
        [255, 206,  32],  # #FFCE20 glossy meniscus highlight
    ], dtype=np.float32)
    arr = np.zeros((h, w, 3), dtype=np.float32)
    for c in range(3):
        arr[:, :, c] = np.interp(y[:, 0], stops, colors[:, c])[:, None]
    img = Image.fromarray(arr.clip(0, 255).astype(np.uint8), mode="RGB")
    d = ImageDraw.Draw(img, "RGBA")
    for r in range(14):
        base_y = 60 + (r / 13.0) * (h - 85)
        amp = 14 + (r % 4) * 9
        freq = 2 + (r % 3)
        phase = r * 0.85
        pts = []
        for x in range(0, w + 8, 8):
            t = (x / w) * math.pi * 2 * freq + phase
            py = base_y + math.sin(t) * amp + math.cos(t * 2.0) * 6
            pts.append((x, py))
        if r >= 10:
            col = (252, 249, 240, 210)  # creamy ivory swirls Rising from coconut cream cap
        elif r % 2 == 0:
            col = (255, 216, 48, 150)
        else:
            col = (232, 132, 0, 155)
        d.line(pts, fill=col, width=7 + (r % 3) * 4)
    img = img.filter(ImageFilter.GaussianBlur(radius=1.2))
    img.save(os.path.join(OUT_DIR, "mango_swirl_albedo.png"))

    # 2. Strawberry Sparkling Vertical Blush RGBA Gradient (512x1024)
    # Boosted lower ruby alpha (0.86 bottom ruby -> 0.44 mid rose -> 0.10 crystal-clear top)
    w, h = 512, 1024
    v = np.linspace(1.0, 0.0, h, dtype=np.float32)[:, None]  # 1.0 at top rim, 0.0 at bottom compote
    stops = [0.0, 0.20, 0.45, 0.70, 0.88, 1.0]
    colors_rgba = np.array([
        [164,   5,  30, 224],  # #A4051E rich dark-ruby settled syrup base (alpha ~0.88)
        [196,  10,  40, 184],  # vibrant crimson infusion (alpha ~0.72)
        [236,  54,  90, 112],  # mid rose-blush soda (alpha ~0.44)
        [252, 146, 172,  58],  # delicate upper blush (alpha ~0.23)
        [255, 222, 232,  30],  # sparkling clear around upper ice (alpha ~0.12)
        [255, 246, 249,  24],  # crystal-clear meniscus (alpha ~0.095)
    ], dtype=np.float32)
    rgba = np.zeros((h, w, 4), dtype=np.float32)
    for c in range(4):
        rgba[:, :, c] = np.interp(v[:, 0], stops, colors_rgba[:, c])[:, None]
    s_img = Image.fromarray(rgba.clip(0, 255).astype(np.uint8), mode="RGBA")
    sd = ImageDraw.Draw(s_img, "RGBA")
    rng = np.random.default_rng(77)
    for _ in range(160):
        px = float(rng.uniform(0, w))
        py = float(rng.uniform(int(h * 0.68), h - 6))
        rx = float(rng.uniform(2.5, 6.5))
        ry = float(rng.uniform(1.8, 4.5))
        col = (142, 3, 24, 215) if rng.random() > 0.22 else (255, 185, 204, 120)
        sd.ellipse([px - rx, py - ry, px + rx, py + ry], fill=col)
    s_img = s_img.filter(ImageFilter.GaussianBlur(radius=0.8))
    s_img.save(os.path.join(OUT_DIR, "strawberry_grad_albedo.png"))

    # 2b. Thin Translucent Coconut Milk Glaze RGBA Texture (64x64)
    # FoldedCafeAndCouple.js sets mat.opacity = 0.64 on CoconutMilk; baking texel alpha = 118/255 (0.46)
    # yields effective alpha = 0.64 * 0.46 = 0.295 (~0.30 glaze) so sago pearls gleam clearly inside!
    glaze = np.full((64, 64, 4), [254, 252, 247, 118], dtype=np.uint8)
    Image.fromarray(glaze, mode="RGBA").save(os.path.join(OUT_DIR, "coconut_glaze_albedo.png"))

    # 3. Vivid Ripe Crimson Sliced Strawberry Wedge Texture (256x256)
    # Tight crisp snow-white pith heart (r < 0.14) surrounded by vivid ripe crimson #C80828-#A2041D!
    sz = 256
    yy, xx = np.mgrid[0:sz, 0:sz].astype(np.float32)
    nx = (xx - sz * 0.5) / (sz * 0.5)
    ny = (yy - sz * 0.5) / (sz * 0.5)
    rr = np.sqrt(nx * nx + ny * ny)
    r_stops = [0.0, 0.11, 0.19, 0.42, 0.78, 1.0]
    r_cols = np.array([
        [255, 252, 250],  # crisp snow-white pith core
        [252, 232, 234],  # tight pith edge
        [218,  22,  48],  # immediate transition to ripe red flesh (ZERO peach-tan band!)
        [200,   8,  40],  # #C80828 vivid ripe crimson strawberry flesh
        [176,   5,  32],  # deep ruby outer flesh
        [148,   4,  24],  # rich glossy crimson outer skin
    ], dtype=np.float32)
    w_arr = np.zeros((sz, sz, 3), dtype=np.float32)
    for c in range(3):
        w_arr[:, :, c] = np.interp(np.clip(rr, 0.0, 1.0), r_stops, r_cols[:, c])
    w_img = Image.fromarray(w_arr.clip(0, 255).astype(np.uint8), mode="RGB")
    wd = ImageDraw.Draw(w_img, "RGBA")
    for a_i in range(14):
        ang = (a_i / 14.0) * math.pi * 2.0
        x0 = sz * 0.5 + math.cos(ang) * sz * 0.06
        y0 = sz * 0.5 + math.sin(ang) * sz * 0.06
        x1 = sz * 0.5 + math.cos(ang) * sz * 0.22
        y1 = sz * 0.5 + math.sin(ang) * sz * 0.22
        wd.line([(x0, y0), (x1, y1)], fill=(255, 240, 242, 135), width=1)
    for _ in range(90):
        ang = float(rng.uniform(0, math.pi * 2.0))
        rad = float(rng.uniform(0.80, 0.97)) * sz * 0.5
        sx = sz * 0.5 + math.cos(ang) * rad
        sy = sz * 0.5 + math.sin(ang) * rad
        wd.ellipse([sx - 1.3, sy - 1.3, sx + 1.3, sy + 1.3], fill=(238, 198, 96, 195))
    w_img.save(os.path.join(OUT_DIR, "strawberry_wedge_albedo.png"))


def generate_menu_glyph():
    w, h = 512, 256
    img = Image.new("RGB", (w, h), (238, 241, 246))
    d = ImageDraw.Draw(img)
    d.rectangle([14, 14, w - 14, h - 14], outline=(165, 174, 188), width=2)
    for ci, cx in enumerate([46, 278]):
        d.ellipse([cx, 34, cx + 28, 62], outline=(120, 130, 146), width=2)
        for row in range(4):
            ry = 86 + row * 34
            lw = 88 + ((row * 37 + ci * 29) % 64)
            d.rectangle([cx, ry, cx + lw, ry + 8], fill=(140, 150, 166))
            d.ellipse([cx + 168, ry, cx + 178, ry + 10], fill=(176, 184, 198))
    img.save(os.path.join(OUT_DIR, "cafe_menu_glyph.png"))


if __name__ == "__main__":
    generate_processed_cc0_textures()
    generate_train_roster()
    generate_train_plaque()
    generate_rivets()
    generate_escalator_tread()
    generate_clean_architectural_metals()
    generate_drink_textures()
    generate_menu_glyph()
    print(f"[generate_detail_textures] Generated crisp textures in {OUT_DIR} & {PROC_DIR}")
