/**
 * ShotFlow Mode 1D — Blender Headless / bpy 3D Pipeline (Model-Agnostic)
 * Works seamlessly whether driven by GPT-6.3 Astra Persistent Mode, Gemini, Claude,
 * or open-source coding agents. `initBlenderProject()` requires NO Blender binary;
 * `renderBlenderProject()` invokes local Blender CLI for --draft (Eevee) or --final (Cycles)
 * and muxes ShotFlow Audio-First narration + BGM at -14 LUFS with automated QC.
 */

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { SIZES } from "./presets.mjs";
import { buildCaptionChunks, synthesizeSceneAudio } from "./tts.mjs";
import { writeMusicWav } from "./music.mjs";
import { SHOTFLOW_TAGS, checkVideo } from "./check.mjs";
import { ENV_WITH_PATH, which } from "./env.mjs";
import { muxProgramAudio } from "./audio.mjs";
import { burnCaptions } from "./captions.mjs";
import { safeJson } from "./html.mjs";
import { toSafeId } from "./project.mjs";

function preferredGpuBackend() {
  if (process.platform === "darwin") return "METAL";
  if (process.platform === "linux" || process.platform === "win32") return "CUDA";
  return "CPU";
}

export function findBlenderBinary() {
  const candidates = [
    process.env.SHOTFLOW_BLENDER,
    which("blender"),
    "/Applications/Blender.app/Contents/MacOS/Blender",
  ].filter(Boolean);

  const binPath = candidates.find((p) => fs.existsSync(p)) || null;
  const gpuBackend = preferredGpuBackend();
  if (!binPath) {
    return { found: false, path: null, version: null, gpuBackend };
  }

  let version = "Blender (unknown version)";
  try {
    const out = execFileSync(binPath, ["--version"], { encoding: "utf8", env: ENV_WITH_PATH, stdio: ["ignore", "pipe", "pipe"] });
    const first = (out.split(/\r?\n/)[0] || "").trim();
    if (first) version = first;
  } catch {
    // Keep fallback label
  }
  return { found: true, path: binPath, version, gpuBackend };
}

