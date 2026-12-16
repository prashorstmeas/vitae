"""
Blender 5.0 (bpy) Sculpting, Cavity-Baking & glTF 2.0 Asset Pipeline
for VITAE Human Biology Lifecycle Simulation.

Generates studio-grade 3D biological assets with:
  - High-resolution sculpted organic anatomy (Metaballs + Voxel Remesh + Smooth + Subdivision Surface)
  - Sculpted human facial features, musculature, cranial skull, folded cortical brain (gyri/sulci),
    4-chamber heart + great vessels + coronaries, multi-lobed lungs + ringed trachea,
    bi-lobed liver, retroperitoneal kidneys + ureters, articulated spine + ribcage + pelvis
  - Per-vertex geometric curvature / cavity AO shading baked directly into glTF COLOR_0 vertex colors
    so every sulcus, muscle contour, rib groove, and chamber crease pops with rich 3D depth in WebGL
  - Exported to public/assets/models/*.glb AND native editable blender/sources/*.blend
"""

import math
from pathlib import Path
import bpy
import bmesh
from mathutils import Vector, Euler

ROOT_DIR = Path(__file__).resolve().parent.parent
OUT_GLB_DIR = ROOT_DIR / "public" / "assets" / "models"
OUT_BLEND_DIR = ROOT_DIR / "blender" / "sources"


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def set_smooth(obj):
    if obj.type != "MESH" or not obj.data:
        return
    mesh = obj.data
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()


def bake_cavity_vertex_colors(
    obj,
    base_col=(0.8, 0.8, 0.8),
    valley_col=(0.25, 0.25, 0.35),
    ridge_col=(1.0, 1.0, 1.0),
    contrast=18.0,
):
    """
    Compute per-vertex discrete mean curvature (signed Laplacian projection onto vertex normal)
    using bmesh and bake rich cavity/ridge shading into a Blender Color Attribute (`Col`).
    Automatically exported as glTF COLOR_0 and rendered in Three.js with vertexColors!
    """
    if obj.type != "MESH" or not obj.data or len(obj.data.vertices) < 8:
        return

    mesh = obj.data
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bm.verts.ensure_lookup_table()
    bm.normal_update()

    # Estimate characteristic edge length so curvature is scale-invariant across organs
    edge_lens = [e.calc_length() for e in bm.edges]
    avg_edge = sum(edge_lens) / max(1, len(edge_lens))
    inv_scale = 1.0 / max(1e-5, avg_edge)

    curvatures = []
    for v in bm.verts:
        if not v.link_edges:
            curvatures.append(0.0)
            continue
        avg_neighbor = Vector((0.0, 0.0, 0.0))
        for e in v.link_edges:
            avg_neighbor += e.other_vert(v).co
        avg_neighbor /= len(v.link_edges)
        laplacian = v.co - avg_neighbor
        # Positive = convex ridge/gyrus; Negative = concave valley/sulcus
        c = laplacian.dot(v.normal) * inv_scale
        curvatures.append(c)

    bm.free()

    # Write directly to Blender 5.0's native Color Attribute (`Col`) so glTF 2.0 exports exact COLOR_0 values
    if "Col" in mesh.color_attributes:
        mesh.color_attributes.remove(mesh.color_attributes["Col"])
    attr = mesh.color_attributes.new(name="Col", type="BYTE_COLOR", domain="CORNER")

    vb = Vector(base_col)
    vv = Vector(valley_col)
    vr = Vector(ridge_col)

    for poly in mesh.polygons:
        for loop_idx in poly.loop_indices:
            v_idx = mesh.loops[loop_idx].vertex_index
            c = curvatures[v_idx] * contrast
            t = max(-1.0, min(1.0, c))
            col = vb.lerp(vv, -t) if t < 0.0 else vb.lerp(vr, t)
            attr.data[loop_idx].color = (col.x, col.y, col.z, 1.0)

    mesh.color_attributes.active_color = attr
    mesh.color_attributes.render_color_index = mesh.color_attributes.find("Col")
    mesh.update()


def make_pbr_material(
    name,
    base_color=(0.8, 0.8, 0.8),
    emissive=(0.0, 0.0, 0.0),
    emissive_strength=0.0,
    roughness=0.30,
    metallic=0.04,
    alpha=1.0,
    coat_weight=0.0,
    coat_roughness=0.14,
    use_vertex_color=False,
):
    mat = bpy.data.materials.new(name=name)
    if not mat.use_nodes:
        mat.use_nodes = True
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
    if "Emission Color" in bsdf.inputs:
        bsdf.inputs["Emission Color"].default_value = (emissive[0], emissive[1], emissive[2], 1.0)
        bsdf.inputs["Emission Strength"].default_value = emissive_strength
    if "Alpha" in bsdf.inputs:
        bsdf.inputs["Alpha"].default_value = alpha
    if "Coat Weight" in bsdf.inputs:
        bsdf.inputs["Coat Weight"].default_value = coat_weight
        bsdf.inputs["Coat Roughness"].default_value = coat_roughness
    if alpha < 0.999 and hasattr(mat, "blend_method"):
        mat.blend_method = "BLEND"
    return mat


def assign_material(obj, mat):
    if obj.data.materials:
        obj.data.materials[0] = mat
    else:
        obj.data.materials.append(mat)


def create_empty(name, parent=None, location=(0, 0, 0)):
    empty = bpy.data.objects.new(name, None)
    bpy.context.scene.collection.objects.link(empty)
    empty.location = location
    if parent:
        empty.parent = parent
    return empty


def to_blender_coords(x, y, z):
    """Map Y-up anatomical coordinates (Three.js/glTF) into Blender Z-up coordinates."""
    return (x, -z, y)


def append_metaball_chain(elements, control_pts, radius_fn, steps=12, stiffness=2.0, negative=False):
    vecs = [Vector(p) for p in control_pts]
    cum = [0.0]
    for i in range(1, len(vecs)):
        cum.append(cum[-1] + (vecs[i] - vecs[i - 1]).length)
    total = max(1e-6, cum[-1])

    for s in range(steps + 1):
        u = s / steps
        target_d = u * total
        idx = 0
        while idx < len(cum) - 2 and cum[idx + 1] < target_d:
            idx += 1
        seg_len = max(1e-6, cum[idx + 1] - cum[idx])
        t = (target_d - cum[idx]) / seg_len
        pt = vecs[idx].lerp(vecs[idx + 1], t)
        r = radius_fn(u) if callable(radius_fn) else radius_fn
        elements.append({"co": (pt.x, pt.y, pt.z), "radius": r, "stiffness": stiffness, "negative": negative})


