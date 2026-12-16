"""
Blender 5.0 (bpy) + NumPy High-Fidelity Sex-Differentiated Human Skin & Outer Organs Pipeline
for VITAE Human Biology Lifecycle Simulation.

Generates museum-grade sculpted 3D human outer anatomy for both biological sexes:
  - public/assets/models/human-skin-female.glb  (+ blender/sources/human-skin-female.blend)
  - public/assets/models/human-skin-male.glb    (+ blender/sources/human-skin-male.blend)

Each asset occupies the exact Y-up coordinate space of human-anatomy.glb
(soles at y = -1.75, crown at y = +1.75, total height = 3.50 units) and contains:
  - outer_organs (root anatomical group)
    - skin_body          : Seamless unified high-res sculpted human skin (full head & face,
                           neck, sex-specific torso/breasts/pectorals/musculature, umbilicus,
                           articulated 5-finger hands, 5-toe feet) with multi-zone vascular,
                           melanin & cavity dermal vertex colors (COLOR_0)
    - outer_eyes         : Paired ivory sclera, multi-ring radial iris, obsidian pupil,
                           wet specular cornea, and sculpted skin-matched upper & lower eyelids
    - outer_ears         : Paired sculpted external auricles/pinnae (helix, antihelix, concha, tragus, lobe)
    - outer_brows_lashes : Sex-differentiated sculpted 3D eyebrows & upper lash arcs
    - outer_hair         : Sex-differentiated sculpted organic scalp hair with directional strand relief
    - outer_nails        : 20 translucent keratin nail plates (10 fingernails + 10 toenails)
"""

import math
from pathlib import Path
import numpy as np
import bpy
import bmesh
from mathutils import Vector, Euler

ROOT_DIR = Path(__file__).resolve().parent.parent
OUT_GLB_DIR = ROOT_DIR / "public" / "assets" / "models"
OUT_BLEND_DIR = ROOT_DIR / "blender" / "sources"


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def to_blender_coords(x, y, z):
    """Map Y-up anatomical coordinates (Three.js/glTF) into Blender Z-up coordinates."""
    return (x, -z, y)


def set_smooth(obj):
    if obj.type != "MESH" or not obj.data:
        return
    mesh = obj.data
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()


def create_empty(name, parent=None, location=(0, 0, 0)):
    empty = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(empty)
    empty.location = location
    if parent:
        empty.parent = parent
    return empty


def assign_material(obj, mat):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


def make_pbr_material(
    name,
    base_color=(0.80, 0.60, 0.48),
    roughness=0.50,
    metallic=0.0,
    alpha=1.0,
    coat_weight=0.0,
    coat_roughness=0.18,
    subsurface_weight=0.0,
    subsurface_scale=0.015,
    specular_ior=0.42,
    use_vertex_color=False,
):
    mat = bpy.data.materials.new(name=name)
    nt = mat.node_tree
    bsdf = nt.nodes.get("Principled BSDF")

    if use_vertex_color:
        vcol = nt.nodes.new("ShaderNodeVertexColor")
        vcol.layer_name = "Col"
        nt.links.new(vcol.outputs["Color"], bsdf.inputs["Base Color"])
    else:
        bsdf.inputs["Base Color"].default_value = (base_color[0], base_color[1], base_color[2], 1.0)

    bsdf.inputs["Roughness"].default_value = roughness
    bsdf.inputs["Metallic"].default_value = metallic
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = specular_ior
    if "Alpha" in bsdf.inputs:
        bsdf.inputs["Alpha"].default_value = alpha
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat_weight
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    if "Subsurface Weight" in bsdf.inputs and subsurface_weight > 0.0:
        bsdf.inputs["Subsurface Weight"].default_value = subsurface_weight
        if "Subsurface Scale" in bsdf.inputs:
            bsdf.inputs["Subsurface Scale"].default_value = subsurface_scale
        if "Subsurface Radius" in bsdf.inputs:
            bsdf.inputs["Subsurface Radius"].default_value = (1.0, 0.36, 0.22)
    if alpha < 0.999 and hasattr(mat, "blend_method"):
        mat.blend_method = "BLEND"
    return mat


def append_chain(elements, control_pts, radius_fn, steps=12, stiffness=2.0, negative=False):
    vecs = [Vector(p) for p in control_pts]
    cum = [0.0]
    for i in range(1, len(vecs)):
        cum.append(cum[-1] + (vecs[i] - vecs[i - 1]).length)
    total = max(1e-6, cum[-1])

    for s in range(steps + 1):
        u = s / max(1, steps)
        target_d = u * total
        idx = 0
        while idx < len(cum) - 2 and cum[idx + 1] < target_d:
            idx += 1
        seg_len = max(1e-6, cum[idx + 1] - cum[idx])
        t = (target_d - cum[idx]) / seg_len
        pt = vecs[idx].lerp(vecs[idx + 1], t)
        r = radius_fn(u) if callable(radius_fn) else radius_fn
        elements.append({
            "co": (pt.x, pt.y, pt.z),
            "radius": r,
            "stiffness": stiffness,
            "negative": negative,
        })


def build_metaball_raw(name, elements, resolution=0.018, threshold=0.36, radius_compensation=1.58):
    """
    Note: Blender ELLIPSOID metaballs use size_x/y/z as dimensionless ratios (~0.6..1.4)
    multiplied by el.radius. Keep all size ratios near 1.0 (never multiply by radius_compensation!).
    """
    mb = bpy.data.metaballs.new(name + "_mb")
    mb.resolution = resolution
    mb.render_resolution = resolution
    mb.threshold = threshold

    for spec in elements:
        el = mb.elements.new(type=spec.get("type", "BALL"))
        el.co = to_blender_coords(*spec["co"])
        el.radius = spec.get("radius", 0.1) * radius_compensation
        if "size_ratio" in spec:
            sx, sy, sz = spec["size_ratio"]
            el.size_x = sx
            el.size_y = sz
            el.size_z = sy
        el.stiffness = spec.get("stiffness", 2.0)
        if spec.get("negative", False):
            el.use_negative = True
        if "rot" in spec:
            rx, ry, rz = spec["rot"]
            el.rotation = Euler((rx, -rz, ry), "XYZ").to_quaternion()

    mb_obj = bpy.data.objects.new(name, mb)
    bpy.context.scene.collection.objects.link(mb_obj)

    bpy.ops.object.select_all(action="DESELECT")
    mb_obj.select_set(True)
    bpy.context.view_layer.objects.active = mb_obj
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.view_layer.objects.active
    obj.name = name
    return obj


def add_curve_tube(
    name,
    points_yup,
    radii=0.015,
    bevel_res=6,
    resolution_u=14,
    material=None,
    parent=None,
    closed=False,
    fill_caps=True,
):
    curve_data = bpy.data.curves.new(name + "_curve", type="CURVE")
    curve_data.dimensions = "3D"
    curve_data.resolution_u = resolution_u
    curve_data.bevel_depth = 1.0
    curve_data.bevel_resolution = bevel_res
    curve_data.use_fill_caps = fill_caps

    spline = curve_data.splines.new(type="NURBS")
    spline.points.add(len(points_yup) - 1)
    for i, pt in enumerate(points_yup):
        bx, by, bz = to_blender_coords(*pt)
        spline.points[i].co = (bx, by, bz, 1.0)
        if isinstance(radii, (list, tuple)):
            r = radii[i]
        elif callable(radii):
            r = radii(i / max(1, len(points_yup) - 1))
        else:
            r = radii
        spline.points[i].radius = r

    spline.use_endpoint_u = not closed
    spline.use_cyclic_u = closed
    spline.order_u = min(4, len(points_yup))

    obj = bpy.data.objects.new(name, curve_data)
    bpy.context.scene.collection.objects.link(obj)

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    bpy.ops.object.convert(target="MESH")
    obj = bpy.context.view_layer.objects.active
    obj.name = name

    set_smooth(obj)
    if material:
        assign_material(obj, material)
    if parent:
        obj.parent = parent
    return obj


def add_capsule_mesh(name, points_yup, radii, bevel_res=6, resolution_u=12):
    """Build a solid, rounded-tip anatomical tube/digit mesh (with spherical end caps so Voxel Remesh is watertight)."""
    parts = [
        add_curve_tube(
            name + "_shaft",
            points_yup,
            radii=radii,
            bevel_res=bevel_res,
            resolution_u=resolution_u,
            fill_caps=True,
        )
    ]
    r0 = radii(0.0) if callable(radii) else (radii[0] if isinstance(radii, (list, tuple)) else radii)
    r1 = radii(1.0) if callable(radii) else (radii[-1] if isinstance(radii, (list, tuple)) else radii)
    parts.append(_create_uv_sphere(name + "_cap0", r0 * 0.98, points_yup[0], segs=12, rings=8))
    parts.append(_create_uv_sphere(name + "_cap1", r1 * 0.98, points_yup[-1], segs=12, rings=8))
    return join_objects(parts, name)


def join_objects(objs, final_name, parent=None, material=None):
    objs = [o for o in objs if o is not None]
    if not objs:
        return None
    bpy.ops.object.select_all(action="DESELECT")
    for o in objs:
        o.select_set(True)
    bpy.context.view_layer.objects.active = objs[0]
    if len(objs) > 1:
        bpy.ops.object.join()
    merged = bpy.context.view_layer.objects.active
    merged.name = final_name
    set_smooth(merged)
    if material:
        assign_material(merged, material)
    if parent:
        merged.parent = parent
    return merged


def _create_uv_sphere(name, radius, loc_yup, scale_yup=(1, 1, 1), segs=28, rings=20, material=None, parent=None):
    mesh = bpy.data.meshes.new(name + "_mesh")
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segs, v_segments=rings, radius=radius)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = to_blender_coords(*loc_yup)
    obj.scale = (scale_yup[0], scale_yup[2], scale_yup[1])
    set_smooth(obj)
    if material:
        assign_material(obj, material)
    if parent:
        obj.parent = parent
    return obj


