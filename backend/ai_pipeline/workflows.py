from __future__ import annotations

import json
import math
from pathlib import Path

from backend.models import ComfyWorkflowRequest, HardwareEstimate, RegionalPromptZone

DEFAULT_REGIONAL_ZONES: list[RegionalPromptZone] = [
    RegionalPromptZone(
        id="mc_sanctuary",
        label="MC Safe Zone (Honed Travertine)",
        x_mm=1455,
        y_mm=240,
        width_mm=1290,
        height_mm=2190,
        material="Honed Roman Travertine Warm Taupe",
        prompt="calm flat honed Roman travertine monolith, velvet matte reflectance below 3%, subtle mineral pores, low visual frequency behind presenter, 2700K indirect edge wash",
        strength=0.92,
    ),
    RegionalPromptZone(
        id="walnut_wings",
        label="Micro-Fluted Smoked Walnut Wings",
        x_mm=204,
        y_mm=70,
        width_mm=601,
        height_mm=2360,
        material="Smoked Walnut Micro-Flutes (19mm slats)",
        prompt="architectural vertical micro-fluted smoked walnut wood slats, ultra-matte open-pore timber grain, deep recessed shadow lines, zero varnish glare",
        strength=0.88,
    ),
    RegionalPromptZone(
        id="origami_frames",
        label="Origami Travertine Relief",
        x_mm=955,
        y_mm=74,
        width_mm=500,
        height_mm=2354,
        material="Sculpted Origami Stone Facets",
        prompt="faceted architectural origami travertine stone panels, subtle warm raking grazing shadow, precision mitered edges, matte mineral texture",
        strength=0.85,
    ),
    RegionalPromptZone(
        id="onyx_slits",
        label="Canyon Onyx 2700K Light Slits",
        x_mm=185,
        y_mm=74,
        width_mm=19,
        height_mm=2352,
        material="Backlit Honey Onyx + 2700K LED Cove",
        prompt="recessed backlit honey onyx light slit, warm 2700K soft architectural glow, no harsh lens bloom, champagne bronze hairline border",
        strength=0.90,
    ),
    RegionalPromptZone(
        id="basalt_piers",
        label="Split Basalt Seam Buffers",
        x_mm=805,
        y_mm=70,
        width_mm=150,
        height_mm=2360,
        material="Dark Split Slate / Graphite Basalt",
        prompt="matte dark charcoal split basalt stone pier, fine cleft mineral grain, ultra-low specular reflection, seamless vertical cut buffer",
        strength=0.82,
    ),
]


GPU_SPECS = {
    "rtx_4090_24gb": {"vram_gb": 24.0, "sec_per_tile": 5.2, "label": "NVIDIA RTX 4090 (24GB)"},
    "rtx_3090_24gb": {"vram_gb": 24.0, "sec_per_tile": 9.8, "label": "NVIDIA RTX 3090 (24GB)"},
    "rtx_a5000_24gb": {"vram_gb": 24.0, "sec_per_tile": 10.5, "label": "NVIDIA RTX A5000 (24GB)"},
    "rtx_a6000_48gb": {"vram_gb": 48.0, "sec_per_tile": 8.2, "label": "NVIDIA RTX A6000 (48GB)"},
}