def add_metaball_mesh(
    name,
    elements,
    resolution=0.04,
    threshold=0.30,
    radius_compensation=1.82,
    remesh_voxel=None,
    smooth_iters=8,
    subsurf_levels=0,
    displace_cfg=None,
    cavity_colors=None,
    material=None,
    parent=None,
):
    mb = bpy.data.metaballs.new(name + "_mb")
    mb.resolution = resolution
    mb.render_resolution = resolution
    mb.threshold = threshold

    for spec in elements:
        el = mb.elements.new(type=spec.get("type", "BALL"))
        el.co = to_blender_coords(*spec["co"])
        el.radius = spec.get("radius", 0.1) * radius_compensation
        if "size" in spec:
            sx, sy, sz = spec["size"]
            el.size_x, el.size_y, el.size_z = sx, sz, sy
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

    if remesh_voxel:
        rem = obj.modifiers.new("Remesh", "REMESH")
        rem.mode = "VOXEL"
        rem.voxel_size = remesh_voxel
        rem.use_smooth_shade = True

    if smooth_iters > 0:
        sm = obj.modifiers.new("Smooth", "SMOOTH")
        sm.factor = 0.52
        sm.iterations = smooth_iters

    if subsurf_levels > 0:
        sub = obj.modifiers.new("Subsurf", "SUBSURF")
        sub.levels = subsurf_levels
        sub.render_levels = subsurf_levels

    if displace_cfg:
        tex = bpy.data.textures.new(name + "_tex", type=displace_cfg.get("tex_type", "STUCCI"))
        if hasattr(tex, "noise_scale"):
            tex.noise_scale = displace_cfg.get("noise_scale", 0.08)
        if hasattr(tex, "noise_depth"):
            tex.noise_depth = displace_cfg.get("noise_depth", 3)
        if hasattr(tex, "turbulence"):
            tex.turbulence = displace_cfg.get("turbulence", 6.0)
        disp = obj.modifiers.new("Displace", "DISPLACE")
        disp.texture = tex
        disp.strength = displace_cfg.get("strength", 0.015)
        disp.mid_level = displace_cfg.get("mid_level", 0.5)

    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    for mod in list(obj.modifiers):
        bpy.ops.object.modifier_apply(modifier=mod.name)

    set_smooth(obj)
    if cavity_colors:
        bake_cavity_vertex_colors(obj, **cavity_colors)
    if material:
        assign_material(obj, material)
    if parent:
        obj.parent = parent
    return obj


def add_curve_tube(
    name,
    points_yup,
    radii=0.02,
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


def add_uv_sphere(
    name,
    radius=0.1,
    location=(0, 0, 0),
    scale=(1, 1, 1),
    segments=32,
    rings=20,
    displace_cfg=None,
    cavity_colors=None,
    material=None,
    parent=None,
):
    mesh = bpy.data.meshes.new(name + "_mesh")
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=segments, v_segments=rings, radius=radius)
    bm.to_mesh(mesh)
    bm.free()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = to_blender_coords(*location)
    obj.scale = (scale[0], scale[2], scale[1])

    if displace_cfg:
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        tex = bpy.data.textures.new(name + "_tex", type=displace_cfg.get("tex_type", "CLOUDS"))
        if hasattr(tex, "noise_scale"):
            tex.noise_scale = displace_cfg.get("noise_scale", 0.25)
        disp = obj.modifiers.new("Displace", "DISPLACE")
        disp.texture = tex
        disp.strength = displace_cfg.get("strength", 0.015)
        bpy.ops.object.modifier_apply(modifier=disp.name)

    set_smooth(obj)
    if cavity_colors:
        bake_cavity_vertex_colors(obj, **cavity_colors)
    if material:
        assign_material(obj, material)
    if parent:
        obj.parent = parent
    return obj


def save_and_export(stem_name):
    OUT_GLB_DIR.mkdir(parents=True, exist_ok=True)
    OUT_BLEND_DIR.mkdir(parents=True, exist_ok=True)

    blend_path = OUT_BLEND_DIR / f"{stem_name}.blend"
    glb_path = OUT_GLB_DIR / f"{stem_name}.glb"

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