# =============================================================================
# SEX-DIFFERENTIATED ANATOMICAL PROFILES (Female XX vs Male XY)
# =============================================================================
SEX_PROFILES = {
    "female": {
        "stem": "human-skin-female",
        "root_name": "HumanSkinFemaleAsset",
        "is_female": True,
        # Cranium & Face (7.6-head classical proportion: head spans y = 1.29 .. 1.75)
        "head_w": 0.140,
        "jaw_w": 0.076,
        "chin_w": 0.042,
        "chin_z": 0.138,
        "brow_prom": 0.003,
        "cheek_w": 0.076,
        "cheek_z": 0.106,
        "nose_w": 0.022,
        "lip_w": 0.041,
        "lip_fullness": 1.18,
        "eye_x": 0.053,
        "eye_y": 1.498,
        "eye_z": 0.141,
        "eye_r": 0.0215,
        "ear_x": 0.142,
        # Neck & Shoulders
        "neck_r": 0.080,
        "adams_apple": 0.0,
        "trap_r": 0.098,
        "shoulder_x": 0.335,
        "shoulder_y": 0.995,
        "deltoid_r": 0.094,
        # Torso, Breasts / Pectorals, Waist, Pelvis
        "chest_w": 0.192,
        "chest_r": 0.152,
        "rib_w": 0.160,
        "rib_r": 0.128,
        "waist_w": 0.112,
        "waist_r": 0.136,
        "hip_w": 0.195,
        "hip_r": 0.172,
        "troch_x": 0.214,
        "troch_r": 0.150,
        "glute_x": 0.138,
        "glute_z": -0.090,
        "glute_r": 0.154,
        # Arms & Hands
        "bicep_r": 0.082,
        "elbow_r": 0.064,
        "forearm_r": 0.064,
        "wrist_r": 0.042,
        "hand_scale": 0.94,
        # Legs & Feet
        "hip_leg_x": 0.175,
        "thigh_r": 0.142,
        "knee_r": 0.090,
        "calf_r": 0.094,
        "ankle_r": 0.054,
        "foot_scale": 0.94,
        # Breast / Nipple landmarks (Y-up)
        "nipple_x": 0.144,
        "nipple_y": 0.728,
        "areola_r": 0.029,
        "nipple_r": 0.0085,
        "nipple_h": 0.0070,
        # Rich Natural Skin, Hair & Eye Palette
        "hair_color": (0.14, 0.078, 0.048),
        "hair_highlight": (0.28, 0.17, 0.10),
        "iris_inner": (0.48, 0.34, 0.14),
        "iris_outer": (0.12, 0.32, 0.25),
        "lip_tint": (0.68, 0.28, 0.27),
        "areola_tint": (0.58, 0.31, 0.25),
        "skin_base": (0.76, 0.54, 0.42),
    },
    "male": {
        "stem": "human-skin-male",
        "root_name": "HumanSkinMaleAsset",
        "is_female": False,
        # Cranium & Face
        "head_w": 0.150,
        "jaw_w": 0.098,
        "chin_w": 0.054,
        "chin_z": 0.148,
        "brow_prom": 0.011,
        "cheek_w": 0.082,
        "cheek_z": 0.110,
        "nose_w": 0.026,
        "lip_w": 0.045,
        "lip_fullness": 0.94,
        "eye_x": 0.055,
        "eye_y": 1.498,
        "eye_z": 0.146,
        "eye_r": 0.0210,
        "ear_x": 0.150,
        # Neck & Shoulders
        "neck_r": 0.102,
        "adams_apple": 0.011,
        "trap_r": 0.130,
        "shoulder_x": 0.402,
        "shoulder_y": 1.015,
        "deltoid_r": 0.118,
        # Torso, Pectorals, Waist, Pelvis
        "chest_w": 0.238,
        "chest_r": 0.172,
        "rib_w": 0.202,
        "rib_r": 0.150,
        "waist_w": 0.152,
        "waist_r": 0.150,
        "hip_w": 0.162,
        "hip_r": 0.158,
        "troch_x": 0.184,
        "troch_r": 0.136,
        "glute_x": 0.130,
        "glute_z": -0.070,
        "glute_r": 0.140,
        # Arms & Hands
        "bicep_r": 0.102,
        "elbow_r": 0.075,
        "forearm_r": 0.078,
        "wrist_r": 0.050,
        "hand_scale": 1.04,
        # Legs & Feet
        "hip_leg_x": 0.168,
        "thigh_r": 0.148,
        "knee_r": 0.096,
        "calf_r": 0.104,
        "ankle_r": 0.060,
        "foot_scale": 1.04,
        # Pectoral / Nipple landmarks (Y-up)
        "nipple_x": 0.186,
        "nipple_y": 0.748,
        "areola_r": 0.020,
        "nipple_r": 0.006,
        "nipple_h": 0.0040,
        # Rich Natural Skin, Hair & Eye Palette
        "hair_color": (0.10, 0.062, 0.042),
        "hair_highlight": (0.22, 0.15, 0.10),
        "iris_inner": (0.36, 0.26, 0.14),
        "iris_outer": (0.12, 0.22, 0.34),
        "lip_tint": (0.64, 0.34, 0.31),
        "areola_tint": (0.55, 0.32, 0.26),
        "skin_base": (0.73, 0.51, 0.40),
    },
}


