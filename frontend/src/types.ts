export interface AssetItem {
  name: string;
  url: string;
  size_kb: number;
}

export interface ProjectAssetsResponse {
  project_name: string;
  default_wall: {
    total_width_mm: number;
    total_height_mm: number;
    module_count: number;
    module_width_mm: number;
    panel_widths_mm: number[];
    mc_safe_zone_mm: number;
  };
  proofs: AssetItem[];
  uploads: AssetItem[];
  models_3d: AssetItem[];
  cad_vectors: AssetItem[];
  pbr_materials: AssetItem[];
  print_guide_excerpt: string;
}

export interface SeamSafetyReport {
  cut_position_mm: number;
  panel_left: string;
  panel_right: string;
  zone_name: string;
  min_clearance_mm: number;
  status: 'safe' | 'warning' | 'collision';
  note: string;
}

export interface PrintPrepRequest {
  source_asset: string;
  module_width_mm: number;
  module_height_mm: number;
  panel_widths_mm: number[];
  max_roll_width_mm: number;
  bleed_mm: number;
  overlap_mm: number;
  target_dpi: number;
  color_space: 'cmyk_fogra39' | 'cmyk_default' | 'srgb' | 'adobergb';
  micro_grain_percent: number;
  add_crop_marks: boolean;
  panel_prefix: string;
  export_tiff_lzw: boolean;
  export_pdf_manifest: boolean;
  export_preview_png: boolean;
}

export interface PanelExportInfo {
  panel_id: string;
  index: number;
  start_x_mm: number;
  end_x_mm: number;
  trim_width_mm: number;
  trim_height_mm: number;
  overlap_left_mm: number;
  overlap_right_mm: number;
  bleed_mm: number;
  final_width_mm: number;
  final_height_mm: number;
  pixel_width: number;
  pixel_height: number;
  dpi: number;
  color_space: string;
  tiff_url: string | null;
  tiff_size_mb: number | null;
  preview_url: string | null;
}

export interface PrintPrepResult {
  job_id: string;
  source_asset: string;
  source_pixels: [number, number];
  master_pixels: [number, number];
  target_dpi: number;
  px_per_mm: number;
  color_space: string;
  icc_profile_used: string;
  micro_grain_percent: number;
  seam_safety: SeamSafetyReport[];
  panels: PanelExportInfo[];
  pdf_manifest_url: string | null;
  elapsed_seconds: number;
  notes: string[];
}

export interface RegionalPromptZone {
  id: string;
  label: string;
  x_mm: number;
  y_mm: number;
  width_mm: number;
  height_mm: number;
  material: string;
  prompt: string;
  strength: number;
}

export interface ComfyWorkflowRequest {
  workflow_type: 'base_controlnet_regional' | 'tiled_upscale_16k_24k';
  base_model: string;
  prompt: string;
  negative_prompt: string;
  seed: number;
  steps: number;
  cfg: number;
  base_width_px: number;
  base_height_px: number;
  controlnet_depth_weight: number;
  controlnet_lineart_weight: number;
  tile_size_px: number;
  tile_overlap_px: number;
  upscale_factor: number;
  tile_denoise: number;
  controlnet_tile_weight: number;
  gpu_profile: 'rtx_4090_24gb' | 'rtx_3090_24gb' | 'rtx_a5000_24gb' | 'rtx_a6000_48gb';
  regional_zones: RegionalPromptZone[];
}

export interface HardwareEstimate {
  gpu_profile: string;
  target_pixels: [number, number];
  megapixels: number;
  tile_grid: [number, number];
  total_tiles: number;
  estimated_vram_gb: number;
  estimated_ram_gb: number;
  estimated_uncompressed_tiff_gb: number;
  estimated_lzw_tiff_gb: number;
  estimated_render_minutes: number;
  fits_gpu_vram: boolean;
  warnings: string[];
}

export interface ControlNetGuidesResponse {
  status: string;
  cad_source: string;
  resolution_px: [number, number];
  lineart_url: string;
  depth_url: string;
  regions_url: string;
}

export interface CsvPrintScheduleRow {
  bay: string;
  panel: string;
  global_start_mm: number;
  global_end_mm: number;
  width_mm: number;
  height_mm: number;
  dpi: number;
  pixel_width: number;
  pixel_height: number;
  substrate: string;
}

export interface CsvPrintScheduleResponse {
  loaded: boolean;
  filename: string | null;
  url?: string;
  total_panels?: number;
  total_bays?: number;
  bays: string[];
  total_width_mm?: number;
  rows: CsvPrintScheduleRow[];
}