def estimate_hardware_requirements(req: ComfyWorkflowRequest) -> HardwareEstimate:
    gpu = GPU_SPECS[req.gpu_profile]
    if req.workflow_type == "tiled_upscale_16k_24k":
        target_w = int(round(req.base_width_px * req.upscale_factor))
        target_h = int(round(req.base_height_px * req.upscale_factor))
    else:
        target_w = req.base_width_px
        target_h = req.base_height_px

    step_px = max(128, req.tile_size_px - req.tile_overlap_px)
    tiles_x = max(1, math.ceil(max(1, target_w - req.tile_overlap_px) / step_px))
    tiles_y = max(1, math.ceil(max(1, target_h - req.tile_overlap_px) / step_px))
    total_tiles = tiles_x * tiles_y

    # Realistic VRAM peak for Flux FP8 / SDXL + ControlNet Tile + Tiled VAE Decode
    base_model_vram = 12.2 if "flux" in req.base_model.lower() else 7.8
    tile_activation_vram = ((req.tile_size_px / 1024.0) ** 2) * 3.4
    controlnet_vram = 2.6 if req.workflow_type == "base_controlnet_regional" else 1.8
    est_vram = round(base_model_vram + tile_activation_vram + controlnet_vram, 1)

    megapixels = round((target_w * target_h) / 1_000_000.0, 2)
    # 4-channel CMYK 8-bit uncompressed + pyvips working buffers
    uncompressed_gb = round((target_w * target_h * 4) / (1024**3), 2)
    lzw_gb = round(uncompressed_gb * 0.62, 2)
    est_ram_gb = round(max(16.0, uncompressed_gb * 4.5 + 14.0), 1)
    est_minutes = round((total_tiles * gpu["sec_per_tile"]) / 60.0, 1)

    warnings: list[str] = []
    fits = est_vram <= (gpu["vram_gb"] - 1.5)
    if not fits:
        warnings.append(
            f"VRAM ước tính ({est_vram} GB) sát trần {gpu['label']}. Hãy giảm Tile Size xuống 1024 px hoặc bật Tiled VAE Decode."
        )
    if est_ram_gb > 64.0:
        warnings.append(
            f"Master {target_w}×{target_h} px cần ~{est_ram_gb} GB RAM nếu mở bằng Photoshop; hãy dùng Print-Prep pyvips streaming (chỉ tốn <4 GB RAM)."
        )
    if req.tile_overlap_px < 96:
        warnings.append(
            "Tile Overlap < 96 px dễ tạo vệt ghép giữa các ô vân đá/gỗ; khuyến nghị giữ 128–192 px."
        )

    return HardwareEstimate(
        gpu_profile=gpu["label"],
        target_pixels=[target_w, target_h],
        megapixels=megapixels,
        tile_grid=[tiles_x, tiles_y],
        total_tiles=total_tiles,
        estimated_vram_gb=est_vram,
        estimated_ram_gb=est_ram_gb,
        estimated_uncompressed_tiff_gb=uncompressed_gb,
        estimated_lzw_tiff_gb=lzw_gb,
        estimated_render_minutes=est_minutes,
        fits_gpu_vram=fits,
        warnings=warnings,
    )