# =============================================================================
# 1. UNIFIED HIGH-RES HUMAN SKIN BODY (HEAD + TORSO + 5-FINGER HANDS + 5-TOE FEET)
# =============================================================================
def build_skin_body_mesh(profile):
    p = profile
    is_f = p["is_female"]
    els = []

    # --- A) CRANIUM, SCULPTED HUMAN FACE & MANDIBLE (All BALL or ratio-1.0 ELLIPSOID!) ---
    hw = p["head_w"]
    els.extend([
        # Cranial vault (posterior & superior egg-shaped dome enclosing brain)
        {"co": (0.0, 1.585, -0.038), "radius": 0.156 if is_f else 0.165, "type": "ELLIPSOID", "size_ratio": (0.93, 1.06, 1.08)},
        # Forehead / frontal bone
        {"co": (0.0, 1.592, 0.032), "radius": 0.128 if is_f else 0.136, "type": "ELLIPSOID", "size_ratio": (0.96, 1.02, 0.96)},
        # Midface / maxilla core
        {"co": (0.0, 1.462, 0.028), "radius": 0.126 if is_f else 0.136, "type": "ELLIPSOID", "size_ratio": (0.94, 1.06, 0.98)},
        # Upper cheek / zygomatic fullness (refined graceful anatomical contour!)
        {"co": (-p["cheek_w"] * 0.82, 1.460, 0.072), "radius": 0.055 if is_f else 0.062},
        {"co": (p["cheek_w"] * 0.82, 1.460, 0.072), "radius": 0.055 if is_f else 0.062},
        # Lower jaw / mandible angles (refined oval on XX, squarer stronger jaw on XY)
        {"co": (-p["jaw_w"] * 0.78, 1.374, 0.022), "radius": 0.054 if is_f else 0.068},
        {"co": (p["jaw_w"] * 0.78, 1.374, 0.022), "radius": 0.054 if is_f else 0.068},
        # Oral barrel / maxilla + chin (clean smooth anterior profile!)
        {"co": (0.0, 1.392, 0.098), "radius": 0.065 if is_f else 0.071, "type": "ELLIPSOID", "size_ratio": (1.00, 0.88, 0.92)},
        {"co": (0.0, 1.326, 0.090), "radius": 0.054 if is_f else 0.065, "type": "ELLIPSOID", "size_ratio": (0.86 if is_f else 1.04, 0.85, 1.02)},
        # Crisp orbital socket depressions cleanly exposing eyes & eyelids!
        {"co": (-p["eye_x"], p["eye_y"], p["eye_z"] + 0.026), "radius": 0.032, "negative": True, "stiffness": 2.4},
        {"co": (p["eye_x"], p["eye_y"], p["eye_z"] + 0.026), "radius": 0.032, "negative": True, "stiffness": 2.4},
    ])

    # --- B) NECK, TRAPEZIUS & CLAVICLES ---
    append_chain(
        els,
        [(0.0, 1.34, -0.026), (0.0, 1.22, -0.022), (0.0, 1.11, -0.015), (0.0, 1.01, -0.010)],
        radius_fn=lambda u: p["neck_r"] * (0.94 + 0.18 * u * u),
        steps=10,
    )
    for side in (-1, 1):
        # Sternocleidomastoid subtle neck V
        append_chain(
            els,
            [(side * 0.062, 1.31, -0.028), (side * 0.048, 1.19, 0.032), (side * 0.024, 1.07, 0.092)],
            radius_fn=lambda u: (0.030 if is_f else 0.038) * (1.0 - 0.12 * u),
            steps=6,
        )
        # Trapezius slope & shoulder bridge
        append_chain(
            els,
            [(side * 0.072, 1.125, -0.045), (side * (p["shoulder_x"] * 0.56), 1.052, -0.030), (side * p["shoulder_x"], p["shoulder_y"], -0.015)],
            radius_fn=lambda u: p["trap_r"] * (0.86 + 0.14 * math.sin(u * math.pi)),
            steps=7,
        )
        # Clavicular anterior bridge
        append_chain(
            els,
            [(side * 0.04, 1.042, 0.105), (side * (p["shoulder_x"] * 0.54), 1.050, 0.086), (side * (p["shoulder_x"] * 0.94), 1.028, 0.018)],
            radius_fn=lambda u: 0.044 if is_f else 0.050,
            steps=6,
        )

    # --- C) TORSO CORE, BREASTS (XX) / PECTORALS (XY), WAIST, PELVIS & GLUTES ---
    append_chain(
        els,
        [
            (0.0, 0.98, -0.012),
            (0.0, 0.80, -0.022),
            (0.0, 0.60, -0.012),
            (0.0, 0.39, 0.008),
            (0.0, 0.18, 0.004),
            (0.0, -0.02, -0.014),
            (0.0, -0.14, -0.008),
        ],
        radius_fn=lambda u: (
            (0.152 if is_f else 0.178) if u < 0.35
            else ((0.126 if is_f else 0.150) if u < 0.65 else (0.146 if is_f else 0.152))
        ),
        steps=18,
    )

    for side in (-1, 1):
        els.extend([
            {"co": (side * p["chest_w"], 0.86, -0.012), "radius": p["chest_r"]},
            {"co": (side * p["rib_w"], 0.64, -0.006), "radius": p["rib_r"]},
            {"co": (side * p["waist_w"], 0.40, 0.006), "radius": p["waist_r"]},
            {"co": (side * (p["waist_w"] * 1.18), 0.22, 0.006), "radius": p["waist_r"] * (1.06 if is_f else 1.02)},
            {"co": (side * p["hip_w"], 0.05, -0.006), "radius": p["hip_r"]},
            {"co": (side * p["troch_x"], -0.08, -0.010), "radius": p["troch_r"]},
            {"co": (side * (0.095 if is_f else 0.105), 0.14, 0.062), "radius": 0.110 if is_f else 0.112},
            {"co": (side * (0.145 if is_f else 0.175), 0.84, -0.080), "radius": 0.112 if is_f else 0.132},
            {"co": (side * 0.072, 0.42, -0.066), "radius": 0.088 if is_f else 0.098},
            {"co": (side * p["glute_x"], -0.075, p["glute_z"]), "radius": p["glute_r"]},
            {"co": (side * (p["glute_x"] * 0.96), -0.155, p["glute_z"] + 0.010), "radius": p["glute_r"] * 0.84},
        ])

        if is_f:
            # Female Mammary Glands / Breasts (smooth natural anatomical teardrop contour!)
            els.extend([
                {"co": (side * 0.132, 0.835, 0.110), "radius": 0.104},
                {"co": (side * 0.140, 0.742, 0.166), "radius": 0.110},
                {"co": (side * 0.148, 0.716, 0.186), "radius": 0.090},
                {"co": (side * 0.205, 0.745, 0.110), "radius": 0.084},
            ])
        else:
            # Male Pectoralis Major Plates & Athletic Abdomen (using clean BALL / ratio-1.0 ELLIPSOID!)
            els.extend([
                {"co": (side * 0.145, 0.850, 0.116), "radius": 0.112, "type": "ELLIPSOID", "size_ratio": (1.18, 0.84, 0.78)},
                {"co": (side * 0.205, 0.790, 0.108), "radius": 0.098, "type": "ELLIPSOID", "size_ratio": (1.10, 0.76, 0.76)},
                {"co": (side * 0.060, 0.54, 0.098), "radius": 0.074},
                {"co": (side * 0.056, 0.38, 0.102), "radius": 0.074},
            ])

    # Intergluteal subtle rear valley (spinal furrow is sculpted silky-smooth in NumPy!)
    els.append({"co": (0.0, -0.11, -0.258 if is_f else -0.235), "radius": 0.056, "negative": True, "stiffness": 2.3})

    # --- D) ARMS (Angled gracefully clear of hips so hands & thumbs have generous space!) ---
    sx = p["shoulder_x"]
    sy = p["shoulder_y"]
    hs = p["hand_scale"]
    digit_meshes = []      # Solid high-res sculpted hands/fingers & feet/toes fused BEFORE Voxel Remesh!
    hand_landmarks = []
    foot_landmarks = []

    for side in (-1, 1):
        els.append({"co": (side * (sx + 0.030), sy - 0.015, -0.012), "radius": p["deltoid_r"]})

        arm_pts = [
            (side * (sx + 0.032), sy - 0.030, -0.012),
            (side * (sx + 0.088), 0.74, -0.022),
            (side * (sx + 0.145), 0.49, -0.035),
            (side * (sx + 0.195), 0.26, -0.005),
            (side * (sx + 0.238), 0.04, 0.022),
        ]

        def arm_rad(u):
            base = p["bicep_r"] * (1.0 - 0.52 * u)
            bicep = (0.014 if is_f else 0.024) * math.exp(-((u - 0.26) / 0.16) ** 2)
            forearm = (0.010 if is_f else 0.018) * math.exp(-((u - 0.68) / 0.14) ** 2)
            wrist_pinch = -0.006 * math.exp(-((u - 0.96) / 0.08) ** 2)
            return max(p["wrist_r"] * 0.92, base + bicep + forearm + wrist_pinch)

        append_chain(els, arm_pts, radius_fn=arm_rad, steps=18)

        # --- SCULPTED SOLID PALM + 5 SEPARATED ARTICULATED FINGERS (Guaranteed ZERO skipping!) ---
        wx = side * (sx + 0.238)
        wy = 0.04
        wz = 0.022

        # Flattened anatomical palm (built as 3 fused metacarpal cushions so palm blends seamlessly into wrist)
        for pz_off, pr in ((0.026, 0.026), (0.000, 0.028), (-0.026, 0.024)):
            digit_meshes.append(
                add_capsule_mesh(
                    f"palm_{side}_{pz_off:.2f}",
                    [
                        (wx, wy + 0.012, wz + pz_off * hs * 0.65),
                        (wx + side * 0.010, wy - 0.052 * hs, wz + pz_off * hs * 1.02),
                        (wx + side * 0.016, wy - 0.102 * hs, wz + pz_off * hs * 1.15),
                    ],
                    radii=lambda u, r0=pr: r0 * hs * (1.02 - 0.16 * u),
                    bevel_res=5,
                    resolution_u=8,
                )
            )
        # Thenar thumb muscle pad
        digit_meshes.append(
            _create_uv_sphere(
                f"thenar_{side}",
                0.027 * hs,
                (wx - side * 0.004, wy - 0.046 * hs, wz + 0.038 * hs),
                scale_yup=(0.82, 1.25, 1.05),
                segs=14,
                rings=10,
            )
        )

        # 4 Individually Sculpted Fingers (Index, Middle, Ring, Pinky) with joint contour & gentle curl!
        finger_specs = [
            ("index",  0.041, 0.118, 0.0112),
            ("middle", 0.014, 0.132, 0.0118),
            ("ring",  -0.013, 0.120, 0.0108),
            ("pinky", -0.038, 0.094, 0.0096),
        ]
        for fname, z_off, flen, frad in finger_specs:
            p0 = (wx + side * 0.016, wy - 0.098 * hs, wz + z_off * hs)
            p1 = (wx + side * 0.018, wy - (0.102 + flen * 0.44) * hs, wz + (z_off * 1.08) * hs)
            p2 = (wx + side * 0.008, wy - (0.102 + flen * 0.78) * hs, wz + (z_off * 1.10) * hs)
            p3 = (wx - side * 0.006, wy - (0.102 + flen) * hs, wz + (z_off * 1.10) * hs)
            digit_meshes.append(
                add_capsule_mesh(
                    f"finger_{side}_{fname}",
                    [p0, p1, p2, p3],
                    radii=lambda u, r0=frad: r0 * hs * (1.0 - 0.28 * u + 0.06 * math.sin(u * math.pi * 3.0) ** 2),
                    bevel_res=5,
                    resolution_u=10,
                )
            )
            tip_dir = (Vector(p3) - Vector(p2)).normalized()
            out_n = Vector((side * 0.96, 0.28, 0.0)).normalized()
            nail_pos = Vector(p2).lerp(Vector(p3), 0.70) + out_n * (frad * hs * 0.74)
            hand_landmarks.append({
                "name": f"fingernail_{'L' if side > 0 else 'R'}_{fname}",
                "pos": nail_pos,
                "dir": tip_dir,
                "out_normal": out_n,
                "width": frad * hs * 1.18,
                "length": frad * hs * 1.65,
            })

        # Sculpted Opposable Thumb
        t0 = (wx - side * 0.002, wy - 0.042 * hs, wz + 0.044 * hs)
        t1 = (wx - side * 0.016, wy - 0.088 * hs, wz + 0.075 * hs)
        t2 = (wx - side * 0.026, wy - 0.130 * hs, wz + 0.095 * hs)
        digit_meshes.append(
            add_capsule_mesh(
                f"thumb_{side}",
                [t0, t1, t2],
                radii=lambda u: 0.0138 * hs * (1.0 - 0.24 * u),
                bevel_res=5,
                resolution_u=9,
            )
        )
        t_dir = (Vector(t2) - Vector(t1)).normalized()
        t_out = Vector((side * 0.62, 0.16, 0.77)).normalized()
        hand_landmarks.append({
            "name": f"fingernail_{'L' if side > 0 else 'R'}_thumb",
            "pos": Vector(t1).lerp(Vector(t2), 0.72) + t_out * (0.0105 * hs),
            "dir": t_dir,
            "out_normal": t_out,
            "width": 0.0132 * hs,
            "length": 0.0185 * hs,
        })

    # --- E) LEGS & SCULPTED SOLID 5-TOE FEET (Soles cleanly grounded at y = -1.75!) ---
    lx = p["hip_leg_x"]
    fs = p["foot_scale"]

    for side in (-1, 1):
        leg_pts = [
            (side * (lx + 0.010), -0.09, -0.008),
            (side * (lx + 0.020), -0.38, 0.012),
            (side * (lx + 0.010), -0.66, 0.014),
            (side * lx, -0.92, 0.008),
            (side * (lx + 0.006), -1.18, -0.024),
            (side * lx, -1.46, -0.016),
            (side * lx, -1.63, -0.006),
        ]

        def leg_rad(u):
            base = p["thigh_r"] * (1.0 - 0.60 * u)
            quad = (0.016 if is_f else 0.024) * math.exp(-((u - 0.24) / 0.16) ** 2)
            knee_taper = -0.008 * math.exp(-((u - 0.54) / 0.08) ** 2)
            calf = (0.020 if is_f else 0.030) * math.exp(-((u - 0.70) / 0.10) ** 2)
            ankle_pinch = -0.010 * math.exp(-((u - 0.96) / 0.07) ** 2)
            return max(p["ankle_r"] * 0.90, base + quad + knee_taper + calf + ankle_pinch)

        append_chain(els, leg_pts, radius_fn=leg_rad, steps=22)
        els.append({"co": (side * lx, -0.90, 0.048), "radius": 0.048})
        els.append({"co": (side * (lx - 0.018), -1.16, -0.048), "radius": p["calf_r"] * 0.72})

        # Solid Sculpted Foot (Heel + Instep Arch + Forefoot Pad + 5 Separated Toes!)
        fx = side * lx
        digit_meshes.append(
            _create_uv_sphere(f"heel_{side}", 0.052 * fs, (fx, -1.696, -0.030 * fs), scale_yup=(0.94, 0.96, 1.15), segs=16, rings=12)
        )
        digit_meshes.append(
            add_capsule_mesh(
                f"foot_body_{side}",
                [
                    (fx, -1.645, -0.008 * fs),
                    (fx, -1.688, 0.035 * fs),
                    (fx + side * 0.004, -1.706, 0.095 * fs),
                    (fx + side * 0.008, -1.716, 0.148 * fs),
                ],
                radii=lambda u: (0.048 - 0.012 * u) * fs,
                bevel_res=6,
                resolution_u=10,
            )
        )
        # Forefoot medial & lateral metatarsal pads
        digit_meshes.append(
            _create_uv_sphere(f"ball_med_{side}", 0.032 * fs, (fx - side * 0.024 * fs, -1.720, 0.145 * fs), scale_yup=(1.05, 0.84, 1.30), segs=14, rings=10)
        )
        digit_meshes.append(
            _create_uv_sphere(f"ball_lat_{side}", 0.028 * fs, (fx + side * 0.034 * fs, -1.722, 0.130 * fs), scale_yup=(1.05, 0.82, 1.25), segs=14, rings=10)
        )

        # 5 Individually Sculpted Toes
        toe_specs = [
            ("hallux", -0.034, 0.158, 0.056, 0.0155),
            ("toe2",   -0.008, 0.160, 0.054, 0.0112),
            ("toe3",    0.014, 0.154, 0.046, 0.0102),
            ("toe4",    0.033, 0.144, 0.038, 0.0094),
            ("toe5",    0.049, 0.132, 0.030, 0.0086),
        ]
        for tname, tx_off, tz_start, tlen, trad in toe_specs:
            tp0 = (fx + side * tx_off * fs, -1.726, tz_start * fs)
            tp1 = (fx + side * (tx_off + 0.003) * fs, -1.730, (tz_start + tlen * 0.55) * fs)
            tp2 = (fx + side * (tx_off + 0.006) * fs, -1.734, (tz_start + tlen) * fs)
            digit_meshes.append(
                add_capsule_mesh(
                    f"toe_{side}_{tname}",
                    [tp0, tp1, tp2],
                    radii=lambda u, r0=trad: r0 * fs * (1.0 - 0.22 * u),
                    bevel_res=4,
                    resolution_u=7,
                )
            )
            tdir = (Vector(tp2) - Vector(tp1)).normalized()
            foot_landmarks.append({
                "name": f"toenail_{'L' if side > 0 else 'R'}_{tname}",
                "pos": Vector(tp1).lerp(Vector(tp2), 0.65) + Vector((0.0, trad * fs * 0.78, 0.0)),
                "dir": tdir,
                "out_normal": Vector((0.0, 1.0, 0.0)),
                "width": trad * fs * 1.12,
                "length": trad * fs * 1.28,
            })

    # Convert metaball core -> join all solid sculpted hands/fingers/feet/toes -> Voxel Remesh into ONE seamless body!
    core_obj = build_metaball_raw("skin_body", els, resolution=0.020, threshold=0.36, radius_compensation=1.58)
    obj = join_objects([core_obj] + digit_meshes, "skin_body")

    rem = obj.modifiers.new("Remesh", "REMESH")
    rem.mode = "VOXEL"
    rem.voxel_size = 0.0066   # Ultra-crisp ~3.3 mm anatomical precision across face, fingers & toes!
    rem.use_smooth_shade = True

    sm = obj.modifiers.new("Smooth", "SMOOTH")
    sm.factor = 0.50
    sm.iterations = 6

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    for mod in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=mod.name)

    # Apply precision NumPy anatomical sculpting (nose, nostrils, lips, philtrum, eyelids, clavicles, breasts, abs, navel, back)
    sculpt_anatomical_details_numpy(obj, profile)

    # Curvature-preserving decimate to ~42k verts (dense on face/fingers/toes/breasts, light on flat limbs!)
    n_verts = len(obj.data.vertices)
    if n_verts > 44000:
        dec = obj.modifiers.new("Decimate", "DECIMATE")
        dec.decimate_type = "COLLAPSE"
        dec.ratio = 42000.0 / n_verts
        dec.use_collapse_triangulate = False
        bpy.ops.object.modifier_apply(modifier=dec.name)

    normalize_body_grounding(obj)
    obj.data.validate(verbose=False)
    set_smooth(obj)
    bake_human_skin_colors(obj, profile)

    return obj, hand_landmarks, foot_landmarks