# =============================================================================
# ASSET 1: ZYGOTE & BLASTOCYST (Weeks 0–2)
# =============================================================================
def build_zygote_blastocyst():
    clear_scene()
    root = create_empty("ZygoteBlastocystAsset")

    mat_zona = make_pbr_material(
        "Mat_ZonaPellucida",
        base_color=(0.30, 0.78, 0.99),
        emissive=(0.04, 0.26, 0.45),
        emissive_strength=0.45,
        roughness=0.10,
        alpha=0.22,
        coat_weight=0.95,
    )
    mat_corona = make_pbr_material(
        "Mat_CoronaRadiata",
        base_color=(0.98, 0.78, 0.35),
        emissive=(0.55, 0.30, 0.05),
        emissive_strength=0.35,
        roughness=0.35,
        alpha=0.55,
    )
    mat_cyto = make_pbr_material(
        "Mat_Cytoplasm",
        base_color=(0.14, 0.56, 0.88),
        emissive=(0.02, 0.25, 0.52),
        emissive_strength=0.30,
        roughness=0.22,
        alpha=0.34,
    )
    mat_mat_pn = make_pbr_material(
        "Mat_PronucleusMaternal",
        emissive=(0.58, 0.14, 0.92),
        emissive_strength=0.85,
        roughness=0.16,
        use_vertex_color=True,
    )
    mat_pat_pn = make_pbr_material(
        "Mat_PronucleusPaternal",
        emissive=(0.04, 0.58, 0.94),
        emissive_strength=0.85,
        roughness=0.16,
        use_vertex_color=True,
    )
    mat_sperm = make_pbr_material(
        "Mat_Spermatozoa",
        base_color=(0.95, 0.98, 1.0),
        emissive=(0.32, 0.80, 1.0),
        emissive_strength=0.70,
        roughness=0.14,
    )
    mat_blasto = make_pbr_material(
        "Mat_Blastomere",
        emissive=(0.02, 0.42, 0.72),
        emissive_strength=0.35,
        roughness=0.18,
        alpha=0.84,
        coat_weight=0.70,
        use_vertex_color=True,
    )
    mat_nuc = make_pbr_material(
        "Mat_Nucleus",
        base_color=(0.94, 0.82, 1.0),
        emissive=(0.68, 0.22, 0.98),
        emissive_strength=0.95,
        roughness=0.15,
    )
    mat_troph = make_pbr_material(
        "Mat_Trophoblast",
        base_color=(0.28, 0.62, 0.98),
        emissive=(0.08, 0.26, 0.78),
        emissive_strength=0.38,
        roughness=0.20,
        alpha=0.72,
    )
    mat_icm = make_pbr_material(
        "Mat_InnerCellMass",
        emissive=(0.52, 0.22, 0.96),
        emissive_strength=0.78,
        roughness=0.16,
        use_vertex_color=True,
    )

    # Refractive sculpted Zona Pellucida with porous micro-texture
    add_uv_sphere(
        "zona_pellucida",
        radius=1.06,
        segments=52,
        rings=36,
        displace_cfg={"tex_type": "STUCCI", "noise_scale": 0.16, "strength": 0.022},
        material=mat_zona,
        parent=root,
    )

    # 1. Pronuclei & Fertilization Group
    pn_group = create_empty("pronuclei_group", parent=root)
    add_uv_sphere(
        "zygote_cytoplasm",
        radius=0.84,
        segments=42,
        rings=30,
        displace_cfg={"tex_type": "CLOUDS", "noise_scale": 0.42, "strength": 0.024},
        material=mat_cyto,
        parent=pn_group,
    )
    # Radiant golden Corona Radiata cumulus cells haloing the oocyte
    golden = math.pi * (3.0 - math.sqrt(5.0))
    for i in range(28):
        y = 1.0 - (i / 27.0) * 2.0
        rr = math.sqrt(max(0.0, 1.0 - y * y))
        th = golden * i
        d = 1.18 + (i % 3) * 0.06
        add_uv_sphere(
            f"corona_cell_{i}",
            radius=0.062 + (i % 4) * 0.012,
            location=(math.cos(th) * rr * d, y * d, math.sin(th) * rr * d),
            segments=12,
            rings=8,
            material=mat_corona,
            parent=pn_group,
        )

    # Sculpted chromatin-textured Maternal & Paternal Pronuclei
    add_uv_sphere(
        "pronucleus_maternal",
        radius=0.25,
        location=(-0.27, 0.04, 0.02),
        segments=32,
        rings=24,
        displace_cfg={"tex_type": "STUCCI", "noise_scale": 0.075, "strength": 0.028},
        cavity_colors={"base_col": (0.78, 0.45, 0.99), "valley_col": (0.28, 0.06, 0.52), "ridge_col": (0.98, 0.85, 1.0), "contrast": 14.0},
        material=mat_mat_pn,
        parent=pn_group,
    )
    add_uv_sphere(
        "pronucleus_paternal",
        radius=0.25,
        location=(0.27, -0.04, -0.02),
        segments=32,
        rings=24,
        displace_cfg={"tex_type": "STUCCI", "noise_scale": 0.075, "strength": 0.028},
        cavity_colors={"base_col": (0.20, 0.78, 0.99), "valley_col": (0.03, 0.25, 0.55), "ridge_col": (0.82, 0.97, 1.0), "contrast": 14.0},
        material=mat_pat_pn,
        parent=pn_group,
    )

    # 10 Sleek 3D Spermatozoa converging on the Zona Pellucida
    sperm_group = create_empty("spermatozoa_group", parent=pn_group)
    for i in range(10):
        theta = (i / 10.0) * math.tau
        phi = math.pi * 0.26 + (i % 4) * 0.26
        dir_v = Vector((math.sin(phi) * math.cos(theta), math.cos(phi), math.sin(phi) * math.sin(theta)))
        up_ref = Vector((0, 1, 0)) if abs(dir_v.y) < 0.9 else Vector((1, 0, 0))
        tan1 = dir_v.cross(up_ref).normalized()
        tan2 = dir_v.cross(tan1).normalized()

        add_uv_sphere(
            f"sperm_head_{i}",
            radius=0.064,
            location=tuple(dir_v * 1.13),
            segments=16,
            rings=12,
            material=mat_sperm,
            parent=sperm_group,
        )
        tail_pts = []
        for k in range(14):
            f = k / 13.0
            wave = math.sin(f * math.tau * 2.0 + i) * 0.068 * f
            wave2 = math.cos(f * math.tau * 1.4 + i) * 0.036 * f
            p = dir_v * (1.16 + f * 0.80) + tan1 * wave + tan2 * wave2
            tail_pts.append(tuple(p))
        add_curve_tube(
            f"sperm_tail_{i}",
            tail_pts,
            radii=lambda u: 0.022 * (1.0 - 0.82 * u),
            bevel_res=4,
            resolution_u=10,
            material=mat_sperm,
            parent=sperm_group,
        )

    # 2. Morula 16-cell cluster (cavity-baked blastomeres + glowing nucleoli)
    morula_group = create_empty("morula_group", parent=root)
    for i in range(16):
        y = 1.0 - (i / 15.0) * 2.0
        r_ring = math.sqrt(max(0.0, 1.0 - y * y))
        th = golden * i
        dist = 0.25 if i < 4 else 0.52
        pos = (math.cos(th) * r_ring * dist, y * dist, math.sin(th) * r_ring * dist)
        cell_empty = create_empty(f"blastomere_{i}", parent=morula_group, location=to_blender_coords(*pos))
        add_uv_sphere(
            f"blasto_membrane_{i}",
            radius=0.28,
            segments=24,
            rings=18,
            displace_cfg={"tex_type": "CLOUDS", "noise_scale": 0.22, "strength": 0.026},
            cavity_colors={"base_col": (0.38, 0.82, 0.99), "valley_col": (0.06, 0.30, 0.62), "ridge_col": (0.85, 0.97, 1.0), "contrast": 12.0},
            material=mat_blasto,
            parent=cell_empty,
        )
        add_uv_sphere(f"blasto_nucleus_{i}", radius=0.095, segments=14, rings=10, material=mat_nuc, parent=cell_empty)

    # 3. Blastocyst (trophoblast shell + cavity-baked pluripotent Inner Cell Mass)
    blast_group = create_empty("blastocyst_group", parent=root)
    for i in range(42):
        y = 1.0 - (i / 41.0) * 2.0
        r_ring = math.sqrt(max(0.0, 1.0 - y * y))
        th = golden * i
        pos = (math.cos(th) * r_ring * 0.82, y * 0.82, math.sin(th) * r_ring * 0.82)
        add_uv_sphere(f"troph_{i}", radius=0.155, location=pos, segments=14, rings=10, material=mat_troph, parent=blast_group)

    icm_els = []
    for i in range(16):
        a = golden * i
        spread = 0.07 + (i % 4) * 0.085
        icm_els.append({
            "co": (-0.28 + math.cos(a) * spread, 0.28 + math.sin(a) * spread * 0.72, math.sin(a * 1.7) * spread * 0.78),
            "radius": 0.13,
        })
    add_metaball_mesh(
        "inner_cell_mass",
        icm_els,
        resolution=0.034,
        smooth_iters=5,
        cavity_colors={"base_col": (0.76, 0.48, 0.99), "valley_col": (0.30, 0.08, 0.56), "ridge_col": (0.96, 0.84, 1.0), "contrast": 14.0},
        material=mat_icm,
        parent=blast_group,
    )

    return save_and_export("zygote-blastocyst")