def build_base_controlnet_workflow(req: ComfyWorkflowRequest) -> dict:
    """Build ComfyUI API-format JSON workflow: Base 4K Generation + Multi-ControlNet (Depth + Lineart) + Regional Conditioning."""
    zones = req.regional_zones or DEFAULT_REGIONAL_ZONES
    scale_x = req.base_width_px / 4200.0
    scale_y = req.base_height_px / 2500.0

    workflow: dict[str, dict] = {
        "1": {
            "class_type": "CheckpointLoaderSimple",
            "inputs": {"ckpt_name": req.base_model},
            "_meta": {"title": "Load Base Checkpoint (Flux.1 Dev FP8 / SDXL Architecture)"},
        },
        "2": {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": req.prompt, "clip": ["1", 1]},
            "_meta": {"title": "Global Positive Prompt (Velvet Matte + 2700K)"},
        },
        "3": {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": req.negative_prompt, "clip": ["1", 1]},
            "_meta": {"title": "Global Negative Prompt (Anti-Glare / Anti-Distortion)"},
        },
        "4": {
            "class_type": "EmptyLatentImage",
            "inputs": {"width": req.base_width_px, "height": req.base_height_px, "batch_size": 1},
            "_meta": {"title": f"DEKA Module A Latent ({req.base_width_px}x{req.base_height_px})"},
        },
        "5": {
            "class_type": "LoadImage",
            "inputs": {"image": "controlnet_depth_deka_moduleA.png"},
            "_meta": {"title": "Load CAD Depth Map (4200x2500mm Ratio)"},
        },
        "6": {
            "class_type": "LoadImage",
            "inputs": {"image": "controlnet_lineart_deka_moduleA.png"},
            "_meta": {"title": "Load CAD Lineart Blueprint"},
        },
        "7": {
            "class_type": "ControlNetLoader",
            "inputs": {"control_net_name": "controlnet-depth-architectural-v1.safetensors"},
            "_meta": {"title": "ControlNet Depth Loader"},
        },
        "8": {
            "class_type": "ControlNetLoader",
            "inputs": {"control_net_name": "controlnet-lineart-architectural-v1.safetensors"},
            "_meta": {"title": "ControlNet Lineart Loader"},
        },
    }

    # Chain regional prompt ConditioningSetArea nodes onto global positive conditioning
    current_pos_ref = ["2", 0]
    next_id = 20
    for zone in zones:
        encode_id = str(next_id)
        area_id = str(next_id + 1)
        combine_id = str(next_id + 2)
        next_id += 3

        zx = int(round((zone.x_mm * scale_x) / 8.0) * 8)
        zy = int(round((zone.y_mm * scale_y) / 8.0) * 8)
        zw = max(64, int(round((zone.width_mm * scale_x) / 8.0) * 8))
        zh = max(64, int(round((zone.height_mm * scale_y) / 8.0) * 8))

        workflow[encode_id] = {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": f"{zone.material}, {zone.prompt}", "clip": ["1", 1]},
            "_meta": {"title": f"Regional Prompt: {zone.label}"},
        }
        workflow[area_id] = {
            "class_type": "ConditioningSetArea",
            "inputs": {
                "conditioning": [encode_id, 0],
                "width": zw,
                "height": zh,
                "x": zx,
                "y": zy,
                "strength": zone.strength,
            },
            "_meta": {"title": f"Lock Region Coordinates: {zone.id}"},
        }
        workflow[combine_id] = {
            "class_type": "ConditioningCombine",
            "inputs": {"conditioning_1": current_pos_ref, "conditioning_2": [area_id, 0]},
            "_meta": {"title": f"Merge Region {zone.id}"},
        }
        current_pos_ref = [combine_id, 0]

    # Apply Depth + Lineart ControlNets locking CAD geometry
    workflow["9"] = {
        "class_type": "ControlNetApplyAdvanced",
        "inputs": {
            "positive": current_pos_ref,
            "negative": ["3", 0],
            "control_net": ["7", 0],
            "image": ["5", 0],
            "strength": req.controlnet_depth_weight,
            "start_percent": 0.0,
            "end_percent": 0.92,
        },
        "_meta": {"title": "Apply ControlNet Depth (Architectural Relief Lock)"},
    }
    workflow["10"] = {
        "class_type": "ControlNetApplyAdvanced",
        "inputs": {
            "positive": ["9", 0],
            "negative": ["9", 1],
            "control_net": ["8", 0],
            "image": ["6", 0],
            "strength": req.controlnet_lineart_weight,
            "start_percent": 0.0,
            "end_percent": 0.95,
        },
        "_meta": {"title": "Apply ControlNet Lineart (CAD Seam & Fluting Lock)"},
    }
    workflow["11"] = {
        "class_type": "KSampler",
        "inputs": {
            "model": ["1", 0],
            "positive": ["10", 0],
            "negative": ["10", 1],
            "latent_image": ["4", 0],
            "seed": req.seed,
            "steps": req.steps,
            "cfg": req.cfg,
            "sampler_name": "dpmpp_2m_sde",
            "scheduler": "karras",
            "denoise": 1.0,
        },
        "_meta": {"title": "KSampler Base 4K Generation"},
    }
    workflow["12"] = {
        "class_type": "VAEDecodeTiled",
        "inputs": {"samples": ["11", 0], "vae": ["1", 2], "tile_size": 512, "overlap": 64},
        "_meta": {"title": "Tiled VAE Decode (Low-VRAM Safe)"},
    }
    workflow["13"] = {
        "class_type": "SaveImage",
        "inputs": {"images": ["12", 0], "filename_prefix": "DEKA_ModuleA_Base4K"},
        "_meta": {"title": "Save Base 4K Master PNG"},
    }

    return workflow