function buildSceneBuilderPy() {
  return `"""ShotFlow Mode 1D — Blender bpy Scene Builder (Draft Eevee / Final Cycles)
Written by \`shotflow blender init\`. This file is yours to edit: a later \`init\` keeps it.

What to edit
  build_beat_geometry()  the objects of each beat and how they move (replace the placeholder spheres)
  setup_camera_rig()     where the camera is during each beat
  build_studio_stage()   floor and lights
What to leave alone
  parse_cli_args(), configure_render(), main(): ShotFlow passes --mode, --out, --samples, --scale, --stills.

Timing: every beat in timeline.json has startFrame / endFrame (final frame rate) and narrationStartSec /
narrationEndSec plus "words" (each spoken word with its time in the video). Use beat_frames() and
frame_at() so objects move when the voice says so. Do not draw the narration: ShotFlow burns the
captions in after the render, in the lower part of the frame (keep that band free of important content).
Text in the scene (a product name, a number) goes through add_text(), which loads a font that has
Latin and CJK glyphs.
For a heavy title use add_text(..., weight="bold"): a bold font at the same height. Do not thicken
text with the curve's offset, extrude or bevel, because the strokes of dense Chinese characters merge.
ShotFlow prints a [warn] line for text that will be hard to read (text_warnings()); fix it before the final.

Run through ShotFlow (adds audio, captions, QC):
  shotflow blender render <dir> --stills 2,8,14      a few frames to judge the look (seconds into the video)
  shotflow blender render <dir> --draft              fast Eevee pass of the whole video
  shotflow blender render <dir> --final [--samples 24]   full size; --scale <percent> makes a smaller video and is reported
  shotflow blender render <dir> --final --eevee          full size and frame rate with Eevee, when Cycles takes too long
"""

import argparse
import json
import math
import os
import sys

try:
    import bpy
except ImportError:
    bpy = None


def parse_cli_args():
    argv = sys.argv
    if "--" in argv:
        argv = argv[argv.index("--") + 1:]
    else:
        argv = []
    parser = argparse.ArgumentParser(description="ShotFlow Blender Scene Builder")
    parser.add_argument("--mode", choices=["draft", "final"], default="draft")
    parser.add_argument("--timeline", default="timeline.json")
    parser.add_argument("--out", default="")
    parser.add_argument("--export-glb", default="")
    parser.add_argument("--samples", type=int, default=0, help="render samples (0 = the mode's default)")
    parser.add_argument("--scale", type=int, default=0, help="resolution in percent (0 = the mode's default)")
    parser.add_argument("--engine", default="", help="final only: eevee renders the final with Eevee at full size and frame rate")
    parser.add_argument("--stills", default="", help="comma-separated seconds: render these frames as PNG instead of the video")
    return parser.parse_args(argv)


def beat_frames(beat, frame_scale):
    """First and last frame of a beat at the frame rate being rendered."""
    start = max(1, int(round(beat.get("startFrame", 1) * frame_scale)))
    end = max(start + 1, int(round(beat.get("endFrame", 30) * frame_scale)))
    return start, end


def frame_at(seconds, scene):
    """Frame number for a time in the video, at the frame rate being rendered."""
    return max(1, int(round(seconds * scene.render.fps)) + 1)


def word_time(beat, word, default=None):
    """Seconds into the video at which the narration says \`word\` (None/default when it does not)."""
    needle = str(word).lower()
    for item in beat.get("words", []):
        if needle in str(item.get("text", "")).lower():
            return item.get("startSec", default)
    return default


def make_material(name, color, roughness=0.4, emission=0.0, metallic=0.0):
    mat = bpy.data.materials.new(name=name)
    if mat.node_tree is None:
        mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = color
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Metallic"].default_value = metallic
        if emission > 0 and "Emission Strength" in bsdf.inputs:
            for key in ("Emission Color", "Emission"):
                if key in bsdf.inputs:
                    bsdf.inputs[key].default_value = color
                    break
            bsdf.inputs["Emission Strength"].default_value = emission
    return mat


# Fonts with Latin and CJK glyphs, by weight. Bold is a real bold face: Chinese text must never be made
# heavier with the curve's outline offset (see text_warnings).
FONT_CANDIDATES = {
    "bold": [
        "/System/Library/Fonts/STHeiti Medium.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
        "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJKtc-Bold.otf",
        "C:/Windows/Fonts/msjhbd.ttc",
        "C:/Windows/Fonts/msyhbd.ttc",
    ],
    "regular": [
        "/System/Library/Fonts/Supplemental/Arial Unicode.ttf",
        "/Library/Fonts/Arial Unicode.ttf",
        "/usr/share/fonts/opentype/noto/NotoSansCJK-Bold.ttc",
        "/usr/share/fonts/truetype/noto/NotoSansCJK-Bold.ttc",
        "/usr/share/fonts/opentype/noto/NotoSansCJKtc-Bold.otf",
        "C:/Windows/Fonts/msjhbd.ttc",
        "C:/Windows/Fonts/msyhbd.ttc",
        "C:/Windows/Fonts/msjh.ttc",
        "C:/Windows/Fonts/msyh.ttc",
        "C:/Windows/Fonts/arialuni.ttf",
    ],
}
_font_cache = {}


def load_text_font(weight="regular"):
    """A font with Latin and CJK glyphs (Blender's built-in font has neither CJK nor a clear '1').
    weight="bold" returns a bold face when the machine has one, otherwise the regular font."""
    weight = "bold" if weight == "bold" else "regular"
    if weight not in _font_cache:
        _font_cache[weight] = None
        for path in FONT_CANDIDATES[weight]:
            if os.path.exists(path):
                try:
                    _font_cache[weight] = bpy.data.fonts.load(path)
                    break
                except Exception:
                    continue
        if weight == "bold" and _font_cache[weight] is None:
            print("[shotflow] note: no bold font with Chinese glyphs was found; bold text uses the regular font.", flush=True)
            _font_cache[weight] = load_text_font("regular")
    return _font_cache[weight]


def _text_height(font):
    """Height of a reference line in this font at size 1 (fonts differ by up to a third at the same size)."""
    curve = bpy.data.curves.new("ShotflowFontProbe", "FONT")
    curve.body = "Ag0國"
    curve.size = 1.0
    if font is not None:
        curve.font = font
    probe = bpy.data.objects.new("ShotflowFontProbe", curve)
    bpy.context.scene.collection.objects.link(probe)
    bpy.context.view_layer.update()
    height = probe.dimensions.y
    bpy.data.objects.remove(probe, do_unlink=True)
    bpy.data.curves.remove(curve)
    return height


def bold_size_factor():
    """Multiply a size by this so bold text is as tall as regular text of that size."""
    if "bold_factor" not in _font_cache:
        regular, bold = _text_height(load_text_font("regular")), _text_height(load_text_font("bold"))
        _font_cache["bold_factor"] = regular / bold if regular > 0 and bold > 0 else 1.0
    return _font_cache["bold_factor"]


def add_text(text, location=(0.0, 0.0, 2.6), size=0.5, color=(1.0, 1.0, 1.0, 1.0), emission=1.5, name="Text", weight="regular"):
    """A flat text object facing the default camera (-Y). Returns the object.
    For a heavy title pass weight="bold": it uses a bold font at the same height. Do not set the curve's
    offset (or extrude and bevel) to thicken Chinese text: the strokes of dense characters merge."""
    bpy.ops.object.text_add(location=location, rotation=(math.radians(90), 0.0, 0.0))
    obj = bpy.context.active_object
    obj.name = name
    obj.data.body = str(text)
    obj.data.align_x = "CENTER"
    obj.data.align_y = "CENTER"
    font = load_text_font(weight)
    if font is not None:
        obj.data.font = font
    obj.data.size = size * (bold_size_factor() if weight == "bold" else 1.0)
    obj.data.materials.append(make_material(name + "Mat", color, roughness=0.6, emission=emission))
    return obj


def _has_cjk(text):
    return any(0x3040 <= ord(ch) <= 0x30FF or 0x3400 <= ord(ch) <= 0x9FFF or 0xAC00 <= ord(ch) <= 0xD7AF for ch in str(text))


def text_warnings():
    """Problems with the text objects in the scene that make them hard to read. Returns a list of sentences."""
    found = []
    for obj in bpy.data.objects:
        if obj.type != "FONT" or not _has_cjk(obj.data.body):
            continue
        if obj.data.offset > 0:
            found.append(
                'text object "%s" has an outline offset %.3g on Chinese, Japanese or Korean text ("%s"): '
                'dense characters fill in. Set offset to 0 and use add_text(..., weight="bold") for a heavier title.'
                % (obj.name, obj.data.offset, obj.data.body)
            )
    return found


def configure_cycles_gpu(scene, preferred_backend="METAL"):
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.use_denoising = True
    try:
        prefs = bpy.context.preferences.addons["cycles"].preferences
        if hasattr(prefs, "refresh_devices"):
            prefs.refresh_devices()
        else:
            prefs.get_devices()
        prefs.compute_device_type = preferred_backend
        if hasattr(prefs, "refresh_devices"):
            prefs.refresh_devices()
        else:
            prefs.get_devices()
        gpu_found = False
        for dev in prefs.devices:
            if dev.type == preferred_backend:
                dev.use = True
                gpu_found = True
            else:
                dev.use = False
        if not gpu_found:
            for dev in prefs.devices:
                if dev.type in ("OPTIX", "CUDA", "METAL"):
                    dev.use = True
                    gpu_found = True
        if gpu_found:
            scene.cycles.device = "GPU"
    except Exception:
        scene.cycles.device = "CPU"


def configure_render(scene, timeline, mode, samples=0, scale=0, engine=""):
    width = int(timeline.get("width", 1080))
    height = int(timeline.get("height", 1920))
    final_fps = int(timeline.get("fps", 30))

    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.use_file_extension = False
    if hasattr(scene.render.image_settings, "media_type"):
        scene.render.image_settings.media_type = "VIDEO"
    scene.render.image_settings.file_format = "FFMPEG"
    scene.render.ffmpeg.format = "MPEG4"
    scene.render.ffmpeg.codec = "H264"
    scene.render.ffmpeg.constant_rate_factor = "MEDIUM" if mode == "draft" else "HIGH"
    scene.render.ffmpeg.audio_codec = "NONE"

    if mode == "draft":
        scene.render.resolution_percentage = 50
        scene.render.fps = 12
        for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
            try:
                scene.render.engine = eng
                break
            except Exception:
                continue
        if hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
            scene.eevee.taa_render_samples = 16
    elif engine == "eevee":
        # A final in Eevee: full size and full frame rate in a fraction of Cycles' time, for when a
        # Cycles final does not fit the time available (flatter light, no ray-traced reflections).
        scene.render.resolution_percentage = 100
        scene.render.fps = final_fps
        for eng in ("BLENDER_EEVEE", "BLENDER_EEVEE_NEXT"):
            try:
                scene.render.engine = eng
                break
            except Exception:
                continue
        if hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
            scene.eevee.taa_render_samples = 64
    else:
        scene.render.resolution_percentage = 100
        scene.render.fps = final_fps
        backend = timeline.get("gpuBackend", "METAL")
        configure_cycles_gpu(scene, backend)
        # Keep scene data between frames and denoise on the device that renders. Measured on an Apple M3 Pro
        # with the starter scene at 1920x1080: 5.3 s per frame without these two, 2.3 s with them, same picture.
        scene.render.use_persistent_data = True
        if scene.cycles.device == "GPU" and hasattr(scene.cycles, "denoising_use_gpu"):
            scene.cycles.denoising_use_gpu = True
        scene.cycles.samples = 48
        scene.cycles.use_adaptive_sampling = True
        scene.cycles.adaptive_threshold = 0.03
        scene.cycles.max_bounces = 6
        scene.cycles.diffuse_bounces = 3
        scene.cycles.glossy_bounces = 3

    if scale > 0:
        scene.render.resolution_percentage = max(10, min(100, scale))
    if samples > 0:
        if scene.render.engine == "CYCLES":
            scene.cycles.samples = samples
        elif hasattr(scene, "eevee") and hasattr(scene.eevee, "taa_render_samples"):
            scene.eevee.taa_render_samples = samples

    frame_scale = scene.render.fps / max(1, final_fps)
    total_sec = float(timeline.get("totalSec", 6.0))
    scene.frame_start = 1
    scene.frame_end = max(2, int(round(total_sec * scene.render.fps)))
    return frame_scale


def render_settings(scene, mode):
    """What this render uses: for the log and for ShotFlow's result (out/<mode>_render_settings.json)."""
    percentage = scene.render.resolution_percentage
    info = {
        "mode": mode,
        "engine": scene.render.engine,
        "width": int(scene.render.resolution_x * percentage / 100),
        "height": int(scene.render.resolution_y * percentage / 100),
        "percentage": percentage,
        "fps": scene.render.fps,
    }
    if scene.render.engine == "CYCLES":
        info["device"] = scene.cycles.device
        info["samples"] = scene.cycles.samples
        info["denoiseOnGpu"] = bool(scene.cycles.use_denoising and getattr(scene.cycles, "denoising_use_gpu", False))
        info["persistentData"] = bool(scene.render.use_persistent_data)
    return info


def reset_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    return bpy.context.scene


def build_studio_stage(scene):
    # Soft studio floor plane
    bpy.ops.mesh.primitive_plane_add(size=24.0, location=(0.0, 0.0, 0.0))
    floor = bpy.context.active_object
    floor.name = "ShotFlow_Floor"
    floor.data.materials.append(make_material("FloorMat", (0.04, 0.05, 0.08, 1.0), roughness=0.55))

    # 3-point lighting rig (Key / Fill / Rim)
    light_specs = [
        ("KeyLight", "AREA", (4.2, -4.5, 5.5), 420.0, (1.0, 0.94, 0.86)),
        ("FillLight", "AREA", (-4.8, -3.2, 3.4), 160.0, (0.68, 0.84, 1.0)),
        ("RimLight", "SPOT", (0.0, 5.0, 4.8), 320.0, (0.45, 0.82, 1.0)),
    ]
    for name, ltype, loc, energy, color in light_specs:
        bpy.ops.object.light_add(type=ltype, location=loc)
        obj = bpy.context.active_object
        obj.name = name
        obj.data.energy = energy
        obj.data.color = color


def build_beat_geometry(beats, frame_scale):
    # PLACEHOLDER: one sphere per beat. Replace this with the scene the video is about; keep returning
    # (object, start_frame, end_frame) per beat so setup_camera_rig() can follow the action.
    palette = [
        (0.22, 0.74, 0.97, 1.0),
        (0.96, 0.62, 0.04, 1.0),
        (0.96, 0.25, 0.37, 1.0),
        (0.18, 0.83, 0.75, 1.0),
    ]
    markers = []
    for idx, beat in enumerate(beats):
        x_pos = (idx - (len(beats) - 1) * 0.5) * 3.2
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=3, radius=0.85, location=(x_pos, 0.0, 1.15))
        obj = bpy.context.active_object
        obj.name = f"Beat_{beat.get('id', idx + 1)}"
        obj.data.materials.append(make_material(f"BeatMat_{idx}", palette[idx % len(palette)], roughness=0.25))

        sf, ef = beat_frames(beat, frame_scale)
        obj.scale = (0.85, 0.85, 0.85)
        obj.keyframe_insert(data_path="scale", frame=sf)
        obj.scale = (1.12, 1.12, 1.12)
        obj.keyframe_insert(data_path="scale", frame=int((sf + ef) * 0.5))
        obj.scale = (0.95, 0.95, 0.95)
        obj.keyframe_insert(data_path="scale", frame=ef)
        markers.append((obj, sf, ef))
    return markers


def setup_camera_rig(scene, markers):
    bpy.ops.object.empty_add(type="PLAIN_AXES", location=(0.0, 0.0, 1.15))
    target = bpy.context.active_object
    target.name = "CameraTarget"

    bpy.ops.object.camera_add(location=(0.0, -7.2, 2.3))
    cam = bpy.context.active_object
    cam.name = "ShotFlow_Camera"
    cam.data.lens = 42
    constraint = cam.constraints.new(type="TRACK_TO")
    constraint.target = target
    constraint.track_axis = "TRACK_NEGATIVE_Z"
    constraint.up_axis = "UP_Y"
    scene.camera = cam

    for obj, sf, ef in markers:
        loc = obj.location
        target.location = (loc.x, loc.y, loc.z)
        target.keyframe_insert(data_path="location", frame=sf)
        target.keyframe_insert(data_path="location", frame=ef)

        cam.location = (loc.x - 0.8, -6.8, 2.2)
        cam.keyframe_insert(data_path="location", frame=sf)
        cam.location = (loc.x + 0.8, -5.6, 2.05)
        cam.keyframe_insert(data_path="location", frame=ef)


def main():
    args = parse_cli_args()
    with open(args.timeline, "r", encoding="utf-8") as f:
        timeline = json.load(f)

    if bpy is None:
        raise RuntimeError("This script must be executed inside Blender: blender -b -P scene_builder.py -- --mode draft")

    scene = reset_scene()
    frame_scale = configure_render(scene, timeline, args.mode, samples=args.samples, scale=args.scale, engine=args.engine)
    build_studio_stage(scene)
    markers = build_beat_geometry(timeline.get("beats", []), frame_scale)
    setup_camera_rig(scene, markers)

    if args.export_glb:
        os.makedirs(os.path.dirname(os.path.abspath(args.export_glb)), exist_ok=True)
        bpy.ops.export_scene.gltf(filepath=args.export_glb, export_format="GLB")

    out_path = args.out or os.path.join("out", f"{args.mode}_raw.mp4")
    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)

    # Text that will be hard to read is reported before anything is rendered; ShotFlow repeats it after the render.
    warnings = text_warnings()
    with open(os.path.join(os.path.dirname(os.path.abspath(out_path)), f"{args.mode}_scene_warnings.json"), "w", encoding="utf-8") as f:
        json.dump(warnings, f, ensure_ascii=False)
    for warning in warnings:
        print(f"[shotflow] warning: {warning}", flush=True)
    settings = render_settings(scene, args.mode)
    with open(os.path.join(os.path.dirname(os.path.abspath(out_path)), f"{args.mode}_render_settings.json"), "w", encoding="utf-8") as f:
        json.dump(settings, f)
    print("[shotflow] %s render settings: %s" % (args.mode, json.dumps(settings)), flush=True)
    if settings.get("device") == "CPU":
        print("[shotflow] note: Cycles found no GPU device, so this render uses the CPU and takes several times longer.", flush=True)

    if args.stills:
        # A few single frames to judge the look, with this mode's settings (no video is written).
        stills_dir = os.path.join(os.path.dirname(os.path.abspath(out_path)), "stills")
        os.makedirs(stills_dir, exist_ok=True)
        if hasattr(scene.render.image_settings, "media_type"):
            scene.render.image_settings.media_type = "IMAGE"
        scene.render.image_settings.file_format = "PNG"
        for value in args.stills.split(","):
            seconds = float(value)
            scene.frame_set(min(scene.frame_end, frame_at(seconds, scene)))
            scene.render.filepath = os.path.join(stills_dir, f"{args.mode}_{seconds:06.2f}s.png")
            bpy.ops.render.render(write_still=True)
            print(f"[shotflow] still {seconds:.2f}s -> {scene.render.filepath}", flush=True)
        return

    if args.mode == "final":
        print("[shotflow] final render: the first frame can take a few minutes while Blender prepares its render kernels.", flush=True)
    scene.render.filepath = os.path.abspath(out_path)
    bpy.ops.render.render(animation=True)


if __name__ == "__main__":
    main()
`;
}