# =============================================================================
# ASSET 2: CARNEGIE-STAGE SCULPTED 3D EMBRYO (Weeks 2–8)
# =============================================================================
def build_embryo():
    clear_scene()
    root = create_empty("EmbryoAsset")

    mat_sac = make_pbr_material(
        "Mat_AmnioticSac",
        base_color=(0.45, 0.52, 0.98),
        emissive=(0.12, 0.14, 0.45),
        emissive_strength=0.22,
        roughness=0.08,
        alpha=0.12,
        coat_weight=0.95,
    )
    mat_embryo = make_pbr_material(
        "Mat_EmbryoTissue",
        emissive=(0.24, 0.10, 0.50),
        emissive_strength=0.25,
        roughness=0.24,
        alpha=0.82,
        coat_weight=0.55,
        use_vertex_color=True,
    )
    mat_neural = make_pbr_material(
        "Mat_NeuralTube",
        base_color=(0.78, 0.48, 1.0),
        emissive=(0.62, 0.20, 0.96),
        emissive_strength=0.92,
        roughness=0.20,
    )
    mat_somite = make_pbr_material(
        "Mat_Somites",
        base_color=(0.88, 0.92, 1.0),
        emissive=(0.42, 0.46, 0.98),
        emissive_strength=0.58,
        roughness=0.22,
    )
    mat_heart = make_pbr_material(
        "Mat_EmbryoHeart",
        emissive=(0.92, 0.12, 0.30),
        emissive_strength=0.95,
        roughness=0.16,
        coat_weight=0.75,
        use_vertex_color=True,
    )
    mat_eye = make_pbr_material("Mat_OpticVesicle", base_color=(0.04, 0.06, 0.12), roughness=0.08, metallic=0.3)
    mat_stalk = make_pbr_material(
        "Mat_UmbilicalStalk",
        base_color=(0.98, 0.42, 0.52),
        emissive=(0.68, 0.08, 0.24),
        emissive_strength=0.50,
        roughness=0.22,
    )

    add_uv_sphere("amniotic_sac", radius=1.42, segments=44, rings=30, material=mat_sac, parent=root)

    embryo_els = []
    spine_chain = [
        (-0.24, 0.56, 0.0),
        (0.06, 0.68, 0.0),
        (0.36, 0.48, 0.0),
        (0.48, 0.16, 0.0),
        (0.45, -0.18, 0.0),
        (0.24, -0.48, 0.0),
        (-0.04, -0.58, 0.0),
        (-0.26, -0.48, 0.0),
    ]
    append_metaball_chain(
        embryo_els,
        spine_chain,
        radius_fn=lambda u: 0.27 if u < 0.24 else max(0.085, 0.23 - 0.14 * ((u - 0.24) / 0.76)),
        steps=22,
    )
    embryo_els.extend([
        {"co": (-0.06, 0.36, 0.0), "radius": 0.16},
        {"co": (0.20, -0.10, 0.0), "radius": 0.22},
        {"co": (0.14, -0.26, 0.0), "radius": 0.19},
    ])
    for side in (-1, 1):
        append_metaball_chain(
            embryo_els,
            [(0.32, 0.10, side * 0.12), (0.16, 0.06, side * 0.24), (0.04, 0.04, side * 0.28)],
            radius_fn=lambda u: 0.105 - 0.02 * u,
            steps=5,
        )
        append_metaball_chain(
            embryo_els,
            [(0.28, -0.34, side * 0.12), (0.12, -0.36, side * 0.22), (0.0, -0.38, side * 0.25)],
            radius_fn=lambda u: 0.10 - 0.02 * u,
            steps=5,
        )

    add_metaball_mesh(
        "embryo_body",
        embryo_els,
        resolution=0.036,
        remesh_voxel=0.030,
        smooth_iters=10,
        displace_cfg={"tex_type": "CLOUDS", "noise_scale": 0.32, "strength": 0.012},
        cavity_colors={"base_col": (0.86, 0.78, 0.98), "valley_col": (0.38, 0.22, 0.65), "ridge_col": (0.98, 0.94, 1.0), "contrast": 14.0},
        material=mat_embryo,
        parent=root,
    )

    neural_pts = [
        (-0.20, 0.74, 0.0), (0.16, 0.84, 0.0), (0.50, 0.56, 0.0), (0.64, 0.18, 0.0),
        (0.60, -0.22, 0.0), (0.34, -0.58, 0.0), (-0.02, -0.68, 0.0), (-0.28, -0.54, 0.0),
    ]
    add_curve_tube("neural_tube", neural_pts, radii=lambda u: 0.052 * (1.0 - 0.52 * u), bevel_res=6, material=mat_neural, parent=root)

    somite_group = create_empty("somites_group", parent=root)
    for i in range(13):
        f = i / 12.0
        ang = -0.35 + f * 2.15
        sx = 0.08 + math.cos(ang) * 0.48
        sy = 0.04 - math.sin(ang) * 0.58
        for side in (-1, 1):
            add_uv_sphere(f"somite_{i}_{side}", radius=0.052, location=(sx, sy, side * 0.13), segments=12, rings=8, material=mat_somite, parent=somite_group)

    for side in (-1, 1):
        add_uv_sphere(f"optic_cup_{side}", radius=0.068, location=(-0.34, 0.58, side * 0.30), segments=16, rings=12, material=mat_eye, parent=root)

    heart_els = [
        {"co": (0.04, 0.14, 0.03), "radius": 0.13},
        {"co": (-0.02, 0.06, -0.02), "radius": 0.12},
        {"co": (0.08, 0.08, -0.03), "radius": 0.11},
    ]
    add_metaball_mesh(
        "embryo_heart",
        heart_els,
        resolution=0.024,
        smooth_iters=6,
        cavity_colors={"base_col": (0.96, 0.18, 0.34), "valley_col": (0.45, 0.04, 0.12), "ridge_col": (1.0, 0.55, 0.65), "contrast": 14.0},
        material=mat_heart,
        parent=root,
    )

    stalk_pts = [(0.18, -0.22, 0.0), (-0.18, -0.28, 0.06), (-0.66, -0.20, 0.12), (-1.18, -0.02, 0.05)]
    add_curve_tube("umbilical_stalk", stalk_pts, radii=lambda u: 0.068 * (1.0 - 0.22 * u), bevel_res=6, material=mat_stalk, parent=root)

    return save_and_export("embryo")