def build_tiled_upscale_workflow(req: ComfyWorkflowRequest) -> dict:
    """Build ComfyUI API-format JSON workflow: Ultimate SD Upscale + ControlNet Tile (16K–24K+ lossless micro-texture)."""
    est = estimate_hardware_requirements(req)
    return {
        "1": {
            "class_type": "CheckpointLoaderSimple",
            "inputs": {"ckpt_name": req.base_model},
            "_meta": {"title": "Load Realism Micro-Texture Checkpoint"},
        },
        "2": {
            "class_type": "LoadImage",
            "inputs": {"image": "DEKA_ModuleA_Base4K_00001_.png"},
            "_meta": {"title": "Load Approved 4K Base Master"},
        },
        "3": {
            "class_type": "UpscaleModelLoader",
            "inputs": {"model_name": "4x_NMKD-Siax_200k.pth"},
            "_meta": {"title": "Load 4x Architectural Texture Upscaler (ESRGAN / SUPIR)"},
        },
        "4": {
            "class_type": "ControlNetLoader",
            "inputs": {"control_net_name": "controlnet-tile-sdxl-1.0.safetensors"},
            "_meta": {"title": "Load ControlNet Tile (Anti-Hallucination Seam Lock)"},
        },
        "5": {
            "class_type": "CLIPTextEncode",
            "inputs": {
                "text": (
                    f"{req.prompt}, extreme macro micro-texture of honed travertine stone pores, "
                    "natural open-pore smoked walnut wood grain, fine brushed bronze metal micro-scratches, "
                    "print-grade 150 DPI 1:1 fidelity, zero plastic smoothing"
                ),
                "clip": ["1", 1],
            },
            "_meta": {"title": "Micro-Texture Detail Prompt"},
        },
        "6": {
            "class_type": "CLIPTextEncode",
            "inputs": {"text": req.negative_prompt, "clip": ["1", 1]},
            "_meta": {"title": "Negative Prompt"},
        },
        "7": {
            "class_type": "ControlNetApplyAdvanced",
            "inputs": {
                "positive": ["5", 0],
                "negative": ["6", 0],
                "control_net": ["4", 0],
                "image": ["2", 0],
                "strength": req.controlnet_tile_weight,
                "start_percent": 0.0,
                "end_percent": 0.9,
            },
            "_meta": {"title": "Apply ControlNet Tile"},
        },
        "8": {
            "class_type": "UltimateSDUpscale",
            "inputs": {
                "image": ["2", 0],
                "model": ["1", 0],
                "positive": ["7", 0],
                "negative": ["7", 1],
                "vae": ["1", 2],
                "upscale_model": ["3", 0],
                "upscale_by": req.upscale_factor,
                "seed": req.seed,
                "steps": max(16, req.steps - 8),
                "cfg": req.cfg,
                "sampler_name": "dpmpp_2m_sde",
                "scheduler": "karras",
                "denoise": req.tile_denoise,
                "mode_type": "Linear",
                "tile_width": req.tile_size_px,
                "tile_height": req.tile_size_px,
                "mask_blur": 16,
                "tile_padding": req.tile_overlap_px,
                "seam_fix_mode": "Half Tile",
                "seam_fix_denoise": 0.22,
                "seam_fix_width": 64,
                "seam_fix_mask_blur": 16,
                "seam_fix_padding": 32,
                "force_uniform_tiles": True,
                "tiled_decode": True,
            },
            "_meta": {
                "title": (
                    f"Ultimate SD Upscale ({est.target_pixels[0]}x{est.target_pixels[1]} px | "
                    f"{est.total_tiles} tiles @ {req.tile_size_px}px / {req.tile_overlap_px}px overlap)"
                )
            },
        },
        "9": {
            "class_type": "SaveImage",
            "inputs": {
                "images": ["8", 0],
                "filename_prefix": f"DEKA_ModuleA_Upscaled_{est.target_pixels[0]}x{est.target_pixels[1]}",
            },
            "_meta": {"title": "Save 16K–24K Print Master for pyvips Print-Prep"},
        },
    }


def export_default_workflows(workflows_dir: Path) -> None:
    """Write ready-to-import ComfyUI JSON workflow templates to disk."""
    workflows_dir.mkdir(parents=True, exist_ok=True)
    base_req = ComfyWorkflowRequest(workflow_type="base_controlnet_regional")
    tile_req = ComfyWorkflowRequest(workflow_type="tiled_upscale_16k_24k")

    (workflows_dir / "01_deka_base_controlnet_regional.json").write_text(
        json.dumps(build_base_controlnet_workflow(base_req), indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
    (workflows_dir / "02_deka_tiled_upscale_16k_24k.json").write_text(
        json.dumps(build_tiled_upscale_workflow(tile_req), indent=2, ensure_ascii=False),
        encoding="utf-8",
    )
