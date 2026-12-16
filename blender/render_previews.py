"""
Render studio inspection previews of the Blender .blend biological assets
using Blender Cycles CPU so visual & anatomical quality can be verified directly.
"""

from pathlib import Path
import math
import bpy
from mathutils import Vector

ROOT_DIR = Path(__file__).resolve().parent.parent
SRC_DIR = ROOT_DIR / "blender" / "sources"
OUT_DIR = ROOT_DIR / "blender" / "previews"


def setup_studio_render(cam_pos, target, samples=28, skin_lighting=False):
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = samples
    scene.cycles.use_denoising = True
    scene.render.resolution_x = 768
    scene.render.resolution_y = 768
    scene.render.film_transparent = False

    # Dark biomedical observatory world background
    if not scene.world:
        scene.world = bpy.data.worlds.new("BioWorld")
    scene.world.use_nodes = True
    bg = scene.world.node_tree.nodes.get("Background")
    if bg:
        bg.inputs["Color"].default_value = (0.018, 0.026, 0.042, 1.0)
        bg.inputs["Strength"].default_value = 0.72 if skin_lighting else 0.65

    # Camera
    cam_data = bpy.data.cameras.new("PreviewCam")
    cam_data.lens = 50 if skin_lighting else 45
    cam_obj = bpy.data.objects.new("PreviewCam", cam_data)
    scene.collection.objects.link(cam_obj)
    cam_obj.location = Vector(cam_pos)
    direction = Vector(target) - cam_obj.location
    cam_obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    scene.camera = cam_obj

    # 3-Point Studio Lighting (natural warm key + soft cool fill + subtle rim for skin)
    if skin_lighting:
        lights = [
            ("KeyLight", "AREA", (2.6, -4.2, 3.2), 360, (1.0, 0.96, 0.92), 2.8),
            ("FillLight", "AREA", (-3.0, -2.6, 1.6), 140, (0.78, 0.88, 1.0), 3.0),
            ("RimLight", "AREA", (-1.8, 3.8, 2.6), 240, (0.72, 0.88, 1.0), 2.2),
        ]
    else:
        lights = [
            ("KeyLight", "AREA", (3.2, -4.0, 3.8), 320, (0.90, 0.96, 1.0), 2.5),
            ("RimLight", "AREA", (-3.5, 3.6, 2.2), 260, (0.25, 0.72, 1.0), 2.2),
            ("FillLight", "POINT", (1.2, -2.5, 0.4), 70, (1.0, 0.45, 0.55), 0.6),
        ]
    for name, ltype, loc, energy, col, size in lights:
        ld = bpy.data.lights.new(name, type=ltype)
        ld.energy = energy
        ld.color = col
        if ltype == "AREA":
            ld.size = size
        lo = bpy.data.objects.new(name, ld)
        scene.collection.objects.link(lo)
        lo.location = Vector(loc)
        d = Vector(target) - lo.location
        lo.rotation_euler = d.to_track_quat("-Z", "Y").to_euler()


def render_asset(stem, cam_pos, target, hide_names=(), suffix="", skin_lighting=False, samples=28):
    bpy.ops.wm.open_mainfile(filepath=str(SRC_DIR / f"{stem}.blend"))
    for obj in bpy.data.objects:
        if obj.name in hide_names or (obj.parent and obj.parent.name in hide_names):
            obj.hide_render = True
            obj.hide_viewport = True

    setup_studio_render(cam_pos, target, samples=samples, skin_lighting=skin_lighting)
    out_file = OUT_DIR / f"{stem}{suffix}.png"
    bpy.context.scene.render.filepath = str(out_file)
    bpy.ops.render.render(write_still=True)
    print(f"Rendered {out_file.name}")


def main():
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    # Reminder: Blender scene is Z-up; front is -Y (mapped from +Z Y-up)!
    render_asset("zygote-blastocyst", (1.1, -3.4, 0.7), (0, 0, 0), hide_names=("morula_group", "blastocyst_group"), suffix="-fertilization")
    render_asset("embryo", (0.8, -3.7, 0.4), (0, 0, 0))
    render_asset("fetus", (0.9, -4.1, 0.4), (0, 0, 0))
    render_asset("human-anatomy", (0.6, -5.0, 0.25), (0, 0, 0.05))
    render_asset("human-anatomy", (0.45, -1.65, 0.85), (0.02, 0, 0.72), hide_names=("body_shell",), suffix="-organs-closeup")
    # High-fidelity sex-differentiated skin & outer organs studio previews
    render_asset("human-skin-female", (0.85, -5.4, 0.20), (0, 0, 0.02), skin_lighting=True, samples=32)
    render_asset("human-skin-male", (0.85, -5.4, 0.20), (0, 0, 0.02), skin_lighting=True, samples=32)
    render_asset("human-skin-female", (0.28, -0.95, 1.50), (0, 0, 1.46), suffix="-face", skin_lighting=True, samples=36)
    render_asset("human-skin-male", (0.28, -0.95, 1.50), (0, 0, 1.46), suffix="-face", skin_lighting=True, samples=36)
    render_asset("human-skin-female", (-1.4, 4.6, 0.25), (0, 0, 0.05), suffix="-back", skin_lighting=True, samples=28)
    render_asset("human-skin-female", (0.90, -0.45, -0.04), (0.55, -0.03, -0.10), suffix="-hand", skin_lighting=True, samples=32)


if __name__ == "__main__":
    main()