function buildPreviewHtml(timeline, title) {
  const esc = (s) =>
    String(s ?? "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>${esc(title)} — Mode 1D Preview</title>
<style>
  * { box-sizing: border-box; }
  html, body {
    margin: 0; padding: 0; height: 100%;
    background: #0b0d13; color: #f1f5f9;
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
  }
  .layout { display: grid; grid-template-columns: 1fr 330px; height: 100%; }
  .stage {
    position: relative; display: flex; flex-direction: column;
    align-items: center; justify-content: center; padding: 18px; gap: 12px;
  }
  .video-wrap { position: relative; max-height: calc(100vh - 110px); display: flex; }
  video {
    max-width: 100%; max-height: calc(100vh - 110px);
    border-radius: 12px; background: #000;
    box-shadow: 0 24px 64px rgba(0,0,0,0.65);
  }
  .safe-zone {
    position: absolute; top: 11%; bottom: 18%; left: 6%; right: 13%;
    border: 1.5px dashed rgba(56,189,248,0.8); border-radius: 8px;
    pointer-events: none; display: none;
  }
  .safe-zone.visible { display: block; }
  .toolbar { display: flex; gap: 8px; }
  button {
    background: #1e293b; color: #f1f5f9; border: 1px solid rgba(148,163,184,0.25);
    border-radius: 8px; padding: 6px 12px; font-size: 12px; cursor: pointer;
  }
  button.active { border-color: #38bdf8; color: #38bdf8; }
  aside {
    background: #141824; border-left: 1px solid rgba(148,163,184,0.16);
    padding: 16px; overflow-y: auto; display: flex; flex-direction: column; gap: 10px;
  }
  h1 { margin: 0; font-size: 14px; color: #38bdf8; }
  .meta { font-size: 11.5px; color: #94a3b8; }
  .beat {
    background: #1b2131; border: 1px solid rgba(148,163,184,0.16);
    border-radius: 9px; padding: 10px; text-align: left; cursor: pointer;
  }
  .beat:hover { border-color: #38bdf8; }
  .beat-head { font-size: 10.5px; color: #f59e0b; font-weight: 700; margin-bottom: 4px; }
  .beat-title { font-size: 12.5px; font-weight: 700; margin-bottom: 3px; }
  .beat-sub { font-size: 11px; color: #94a3b8; line-height: 1.4; }
</style>
</head>
<body>
<div class="layout">
  <main class="stage">
    <div class="toolbar">
      <button id="draftBtn" class="active">Draft (out/draft.mp4)</button>
      <button id="finalBtn">Final (out/final.mp4)</button>
      <button id="safeBtn">9:16 Safe Zone</button>
    </div>
    <div class="video-wrap">
      <video id="vid" controls src="out/draft.mp4"></video>
      <div id="safeZone" class="safe-zone"></div>
    </div>
    <div class="meta">${timeline.width}x${timeline.height} · ${timeline.fps}fps · ${timeline.totalSec}s · ${timeline.beats.length} beats</div>
  </main>
  <aside>
    <h1>${esc(title)}</h1>
    <div class="meta">Mode 1D (Blender Headless / bpy). Click any beat to seek.</div>
    <div id="beats"></div>
  </aside>
</div>
<script>
const TIMELINE = ${safeJson(timeline)};
const vid = document.getElementById("vid");
const beatsEl = document.getElementById("beats");
document.getElementById("draftBtn").onclick = (e) => {
  vid.src = "out/draft.mp4"; e.target.classList.add("active");
  document.getElementById("finalBtn").classList.remove("active");
};
document.getElementById("finalBtn").onclick = (e) => {
  vid.src = "out/final.mp4"; e.target.classList.add("active");
  document.getElementById("draftBtn").classList.remove("active");
};
document.getElementById("safeBtn").onclick = (e) => {
  e.target.classList.toggle("active");
  document.getElementById("safeZone").classList.toggle("visible");
};
for (const b of TIMELINE.beats) {
  const btn = document.createElement("button");
  btn.className = "beat";
  btn.innerHTML = '<div class="beat-head"></div><div class="beat-title"></div><div class="beat-sub"></div>';
  btn.querySelector(".beat-head").textContent = "BEAT " + b.id + " · " + b.startSec + "s–" + b.endSec + "s (F" + b.startFrame + "–" + b.endFrame + ")";
  btn.querySelector(".beat-title").textContent = b.title;
  btn.querySelector(".beat-sub").textContent = b.narration || "";
  btn.onclick = () => { vid.currentTime = b.startSec; vid.play().catch(() => {}); };
  beatsEl.appendChild(btn);
}
</script>
</body>
</html>`;
}

export function initBlenderProject(outDir, opts = {}) {
  const absDir = path.resolve(outDir);
  const audioDir = path.join(absDir, "audio");
  const outSub = path.join(absDir, "out");
  fs.mkdirSync(audioDir, { recursive: true });
  fs.mkdirSync(outSub, { recursive: true });

  const sizeKey = SIZES[opts.size] ? opts.size : "9:16";
  const { width, height } = SIZES[sizeKey];
  const fps = Number(opts.fps) || 30;
  const title = opts.title || "ShotFlow Mode 1D Scene";
  const voice = opts.voice || undefined; // undefined: chosen per beat from the narration's language
  const pace = Number(opts.pace) || 1.0;
  const musicStyle = opts.musicStyle || "lofi";
  const blender = findBlenderBinary();

  const rawBeats =
    Array.isArray(opts.beats) && opts.beats.length > 0
      ? opts.beats
      : [
          { id: "01", title: "Opening Reveal", narration: "Introducing a deterministic 3D pipeline powered by Audio-First timing." },
          { id: "02", title: "Core Mechanism", narration: "Draft fast in Eevee, inspect every cut, and polish geometry automatically." },
          { id: "03", title: "Final Delivery", narration: "Render once in Cycles with studio lighting and minus fourteen LUFS audio." },
        ];

  const leadIn = 0.2;
  const tailPad = 0.5;
  let cursor = 0;
  const beats = [];
  const audioTracks = [];

  for (let i = 0; i < rawBeats.length; i++) {
    const b = rawBeats[i];
    const id = toSafeId(b.id, String(i + 1).padStart(2, "0")); // used in audio file names
    const narration = String(b.narration || b.subtitle || "");
    const ttsRes = synthesizeSceneAudio(
      { id: `b${id}`, narration, durationSec: b.durationSec || 3.5 },
      audioDir,
      { noTts: Boolean(opts.noTts), voice, pace, offline: Boolean(opts.offline) }
    );
    const startSec = Number(cursor.toFixed(3));
    const segDur = Math.max(1.8, ttsRes.durationSec + tailPad);
    const endSec = Number((cursor + segDur).toFixed(3));
    const startFrame = Math.max(1, Math.round(startSec * fps) + 1);
    const endFrame = Math.max(startFrame + 1, Math.round(endSec * fps));
    cursor = endSec;

    if (ttsRes.audioPath && fs.existsSync(ttsRes.audioPath)) {
      audioTracks.push({ path: ttsRes.audioPath, delayMs: Math.round((startSec + leadIn) * 1000) });
    }
    beats.push({
      id,
      title: String(b.title || b.headline || `Beat ${i + 1}`),
      narration,
      shotCaptions: Array.isArray(b.shotCaptions) ? b.shotCaptions.map(String) : null,
      startSec,
      endSec,
      durationSec: Number((endSec - startSec).toFixed(3)),
      startFrame,
      endFrame,
      ttsEngine: ttsRes.engine,
      voice: ttsRes.voiceUsed || null,
      // When the voice starts and stops inside the video, and every word's time (for captions and actions).
      narrationStartSec: ttsRes.audioPath ? Number((startSec + leadIn).toFixed(3)) : null,
      narrationEndSec: ttsRes.audioPath ? Number((startSec + leadIn + ttsRes.durationSec - 0.45).toFixed(3)) : null,
      words: ttsRes.audioPath
        ? (ttsRes.cues || []).map((c) => ({ text: c.text || c.word, startSec: Number((startSec + leadIn + c.startSec).toFixed(3)), endSec: Number((startSec + leadIn + c.endSec).toFixed(3)) }))
        : [],
      cueTiming: ttsRes.audioPath ? ttsRes.cueSource || "estimated" : "none",
    });
  }

  const totalSec = Number(cursor.toFixed(2));
  const totalFrames = Math.max(2, Math.round(totalSec * fps));
  const timeline = {
    version: "1.0",
    mode: "1D",
    title,
    size: sizeKey,
    width,
    height,
    fps,
    totalSec,
    totalFrames,
    gpuBackend: blender.gpuBackend,
    beats,
  };

  const timelinePath = path.join(absDir, "timeline.json");
  fs.writeFileSync(timelinePath, JSON.stringify(timeline, null, 2));

  const narrationMaster = path.join(audioDir, "narration_master.wav");
  if (audioTracks.length > 0) {
    const ffArgs = ["-y", "-v", "error"];
    for (const tr of audioTracks) ffArgs.push("-i", tr.path);
    const delays = audioTracks.map((tr, idx) => `[${idx}:a]adelay=${tr.delayMs}|${tr.delayMs}[a${idx}]`).join("; ");
    const inputs = audioTracks.map((_, idx) => `[a${idx}]`).join("");
    ffArgs.push(
      "-filter_complex",
      `${delays}; ${inputs}amix=inputs=${audioTracks.length}:normalize=0,apad=whole_dur=${totalSec}[outa]`,
      "-map",
      "[outa]",
      "-ar",
      "48000",
      "-ac",
      "2",
      narrationMaster
    );
    execFileSync("ffmpeg", ffArgs, { env: ENV_WITH_PATH });
  } else {
    execFileSync(
      "ffmpeg",
      ["-y", "-v", "error", "-f", "lavfi", "-i", "anullsrc=r=48000:cl=stereo", "-t", String(totalSec), narrationMaster],
      { env: ENV_WITH_PATH }
    );
  }

  const bgmPath = path.join(audioDir, "bgm.wav");
  writeMusicWav(bgmPath, { style: musicStyle, durationSec: totalSec, seed: 2026 });

  // The scene script is where the user's work goes: a later init (new narration, new music) rebuilds the
  // timeline and audio but never replaces an edited script unless asked to, and then keeps a backup.
  const scriptPath = path.join(absDir, "scene_builder.py");
  const template = buildSceneBuilderPy();
  const existing = fs.existsSync(scriptPath) ? fs.readFileSync(scriptPath, "utf8") : null;
  const edited = existing !== null && existing !== template;
  const scriptKept = edited && !opts.force;
  if (edited && opts.force) fs.writeFileSync(`${scriptPath}.bak`, existing);
  if (!scriptKept) fs.writeFileSync(scriptPath, template);

  const previewHtmlPath = path.join(absDir, "preview.html");
  fs.writeFileSync(previewHtmlPath, buildPreviewHtml(timeline, title));

  return {
    outDir: absDir,
    timelinePath,
    scriptPath,
    scriptKept,
    previewHtmlPath,
    narrationMaster,
    bgmPath,
    totalSec,
    totalFrames,
    beatCount: beats.length,
    blender,
  };
}

/**
 * Time limit for the headless Blender run. An explicit value wins; otherwise it scales with the
 * work: 2 s per draft frame (Eevee, half resolution) or 30 s per final frame (Cycles), never under 10 minutes.
 */
export function blenderTimeoutMs(timeline, mode, overrideSec) {
  const explicit = Number(overrideSec);
  if (Number.isFinite(explicit) && explicit > 0) return Math.round(explicit * 1000);
  const frames = Math.max(1, Number(timeline?.totalFrames) || 1);
  const perFrameSec = mode === "final" ? 30 : 2;
  return Math.max(600, Math.ceil(frames * perFrameSec)) * 1000;
}

/**
 * Caption cues for a Mode 1D video, in video time, from timeline.json: each beat's narration is split
 * into caption lines timed from its word times (or its \`shotCaptions\`, spread over the spoken span).
 */
export function blenderCaptionCues(timeline) {
  const cues = [];
  for (const beat of timeline.beats || []) {
    const from = beat.narrationStartSec;
    const to = beat.narrationEndSec;
    if (typeof from !== "number" || typeof to !== "number" || !(to > from) || !beat.narration) continue;
    if (Array.isArray(beat.shotCaptions) && beat.shotCaptions.length > 0) {
      const total = beat.shotCaptions.reduce((n, line) => n + Math.max(1, String(line).length), 0);
      let done = 0;
      for (const line of beat.shotCaptions) {
        const start = from + ((to - from) * done) / total;
        done += Math.max(1, String(line).length);
        cues.push({ text: String(line), startSec: Number(start.toFixed(3)), endSec: Number((from + ((to - from) * done) / total).toFixed(3)) });
      }
      continue;
    }
    const words = (beat.words || []).map((w) => ({ text: w.text, startSec: w.startSec - from, endSec: w.endSec - from }));
    const chunks = buildCaptionChunks(beat.narration, words, to - from + 0.45);
    chunks.forEach((chunk, i) => {
      const start = from + Math.max(0, chunk.startSec);
      const next = i + 1 < chunks.length ? from + chunks[i + 1].startSec : to;
      cues.push({ text: chunk.text, startSec: Number(start.toFixed(3)), endSec: Number(Math.min(beat.endSec ?? to, Math.max(start + 0.4, next)).toFixed(3)) });
    });
  }
  return cues;
}

function srtTime(sec) {
  const ms = Math.max(0, Math.round(sec * 1000));
  const pad = (n, w = 2) => String(n).padStart(w, "0");
  return `${pad(Math.floor(ms / 3600000))}:${pad(Math.floor((ms % 3600000) / 60000))}:${pad(Math.floor((ms % 60000) / 1000))},${pad(ms % 1000, 3)}`;
}

export async function renderBlenderProject(dir, opts = {}) {
  const absDir = path.resolve(dir);
  const blender = findBlenderBinary();
  if (!blender.found) {
    throw new Error(
      "Blender not found. Install via 'brew install --cask blender' or set SHOTFLOW_BLENDER=/path/to/blender"
    );
  }

  const mode = opts.mode === "final" ? "final" : "draft";
  const timelinePath = path.join(absDir, "timeline.json");
  const scriptPath = path.join(absDir, "scene_builder.py");
  if (!fs.existsSync(timelinePath)) throw new Error(`Missing timeline.json in ${absDir}. Run 'shotflow blender init' first.`);
  if (!fs.existsSync(scriptPath)) throw new Error(`Missing scene_builder.py in ${absDir}. Run 'shotflow blender init' first.`);

  const outSub = path.join(absDir, "out");
  fs.mkdirSync(outSub, { recursive: true });
  const rawVideo = path.join(outSub, `${mode}_raw.mp4`);
  const videoPath = path.join(outSub, `${mode}.mp4`);
  // Draft and final keep their own cover and contact sheet; cover.png and sheet.jpg are the latest render's.
  const coverPath = path.join(outSub, `${mode}_cover.png`);
  const sheetPath = path.join(outSub, `${mode}_sheet.jpg`);
  const glbPath = opts.exportGlb ? path.join(outSub, "scene.glb") : null;

  const stills = (Array.isArray(opts.stills) ? opts.stills : String(opts.stills || "").split(","))
    .filter((v) => String(v).trim() !== "")
    .map(Number)
    .filter((n) => Number.isFinite(n) && n >= 0);
  const samples = opts.samples === undefined || opts.samples === null || opts.samples === "" ? 0 : Number(opts.samples);
  const scale = opts.scale === undefined || opts.scale === null || opts.scale === "" ? 0 : Number(opts.scale);
  if (!Number.isInteger(samples) || samples < 0 || samples > 4096) throw new Error(`--samples must be a whole number from 1 to 4096 (got '${opts.samples}').`);
  if (!Number.isInteger(scale) || scale < 0 || (scale > 0 && (scale < 10 || scale > 100))) throw new Error(`--scale is a resolution percentage from 10 to 100 (got '${opts.scale}').`);
  const scriptText = fs.readFileSync(scriptPath, "utf8");
  if ((samples > 0 || scale > 0 || stills.length > 0) && !scriptText.includes('"--stills"')) {
    throw new Error(
      "This scene_builder.py was written by an older ShotFlow and does not read --samples, --scale or --stills. " +
        "Run 'shotflow blender init <dir> --force' to get the current template (your file is kept as scene_builder.py.bak) and move your scene over, or set the values inside the script."
    );
  }

  const bArgs = ["-b", "-P", scriptPath, "--", "--mode", mode, "--timeline", timelinePath, "--out", rawVideo];
  if (glbPath) bArgs.push("--export-glb", glbPath);
  if (samples > 0) bArgs.push("--samples", String(samples));
  if (scale > 0) bArgs.push("--scale", String(scale));
  if (stills.length > 0) bArgs.push("--stills", stills.join(","));
  if (opts.eevee) {
    if (mode !== "final") throw new Error("--eevee is for --final: a draft is already rendered with Eevee.");
    if (!scriptText.includes('"--engine"')) {
      throw new Error("This scene_builder.py was written by an older ShotFlow and does not read --engine. Run 'shotflow blender init <dir> --force' to get the current template (your file is kept as scene_builder.py.bak) and move your scene over.");
    }
    bArgs.push("--engine", "eevee");
  }
  const timeoutMs = opts.timeoutMs ?? blenderTimeoutMs(JSON.parse(fs.readFileSync(timelinePath, "utf8")), mode, opts.timeoutSec);
  // The scene script reports text that will be hard to read (see text_warnings in scene_builder.py).
  const sceneWarningsPath = path.join(outSub, `${mode}_scene_warnings.json`);
  fs.rmSync(sceneWarningsPath, { force: true }); // never report an earlier render's findings
  const settingsPath = path.join(outSub, `${mode}_render_settings.json`);
  fs.rmSync(settingsPath, { force: true });
  const timelineSize = JSON.parse(fs.readFileSync(timelinePath, "utf8"));
  // What Blender rendered with, and a warning when a final is smaller than the project's frame size.
  const readRenderSettings = () => {
    try {
      return JSON.parse(fs.readFileSync(settingsPath, "utf8"));
    } catch {
      return null; // a scene_builder.py from an older ShotFlow writes no settings
    }
  };
  const sizeWarnings = (settings) => {
    const [fullW, fullH] = [Number(timelineSize.width), Number(timelineSize.height)];
    if (mode !== "final" || !settings || !(fullW > 0 && fullH > 0)) return [];
    if (settings.width >= fullW - 1 && settings.height >= fullH - 1) return [];
    return [
      `the final is ${settings.width}x${settings.height} (${settings.percentage}%), smaller than the ${fullW}x${fullH} this project asks for in timeline.json. ` +
        "Render at full size; if that cannot be done in the time available, tell the user and get their agreement before delivering a smaller video.",
    ];
  };
  const readSceneWarnings = () => {
    try {
      const list = JSON.parse(fs.readFileSync(sceneWarningsPath, "utf8"));
      return Array.isArray(list) ? list.map(String) : [];
    } catch {
      return []; // a scene_builder.py from an older ShotFlow writes no report
    }
  };
  try {
    execFileSync(blender.path, bArgs, { cwd: absDir, env: ENV_WITH_PATH, stdio: "inherit", timeout: timeoutMs });
  } catch (err) {
    if (err?.code === "ETIMEDOUT" || err?.signal === "SIGTERM") {
      throw new Error(`Blender did not finish within ${Math.round(timeoutMs / 1000)}s. Pass --timeout <seconds> to allow more time (or render --draft first).`);
    }
    throw err;
  }

  if (stills.length > 0) {
    const stillsDir = path.join(outSub, "stills");
    const files = fs.existsSync(stillsDir) ? fs.readdirSync(stillsDir).filter((f) => f.startsWith(`${mode}_`) && f.endsWith(".png")).sort().map((f) => path.join(stillsDir, f)) : [];
    const renderSettings = readRenderSettings();
    return { mode, stills: files, renderSettings, sceneWarnings: readSceneWarnings(), renderWarnings: sizeWarnings(renderSettings) };
  }

  // Safety fallback if Blender appended a frame-range suffix (e.g. draft_raw0001-0300.mp4)
  let resolvedRawVideo = rawVideo;
  if (!fs.existsSync(resolvedRawVideo)) {
    const matches = fs
      .readdirSync(outSub)
      .filter((f) => f.startsWith(`${mode}_raw`) && f.endsWith(".mp4"))
      .sort();
    if (matches.length > 0) {
      resolvedRawVideo = path.join(outSub, matches[matches.length - 1]);
    }
  }

  const narrationMaster = path.join(absDir, "audio", "narration_master.wav");
  const bgmPath = path.join(absDir, "audio", "bgm.wav");
  const timeline = JSON.parse(fs.readFileSync(timelinePath, "utf8"));
  const cutTimes = (timeline.beats || []).slice(1).map((b) => b.startSec);

  // Narration and bed go through the same audio path as the other modes: fitted to the picture,
  // ducked, one fixed gain to -14 LUFS, 44.1 kHz AAC (the one-pass loudnorm used here before rode the
  // gain and could drop up to 100 ms of audio near the end).
  // Captions: the narration, burned in below the action and written as subtitles.srt (opts.captions === false skips).
  const cues = opts.captions === false ? [] : blenderCaptionCues(timeline);
  const srtPath = cues.length > 0 ? path.join(outSub, "subtitles.srt") : null;
  if (cues.length > 0) {
    fs.writeFileSync(srtPath, cues.map((c, i) => `${i + 1}\n${srtTime(c.startSec)} --> ${srtTime(c.endSec)}\n${c.text}\n`).join("\n"), "utf8");
    const withAudio = path.join(outSub, `.${mode}_audio.mp4`);
    try {
      muxProgramAudio(resolvedRawVideo, withAudio, { narration: narrationMaster, bgm: bgmPath, bgmVolume: 0.22, workDir: outSub });
      await burnCaptions(withAudio, videoPath, cues, { mode: opts.captionMode || "bold" });
    } finally {
      fs.rmSync(withAudio, { force: true });
    }
  } else {
    muxProgramAudio(resolvedRawVideo, videoPath, { narration: narrationMaster, bgm: bgmPath, bgmVolume: 0.22, workDir: outSub });
  }

  // A draft says so in the file itself, so 'shotflow check' and anyone handed the file can tell.
  if (mode === "draft") {
    const tagged = path.join(outSub, ".draft_tagged.mp4");
    execFileSync("ffmpeg", ["-y", "-v", "error", "-i", videoPath, "-map", "0", "-c", "copy", "-metadata", `comment=${SHOTFLOW_TAGS.draft}`, "-movflags", "+faststart", tagged], { env: ENV_WITH_PATH });
    fs.renameSync(tagged, videoPath);
  }

  const coverTime = Math.min(2.0, Math.max(0.2, (timeline.totalSec || 4) * 0.25));
  execFileSync(
    "ffmpeg",
    ["-y", "-v", "error", "-ss", coverTime.toFixed(2), "-i", videoPath, "-frames:v", "1", coverPath],
    { env: ENV_WITH_PATH }
  );

  const tripletsPath = cutTimes.length > 0 ? path.join(outSub, `${mode}_triplets.jpg`) : null;
  const qc = checkVideo(videoPath, {
    contactSheetPath: sheetPath,
    tripletsPath,
    cutTimes,
    checkLufs: opts.checkLufs !== false,
  });
  fs.writeFileSync(path.join(outSub, `${mode}_qc.json`), JSON.stringify(qc, null, 2));
  fs.copyFileSync(coverPath, path.join(outSub, "cover.png"));
  if (fs.existsSync(sheetPath)) fs.copyFileSync(sheetPath, path.join(outSub, "sheet.jpg"));

  return {
    mode,
    videoPath,
    coverPath,
    sheetPath,
    srtPath,
    captionCues: cues.length,
    tripletsPath: qc.tripletsPath,
    glbPath,
    qc,
    renderSettings: readRenderSettings(),
    sceneWarnings: readSceneWarnings(),
    renderWarnings: sizeWarnings(readRenderSettings()),
  };
}