# =============================================================================
# ASSET 3: ANATOMICAL SCULPTED 3D FETUS IN AMNIOTIC SAC (Weeks 8–40)
# =============================================================================
def build_fetus():
    clear_scene()
    root = create_empty("FetusAsset")

    mat_sac = make_pbr_material(
        "Mat_FetalSac",
        base_color=(0.62, 0.52, 0.99),
        emissive=(0.18, 0.04, 0.38),
        emissive_strength=0.18,
        roughness=0.08,
        alpha=0.11,
        coat_weight=0.95,
    )
    mat_skin = make_pbr_material(
        "Mat_FetalSkin",
        emissive=(0.28, 0.12, 0.65),
        emissive_strength=0.18,
        roughness=0.22,
        alpha=0.44,
        coat_weight=0.68,
        use_vertex_color=True,
    )
    mat_brain = make_pbr_material(
        "Mat_FetalBrain",
        emissive=(0.48, 0.20, 0.94),
        emissive_strength=0.72,
        roughness=0.28,
        use_vertex_color=True,
    )
    mat_lungs = make_pbr_material(
        "Mat_FetalLungs",
        emissive=(0.01, 0.52, 0.80),
        emissive_strength=0.58,
        roughness=0.22,
        alpha=0.82,
        use_vertex_color=True,
    )
    mat_heart = make_pbr_material(
        "Mat_FetalHeart",
        emissive=(0.90, 0.11, 0.28),
        emissive_strength=0.95,
        roughness=0.16,
        use_vertex_color=True,
    )
    mat_cord_outer = make_pbr_material(
        "Mat_WhartonsJelly",
        base_color=(0.98, 0.62, 0.82),
        emissive=(0.72, 0.09, 0.36),
        emissive_strength=0.35,
        roughness=0.18,
        alpha=0.56,
    )
    mat_cord_artery = make_pbr_material(
        "Mat_UmbilicalArtery",
        base_color=(0.96, 0.22, 0.36),
        emissive=(0.90, 0.11, 0.28),
        emissive_strength=0.82,
        roughness=0.16,
    )

    add_uv_sphere("fetal_amniotic_sac", radius=1.56, segments=48, rings=34, material=mat_sac, parent=root)
    fetus_fig = create_empty("fetus_figure", parent=root)

    # 1. Sculpted Head + Neck + Curved Torso/Pelvis (100% closed, smooth organic Metaball+Remesh, zero flat ends!)
    torso_els = [
        {"co": (0.04, 0.64, 0.0), "radius": 0.31},    # Cranial vault
        {"co": (-0.12, 0.56, 0.0), "radius": 0.22},   # Forehead/brow
        {"co": (-0.26, 0.50, 0.0), "radius": 0.09},   # Delicate nose bridge
        {"co": (-0.23, 0.38, 0.0), "radius": 0.11},   # Chin/jaw
    ]
    append_metaball_chain(
        torso_els,
        [(0.06, 0.36, 0.0), (0.14, 0.20, 0.0), (0.26, 0.0, 0.0), (0.28, -0.26, 0.0), (0.16, -0.54, 0.0)],
        radius_fn=lambda u: 0.14 + 0.12 * math.sin(u * math.pi * 0.88 + 0.2),
        steps=16,
    )
    add_metaball_mesh(
        "fetus_shell",
        torso_els,
        resolution=0.036,
        radius_compensation=1.68,
        remesh_voxel=0.028,
        smooth_iters=10,
        cavity_colors={"base_col": (0.88, 0.88, 0.98), "valley_col": (0.45, 0.36, 0.72), "ridge_col": (0.98, 0.98, 1.0), "contrast": 12.0},
        material=mat_skin,
        parent=fetus_fig,
    )

    # 2. Cleanly Separated Sculpted NURBS Folded Fetal Arms & Tucked Legs + Hands/Feet (ZERO webbing!)
    for side in (-1, 1):
        arm_pts = [
            (0.18, 0.12, side * 0.21),
            (0.08, -0.04, side * 0.29),
            (-0.10, -0.02, side * 0.26),
            (-0.24, 0.14, side * 0.16),
        ]
        add_curve_tube(
            f"fetus_arm_{side}",
            arm_pts,
            radii=lambda u: 0.088 * (1.0 - 0.34 * u),
            bevel_res=6,
            resolution_u=14,
            material=mat_skin,
            parent=fetus_fig,
        )
        leg_pts = [
            (0.14, -0.52, side * 0.18),
            (-0.08, -0.46, side * 0.27),
            (-0.26, -0.50, side * 0.25),
            (-0.18, -0.78, side * 0.17),
            (-0.02, -0.84, side * 0.14),
        ]
        add_curve_tube(
            f"fetus_leg_{side}",
            leg_pts,
            radii=lambda u: 0.112 * (1.0 - 0.42 * u),
            bevel_res=6,
            resolution_u=16,
            material=mat_skin,
            parent=fetus_fig,
        )

    # 3. Internal Cavity-Baked Sculpted Fetal Brain nestled cleanly inside cranium
    brain_els = [
        {"co": (0.04, 0.66, 0.078), "radius": 0.145},
        {"co": (0.04, 0.66, -0.078), "radius": 0.145},
        {"co": (-0.04, 0.62, 0.0), "radius": 0.125},
    ]
    add_metaball_mesh(
        "fetal_brain",
        brain_els,
        resolution=0.022,
        remesh_voxel=0.016,
        smooth_iters=4,
        displace_cfg={"tex_type": "STUCCI", "noise_scale": 0.055, "strength": 0.020},
        cavity_colors={"base_col": (0.78, 0.50, 0.99), "valley_col": (0.22, 0.05, 0.46), "ridge_col": (0.96, 0.84, 1.0), "contrast": 18.0},
        material=mat_brain,
        parent=fetus_fig,
    )

    # 4. Internal Fetal Lungs & Beating Heart
    lungs_grp = create_empty("fetal_lungs", parent=fetus_fig)
    for side in (-1, 1):
        add_uv_sphere(
            f"fetal_lung_{side}",
            radius=0.125,
            location=(0.20, -0.02, side * 0.125),
            scale=(0.86, 1.24, 0.84),
            segments=24,
            rings=16,
            cavity_colors={"base_col": (0.24, 0.78, 0.99), "valley_col": (0.03, 0.28, 0.56), "ridge_col": (0.78, 0.95, 1.0), "contrast": 10.0},
            material=mat_lungs,
            parent=lungs_grp,
        )

    fheart_els = [
        {"co": (0.08, -0.03, 0.03), "radius": 0.095},
        {"co": (0.07, -0.10, 0.05), "radius": 0.075},
    ]
    add_metaball_mesh(
        "fetal_heart",
        fheart_els,
        resolution=0.020,
        smooth_iters=5,
        cavity_colors={"base_col": (0.95, 0.16, 0.34), "valley_col": (0.42, 0.03, 0.12), "ridge_col": (1.0, 0.54, 0.65), "contrast": 14.0},
        material=mat_heart,
        parent=fetus_fig,
    )

    # 5. Helical 3-Vessel Umbilical Cord
    cord_grp = create_empty("umbilical_cord", parent=fetus_fig)
    cord_pts = [(0.16, -0.28, 0.0), (-0.22, -0.30, 0.16), (-0.68, -0.08, -0.12), (-1.10, 0.22, 0.14), (-1.44, 0.36, 0.0)]
    add_curve_tube("cord_sheath", cord_pts, radii=0.068, bevel_res=6, material=mat_cord_outer, parent=cord_grp)

    helix_pts = []
    for k in range(38):
        u = k / 37.0
        seg_f = u * (len(cord_pts) - 1)
        idx = min(len(cord_pts) - 2, int(seg_f))
        t = seg_f - idx
        base = Vector(cord_pts[idx]).lerp(Vector(cord_pts[idx + 1]), t)
        a = u * math.tau * 5.5
        helix_pts.append((base.x + math.cos(a) * 0.028, base.y + math.sin(a) * 0.028, base.z + math.cos(a + 1.2) * 0.028))
    add_curve_tube("cord_artery_helix", helix_pts, radii=0.018, bevel_res=4, resolution_u=8, material=mat_cord_artery, parent=cord_grp)

    return save_and_export("fetus")


