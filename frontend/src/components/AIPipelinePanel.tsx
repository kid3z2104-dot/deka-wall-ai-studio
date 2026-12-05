import React, { useEffect, useState } from 'react';
import {
  Cpu,
  Download,
  Grid,
  Layers,
  Play,
  RefreshCw,
  Server,
  Sliders,
  Sparkles,
  AlertTriangle,
  CheckCircle2,
} from 'lucide-react';
import { studioApi } from '../api';
import { StudioSlider } from './StudioSlider';
import type {
  ComfyWorkflowRequest,
  ControlNetGuidesResponse,
  HardwareEstimate,
  RegionalPromptZone,
} from '../types';

export const AIPipelinePanel: React.FC = () => {
  const [workflowType, setWorkflowType] = useState<'base_controlnet_regional' | 'tiled_upscale_16k_24k'>(
    'base_controlnet_regional'
  );
  const [comfyUrl, setComfyUrl] = useState('http://127.0.0.1:8188');
  const [comfyStatus, setComfyStatus] = useState<{ online: boolean; hint?: string } | null>(null);
  const [checkingComfy, setCheckingComfy] = useState(false);

  const [baseModel, setBaseModel] = useState('flux1-dev-fp8.safetensors');
  const [gpuProfile, setGpuProfile] = useState<ComfyWorkflowRequest['gpu_profile']>('rtx_4090_24gb');
  const [prompt, setPrompt] = useState(
    'Architectural luxury studio backdrop wall, DEKA Quiet Monolith, warm honed Roman travertine center sanctuary, micro-fluted smoked walnut timber wings, dark split basalt side piers, hairline aged champagne bronze trim, 2700K indirect cove lighting, velvet matte non-reflective surface reflectance below 3%, orthographic front elevation'
  );
  const [negativePrompt, setNegativePrompt] = useState(
    'glossy reflections, specular hotspots, lens flare, curved perspective, distorted vertical lines, busy wallpaper pattern, banding, plastic sheen'
  );
  const [depthWeight, setDepthWeight] = useState(0.85);
  const [lineartWeight, setLineartWeight] = useState(0.92);
  const [tileSize, setTileSize] = useState(1024);
  const [tileOverlap, setTileOverlap] = useState(128);
  const [upscaleFactor, setUpscaleFactor] = useState(4.0);
  const [tileDenoise, setTileDenoise] = useState(0.28);
  const [tileWeight, setTileWeight] = useState(0.75);

  const [zones, setZones] = useState<RegionalPromptZone[]>([]);
  const [selectedZoneId, setSelectedZoneId] = useState<string>('mc_sanctuary');

  const [guides, setGuides] = useState<ControlNetGuidesResponse | null>(null);
  const [generatingGuides, setGeneratingGuides] = useState(false);

  const [estimate, setEstimate] = useState<HardwareEstimate | null>(null);
  const [workflowJson, setWorkflowJson] = useState<Record<string, unknown> | null>(null);
  const [queueMessage, setQueueMessage] = useState<string | null>(null);
  const [queuing, setQueuing] = useState(false);

  const buildRequest = (): ComfyWorkflowRequest => ({
    workflow_type: workflowType,
    base_model: baseModel,
    prompt,
    negative_prompt: negativePrompt,
    seed: 42002500,
    steps: 28,
    cfg: 3.5,
    base_width_px: 4096,
    base_height_px: 2432,
    controlnet_depth_weight: depthWeight,
    controlnet_lineart_weight: lineartWeight,
    tile_size_px: tileSize,
    tile_overlap_px: tileOverlap,
    upscale_factor: upscaleFactor,
    tile_denoise: tileDenoise,
    controlnet_tile_weight: tileWeight,
    gpu_profile: gpuProfile,
    regional_zones: zones,
  });

  useEffect(() => {
    studioApi.getDefaultRegionalZones().then(setZones).catch(() => {});
    handleGenerateGuides();
    handleCheckComfy();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const req = buildRequest();
    studioApi
      .buildComfyWorkflow(req)
      .then((res) => {
        setEstimate(res.hardware_estimate);
        setWorkflowJson(res.workflow_json);
      })
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    workflowType,
    baseModel,
    gpuProfile,
    depthWeight,
    lineartWeight,
    tileSize,
    tileOverlap,
    upscaleFactor,
    tileDenoise,
    tileWeight,
    zones,
  ]);

  const handleGenerateGuides = async () => {
    setGeneratingGuides(true);
    try {
      const res = await studioApi.generateControlNetGuides();
      setGuides(res);
    } finally {
      setGeneratingGuides(false);
    }
  };

  const handleCheckComfy = async () => {
    setCheckingComfy(true);
    try {
      const res = await studioApi.checkComfyHealth(comfyUrl);
      setComfyStatus({ online: res.online, hint: res.hint || res.error });
    } catch {
      setComfyStatus({ online: false, hint: 'Không thể kết nối ComfyUI local.' });
    } finally {
      setCheckingComfy(false);
    }
  };

  const handleQueueComfy = async () => {
    setQueuing(true);
    setQueueMessage(null);
    try {
      const res = await studioApi.queueComfyWorkflow(comfyUrl, buildRequest());
      if (res.status === 200) {
        setQueueMessage('Đã gửi job trực tiếp vào ComfyUI Workstation! Theo dõi tiến trình trên GPU local.');
      } else {
        setQueueMessage(
          res.data.message ||
            'ComfyUI local chưa bật trên máy này. Hãy bấm "Tải Workflow JSON" để nạp vào máy trạm RTX 4090.'
        );
      }
    } catch (e) {
      setQueueMessage(`Lỗi gửi job: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setQueuing(false);
    }
  };

  const handleDownloadJson = () => {
    if (!workflowJson) return;
    const blob = new Blob([JSON.stringify(workflowJson, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      workflowType === 'base_controlnet_regional'
        ? '01_deka_base_controlnet_regional.json'
        : `02_deka_tiled_upscale_${estimate?.target_pixels[0] || 16384}x${estimate?.target_pixels[1] || 9728}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const activeZone = zones.find((z) => z.id === selectedZoneId) || zones[0];

  const updateActiveZone = (patch: Partial<RegionalPromptZone>) => {
    setZones((prev) => prev.map((z) => (z.id === activeZone?.id ? { ...z, ...patch } : z)));
  };

  return (
    <div className="two-col-studio">
      {/* Left Column: AI Pipeline Controls */}
      <aside className="inspector-panel left studio-scroll" aria-label="ComfyUI AI Pipeline Configuration">
        {/* Local GPU Bridge */}
        <section className="section-block">
          <div className="section-header">
            <h2 className="section-title">
              <Server size={14} /> ComfyUI Local GPU Bridge
            </h2>
            <span className={`badge ${comfyStatus?.online ? 'safe' : 'warning'}`}>
              {comfyStatus?.online ? 'GPU ONLINE' : 'EXPORT MODE'}
            </span>
          </div>

          <div className="field-row">
            <input
              id="comfy-url-input"
              aria-label="ComfyUI Server URL"
              className="studio-input mono"
              value={comfyUrl}
              onChange={(e) => setComfyUrl(e.target.value)}
            />
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleCheckComfy}
              disabled={checkingComfy}
            >
              <RefreshCw size={13} />
            </button>
          </div>

          <div className="field-group">
            <label htmlFor="gpu-profile-select" className="field-label">
              Hồ Sơ Phần Cứng Máy Trạm (Workstation)
            </label>
            <select
              id="gpu-profile-select"
              className="studio-select"
              value={gpuProfile}
              onChange={(e) => setGpuProfile(e.target.value as ComfyWorkflowRequest['gpu_profile'])}
            >
              <option value="rtx_4090_24gb">NVIDIA RTX 4090 (24GB VRAM — Khuyến nghị)</option>
              <option value="rtx_3090_24gb">NVIDIA RTX 3090 (24GB VRAM)</option>
              <option value="rtx_a5000_24gb">NVIDIA RTX A5000 (24GB VRAM)</option>
              <option value="rtx_a6000_48gb">NVIDIA RTX A6000 (48GB VRAM)</option>
            </select>
          </div>
        </section>

        {/* Stage Selector: Base 4K ControlNet vs Tiled Upscale 16K–24K */}
        <section className="section-block">
          <div className="section-header">
            <h2 className="section-title">
              <Sliders size={14} /> Chọn Giai Đoạn AI Pipeline
            </h2>
          </div>

          <div className="seg-group">
            <button
              type="button"
              className={`seg-btn ${workflowType === 'base_controlnet_regional' ? 'active' : ''}`}
              onClick={() => setWorkflowType('base_controlnet_regional')}
            >
              1. Base 4K + ControlNet
            </button>
            <button
              type="button"
              className={`seg-btn ${workflowType === 'tiled_upscale_16k_24k' ? 'active' : ''}`}
              onClick={() => setWorkflowType('tiled_upscale_16k_24k')}
            >
              2. Tiled Upscale 16K–24K
            </button>
          </div>

          <div className="field-group">
            <label htmlFor="base-model-select" className="field-label">
              Checkpoint / Diffusion Model
            </label>
            <select
              id="base-model-select"
              className="studio-select mono"
              value={baseModel}
              onChange={(e) => setBaseModel(e.target.value)}
            >
              <option value="flux1-dev-fp8.safetensors">flux1-dev-fp8.safetensors (Kiến trúc siêu thực)</option>
              <option value="juggernautXL_ragnarokBy.safetensors">juggernautXL_ragnarokBy.safetensors (SDXL)</option>
              <option value="realvisxlV50_v50Bakedvae.safetensors">realvisxlV50_v50Bakedvae.safetensors</option>
            </select>
          </div>

          {workflowType === 'base_controlnet_regional' ? (
            <>
              <StudioSlider
                id="slider-cn-depth"
                label="ControlNet Depth (Khóa khối nổi)"
                value={depthWeight}
                min={0.1}
                max={1.3}
                step={0.05}
                formatValue={(v) => v.toFixed(2)}
                onChange={setDepthWeight}
              />
              <StudioSlider
                id="slider-cn-lineart"
                label="ControlNet Lineart (Khóa phào/nan gỗ CAD)"
                value={lineartWeight}
                min={0.1}
                max={1.3}
                step={0.05}
                formatValue={(v) => v.toFixed(2)}
                onChange={setLineartWeight}
              />
            </>
          ) : (
            <>
              <StudioSlider
                id="slider-upscale-factor"
                label="Hệ Số Phóng Đại (4K → 16K / 24K / 32K)"
                value={upscaleFactor}
                min={2.0}
                max={6.0}
                step={0.5}
                formatValue={(v) => `${v.toFixed(1)}×`}
                onChange={setUpscaleFactor}
              />
              <StudioSlider
                id="slider-tile-size"
                label="Kích Thước Ô Chia (Tile Size)"
                value={tileSize}
                min={768}
                max={1536}
                step={128}
                formatValue={(v) => `${v} × ${v} px`}
                onChange={setTileSize}
              />
              <StudioSlider
                id="slider-tile-overlap"
                label="Vùng Chồng Lấn Ô (Tile Overlap)"
                value={tileOverlap}
                min={64}
                max={256}
                step={32}
                formatValue={(v) => `${v} px`}
                onChange={setTileOverlap}
              />
              <StudioSlider
                id="slider-tile-denoise"
                label="Denoise Micro-Texture (Đá / Gỗ / Vải)"
                value={tileDenoise}
                min={0.12}
                max={0.48}
                step={0.02}
                formatValue={(v) => v.toFixed(2)}
                onChange={setTileDenoise}
              />
              <StudioSlider
                id="slider-tile-cn"
                label="ControlNet Tile Weight (Chống lệch vân)"
                value={tileWeight}
                min={0.3}
                max={1.0}
                step={0.05}
                formatValue={(v) => v.toFixed(2)}
                onChange={setTileWeight}
              />
            </>
          )}
        </section>

        {/* Global Prompt */}
        <section className="section-block">
          <div className="section-header">
            <h2 className="section-title">
              <Sparkles size={14} /> Global Material Prompt
            </h2>
          </div>
          <textarea
            aria-label="Global positive prompt"
            className="studio-textarea"
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
          />
          <textarea
            aria-label="Global negative prompt"
            className="studio-textarea"
            style={{ minHeight: 54 }}
            value={negativePrompt}
            onChange={(e) => setNegativePrompt(e.target.value)}
          />
        </section>

        {/* Actions */}
        <div className="field-group">
          <button
            type="button"
            className="btn btn-primary"
            onClick={handleQueueComfy}
            disabled={queuing}
          >
            <Play size={15} />
            <span>{queuing ? 'Đang kết nối GPU...' : 'Gửi Job Tới ComfyUI Local'}</span>
          </button>
          <button type="button" className="btn btn-secondary" onClick={handleDownloadJson}>
            <Download size={15} />
            <span>Tải ComfyUI API Workflow (.json)</span>
          </button>
          {queueMessage && (
            <p className="muted-note" style={{ color: '#e0bf84', marginTop: 4 }}>
              {queueMessage}
            </p>
          )}
        </div>
      </aside>

      {/* Right Workspace: CAD-to-ControlNet Maps, Regional Prompt Editor, Hardware Estimator & Live JSON */}
      <div className="work-canvas-pane studio-scroll">
        {/* Hardware & Tile Telemetry */}
        {estimate && (
          <section className="section-block">
            <div className="section-header">
              <h2 className="section-title">
                <Cpu size={14} /> Dự Toán Phần Cứng & Tiled Diffusion ({estimate.gpu_profile})
              </h2>
              <span className={`badge ${estimate.fits_gpu_vram ? 'safe' : 'warning'}`}>
                {estimate.fits_gpu_vram ? (
                  <>
                    <CheckCircle2 size={12} /> VRAM AN TOÀN
                  </>
                ) : (
                  <>
                    <AlertTriangle size={12} /> CẦN TILED VAE
                  </>
                )}
              </span>
            </div>

            <div className="metrics-strip">
              <div className="metric-tile">
                <span className="metric-label">Độ Phân Giải Đích</span>
                <span className="metric-num">
                  {estimate.target_pixels[0].toLocaleString()}×{estimate.target_pixels[1].toLocaleString()}
                </span>
                <span className="metric-sub">{estimate.megapixels} Megapixels</span>
              </div>
              <div className="metric-tile">
                <span className="metric-label">Lưới Chia Ô (Tiles)</span>
                <span className="metric-num">
                  {estimate.tile_grid[0]} × {estimate.tile_grid[1]} = {estimate.total_tiles} ô
                </span>
                <span className="metric-sub">
                  {tileSize}px / overlap {tileOverlap}px
                </span>
              </div>
              <div className="metric-tile">
                <span className="metric-label">Peak GPU VRAM</span>
                <span className="metric-num">{estimate.estimated_vram_gb} GB</span>
                <span className="metric-sub">~{estimate.estimated_render_minutes} phút render</span>
              </div>
              <div className="metric-tile">
                <span className="metric-label">Dung Lượng TIFF CMYK</span>
                <span className="metric-num">{estimate.estimated_lzw_tiff_gb} GB</span>
                <span className="metric-sub">Uncompressed: {estimate.estimated_uncompressed_tiff_gb} GB</span>
              </div>
            </div>

            {estimate.warnings.length > 0 && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {estimate.warnings.map((w, i) => (
                  <p key={i} className="muted-note" style={{ color: '#f4be74' }}>
                    • {w}
                  </p>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Real CAD-to-ControlNet Maps generated from DEKA_ModuleA_4200x2500mm_Illustrator.svg */}
        <section className="section-block">
          <div className="section-header">
            <h2 className="section-title">
              <Layers size={14} /> Bản Đồ Khóa Hình Học Từ CAD Vector DEKA (4,200 × 2,500 mm)
            </h2>
            <button
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={handleGenerateGuides}
              disabled={generatingGuides}
            >
              <RefreshCw size={12} />
              <span>{generatingGuides ? 'Đang rasterize CAD...' : 'Tạo Lại Từ SVG CAD'}</span>
            </button>
          </div>

          {guides && (
            <div className="guide-grid-3">
              <div className="guide-card">
                <img src={guides.lineart_url} alt="ControlNet Lineart extracted from DEKA SVG CAD" />
                <div className="guide-caption">
                  <span>ControlNet Lineart</span>
                  <span className="mono-value">w={lineartWeight.toFixed(2)}</span>
                </div>
              </div>
              <div className="guide-card">
                <img src={guides.depth_url} alt="ControlNet Depth Map synthesized from DEKA CAD layers" />
                <div className="guide-caption">
                  <span>ControlNet Depth</span>
                  <span className="mono-value">w={depthWeight.toFixed(2)}</span>
                </div>
              </div>
              <div className="guide-card">
                <img src={guides.regions_url} alt="Regional Prompting & Inpainting Mask Map" />
                <div className="guide-caption">
                  <span>Regional Prompt Masks</span>
                  <span className="mono-value">{zones.length} vùng</span>
                </div>
              </div>
            </div>
          )}
        </section>

        {/* Regional Prompting / Inpainting Editor */}
        <section className="section-block">
          <div className="section-header">
            <h2 className="section-title">
              <Grid size={14} /> Regional Prompting & Khoanh Vùng Inpainting
            </h2>
            <span className="muted-note">Sửa riêng từng vật liệu mà không ảnh hưởng toàn bộ vách</span>
          </div>

          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {zones.map((z) => (
              <button
                key={z.id}
                type="button"
                className={`btn btn-sm ${z.id === activeZone?.id ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setSelectedZoneId(z.id)}
              >
                {z.label}
              </button>
            ))}
          </div>

          {activeZone && (
            <div className="field-grid-2" style={{ alignItems: 'start' }}>
              <div className="field-group">
                <label htmlFor="zone-material" className="field-label">
                  Vật Liệu Vùng Chọn ({activeZone.x_mm}–{activeZone.x_mm + activeZone.width_mm} mm)
                </label>
                <input
                  id="zone-material"
                  className="studio-input"
                  value={activeZone.material}
                  onChange={(e) => updateActiveZone({ material: e.target.value })}
                />
                <StudioSlider
                  id="zone-strength"
                  label="Trọng Số Conditioning Vùng"
                  value={activeZone.strength}
                  min={0.2}
                  max={1.0}
                  step={0.02}
                  formatValue={(v) => v.toFixed(2)}
                  onChange={(val) => updateActiveZone({ strength: val })}
                />
              </div>
              <div className="field-group">
                <label htmlFor="zone-prompt" className="field-label">
                  Prompt Chi Tiết Cho Vùng Này (Ví dụ: đổi sang đá Nero Marquina / chỉnh 2700K)
                </label>
                <textarea
                  id="zone-prompt"
                  className="studio-textarea"
                  value={activeZone.prompt}
                  onChange={(e) => updateActiveZone({ prompt: e.target.value })}
                />
              </div>
            </div>
          )}
        </section>

        {/* Live Generated ComfyUI JSON Preview */}
        <section className="section-block">
          <div className="section-header">
            <h2 className="section-title">ComfyUI API Graph JSON (Ready for Local Workstation)</h2>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleDownloadJson}>
              <Download size={12} /> Export JSON
            </button>
          </div>
          <pre className="code-preview studio-scroll">
            {workflowJson ? JSON.stringify(workflowJson, null, 2) : '// Đang dựng đồ thị node ComfyUI...'}
          </pre>
        </section>
      </div>
    </div>
  );
};
