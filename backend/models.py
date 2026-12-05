from __future__ import annotations

from typing import Literal
from pydantic import BaseModel, Field, field_validator


class WallGeometryConfig(BaseModel):
    total_width_mm: float = Field(16800.0, gt=0, description="Total wall width in mm (e.g. 16800)")
    total_height_mm: float = Field(2500.0, gt=0, description="Total wall height in mm (e.g. 2500)")
    module_count: int = Field(4, ge=1, le=12, description="Number of repeating modules (e.g. 4 x Module A)")
    module_width_mm: float = Field(4200.0, gt=0, description="Width of one module in mm")
    mc_safe_zone_mm: float = Field(1280.0, gt=0, description="Central calm travertine backdrop behind MC")


class SeamSafetyReport(BaseModel):
    cut_position_mm: float
    panel_left: str
    panel_right: str
    zone_name: str
    min_clearance_mm: float
    status: Literal["safe", "warning", "collision"]
    note: str


class PrintPrepRequest(BaseModel):
    source_asset: str = Field(
        "Proof_01_Single_Module_A_4200x2500.png",
        description="Filename in assets/deka_sig_v01/proofs or uploaded masters",
    )
    module_width_mm: float = Field(4200.0, gt=0)
    module_height_mm: float = Field(2500.0, gt=0)
    panel_widths_mm: list[float] = Field(
        default_factory=lambda: [900.0, 1200.0, 1200.0, 900.0],
        description="Roll cut widths in mm; each <= max_roll_width_mm",
    )
    max_roll_width_mm: float = Field(1200.0, gt=0)
    bleed_mm: float = Field(25.0, ge=0, le=100)
    overlap_mm: float = Field(15.0, ge=0, le=50)
    target_dpi: float = Field(150.0, ge=36.0, le=300.0)
    color_space: Literal["cmyk_fogra39", "cmyk_default", "srgb", "adobergb"] = "cmyk_fogra39"
    micro_grain_percent: float = Field(1.5, ge=0.0, le=5.0, description="Anti-banding micro-grain strength (%)")
    add_crop_marks: bool = True
    panel_prefix: str = Field("A", min_length=1, max_length=6)
    export_tiff_lzw: bool = True
    export_pdf_manifest: bool = True
    export_preview_png: bool = True
    icc_profile_path: str | None = Field(
        None,
        description="Optional absolute path to custom printer .icc profile (e.g. CoatedFOGRA39.icc)",
    )

    @field_validator("panel_widths_mm")
    @classmethod
    def validate_panels(cls, v: list[float]) -> list[float]:
        if not v:
            raise ValueError("panel_widths_mm must contain at least one panel width")
        if any(w <= 0 for w in v):
            raise ValueError("All panel widths must be positive")
        return v


class PanelExportInfo(BaseModel):
    panel_id: str
    index: int
    start_x_mm: float
    end_x_mm: float
    trim_width_mm: float
    trim_height_mm: float
    overlap_left_mm: float
    overlap_right_mm: float
    bleed_mm: float
    final_width_mm: float
    final_height_mm: float
    pixel_width: int
    pixel_height: int
    dpi: float
    color_space: str
    tiff_url: str | None = None
    tiff_size_mb: float | None = None
    preview_url: str | None = None


class PrintPrepResult(BaseModel):
    job_id: str
    source_asset: str
    source_pixels: list[int]
    master_pixels: list[int]
    target_dpi: float
    px_per_mm: float
    color_space: str
    icc_profile_used: str
    micro_grain_percent: float
    seam_safety: list[SeamSafetyReport]
    panels: list[PanelExportInfo]
    pdf_manifest_url: str | None = None
    elapsed_seconds: float
    notes: list[str]


class RegionalPromptZone(BaseModel):
    id: str
    label: str
    x_mm: float
    y_mm: float
    width_mm: float
    height_mm: float
    material: str
    prompt: str
    strength: float = Field(0.85, ge=0.0, le=1.0)


class ComfyWorkflowRequest(BaseModel):
    workflow_type: Literal["base_controlnet_regional", "tiled_upscale_16k_24k"] = "base_controlnet_regional"
    base_model: str = "flux1-dev-fp8.safetensors"
    prompt: str = (
        "Architectural luxury studio backdrop wall, DEKA Quiet Monolith, warm honed Roman travertine "
        "center sanctuary, micro-fluted smoked walnut timber wings, dark split basalt side piers, "
        "hairline aged champagne bronze trim, 2700K indirect cove lighting, velvet matte non-reflective "
        "surface reflectance below 3%, orthographic front elevation, ultra-sharp architectural photography"
    )
    negative_prompt: str = (
        "glossy reflections, specular hotspots, lens flare, curved perspective, distorted vertical lines, "
        "busy wallpaper pattern, clutter, text, watermark, banding, plastic sheen"
    )
    seed: int = 42002500
    steps: int = Field(28, ge=10, le=60)
    cfg: float = Field(3.5, ge=1.0, le=15.0)
    base_width_px: int = Field(4096, ge=1024, le=8192)
    base_height_px: int = Field(2432, ge=512, le=4864)
    controlnet_depth_weight: float = Field(0.85, ge=0.0, le=1.5)
    controlnet_lineart_weight: float = Field(0.92, ge=0.0, le=1.5)
    tile_size_px: int = Field(1024, ge=512, le=2048)
    tile_overlap_px: int = Field(128, ge=32, le=512)
    upscale_factor: float = Field(4.0, ge=2.0, le=8.0)
    tile_denoise: float = Field(0.28, ge=0.05, le=0.65)
    controlnet_tile_weight: float = Field(0.75, ge=0.0, le=1.2)
    gpu_profile: Literal["rtx_4090_24gb", "rtx_3090_24gb", "rtx_a5000_24gb", "rtx_a6000_48gb"] = "rtx_4090_24gb"
    regional_zones: list[RegionalPromptZone] = Field(default_factory=list)


class HardwareEstimate(BaseModel):
    gpu_profile: str
    target_pixels: list[int]
    megapixels: float
    tile_grid: list[int]
    total_tiles: int
    estimated_vram_gb: float
    estimated_ram_gb: float
    estimated_uncompressed_tiff_gb: float
    estimated_lzw_tiff_gb: float
    estimated_render_minutes: float
    fits_gpu_vram: bool
    warnings: list[str]


class ComfyQueueRequest(BaseModel):
    comfy_url: str = "http://127.0.0.1:8188"
    workflow_request: ComfyWorkflowRequest