def normalize_body_grounding(obj):
    """Ensure the flat soles of the feet rest cleanly at y = -1.75 (Blender Z = -1.75)."""
    mesh = obj.data
    n = len(mesh.vertices)
    co = np.empty(n * 3, dtype=np.float32)
    mesh.vertices.foreach_get("co", co)
    co = co.reshape((n, 3))

    min_z = float(co[:, 2].min())
    co[:, 2] += (-1.75 - min_z)
    sole_mask = co[:, 2] < -1.742
    co[sole_mask, 2] = -1.75 + (co[sole_mask, 2] + 1.75) * 0.25

    mesh.vertices.foreach_set("co", co.ravel())
    mesh.update()


# =============================================================================
# 2. NUMPY PRECISION ANATOMICAL SCULPTING PASS
# =============================================================================
def sculpt_anatomical_details_numpy(obj, profile):
    p = profile
    is_f = p["is_female"]
    mesh = obj.data
    mesh.update()

    n = len(mesh.vertices)
    co_b = np.empty(n * 3, dtype=np.float32)
    no_b = np.empty(n * 3, dtype=np.float32)
    mesh.vertices.foreach_get("co", co_b)
    mesh.vertices.foreach_get("normal", no_b)
    co_b = co_b.reshape((n, 3))
    no_b = no_b.reshape((n, 3))

    # Blender Z-up -> Anatomical Y-up
    x = co_b[:, 0].copy()
    y = co_b[:, 2].copy()
    z = -co_b[:, 1].copy()

    nx = no_b[:, 0].copy()
    ny = no_b[:, 2].copy()
    nz = -no_b[:, 1].copy()

    disp = np.zeros(n, dtype=np.float32)
    dz_direct = np.zeros(n, dtype=np.float32)
    dy_direct = np.zeros(n, dtype=np.float32)

    front_mask = np.clip(nz * 1.4, 0.0, 1.0)
    back_mask = np.clip(-nz * 1.4, 0.0, 1.0)

    # --- 1) FACIAL FINE SCULPTING (Crisp lifelike human features!) ---
    face_mask = (y > 1.27) & (z > 0.04)
    if np.any(face_mask):
        fx = x[face_mask]
        fy = y[face_mask]
        fz = z[face_mask]
        f_front = front_mask[face_mask]
        fd = np.zeros_like(fx)
        fdz = np.zeros_like(fx)
        fdy = np.zeros_like(fx)

        # Supraorbital brow ridge
        brow_arch_y = 1.534 + 0.008 * np.exp(-((np.abs(fx) - 0.052) / 0.036) ** 2)
        brow_g = np.exp(-(((fy - brow_arch_y) / 0.017) ** 2 + (fx / 0.095) ** 2))
        fdz += p["brow_prom"] * brow_g * f_front

        # Crisp nasal bridge, nasal tip, alae (wings), and recessed dark nostrils
        bridge_y = np.exp(-((fy - 1.466) / 0.032) ** 2) * (fy > 1.425)
        bridge_x = np.exp(-(fx / (0.013 if is_f else 0.016)) ** 2)
        fdz += (0.025 if is_f else 0.031) * bridge_y * bridge_x * f_front

        tip_g = np.exp(-((fx / (0.016 if is_f else 0.019)) ** 2 + ((fy - 1.430) / 0.014) ** 2)) * (fz > 0.11)
        fdz += (0.027 if is_f else 0.032) * tip_g * f_front

        ala_x = p["nose_w"]
        ala_g = np.exp(-(((np.abs(fx) - ala_x) / 0.011) ** 2 + ((fy - 1.422) / 0.010) ** 2)) * (fz > 0.11)
        fd += (0.0085 if is_f else 0.0105) * ala_g

        nostril_g = np.exp(-(((np.abs(fx) - ala_x * 0.56) / 0.0072) ** 2 + ((fy - 1.414) / 0.0062) ** 2)) * (fz > 0.12)
        fd -= 0.012 * nostril_g
        fdy += 0.005 * nostril_g

        # Philtrum groove
        philtrum_g = np.exp(-((fx / 0.0085) ** 2 + ((fy - 1.402) / 0.011) ** 2)) * (fz > 0.11)
        fd -= 0.0040 * philtrum_g * f_front

        # Upper Lip (Cupid's bow) + Lower Lip + Oral Fissure
        lw = p["lip_w"]
        lf = p["lip_fullness"]
        bow_y = 1.384 + 0.0038 * np.exp(-((np.abs(fx) - 0.012) / 0.010) ** 2) - 0.0045 * (fx / lw) ** 2
        upper_lip = np.exp(-(((fy - bow_y) / 0.0076) ** 2 + (fx / lw) ** 4)) * (fz > 0.10)
        lower_lip_y = 1.365 + 0.003 * (fx / lw) ** 2
        lower_lip = np.exp(-(((fy - lower_lip_y) / 0.0088) ** 2 + (fx / (lw * 0.88)) ** 4)) * (fz > 0.10)

        fissure_y = 1.374 + 0.0018 * np.cos(np.clip(fx / lw, -1, 1) * math.pi)
        fissure = np.exp(-(((fy - fissure_y) / 0.0036) ** 2 + (fx / (lw * 1.04)) ** 4)) * (fz > 0.10)

        fdz += 0.0115 * lf * upper_lip * f_front
        fdz += 0.0125 * lf * lower_lip * f_front
        fdz -= 0.0095 * fissure * f_front

        corner_g = np.exp(-(((np.abs(fx) - lw * 1.02) / 0.008) ** 2 + ((fy - 1.374) / 0.007) ** 2)) * (fz > 0.10)
        fd -= 0.0045 * corner_g * f_front

        # Labiomental crease + sculpted chin
        lm_crease = np.exp(-((fx / 0.032) ** 2 + ((fy - 1.345) / 0.0085) ** 2)) * (fz > 0.10)
        fdz -= 0.0055 * lm_crease * f_front
        chin_bump = np.exp(-((fx / (0.026 if is_f else 0.036)) ** 2 + ((fy - 1.318) / 0.018) ** 2)) * (fz > 0.09)
        fdz += (0.0065 if is_f else 0.0115) * chin_bump * f_front

        disp[face_mask] += fd
        dz_direct[face_mask] += fdz
        dy_direct[face_mask] += fdy

    # --- 2) NECK: ADAM'S APPLE (XY), SUPRASTERNAL NOTCH & SOFT CLAVICLES ---
    if p["adams_apple"] > 0.0:
        adams_g = np.exp(-((x / 0.018) ** 2 + ((y - 1.215) / 0.018) ** 2)) * (z > 0.04) * front_mask
        dz_direct += p["adams_apple"] * adams_g

    notch_g = np.exp(-((x / 0.028) ** 2 + ((y - 1.055) / 0.024) ** 2)) * (z > 0.06) * front_mask
    disp -= 0.009 * notch_g

    clav_y = 1.052 + 0.012 * np.sin(np.clip(np.abs(x) / 0.30, 0, 1) * math.pi * 0.85)
    clav_g = (
        np.exp(-((y - clav_y) / 0.022) ** 2)
        * (np.abs(x) > 0.035)
        * (np.abs(x) < (0.30 if is_f else 0.36))
        * (z > 0.03)
        * front_mask
    )
    disp += (0.0055 if is_f else 0.0070) * clav_g

    # --- 3) CHEST: FEMALE BREASTS vs MALE PECTORALS & ATHLETIC ABDOMEN (Silky Organic Transitions!) ---
    if is_f:
        cleav_g = np.exp(-((x / 0.028) ** 2 + ((y - 0.745) / 0.088) ** 2)) * (z > 0.08) * front_mask
        disp -= 0.009 * cleav_g

        imf_y = 0.625 + 0.024 * ((np.abs(x) - 0.145) / 0.12) ** 2
        imf_g = (
            np.exp(-((y - imf_y) / 0.022) ** 2)
            * np.exp(-((np.abs(x) - 0.145) / 0.095) ** 2)
            * (z > 0.08)
            * front_mask
        )
        disp -= 0.011 * imf_g
    else:
        # Soft organic central sternal cleft & curved lower pectoral shadow
        stern_g = np.exp(-((x / 0.028) ** 2 + ((y - 0.825) / 0.095) ** 2)) * (z > 0.09) * front_mask
        disp -= 0.0075 * stern_g

        pec_y = 0.712 + 0.018 * ((np.abs(x) - 0.165) / 0.13) ** 2
        pec_g = (
            np.exp(-((y - pec_y) / 0.026) ** 2)
            * np.exp(-((np.abs(x) - 0.170) / 0.125) ** 2)
            * (z > 0.09)
            * front_mask
        )
        disp -= 0.0085 * pec_g

        # Soft natural rectus abdominis & oblique V-line
        linea_g = np.exp(-((x / 0.022) ** 2)) * (y > 0.29) * (y < 0.68) * (z > 0.09) * front_mask
        disp -= 0.0045 * linea_g
        for ab_y in (0.60, 0.48, 0.36):
            ab_block = np.exp(-(((np.abs(x) - 0.058) / 0.044) ** 2 + ((y - ab_y) / 0.044) ** 2)) * (z > 0.09) * front_mask
            disp += 0.0045 * ab_block

        v_y = 0.24 - (0.20 - np.abs(x)) * 1.15
        v_g = np.exp(-((y - v_y) / 0.024) ** 2) * (np.abs(x) > 0.045) * (np.abs(x) < 0.22) * (z > 0.06) * front_mask
        disp -= 0.0045 * v_g

    # Anatomical Nipples & Areolae relief
    nip_g = (
        np.exp(-(((np.abs(x) - p["nipple_x"]) / p["nipple_r"]) ** 2 + ((y - p["nipple_y"]) / p["nipple_r"]) ** 2))
        * (z > 0.11)
        * front_mask
    )
    areola_g = (
        np.exp(-(((np.abs(x) - p["nipple_x"]) / p["areola_r"]) ** 2 + ((y - p["nipple_y"]) / p["areola_r"]) ** 2))
        * (z > 0.11)
        * front_mask
    )
    disp += p["nipple_h"] * nip_g + (p["nipple_h"] * 0.20) * areola_g

    # --- 4) UMBILICUS (NAVEL), SILKY DORSAL SPINAL FURROW & SOFT GLUTEAL FOLD ---
    navel_dimple = np.exp(-((x / 0.015) ** 2 + ((y - 0.282) / 0.019) ** 2)) * (z > 0.08) * front_mask
    navel_rim = np.exp(-((x / 0.026) ** 2 + ((y - 0.296) / 0.013) ** 2)) * (z > 0.08) * front_mask
    disp += 0.0025 * navel_rim - 0.012 * navel_dimple

    # Continuous ripple-free dorsal spinal furrow
    spine_env = np.clip((y - 0.08) / 0.16, 0.0, 1.0) * np.clip((0.98 - y) / 0.14, 0.0, 1.0)
    spine_furrow = np.exp(-((x / 0.032) ** 2)) * spine_env * (z < -0.05) * back_mask
    disp -= 0.009 * spine_furrow

    venus_g = np.exp(-(((np.abs(x) - 0.064) / 0.022) ** 2 + ((y - 0.065) / 0.022) ** 2)) * (z < -0.06) * back_mask
    disp -= 0.0045 * venus_g

    # Soft natural curved infragluteal fold (never a harsh slot!)
    ig_y = -0.225 + 0.028 * ((np.abs(x) - 0.138) / 0.12) ** 2
    ig_g = (
        np.exp(-((y - ig_y) / 0.030) ** 2)
        * np.exp(-((np.abs(x) - 0.135) / 0.095) ** 2)
        * (z < -0.04)
        * back_mask
    )
    disp -= (0.0065 if is_f else 0.0050) * ig_g

    x += nx * disp
    y += ny * disp + dy_direct
    z += nz * disp + dz_direct

    co_b[:, 0] = x
    co_b[:, 1] = -z
    co_b[:, 2] = y
    mesh.vertices.foreach_set("co", co_b.ravel())
    mesh.update()