# =============================================================================
# ASSET 4: MUSEUM-GRADE SCULPTED 3D HUMAN ANATOMY & ALL ORGAN SYSTEMS
# Coordinate space (Y-up): Feet at y = -1.75, Crown at y = +1.75 (height = 3.50)
# =============================================================================
def build_human_anatomy():
    clear_scene()
    root = create_empty("HumanAnatomyAsset")

    # PBR Materials (cavity vertex colors baked directly into every sculpted organ!)
    mat_shell = make_pbr_material(
        "Mat_BodyShell",
        base_color=(0.35, 0.68, 0.92),
        emissive=(0.04, 0.18, 0.35),
        emissive_strength=0.28,
        roughness=0.12,
        metallic=0.06,
        alpha=0.16,
        coat_weight=0.95,
        coat_roughness=0.08,
    )
    mat_cortex = make_pbr_material(
        "Mat_CerebralCortex",
        emissive=(0.38, 0.14, 0.84),
        emissive_strength=0.42,
        roughness=0.28,
        coat_weight=0.45,
        use_vertex_color=True,
    )
    mat_cerebellum = make_pbr_material(
        "Mat_Cerebellum",
        emissive=(0.30, 0.11, 0.68),
        emissive_strength=0.35,
        roughness=0.34,
        use_vertex_color=True,
    )
    mat_myocardium = make_pbr_material(
        "Mat_Myocardium",
        emissive=(0.64, 0.06, 0.22),
        emissive_strength=0.58,
        roughness=0.18,
        coat_weight=0.75,
        use_vertex_color=True,
    )
    mat_aorta = make_pbr_material(
        "Mat_Aorta",
        base_color=(0.98, 0.36, 0.46),
        emissive=(0.78, 0.08, 0.24),
        emissive_strength=0.55,
        roughness=0.18,
    )
    mat_vena = make_pbr_material(
        "Mat_VenaCava",
        base_color=(0.34, 0.62, 0.98),
        emissive=(0.12, 0.26, 0.72),
        emissive_strength=0.42,
        roughness=0.22,
    )
    mat_coronary = make_pbr_material(
        "Mat_Coronary",
        base_color=(1.0, 0.66, 0.72),
        emissive=(0.98, 0.24, 0.38),
        emissive_strength=0.95,
        roughness=0.14,
    )
    mat_lungs = make_pbr_material(
        "Mat_Lungs",
        emissive=(0.01, 0.36, 0.62),
        emissive_strength=0.36,
        roughness=0.22,
        alpha=0.58,
        coat_weight=0.55,
        use_vertex_color=True,
    )
    mat_trachea = make_pbr_material(
        "Mat_Trachea",
        base_color=(0.72, 0.90, 0.99),
        emissive=(0.02, 0.50, 0.78),
        emissive_strength=0.45,
        roughness=0.22,
    )
    mat_liver = make_pbr_material(
        "Mat_Liver",
        emissive=(0.45, 0.14, 0.05),
        emissive_strength=0.38,
        roughness=0.18,
        coat_weight=0.68,
        use_vertex_color=True,
    )
    mat_kidney = make_pbr_material(
        "Mat_Kidney",
        emissive=(0.56, 0.18, 0.06),
        emissive_strength=0.42,
        roughness=0.20,
        use_vertex_color=True,
    )
    mat_bone = make_pbr_material(
        "Mat_Bone",
        emissive=(0.24, 0.29, 0.38),
        emissive_strength=0.20,
        roughness=0.36,
        alpha=0.66,
        use_vertex_color=True,
    )
    mat_bone_curve = make_pbr_material(
        "Mat_BoneCurve",
        base_color=(0.88, 0.91, 0.96),
        emissive=(0.24, 0.29, 0.38),
        emissive_strength=0.22,
        roughness=0.36,
        alpha=0.66,
    )
    mat_artery = make_pbr_material(
        "Mat_Artery",
        base_color=(0.98, 0.24, 0.38),
        emissive=(0.80, 0.08, 0.24),
        emissive_strength=0.68,
        roughness=0.20,
        alpha=0.82,
    )

    # -------------------------------------------------------------------------
    # 1. SCULPTED ANATOMICAL HUMAN BODY SHELL (Sculpted Face + Musculature + Zero-Webbing Limbs)
    # -------------------------------------------------------------------------
    body_shell = create_empty("body_shell", parent=root)

    # A) Head + Sculpted Face (cranium, brow, eye sockets, nose, cheekbones, chin/jaw) + Neck + Muscular Torso
    torso_els = [
        # Cranium & occipital contour
        {"co": (0.0, 1.56, -0.02), "radius": 0.205},
        {"co": (0.0, 1.47, 0.025), "radius": 0.165},
        # Sculpted facial features (+Z front!)
        {"co": (0.0, 1.52, 0.155), "radius": 0.065},           # Brow ridge
        {"co": (-0.068, 1.48, 0.165), "radius": 0.052, "negative": True},  # Recessed right eye socket
        {"co": (0.068, 1.48, 0.165), "radius": 0.052, "negative": True},   # Recessed left eye socket
        {"co": (0.0, 1.46, 0.195), "radius": 0.036},           # Nasal bridge/tip
        {"co": (-0.085, 1.43, 0.115), "radius": 0.065},        # Cheekbone R
        {"co": (0.085, 1.43, 0.115), "radius": 0.065},         # Cheekbone L
        {"co": (0.0, 1.375, 0.162), "radius": 0.044},          # Mouth/lips contour
        {"co": (0.0, 1.325, 0.135), "radius": 0.068},          # Sculpted chin & mandible
        {"co": (-0.17, 1.46, -0.01), "radius": 0.042},         # Ear R
        {"co": (0.17, 1.46, -0.01), "radius": 0.042},          # Ear L
    ]
    # Slender neck -> trapezius -> athletic chest -> tapered waist -> iliac pelvis
    append_metaball_chain(
        torso_els,
        [(0.0, 1.33, 0.0), (0.0, 1.16, -0.01), (0.0, 0.99, 0.0), (0.0, 0.76, 0.015), (0.0, 0.44, 0.01), (0.0, 0.12, 0.0), (0.0, -0.10, -0.01)],
        radius_fn=lambda u: 0.095 if u < 0.16 else (0.225 if u < 0.50 else (0.195 if u < 0.74 else 0.225)),
        steps=18,
    )
    for side in (-1, 1):
        torso_els.extend([
            {"co": (side * 0.19, 0.97, -0.01), "radius": 0.175},  # Clavicular/trapezius shelf
            {"co": (side * 0.34, 0.95, -0.015), "radius": 0.135}, # Deltoid shoulder cap
            {"co": (side * 0.145, 0.82, 0.085), "radius": 0.145}, # Sculpted pectoral muscle
            {"co": (side * 0.155, 0.62, 0.025), "radius": 0.140}, # Lateral ribcage / serratus
            {"co": (side * 0.150, 0.06, -0.01), "radius": 0.170}, # Iliac hip crest
            {"co": (side * 0.135, -0.09, -0.055), "radius": 0.165},# Gluteal contour
        ])

    add_metaball_mesh(
        "shell_torso_head",
        torso_els,
        resolution=0.038,
        radius_compensation=1.68,
        remesh_voxel=0.030,
        smooth_iters=10,
        material=mat_shell,
        parent=body_shell,
    )

    # B) Cleanly Separated Sculpted Arms & Legs (NURBS anatomical musculature profile — ZERO webbing!)
    for side in (-1, 1):
        arm_pts = [
            (side * 0.35, 0.95, -0.01),
            (side * 0.45, 0.72, -0.015),
            (side * 0.50, 0.48, -0.01),
            (side * 0.56, 0.20, 0.035),
            (side * 0.60, -0.02, 0.068),
            (side * 0.62, -0.15, 0.085),
        ]
        add_curve_tube(
            f"shell_arm_{side}",
            arm_pts,
            radii=lambda u: max(0.052, 0.118 * (1.0 - 0.46 * u) + 0.018 * math.exp(-((u - 0.18) / 0.14) ** 2) + 0.012 * math.exp(-((u - 0.60) / 0.14) ** 2)),
            bevel_res=8,
            resolution_u=22,
            material=mat_shell,
            parent=body_shell,
            fill_caps=False,
        )
        leg_pts = [
            (side * 0.19, -0.06, 0.0),
            (side * 0.21, -0.44, 0.018),
            (side * 0.20, -0.88, 0.006),
            (side * 0.19, -1.16, -0.022),
            (side * 0.19, -1.58, -0.01),
            (side * 0.19, -1.70, 0.03),
            (side * 0.19, -1.72, 0.16),
        ]
        add_curve_tube(
            f"shell_leg_{side}",
            leg_pts,
            radii=lambda u: max(0.062, 0.165 * (1.0 - 0.56 * u) + 0.028 * math.exp(-((u - 0.62) / 0.11) ** 2) + 0.016 * math.exp(-((u - 0.20) / 0.14) ** 2)),
            bevel_res=8,
            resolution_u=26,
            material=mat_shell,
            parent=body_shell,
            fill_caps=False,
        )

    # -------------------------------------------------------------------------
    # 2. HIGH-DETAIL CAVITY-BAKED CEREBRAL CORTEX (GYRI & SULCI), CEREBELLUM & STEM
    # -------------------------------------------------------------------------
    brain_grp = create_empty("organ_brain", parent=root, location=to_blender_coords(0.0, 1.54, -0.015))

    for side in (-1, 1):
        hemi_els = [
            {"co": (side * 0.058, 0.025, 0.068), "radius": 0.078},   # Frontal lobe
            {"co": (side * 0.064, 0.054, -0.012), "radius": 0.084},  # Parietal lobe
            {"co": (side * 0.052, 0.016, -0.088), "radius": 0.074},  # Occipital lobe
            {"co": (side * 0.074, -0.024, 0.010), "radius": 0.062},  # Temporal lobe
        ]
        add_metaball_mesh(
            f"cortex_hemi_{'L' if side > 0 else 'R'}",
            hemi_els,
            resolution=0.019,
            remesh_voxel=0.011,
            smooth_iters=4,
            displace_cfg={"tex_type": "STUCCI", "noise_scale": 0.026, "strength": 0.021},
            cavity_colors={
                "base_col": (0.76, 0.48, 0.99),
                "valley_col": (0.16, 0.04, 0.36),   # Deep dark purple sulci crevices!
                "ridge_col": (0.98, 0.88, 1.0),     # Bright luminous gyri crowns!
                "contrast": 24.0,
            },
            material=mat_cortex,
            parent=brain_grp,
        )

    cb_els = [
        {"co": (-0.046, -0.082, -0.084), "radius": 0.050},
        {"co": (0.046, -0.082, -0.084), "radius": 0.050},
    ]
    add_metaball_mesh(
        "cerebellum",
        cb_els,
        resolution=0.017,
        remesh_voxel=0.012,
        smooth_iters=3,
        displace_cfg={"tex_type": "WOOD", "noise_scale": 0.020, "strength": 0.008},
        cavity_colors={"base_col": (0.64, 0.48, 0.96), "valley_col": (0.18, 0.06, 0.38), "ridge_col": (0.90, 0.80, 1.0), "contrast": 20.0},
        material=mat_cerebellum,
        parent=brain_grp,
    )

    stem_pts = [(0.0, -0.02, -0.01), (0.0, -0.14, -0.035), (0.0, -0.34, -0.045)]
    add_curve_tube("brainstem", stem_pts, radii=lambda u: 0.034 * (1.0 - 0.45 * u), bevel_res=6, material=mat_trachea, parent=brain_grp)

    # -------------------------------------------------------------------------
    # 3. CAVITY-BAKED 4-CHAMBER HUMAN HEART, AORTIC ARCH, VENA CAVA & CORONARIES
    # -------------------------------------------------------------------------
    heart_grp = create_empty("organ_heart", parent=root, location=to_blender_coords(0.055, 0.72, 0.045))

    heart_els = [
        {"co": (0.018, -0.01, 0.005), "radius": 0.088},
        {"co": (-0.042, 0.005, 0.025), "radius": 0.078},
        {"co": (0.045, -0.095, 0.018), "radius": 0.065},
        {"co": (-0.068, 0.068, 0.005), "radius": 0.062},
        {"co": (0.045, 0.072, -0.024), "radius": 0.058},
    ]
    add_metaball_mesh(
        "heart_myocardium",
        heart_els,
        resolution=0.019,
        remesh_voxel=0.012,
        smooth_iters=6,
        displace_cfg={"tex_type": "CLOUDS", "noise_scale": 0.065, "strength": 0.007},
        cavity_colors={
            "base_col": (0.88, 0.12, 0.28),
            "valley_col": (0.30, 0.02, 0.08),
            "ridge_col": (1.0, 0.46, 0.56),
            "contrast": 20.0,
        },
        material=mat_myocardium,
        parent=heart_grp,
    )

    aorta_pts = [(-0.01, 0.06, 0.01), (-0.02, 0.165, 0.012), (0.032, 0.215, -0.02), (0.055, 0.145, -0.072), (0.012, -0.10, -0.075)]
    add_curve_tube("aortic_arch", aorta_pts, radii=0.027, bevel_res=6, material=mat_aorta, parent=heart_grp)
    for idx, ox in enumerate((-0.015, 0.012, 0.038)):
        add_curve_tube(f"aortic_branch_{idx}", [(ox, 0.195, -0.01), (ox * 1.32, 0.285, -0.015)], radii=0.011, bevel_res=4, material=mat_aorta, parent=heart_grp)

    add_curve_tube("superior_vena_cava", [(-0.078, 0.075, -0.01), (-0.082, 0.245, -0.015)], radii=0.024, bevel_res=5, material=mat_vena, parent=heart_grp)
    add_curve_tube("pulmonary_trunk", [(0.0, 0.05, 0.048), (0.022, 0.135, 0.032), (0.092, 0.145, -0.012)], radii=0.022, bevel_res=5, material=mat_vena, parent=heart_grp)
    add_curve_tube("coronary_lad", [(0.01, 0.072, 0.088), (0.025, 0.0, 0.106), (0.045, -0.082, 0.084), (0.048, -0.138, 0.036)], radii=lambda u: 0.0085 * (1.0 - 0.55 * u), bevel_res=4, material=mat_coronary, parent=heart_grp)
    add_curve_tube("coronary_rca", [(-0.03, 0.062, 0.084), (-0.072, 0.008, 0.078), (-0.065, -0.065, 0.048)], radii=lambda u: 0.0075 * (1.0 - 0.5 * u), bevel_res=4, material=mat_coronary, parent=heart_grp)

    # -------------------------------------------------------------------------
    # 4. MULTI-LOBED CAVITY-BAKED LUNGS & RINGED TRACHEOBRONCHIAL TREE
    # -------------------------------------------------------------------------
    lungs_grp = create_empty("organ_lungs", parent=root, location=to_blender_coords(0.0, 0.77, 0.01))

    right_lung_els = []
    append_metaball_chain(right_lung_els, [(-0.145, 0.165, -0.01), (-0.180, 0.03, 0.005), (-0.195, -0.12, -0.015)], radius_fn=lambda u: 0.088 + 0.042 * u, steps=10)
    add_metaball_mesh(
        "lung_right",
        right_lung_els,
        resolution=0.025,
        remesh_voxel=0.018,
        smooth_iters=7,
        displace_cfg={"tex_type": "CLOUDS", "noise_scale": 0.14, "strength": 0.007},
        cavity_colors={"base_col": (0.20, 0.74, 0.98), "valley_col": (0.04, 0.24, 0.48), "ridge_col": (0.76, 0.94, 1.0), "contrast": 16.0},
        material=mat_lungs,
        parent=lungs_grp,
    )

    left_lung_els = []
    append_metaball_chain(left_lung_els, [(0.145, 0.165, -0.01), (0.192, 0.02, -0.01), (0.205, -0.12, -0.015)], radius_fn=lambda u: 0.084 + 0.038 * u, steps=10)
    left_lung_els.append({"co": (0.065, -0.055, 0.045), "radius": 0.105, "negative": True})
    add_metaball_mesh(
        "lung_left",
        left_lung_els,
        resolution=0.025,
        remesh_voxel=0.018,
        smooth_iters=7,
        displace_cfg={"tex_type": "CLOUDS", "noise_scale": 0.14, "strength": 0.007},
        cavity_colors={"base_col": (0.20, 0.74, 0.98), "valley_col": (0.04, 0.24, 0.48), "ridge_col": (0.76, 0.94, 1.0), "contrast": 16.0},
        material=mat_lungs,
        parent=lungs_grp,
    )

    add_curve_tube("trachea_tube", [(0.0, 0.42, -0.01), (0.0, 0.11, -0.01)], radii=0.025, bevel_res=6, material=mat_trachea, parent=lungs_grp)
    for r in range(8):
        y_ring = 0.14 + r * 0.032
        ring_pts = [(math.cos((k / 12.0) * math.tau) * 0.028, y_ring, -0.01 + math.sin((k / 12.0) * math.tau) * 0.028) for k in range(12)]
        add_curve_tube(f"trachea_ring_{r}", ring_pts, radii=0.0045, bevel_res=3, resolution_u=4, closed=True, material=mat_trachea, parent=lungs_grp)
    for side in (-1, 1):
        add_curve_tube(f"bronchus_{side}", [(0.0, 0.11, -0.01), (side * 0.10, 0.05, -0.01), (side * 0.185, -0.04, -0.01)], radii=lambda u: 0.021 * (1.0 - 0.48 * u), bevel_res=5, material=mat_trachea, parent=lungs_grp)

    # -------------------------------------------------------------------------
    # 5. CAVITY-BAKED LIVER & PAIRED KIDNEYS + URETERS
    # -------------------------------------------------------------------------
    renal_grp = create_empty("organ_renal_hepatic", parent=root)

    liver_els = []
    append_metaball_chain(liver_els, [(-0.185, 0.44, 0.032), (-0.115, 0.465, 0.052), (-0.030, 0.485, 0.056), (0.045, 0.495, 0.048)], radius_fn=lambda u: 0.105 * (1.0 - 0.56 * u), steps=10)
    add_metaball_mesh(
        "organ_liver",
        liver_els,
        resolution=0.022,
        remesh_voxel=0.016,
        smooth_iters=7,
        cavity_colors={"base_col": (0.86, 0.32, 0.08), "valley_col": (0.34, 0.08, 0.02), "ridge_col": (1.0, 0.58, 0.28), "contrast": 16.0},
        material=mat_liver,
        parent=renal_grp,
    )

    for side in (-1, 1):
        ky = 0.30 if side < 0 else 0.33
        k_els = [
            {"co": (side * 0.135, ky + 0.036, -0.075), "radius": 0.044},
            {"co": (side * 0.145, ky, -0.075), "radius": 0.042},
            {"co": (side * 0.135, ky - 0.036, -0.075), "radius": 0.044},
            {"co": (side * 0.092, ky, -0.072), "radius": 0.034, "negative": True},
        ]
        add_metaball_mesh(
            f"kidney_{'L' if side > 0 else 'R'}",
            k_els,
            resolution=0.016,
            smooth_iters=6,
            cavity_colors={"base_col": (0.94, 0.52, 0.22), "valley_col": (0.42, 0.12, 0.04), "ridge_col": (1.0, 0.76, 0.48), "contrast": 14.0},
            material=mat_kidney,
            parent=renal_grp,
        )
        add_curve_tube(f"ureter_{side}", [(side * 0.105, ky - 0.01, -0.065), (side * 0.085, 0.12, -0.055), (side * 0.045, -0.06, 0.02)], radii=0.0085, bevel_res=4, material=mat_bone_curve, parent=renal_grp)

    # -------------------------------------------------------------------------
    # 6. ARTICULATED AXIAL SKELETON (Spine, Sternum, Ribcage, Clavicles, Pelvis)
    # -------------------------------------------------------------------------
    skel_grp = create_empty("organ_skeleton", parent=root)

    bone_cavity = {"base_col": (0.88, 0.90, 0.94), "valley_col": (0.42, 0.46, 0.56), "ridge_col": (1.0, 1.0, 1.0), "contrast": 16.0}

    for i in range(18):
        t = i / 17.0
        y = 1.16 - t * 1.18
        z_curve = -0.085 + math.sin(t * math.pi * 2.1) * 0.028
        rad = 0.028 + t * 0.015
        v_els = [
            {"co": (0.0, y, z_curve), "radius": rad},
            {"co": (0.0, y - 0.005, z_curve - rad - 0.018), "radius": 0.015},
            {"co": (-rad - 0.010, y, z_curve - 0.010), "radius": 0.014},
            {"co": (rad + 0.010, y, z_curve - 0.010), "radius": 0.014},
        ]
        add_metaball_mesh(f"vertebra_{i}", v_els, resolution=0.016, smooth_iters=3, cavity_colors=bone_cavity, material=mat_bone, parent=skel_grp)

    sternum_els = []
    append_metaball_chain(sternum_els, [(0.0, 0.98, 0.168), (0.0, 0.86, 0.188), (0.0, 0.72, 0.186), (0.0, 0.60, 0.175)], radius_fn=lambda u: 0.042 * (1.0 - 0.48 * u), steps=10)
    add_metaball_mesh("sternum", sternum_els, resolution=0.016, remesh_voxel=0.014, smooth_iters=6, cavity_colors=bone_cavity, material=mat_bone, parent=skel_grp)

    for r in range(9):
        f = r / 8.0
        y_back = 1.00 - f * 0.44
        y_front = y_back - 0.055
        wx = 0.20 + math.sin(f * math.pi * 0.88 + 0.25) * 0.145
        dz = 0.14 + math.sin(f * math.pi * 0.85 + 0.20) * 0.055
        floating = r >= 7
        for side in (-1, 1):
            rib_pts = [
                (side * 0.032, y_back, -0.088),
                (side * wx * 0.78, y_back - 0.015, -0.08),
                (side * wx, (y_back + y_front) * 0.5, 0.03),
                (side * wx * 0.72, y_front - 0.02, dz * 0.65) if floating else (side * 0.025, y_front, dz),
            ]
            add_curve_tube(f"rib_{r}_{side}", rib_pts, radii=0.0115, bevel_res=4, resolution_u=12, material=mat_bone_curve, parent=skel_grp)

    for side in (-1, 1):
        add_curve_tube(f"clavicle_{side}", [(side * 0.025, 0.99, 0.16), (side * 0.20, 1.02, 0.14), (side * 0.38, 1.01, 0.02)], radii=0.014, bevel_res=4, material=mat_bone_curve, parent=skel_grp)

    pelvis_els = []
    for side in (-1, 1):
        append_metaball_chain(
            pelvis_els,
            [(0.0, -0.02, -0.085), (side * 0.14, 0.04, -0.065), (side * 0.25, 0.08, -0.010), (side * 0.26, -0.04, 0.045), (side * 0.15, -0.13, 0.095), (0.0, -0.14, 0.115)],
            radius_fn=lambda u: 0.032 + 0.016 * math.sin(u * math.pi),
            steps=14,
        )
    add_metaball_mesh("pelvis", pelvis_els, resolution=0.020, radius_compensation=1.55, remesh_voxel=0.016, smooth_iters=7, cavity_colors=bone_cavity, material=mat_bone, parent=skel_grp)

    # -------------------------------------------------------------------------
    # 7. SYSTEMIC ARTERIAL VASCULAR TREE
    # -------------------------------------------------------------------------
    vasc_grp = create_empty("organ_vasculature", parent=root)

    add_curve_tube("descending_aorta", [(0.05, 0.78, -0.03), (0.02, 0.45, -0.045), (0.01, 0.08, -0.03)], radii=lambda u: 0.022 * (1.0 - 0.22 * u), bevel_res=5, material=mat_artery, parent=vasc_grp)
    for side in (-1, 1):
        add_curve_tube(f"carotid_{side}", [(side * 0.03, 0.94, 0.02), (side * 0.055, 1.18, 0.01), (side * 0.05, 1.42, 0.0)], radii=lambda u: 0.011 * (1.0 - 0.35 * u), bevel_res=4, material=mat_artery, parent=vasc_grp)
        add_curve_tube(f"brachial_{side}", [(side * 0.06, 0.94, 0.01), (side * 0.35, 0.94, -0.005), (side * 0.49, 0.54, -0.01), (side * 0.56, 0.16, 0.035)], radii=lambda u: 0.012 * (1.0 - 0.45 * u), bevel_res=4, material=mat_artery, parent=vasc_grp)
        add_curve_tube(f"femoral_{side}", [(0.01, 0.08, -0.03), (side * 0.18, -0.10, 0.01), (side * 0.20, -0.78, 0.01), (side * 0.19, -1.52, 0.0)], radii=lambda u: 0.015 * (1.0 - 0.5 * u), bevel_res=4, material=mat_artery, parent=vasc_grp)

    return save_and_export("human-anatomy")


def main():
    print(f"Blender {bpy.app.version_string} — Sculpting, cavity-baking & exporting VITAE 3D assets...\n")
    from build_outer_organs import build_all_sex_skins

    builders = [
        ("zygote-blastocyst", build_zygote_blastocyst),
        ("embryo", build_embryo),
        ("fetus", build_fetus),
        ("human-anatomy", build_human_anatomy),
    ]
    for name, fn in builders:
        glb_path, blend_path = fn()
        glb_kb = glb_path.stat().st_size / 1024.0
        blend_kb = blend_path.stat().st_size / 1024.0
        print(f"  ✓ {name + '.glb':28s} {glb_kb:7.1f} KB  |  source: {blend_path.name} ({blend_kb:7.1f} KB)")

    for name, glb_path, blend_path in build_all_sex_skins():
        glb_kb = glb_path.stat().st_size / 1024.0
        blend_kb = blend_path.stat().st_size / 1024.0
        print(f"  ✓ {name + '.glb':28s} {glb_kb:7.1f} KB  |  source: {blend_path.name} ({blend_kb:7.1f} KB)")

    print("\nBlender cavity-baked asset pipeline completed successfully.")


if __name__ == "__main__":
    main()