# =============================================================================
# 3. MULTI-ZONE ANATOMICAL HUMAN SKIN COLORING + CAVITY AO (COLOR_0 VERTEX COLORS)
# =============================================================================
def _compute_discrete_curvature(mesh):
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.verts.ensure_lookup_table()
    bm.normal_update()

    edge_lens = [e.calc_length() for e in bm.edges]
    avg_edge = sum(edge_lens) / max(1, len(edge_lens))
    inv_scale = 1.0 / max(1e-5, avg_edge)

    curv = np.zeros(len(bm.verts), dtype=np.float32)
    for i, v in enumerate(bm.verts):
        if not v.link_edges:
            continue
        avg_nb = Vector((0.0, 0.0, 0.0))
        for e in v.link_edges:
            avg_nb += e.other_vert(v).co
        avg_nb /= len(v.link_edges)
        curv[i] = (v.co - avg_nb).dot(v.normal) * inv_scale
    bm.free()
    return curv


def bake_human_skin_colors(obj, profile):
    p = profile
    mesh = obj.data
    n = len(mesh.vertices)

    co_b = np.empty(n * 3, dtype=np.float32)
    no_b = np.empty(n * 3, dtype=np.float32)
    mesh.vertices.foreach_get("co", co_b)
    mesh.vertices.foreach_get("normal", no_b)
    co_b = co_b.reshape((n, 3))
    no_b = no_b.reshape((n, 3))

    x = co_b[:, 0]
    y = co_b[:, 2]
    z = -co_b[:, 1]
    nz = -no_b[:, 1]
    front = np.clip(nz * 1.4, 0.0, 1.0)

    curv = _compute_discrete_curvature(mesh)

    base = np.array(p["skin_base"], dtype=np.float32)
    col = np.tile(base, (n, 1))

    # Subtle 3D multi-octave dermal micro-grain (organic skin variation)
    grain = (
        np.sin(x * 78.0 + y * 53.0) * np.cos(z * 67.0 - y * 41.0) * 0.5
        + np.sin(x * 163.0 - z * 149.0 + y * 127.0) * 0.35
        + np.cos(x * 29.0 + y * 19.0 + z * 23.0) * 0.45
    )
    col *= (1.0 + grain[:, None] * 0.016)

    # Curvature cavity AO (warm subsurface sienna in skin folds, soft warm cream on convexities)
    c_val = np.clip(curv * 9.5, -1.0, 1.0)
    valley_col = base * np.array([0.62, 0.44, 0.38], dtype=np.float32)
    ridge_col = np.minimum(1.0, base * np.array([1.06, 1.04, 1.02], dtype=np.float32))

    neg = np.clip(-c_val, 0.0, 1.0)[:, None]
    pos = np.clip(c_val, 0.0, 1.0)[:, None]
    col = col * (1.0 - neg * 0.52) + valley_col * (neg * 0.52)
    col = col * (1.0 - pos * 0.14) + ridge_col * (pos * 0.14)

    # Regional vascular rosy dermal flush (cheeks, nose tip, knees, elbows, hands)
    flush_col = base * np.array([1.06, 0.78, 0.72], dtype=np.float32)
    cheek_flush = np.exp(-(((np.abs(x) - 0.072) / 0.048) ** 2 + ((y - 1.448) / 0.036) ** 2)) * (z > 0.06) * front
    nose_flush = np.exp(-((x / 0.025) ** 2 + ((y - 1.430) / 0.024) ** 2)) * (z > 0.12) * front
    knee_flush = np.exp(-(((np.abs(x) - p["hip_leg_x"]) / 0.065) ** 2 + ((y + 0.91) / 0.065) ** 2)) * front
    elbow_flush = np.exp(-(((np.abs(x) - (p["shoulder_x"] + 0.145)) / 0.06) ** 2 + ((y - 0.49) / 0.06) ** 2))
    hand_flush = np.clip((-y + 0.02) / 0.16, 0.0, 1.0) * (np.abs(x) > p["shoulder_x"] + 0.16) * (y < 0.04) * (y > -0.32)
    flush_w = np.clip(cheek_flush * 0.36 + nose_flush * 0.26 + knee_flush * 0.20 + elbow_flush * 0.16 + hand_flush * 0.16, 0.0, 0.46)[:, None]
    col = col * (1.0 - flush_w) + flush_col * flush_w

    # Vermilion Lips
    lw = p["lip_w"]
    bow_y = 1.384 + 0.0038 * np.exp(-((np.abs(x) - 0.012) / 0.010) ** 2) - 0.0045 * (x / lw) ** 2
    lip_upper = np.exp(-(((y - bow_y) / 0.0092) ** 2 + (x / (lw * 0.96)) ** 4))
    lip_lower = np.exp(-(((y - 1.364) / 0.0106) ** 2 + (x / (lw * 0.88)) ** 4))
    lip_mask = np.clip((lip_upper + lip_lower) * 1.12, 0.0, 1.0) * (z > 0.105) * front
    lip_col = np.array(p["lip_tint"], dtype=np.float32)
    col = col * (1.0 - lip_mask[:, None] * 0.80) + lip_col * (lip_mask[:, None] * 0.80)

    # Dark oral fissure crease & recessed nostrils
    fissure = np.exp(-(((y - 1.374) / 0.0034) ** 2 + (x / (lw * 1.00)) ** 4)) * (z > 0.11) * front
    nostril = np.exp(-(((np.abs(x) - p["nose_w"] * 0.56) / 0.0076) ** 2 + ((y - 1.414) / 0.0066) ** 2)) * (z > 0.12)
    dark_cav = np.clip(fissure * 0.48 + nostril * 0.68, 0.0, 0.74)[:, None]
    col *= (1.0 - dark_cav)

    # Areola & Nipple Melanin Pigmentation
    dist_nip = np.sqrt((np.abs(x) - p["nipple_x"]) ** 2 + (y - p["nipple_y"]) ** 2)
    areola_m = np.clip(1.0 - (dist_nip / p["areola_r"]) ** 2.4, 0.0, 1.0) * (z > 0.11) * front
    nipple_m = np.clip(1.0 - (dist_nip / (p["nipple_r"] * 1.35)) ** 2.0, 0.0, 1.0) * (z > 0.11) * front
    areola_col = np.array(p["areola_tint"], dtype=np.float32)
    nip_col = areola_col * 0.80
    col = col * (1.0 - areola_m[:, None] * 0.76) + areola_col * (areola_m[:, None] * 0.76)
    col = col * (1.0 - nipple_m[:, None] * 0.44) + nip_col * (nipple_m[:, None] * 0.44)

    # Umbilicus (navel) & subtle orbital/under-chin soft shadow
    navel_ao = np.exp(-((x / 0.016) ** 2 + ((y - 0.282) / 0.020) ** 2)) * (z > 0.08) * front
    chin_neck_ao = np.exp(-((x / 0.085) ** 2 + ((y - 1.295) / 0.030) ** 2)) * (z > 0.01) * (z < 0.12)
    soft_ao = np.clip(navel_ao * 0.38 + chin_neck_ao * 0.16, 0.0, 0.50)[:, None]
    col *= (1.0 - soft_ao)

    col = np.clip(col, 0.0, 1.0)
    if "Col" in mesh.color_attributes:
        mesh.color_attributes.remove(mesh.color_attributes["Col"])
    attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")

    n_loops = len(mesh.loops)
    loop_vidx = np.empty(n_loops, dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", loop_vidx)

    rgba = np.ones((n_loops, 4), dtype=np.float32)
    rgba[:, :3] = col[loop_vidx]
    attr.data.foreach_set("color", rgba.ravel())

    mesh.color_attributes.active_color = attr
    mesh.color_attributes.render_color_index = mesh.color_attributes.find("Col")
    mesh.update()


# =============================================================================
# 4. DEDICATED EXTERNAL SENSORY & INTEGUMENTARY ORGANS
# =============================================================================
def _bake_solid_color_attribute(obj, rgb_fn_or_tuple):
    mesh = obj.data
    n = len(mesh.vertices)
    co_b = np.empty(n * 3, dtype=np.float32)
    mesh.vertices.foreach_get("co", co_b)
    co_b = co_b.reshape((n, 3))

    if callable(rgb_fn_or_tuple):
        rgb = np.clip(rgb_fn_or_tuple(co_b), 0.0, 1.0)
    else:
        rgb = np.tile(np.array(rgb_fn_or_tuple, dtype=np.float32), (n, 1))

    if "Col" in mesh.color_attributes:
        mesh.color_attributes.remove(mesh.color_attributes["Col"])
    attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
    n_loops = len(mesh.loops)
    loop_vidx = np.empty(n_loops, dtype=np.int32)
    mesh.loops.foreach_get("vertex_index", loop_vidx)

    rgba = np.ones((n_loops, 4), dtype=np.float32)
    rgba[:, :3] = rgb[loop_vidx]
    attr.data.foreach_set("color", rgba.ravel())
    mesh.color_attributes.active_color = attr
    mesh.color_attributes.render_color_index = mesh.color_attributes.find("Col")
    mesh.update()


def build_outer_eyes(profile, parent, mat_skin, mat_sclera, mat_iris, mat_pupil, mat_cornea):
    """Build paired lifelike human eyes (sclera, radial multi-ring iris, dark pupil, crystal cornea, snug eyelids)."""
    p = profile
    eyes_grp = create_empty("outer_eyes", parent=parent)
    r = p["eye_r"]

    for side in (-1, 1):
        tag = "L" if side > 0 else "R"
        cx = side * p["eye_x"]
        cy = p["eye_y"]
        cz = p["eye_z"]

        # 1. Warm ivory sclera globe
        _create_uv_sphere(f"eye_sclera_{tag}", r, (cx, cy, cz), segs=26, rings=18, material=mat_sclera, parent=eyes_grp)

        # 2. Multi-ring radial iris disc with crisp dark limbal ring!
        iris = _create_uv_sphere(
            f"eye_iris_{tag}",
            r * 0.58,
            (cx, cy, cz + r * 0.84),
            scale_yup=(1.0, 1.0, 0.20),
            segs=28,
            rings=14,
            material=mat_iris,
            parent=eyes_grp,
        )
        inner_c = np.array(p["iris_inner"], dtype=np.float32)
        outer_c = np.array(p["iris_outer"], dtype=np.float32)
        limbal_c = np.array([0.025, 0.035, 0.05], dtype=np.float32)

        def iris_color_fn(co_local, _in=inner_c, _out=outer_c, _lim=limbal_c, _ir=r * 0.58):
            rad = np.sqrt(co_local[:, 0] ** 2 + co_local[:, 2] ** 2) / max(1e-5, _ir)
            ang = np.arctan2(co_local[:, 2], co_local[:, 0])
            fibers = 0.5 + 0.5 * np.sin(ang * 24.0 + rad * 5.0) * np.cos(ang * 11.0)
            t = np.clip((rad - 0.24) / 0.54, 0.0, 1.0)[:, None]
            c = _in * (1.0 - t) + _out * t
            c *= (0.85 + 0.28 * fibers[:, None])
            limbal = np.clip((rad - 0.78) / 0.20, 0.0, 1.0)[:, None]
            return c * (1.0 - limbal * 0.84) + _lim * (limbal * 0.84)

        _bake_solid_color_attribute(iris, iris_color_fn)

        # 3. Deep jet-black pupil cleanly visible in front of iris center (NO opaque veil over it!)
        _create_uv_sphere(
            f"eye_pupil_{tag}",
            r * 0.27,
            (cx, cy, cz + r * 0.96),
            scale_yup=(1.0, 1.0, 0.16),
            segs=18,
            rings=10,
            material=mat_pupil,
            parent=eyes_grp,
        )

        # 4. Tiny crisp corneal catchlight lens ring (fully transmissive glass in Cycles!)
        _create_uv_sphere(
            f"eye_cornea_{tag}",
            r * 0.56,
            (cx, cy, cz + r * 0.86),
            scale_yup=(1.0, 1.0, 0.36),
            segs=24,
            rings=12,
            material=mat_cornea,
            parent=eyes_grp,
        )

        # 5. Sculpted Skin-Matched Upper & Lower Eyelids wrapping snugly over top of sclera (calm natural gaze!)
        lid_w = r * 1.24
        upper_pts = [
            (cx - side * lid_w * 0.94, cy - r * 0.05, cz + r * 0.36),
            (cx - side * lid_w * 0.34, cy + r * 0.56, cz + r * 0.88),
            (cx + side * lid_w * 0.32, cy + r * 0.54, cz + r * 0.86),
            (cx + side * lid_w * 0.98, cy + r * 0.04, cz + r * 0.32),
        ]
        ulid = add_curve_tube(
            f"eyelid_upper_{tag}",
            upper_pts,
            radii=lambda u: r * (0.20 + 0.24 * math.sin(u * math.pi)),
            bevel_res=6,
            resolution_u=14,
            material=mat_skin,
            parent=eyes_grp,
        )
        _bake_solid_color_attribute(ulid, tuple(c * 0.90 for c in p["skin_base"]))

        # Upper orbital crease hood seamlessly covering the superior sclera
        hood_pts = [
            (cx - side * lid_w * 0.92, cy + r * 0.26, cz + r * 0.34),
            (cx - side * lid_w * 0.28, cy + r * 0.84, cz + r * 0.78),
            (cx + side * lid_w * 0.34, cy + r * 0.82, cz + r * 0.74),
            (cx + side * lid_w * 0.96, cy + r * 0.32, cz + r * 0.28),
        ]
        uhood = add_curve_tube(
            f"eyelid_hood_{tag}",
            hood_pts,
            radii=lambda u: r * (0.22 + 0.22 * math.sin(u * math.pi)),
            bevel_res=5,
            resolution_u=12,
            material=mat_skin,
            parent=eyes_grp,
        )
        _bake_solid_color_attribute(uhood, tuple(c * 0.95 for c in p["skin_base"]))

        lower_pts = [
            (cx - side * lid_w * 0.92, cy - r * 0.08, cz + r * 0.38),
            (cx - side * lid_w * 0.30, cy - r * 0.48, cz + r * 0.86),
            (cx + side * lid_w * 0.32, cy - r * 0.46, cz + r * 0.84),
            (cx + side * lid_w * 0.96, cy + r * 0.00, cz + r * 0.34),
        ]
        llid = add_curve_tube(
            f"eyelid_lower_{tag}",
            lower_pts,
            radii=lambda u: r * (0.16 + 0.16 * math.sin(u * math.pi)),
            bevel_res=6,
            resolution_u=14,
            material=mat_skin,
            parent=eyes_grp,
        )
        _bake_solid_color_attribute(llid, tuple(c * 0.94 for c in p["skin_base"]))

    return eyes_grp


def build_outer_ears(profile, parent, mat_skin):
    """Build paired sculpted external auricles/pinnae seamlessly seated against the temporal cranium."""
    p = profile
    ears_grp = create_empty("outer_ears", parent=parent)
    ex = p["ear_x"] - 0.008  # Seated snugly against the full cranial side wall!
    ey = 1.466
    ez = -0.024

    for side in (-1, 1):
        tag = "L" if side > 0 else "R"
        ear_els = []
        helix_pts = [
            (side * (ex + 0.000), ey + 0.018, ez + 0.020),
            (side * (ex + 0.009), ey + 0.056, ez + 0.006),
            (side * (ex + 0.022), ey + 0.048, ez - 0.026),
            (side * (ex + 0.024), ey + 0.008, ez - 0.036),
            (side * (ex + 0.017), ey - 0.034, ez - 0.022),
            (side * (ex + 0.009), ey - 0.052, ez + 0.002),
        ]
        append_chain(ear_els, helix_pts, radius_fn=lambda u: 0.0085 + 0.004 * (u > 0.78), steps=14, stiffness=2.2)

        antihelix_pts = [
            (side * (ex + 0.005), ey + 0.032, ez - 0.006),
            (side * (ex + 0.012), ey + 0.005, ez - 0.018),
            (side * (ex + 0.009), ey - 0.026, ez - 0.008),
        ]
        append_chain(ear_els, antihelix_pts, radius_fn=0.0082, steps=8)
        ear_els.append({"co": (side * (ex + 0.004), ey - 0.012, ez + 0.016), "radius": 0.0095})
        ear_els.append({"co": (side * (ex + 0.016), ey - 0.004, ez - 0.002), "radius": 0.013, "negative": True, "stiffness": 2.4})

        ear_obj = build_metaball_raw(f"ear_{tag}", ear_els, resolution=0.0065, threshold=0.35, radius_compensation=1.45)
        rem = ear_obj.modifiers.new("Remesh", "REMESH")
        rem.mode = "VOXEL"
        rem.voxel_size = 0.0042
        rem.use_smooth_shade = True
        sm = ear_obj.modifiers.new("Smooth", "SMOOTH")
        sm.factor = 0.48
        sm.iterations = 5
        bpy.ops.object.select_all(action="DESELECT")
        ear_obj.select_set(True)
        bpy.context.view_layer.objects.active = ear_obj
        for mod in list(ear_obj.modifiers):
            bpy.ops.object.modifier_apply(modifier=mod.name)

        set_smooth(ear_obj)
        curv = _compute_discrete_curvature(ear_obj.data)
        base = np.array(p["skin_base"], dtype=np.float32) * np.array([1.02, 0.90, 0.86], dtype=np.float32)
        val_c = base * np.array([0.58, 0.42, 0.36], dtype=np.float32)
        c_t = np.clip(-curv * 10.0, 0.0, 1.0)[:, None]
        ear_rgb = base * (1.0 - c_t * 0.60) + val_c * (c_t * 0.60)

        mesh = ear_obj.data
        attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")
        l_idx = np.empty(len(mesh.loops), dtype=np.int32)
        mesh.loops.foreach_get("vertex_index", l_idx)
        rgba = np.ones((len(mesh.loops), 4), dtype=np.float32)
        rgba[:, :3] = np.clip(ear_rgb[l_idx], 0.0, 1.0)
        attr.data.foreach_set("color", rgba.ravel())
        mesh.color_attributes.active_color = attr
        mesh.color_attributes.render_color_index = mesh.color_attributes.find("Col")
        mesh.update()

        assign_material(ear_obj, mat_skin)
        ear_obj.parent = ears_grp

    return ears_grp


def _project_to_front_skin(skin_obj, x_yup, y_yup, z_offset=0.003, fallback_z=0.165):
    """Raycast from anterior +Z onto skin_body so eyebrows sit 100% flush on the brow ridge!"""
    orig = Vector(to_blender_coords(x_yup, y_yup, 0.55))
    direction = Vector((0.0, 1.0, 0.0))  # +Y in Blender == -Z in Y-up!
    hit, loc, _norm, _idx = skin_obj.ray_cast(orig, direction)
    if hit:
        return (loc.x, loc.z, -loc.y + z_offset)
    return (x_yup, y_yup, fallback_z)


def build_outer_brows_lashes(profile, parent, mat_hair, mat_lash, skin_obj):
    """Build sex-differentiated sculpted 3D eyebrows (raycast flush onto brow ridge!) and upper eyelashes."""
    p = profile
    is_f = p["is_female"]
    grp = create_empty("outer_brows_lashes", parent=parent)
    r = p["eye_r"]

    for side in (-1, 1):
        tag = "L" if side > 0 else "R"
        cx = side * p["eye_x"]
        cy = p["eye_y"]
        cz = p["eye_z"]

        brow_xy = [
            (side * 0.022, cy + (0.036 if is_f else 0.032)),
            (side * 0.048, cy + (0.043 if is_f else 0.036)),
            (side * 0.074, cy + (0.042 if is_f else 0.035)),
            (side * 0.095, cy + (0.033 if is_f else 0.028)),
        ]
        brow_pts = [_project_to_front_skin(skin_obj, bx, by, z_offset=0.0025) for bx, by in brow_xy]
        brow_r = 0.0044 if is_f else 0.0068
        brow = add_curve_tube(
            f"eyebrow_{tag}",
            brow_pts,
            radii=lambda u, br=brow_r: br * (0.35 + 0.72 * math.sin(u * math.pi * 0.88 + 0.12)) * (1.0 - 0.58 * u * u),
            bevel_res=4,
            resolution_u=12,
            material=mat_hair,
            parent=grp,
        )
        _bake_solid_color_attribute(brow, p["hair_color"])

        lid_w = r * 1.22
        lash_pts = [
            (cx - side * lid_w * 0.86, cy - r * 0.02, cz + r * 0.48),
            (cx - side * lid_w * 0.25, cy + r * 0.38, cz + r * 1.04),
            (cx + side * lid_w * 0.35, cy + r * 0.38, cz + r * 1.02),
            (cx + side * lid_w * 0.94, cy + r * 0.04, cz + r * 0.44),
        ]
        add_curve_tube(
            f"eyelash_{tag}",
            lash_pts,
            radii=lambda u: (0.0034 if is_f else 0.0026) * (0.35 + 0.65 * math.sin(u * math.pi)),
            bevel_res=3,
            resolution_u=12,
            material=mat_lash,
            parent=grp,
        )

    return grp


def build_outer_hair(profile, parent, mat_hair):
    """
    Build sleek, sculpted organic scalp hair (Voxel-Remeshed + Smooth + NumPy fine directional strands)
    wrapping naturally over the crown down to an authentic forehead hairline at y ~ 1.60!
      - Female (XX): Swept-back layered anatomical hair with natural soft central parting & occipital bun.
      - Male (XY)  : Clean sculpted short layered hair with natural hairline, temple tapers & crown volume.
    """
    p = profile
    is_f = p["is_female"]
    hair_grp = create_empty("outer_hair", parent=parent)

    hair_els = []
    if is_f:
        hair_els.extend([
            # Full cranial cap covering crown, top forehead hairline & occiput cleanly!
            {"co": (0.0, 1.652, -0.025), "radius": 0.168, "type": "ELLIPSOID", "size_ratio": (1.00, 0.96, 1.12)},
            {"co": (0.0, 1.662, 0.055), "radius": 0.132, "type": "ELLIPSOID", "size_ratio": (1.02, 0.82, 0.88)},
            {"co": (0.0, 1.555, -0.095), "radius": 0.145, "type": "ELLIPSOID", "size_ratio": (1.02, 1.00, 0.96)},
            # Graceful side temples sweeping back above ears
            {"co": (-0.112, 1.605, 0.015), "radius": 0.088},
            {"co": (0.112, 1.605, 0.015), "radius": 0.088},
            {"co": (-0.125, 1.535, -0.055), "radius": 0.072},
            {"co": (0.125, 1.535, -0.055), "radius": 0.072},
            # Sculpted occipital low chignon / bun!
            {"co": (0.0, 1.490, -0.242), "radius": 0.076, "type": "ELLIPSOID", "size_ratio": (1.08, 0.96, 0.88)},
            {"co": (0.0, 1.492, -0.192), "radius": 0.058},
            # Carve clean rounded forehead & face opening (leaves hairline gracefully at y ~ 1.60!)
            {"co": (0.0, 1.485, 0.168), "radius": 0.145, "negative": True, "stiffness": 2.4},
            {"co": (0.0, 1.385, 0.065), "radius": 0.145, "negative": True, "stiffness": 2.4},
        ])
    else:
        hair_els.extend([
            # Full cranial cap covering crown & authentic male hairline at y ~ 1.61!
            {"co": (0.0, 1.662, -0.018), "radius": 0.175, "type": "ELLIPSOID", "size_ratio": (1.00, 0.92, 1.12)},
            {"co": (0.0, 1.672, 0.058), "radius": 0.136, "type": "ELLIPSOID", "size_ratio": (1.02, 0.78, 0.88)},
            {"co": (0.0, 1.555, -0.092), "radius": 0.148, "type": "ELLIPSOID", "size_ratio": (1.02, 1.00, 0.94)},
            {"co": (-0.118, 1.612, 0.018), "radius": 0.088},
            {"co": (0.118, 1.612, 0.018), "radius": 0.088},
            {"co": (-0.128, 1.532, -0.052), "radius": 0.070},
            {"co": (0.128, 1.532, -0.052), "radius": 0.070},
            # Neat tapered nape
            {"co": (0.0, 1.448, -0.122), "radius": 0.090, "type": "ELLIPSOID", "size_ratio": (1.08, 0.72, 0.66)},
            # Carve clean masculine forehead & subtle temple contour
            {"co": (0.0, 1.488, 0.175), "radius": 0.148, "negative": True, "stiffness": 2.5},
            {"co": (0.0, 1.388, 0.068), "radius": 0.150, "negative": True, "stiffness": 2.5},
            {"co": (-0.095, 1.592, 0.135), "radius": 0.048, "negative": True, "stiffness": 2.4},
            {"co": (0.095, 1.592, 0.135), "radius": 0.048, "negative": True, "stiffness": 2.4},
        ])

    hair_mesh = build_metaball_raw("scalp_hair", hair_els, resolution=0.010, threshold=0.36, radius_compensation=1.42)
    rem = hair_mesh.modifiers.new("Remesh", "REMESH")
    rem.mode = "VOXEL"
    rem.voxel_size = 0.0055
    rem.use_smooth_shade = True
    sm = hair_mesh.modifiers.new("Smooth", "SMOOTH")
    sm.factor = 0.48
    sm.iterations = 5

    bpy.ops.object.select_all(action="DESELECT")
    hair_mesh.select_set(True)
    bpy.context.view_layer.objects.active = hair_mesh
    for mod in list(hair_mesh.modifiers):
        bpy.ops.object.modifier_apply(modifier=mod.name)

    # Fine silky combed hair-strand relief in NumPy
    mesh = hair_mesh.data
    n = len(mesh.vertices)
    co_b = np.empty(n * 3, dtype=np.float32)
    no_b = np.empty(n * 3, dtype=np.float32)
    mesh.vertices.foreach_get("co", co_b)
    mesh.vertices.foreach_get("normal", no_b)
    co_b = co_b.reshape((n, 3))
    no_b = no_b.reshape((n, 3))

    x = co_b[:, 0]
    y = co_b[:, 2]
    z = -co_b[:, 1]
    nx, ny, nz = no_b[:, 0], no_b[:, 2], -no_b[:, 1]

    az = np.arctan2(x, y - 1.48)
    strand_waves = (
        np.sin(az * (64.0 if is_f else 72.0) + z * 10.0) * 0.0012
        + np.sin(az * 128.0 - y * 16.0) * 0.0006
    )
    if is_f:
        part_groove = np.exp(-((x / 0.010) ** 2)) * (y > 1.61) * (z > -0.10) * 0.0040
        strand_waves -= part_groove
        in_bun = (z < -0.195)
        bun_ang = np.arctan2(y - 1.490, x)
        bun_rad = np.sqrt(x ** 2 + (y - 1.490) ** 2)
        strand_waves[in_bun] = np.sin(bun_rad[in_bun] * 145.0 + bun_ang[in_bun] * 3.0) * 0.0022

    co_b[:, 0] = x + nx * strand_waves
    co_b[:, 1] = -(z + nz * strand_waves)
    co_b[:, 2] = y + ny * strand_waves
    mesh.vertices.foreach_set("co", co_b.ravel())
    mesh.update()

    # Optimize hair triangle count cleanly
    if len(mesh.vertices) > 12000:
        dec = hair_mesh.modifiers.new("Decimate", "DECIMATE")
        dec.ratio = 10000.0 / len(mesh.vertices)
        bpy.ops.object.modifier_apply(modifier=dec.name)

    mesh.validate(verbose=False)
    set_smooth(hair_mesh)

    # Bake directional strand highlight & root depth vertex colors
    curv = _compute_discrete_curvature(hair_mesh.data)
    hc = np.array(p["hair_color"], dtype=np.float32)
    hi = np.array(p["hair_highlight"], dtype=np.float32)
    lo = hc * 0.42

    def hair_col_fn(co_local):
        c = np.clip(curv * 11.0, -1.0, 1.0)
        neg = np.clip(-c, 0.0, 1.0)[:, None]
        pos = np.clip(c, 0.0, 1.0)[:, None]
        rgb = np.tile(hc, (len(co_local), 1))
        rgb = rgb * (1.0 - neg * 0.62) + lo * (neg * 0.62)
        rgb = rgb * (1.0 - pos * 0.58) + hi * (pos * 0.58)
        return rgb

    _bake_solid_color_attribute(hair_mesh, hair_col_fn)
    assign_material(hair_mesh, mat_hair)
    hair_mesh.parent = hair_grp
    return hair_grp


def build_outer_nails(hand_landmarks, foot_landmarks, parent, mat_nail):
    """Build 20 translucent curved keratin nail plates seated accurately on every finger & toe."""
    nails_grp = create_empty("outer_nails", parent=parent)
    nail_objs = []

    for lm in hand_landmarks + foot_landmarks:
        mesh = bpy.data.meshes.new(lm["name"] + "_mesh")
        bm = bmesh.new()
        bmesh.ops.create_uvsphere(bm, u_segments=12, v_segments=8, radius=1.0)
        bm.to_mesh(mesh)
        bm.free()

        obj = bpy.data.objects.new(lm["name"], mesh)
        bpy.context.scene.collection.objects.link(obj)

        d_vec = lm["dir"].normalized()
        n_vec = lm["out_normal"].normalized()
        t_vec = d_vec.cross(n_vec).normalized()
        n_vec = t_vec.cross(d_vec).normalized()

        w = lm["width"] * 0.52
        l = lm["length"] * 0.50
        thick = lm["width"] * 0.14
        pos = lm["pos"]

        for v in mesh.vertices:
            arc = -0.24 * (v.co.x ** 2) * thick * 3.0
            p_yup = pos + t_vec * (v.co.x * w) + d_vec * (v.co.y * l) + n_vec * (v.co.z * thick + arc)
            v.co = Vector(to_blender_coords(p_yup.x, p_yup.y, p_yup.z))
        mesh.update()
        nail_objs.append(obj)

    join_objects(nail_objs, "keratin_nails", parent=nails_grp, material=mat_nail)
    return nails_grp


# =============================================================================
# MASTER BUILDER FOR A GIVEN SEX PROFILE ("female" OR "male")
# =============================================================================
def build_sex_skin_asset(sex_key):
    profile = SEX_PROFILES[sex_key]
    clear_scene()

    root = create_empty(profile["root_name"])
    outer_grp = create_empty("outer_organs", parent=root)

    mat_skin = make_pbr_material(
        f"Mat_HumanSkin_{sex_key}",
        roughness=0.50,
        metallic=0.0,
        coat_weight=0.08,
        coat_roughness=0.48,
        subsurface_weight=0.38,
        subsurface_scale=0.016,
        specular_ior=0.42,
        use_vertex_color=True,
    )
    mat_sclera = make_pbr_material(
        f"Mat_EyeSclera_{sex_key}",
        base_color=(0.94, 0.91, 0.88),
        roughness=0.14,
        coat_weight=0.85,
        coat_roughness=0.05,
    )
    mat_iris = make_pbr_material(
        f"Mat_EyeIris_{sex_key}",
        roughness=0.18,
        coat_weight=0.65,
        coat_roughness=0.06,
        use_vertex_color=True,
    )
    mat_pupil = make_pbr_material(
        f"Mat_EyePupil_{sex_key}",
        base_color=(0.005, 0.005, 0.008),
        roughness=0.10,
        specular_ior=0.12,
    )
    mat_cornea = make_pbr_material(
        f"Mat_EyeCornea_{sex_key}",
        base_color=(1.0, 1.0, 1.0),
        roughness=0.02,
        alpha=0.04,
        coat_weight=1.0,
        coat_roughness=0.02,
    )
    cornea_bsdf = mat_cornea.node_tree.nodes.get("Principled BSDF")
    if cornea_bsdf and "Transmission Weight" in cornea_bsdf.inputs:
        cornea_bsdf.inputs["Transmission Weight"].default_value = 1.0
        cornea_bsdf.inputs["IOR"].default_value = 1.376
    mat_hair = make_pbr_material(
        f"Mat_ScalpHair_{sex_key}",
        roughness=0.42,
        metallic=0.02,
        coat_weight=0.26,
        coat_roughness=0.28,
        use_vertex_color=True,
    )
    mat_lash = make_pbr_material(
        f"Mat_Eyelashes_{sex_key}",
        base_color=(0.05, 0.035, 0.025),
        roughness=0.45,
    )
    mat_nail = make_pbr_material(
        f"Mat_KeratinNails_{sex_key}",
        base_color=(0.90, 0.74, 0.68),
        roughness=0.18,
        coat_weight=0.72,
        coat_roughness=0.12,
    )

    skin_obj, hand_lms, foot_lms = build_skin_body_mesh(profile)
    assign_material(skin_obj, mat_skin)
    skin_obj.parent = outer_grp

    build_outer_eyes(profile, outer_grp, mat_skin, mat_sclera, mat_iris, mat_pupil, mat_cornea)
    build_outer_ears(profile, outer_grp, mat_skin)
    build_outer_brows_lashes(profile, outer_grp, mat_hair, mat_lash, skin_obj)
    build_outer_hair(profile, outer_grp, mat_hair)
    build_outer_nails(hand_lms, foot_lms, outer_grp, mat_nail)

    OUT_GLB_DIR.mkdir(parents=True, exist_ok=True)
    OUT_BLEND_DIR.mkdir(parents=True, exist_ok=True)

    stem = profile["stem"]
    blend_path = OUT_BLEND_DIR / f"{stem}.blend"
    glb_path = OUT_GLB_DIR / f"{stem}.glb"

    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path))
    bpy.ops.export_scene.gltf(
        filepath=str(glb_path),
        export_format="GLB",
        export_yup=True,
        export_apply=True,
        export_normals=True,
        export_materials="EXPORT",
    )
    return glb_path, blend_path


def build_all_sex_skins():
    results = []
    for sex_key in ("female", "male"):
        glb_path, blend_path = build_sex_skin_asset(sex_key)
        results.append((SEX_PROFILES[sex_key]["stem"], glb_path, blend_path))
    return results


def main():
    print(f"Blender {bpy.app.version_string} — Sculpting high-fidelity sex-differentiated outer organs & human skin...\n")
    for stem, glb_path, blend_path in build_all_sex_skins():
        glb_kb = glb_path.stat().st_size / 1024.0
        blend_kb = blend_path.stat().st_size / 1024.0
        print(f"  ✓ {stem + '.glb':28s} {glb_kb:7.1f} KB  |  source: {blend_path.name} ({blend_kb:7.1f} KB)")
    print("\nHigh-fidelity sex-differentiated skin & outer-organ pipeline completed successfully.")


if __name__ == "__main__":
    main()
