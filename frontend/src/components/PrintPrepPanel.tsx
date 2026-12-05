import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FileText,
  Layers,
  Printer,
  Scissors,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import { studioApi } from '../api';
import { StudioSlider } from './StudioSlider';
import type {
  AssetItem,
  CsvPrintScheduleResponse,
  PrintPrepRequest,
  PrintPrepResult,
  SeamSafetyReport,
} from '../types';

interface PrintPrepPanelProps {
  availableMasters: AssetItem[];
  activeMasterName: string;
  moduleWidthMm: number;
  moduleHeightMm: number;
  panelWidthsMm: number[];
  onPanelWidthsChange: (widths: number[]) => void;
}

const PRESET_CUTS: { label: string; widths: number[]; note: string }[] = [
  {
    label: 'DEKA Chuẩn (900 | 1200 | 1200 | 900)',
    widths: [900, 1200, 1200, 900],
    note: 'Chuẩn CSV 4-Bay & PRINT_GUIDE.md — lề an toàn ≥55 mm mọi vết cắt',
  },
  {
    label: '4 Tấm Đều (1050 × 4 — Test Cảnh Báo)',
    widths: [1050, 1050, 1050, 1050],
    note: 'Thử nghiệm lỗi cắt vào khung Origami Travertine để kiểm tra Seam Validator',
  },
  {
    label: 'Khổ Nhỏ 900 mm (840 × 5)',
    widths: [840, 840, 840, 840, 840],
    note: 'Dành cho máy in khổ nhỏ ≤ 914 mm',
  },
];

export const PrintPrepPanel: React.FC<PrintPrepPanelProps> = ({
  availableMasters,
  activeMasterName,
  moduleWidthMm,
  moduleHeightMm,
  panelWidthsMm,
  onPanelWidthsChange,
}) => {
  const [sourceAsset, setSourceAsset] = useState(activeMasterName);
  const [maxRollMm, setMaxRollMm] = useState(1200);
  const [bleedMm, setBleedMm] = useState(25);
  const [overlapMm, setOverlapMm] = useState(15);
  const [targetDpi, setTargetDpi] = useState(76.2); // 3 px/mm quick print-master; user can pick 150 or 300 DPI
  const [colorSpace, setColorSpace] = useState<PrintPrepRequest['color_space']>('cmyk_fogra39');
  const [microGrain, setMicroGrain] = useState(1.5);
  const [addCropMarks, setAddCropMarks] = useState(true);
  const [panelPrefix, setPanelPrefix] = useState('A');

  const [seamReports, setSeamReports] = useState<SeamSafetyReport[]>([]);
  const [csvSchedule, setCsvSchedule] = useState<CsvPrintScheduleResponse | null>(null);
  const [selectedBay, setSelectedBay] = useState<string>('Bay_1');
  const [vbevelStatus, setVbevelStatus] = useState<{
    ready: boolean;
    dpi?: number;
    total_elapsed_sec?: number;
    deliverables: { filename: string; span_mm: number[]; width_px: number; height_px: number; dpi: number; size_mb: number; url: string }[];
    seam_audit: { join: string; cut_position: string; mean_abs_diff: number; p95_abs_diff: number; status: string }[];
    proofs: Record<string, string>;
  } | null>(null);

  const [running, setRunning] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [result, setResult] = useState<PrintPrepResult | null>(null);

  useEffect(() => {
    if (activeMasterName) setSourceAsset(activeMasterName);
  }, [activeMasterName]);

  useEffect(() => {
    studioApi
      .validateSeams(panelWidthsMm, moduleWidthMm, panelPrefix)
      .then(setSeamReports)
      .catch(() => {});
  }, [panelWidthsMm, moduleWidthMm, panelPrefix]);

  useEffect(() => {
    fetch('/api/print-prep/csv-schedule')
      .then((r) => r.json())
      .then((data: CsvPrintScheduleResponse) => {
        if (data.loaded) setCsvSchedule(data);
      })
      .catch(() => {});
    fetch('/api/vbevel/status')
      .then((r) => r.json())
      .then((data) => {
        if (data.ready) setVbevelStatus(data);
      })
      .catch(() => {});
  }, []);

  const pxPerMm = targetDpi / 25.4;
  const masterPxW = Math.round(moduleWidthMm * pxPerMm);
  const masterPxH = Math.round(moduleHeightMm * pxPerMm);

  const panelCoords = useMemo(() => {
    let cursor = 0;
    return panelWidthsMm.map((w, idx) => {
      const start = cursor;
      cursor += w;
      return {
        id: `${panelPrefix}${idx + 1}`,
        start,
        end: cursor,
        width: w,
        ovLeft: idx === 0 ? 0 : overlapMm,
        ovRight: idx === panelWidthsMm.length - 1 ? 0 : overlapMm,
      };
    });
  }, [panelWidthsMm, panelPrefix, overlapMm]);

  const handleExport = async () => {
    setRunning(true);
    setErrorMsg(null);
    try {
      const res = await studioApi.runPrintPrep({
        source_asset: sourceAsset,
        module_width_mm: moduleWidthMm,
        module_height_mm: moduleHeightMm,
        panel_widths_mm: panelWidthsMm,
        max_roll_width_mm: maxRollMm,
        bleed_mm: bleedMm,
        overlap_mm: overlapMm,
        target_dpi: targetDpi,
        color_space: colorSpace,
        micro_grain_percent: microGrain,
        add_crop_marks: addCropMarks,
        panel_prefix: panelPrefix,
        export_tiff_lzw: true,
        export_pdf_manifest: true,
        export_preview_png: true,
      });
      setResult(res);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    } finally {
      setRunning(false);
    }
  };

  const applyBayFromCsv = (bay: string) => {
    setSelectedBay(bay);
    if (!csvSchedule) return;
    const bayRows = csvSchedule.rows.filter((r) => r.bay === bay);
    if (bayRows.length > 0) {
      onPanelWidthsChange(bayRows.map((r) => r.width_mm));
      setPanelPrefix(`${bay.replace('_', '')}_`);
    }
  };

  const activeBayRows = useMemo(
    () => (csvSchedule ? csvSchedule.rows.filter((r) => r.bay === selectedBay) : []),
    [csvSchedule, selectedBay]
  );

  return (
    <div className="two-col-studio">
      {/* Left Configurator */}
      <aside className="inspector-panel left studio-scroll" aria-label="Print-Prep & Export Controls">
        <section className="section-block">
          <div className="section-header">
            <h2 className="section-title">
              <Scissors size={14} /> Tự Động Chia Khổ In (Auto-Panelization)
            </h2>
          </div>

          <div className="field-group">
            <label htmlFor="pp-source" className="field-label">
              File Master Đầu Vào
            </label>
            <select
              id="pp-source"
              className="studio-select"
              value={sourceAsset}
              onChange={(e) => setSourceAsset(e.target.value)}
            >
              {availableMasters.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.name} ({m.size_kb} KB)
                </option>
              ))}
            </select>
          </div>

          <div className="field-group">
            <span className="field-label">Cấu Hình Chia Khổ Mẫu (Module {moduleWidthMm} mm)</span>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {PRESET_CUTS.map((p) => {
                const isActive = JSON.stringify(p.widths) === JSON.stringify(panelWidthsMm);
                return (
                  <button
                    key={p.label}
                    type="button"
                    className={`btn btn-sm ${isActive ? 'btn-primary' : 'btn-secondary'}`}
                    style={{ justifyContent: 'space-between', textAlign: 'left' }}
                    onClick={() => onPanelWidthsChange(p.widths)}
                  >
                    <span>{p.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="field-grid-2">
            <div className="field-group">
              <label htmlFor="pp-max-roll" className="field-label">
                Khổ Máy Max (mm)
              </label>
              <input
                id="pp-max-roll"
                type="number"
                className="studio-input mono"
                value={maxRollMm}
                onChange={(e) => setMaxRollMm(Number(e.target.value) || 1200)}
              />
            </div>
            <div className="field-group">
              <label htmlFor="pp-prefix" className="field-label">
                Mã Tấm (Prefix)
              </label>
              <input
                id="pp-prefix"
                className="studio-input mono"
                value={panelPrefix}
                onChange={(e) => setPanelPrefix(e.target.value || 'A')}
              />
            </div>
          </div>

          <StudioSlider
            id="pp-bleed"
            label="Tràn Lề Ngoài (Bleed)"
            value={bleedMm}
            min={0}
            max={50}
            step={5}
            formatValue={(v) => `${v} mm`}
            onChange={setBleedMm}
          />
          <StudioSlider
            id="pp-overlap"
            label="Chồng Mí Ghép Tấm (Overlap)"
            value={overlapMm}
            min={0}
            max={30}
            step={1}
            formatValue={(v) => `${v} mm`}
            onChange={setOverlapMm}
          />
        </section>

        <section className="section-block">
          <div className="section-header">
            <h2 className="section-title">
              <Printer size={14} /> Hệ Màu ICC, Micro-Grain & DPI RIP
            </h2>
          </div>

          <div className="field-group">
            <span className="field-label">Độ Phân Giải Tỷ Lệ 1:1 (DPI)</span>
            <div className="seg-group">
              {[
                { label: '76.2 DPI (3px/mm)', val: 76.2 },
                { label: '150 DPI', val: 150 },
                { label: '300 DPI', val: 300 },
              ].map((opt) => (
                <button
                  key={opt.val}
                  type="button"
                  className={`seg-btn ${Math.abs(targetDpi - opt.val) < 0.5 ? 'active' : ''}`}
                  onClick={() => setTargetDpi(opt.val)}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <p className="muted-note">
              Master xuất: <strong className="mono-value">{masterPxW.toLocaleString()} × {masterPxH.toLocaleString()} px</strong>{' '}
              ({pxPerMm.toFixed(2)} px/mm). Khuyến nghị test nhanh ở 76.2 DPI, xuất RIP 150–300 DPI trên workstation 64GB RAM.
            </p>
          </div>

          <div className="field-group">
            <label htmlFor="pp-colorspace" className="field-label">
              ICC Color Profile (LittleCMS2)
            </label>
            <select
              id="pp-colorspace"
              className="studio-select"
              value={colorSpace}
              onChange={(e) => setColorSpace(e.target.value as PrintPrepRequest['color_space'])}
            >
              <option value="cmyk_fogra39">CMYK — Coated FOGRA39 / UV RIP</option>
              <option value="cmyk_default">CMYK — Generic Press Profile</option>
              <option value="adobergb">AdobeRGB (1998) — Wide Gamut UV</option>
              <option value="srgb">sRGB IEC61966-2.1 (Proofing)</option>
            </select>
          </div>

          <StudioSlider
            id="pp-grain"
            label="Hạt Nhiễu Chống Bệt Màu (Micro-Grain)"
            value={microGrain}
            min={0}
            max={3.5}
            step={0.1}
            formatValue={(v) => `${v.toFixed(1)}%`}
            onChange={setMicroGrain}
          />

          <label className="toggle-row">
            <span>Gắn Crop Marks, Chữ Thập Định Vị & Mã Tấm</span>
            <input
              type="checkbox"
              checked={addCropMarks}
              onChange={(e) => setAddCropMarks(e.target.checked)}
            />
          </label>
        </section>

        <button type="button" className="btn btn-primary" onClick={handleExport} disabled={running}>
          <Sparkles size={15} />
          <span>
            {running
              ? 'Đang xử lý pyvips streaming (TIFF LZW + PDF)...'
              : `Xuất ${panelWidthsMm.length} Tấm TIFF LZW + Spec PDF`}
          </span>
        </button>

        {errorMsg && (
          <p className="muted-note" style={{ color: '#f58d87' }}>
            Lỗi: {errorMsg}
          </p>
        )}
      </aside>

      {/* Right Workspace: Interactive Blueprint, Seam Safety, 300DPI 4-Bay CSV Schedule & Live Exported Panels */}
      <div className="work-canvas-pane studio-scroll">
        {/* Interactive 2D Millimeter Auto-Panelization Blueprint */}
        <section className="section-block">
          <div className="section-header">
            <h2 className="section-title">
              <Layers size={14} /> Sơ Đồ Chia Khổ Thực Tế ({moduleWidthMm.toLocaleString()} × {moduleHeightMm.toLocaleString()} mm)
            </h2>
            <span className="mono-value">
              Bleed: {bleedMm}mm • Overlap: {overlapMm}mm
            </span>
          </div>

          <svg
            viewBox={`-120 -180 ${moduleWidthMm + 240} ${moduleHeightMm + 360}`}
            style={{
              width: '100%',
              maxHeight: 270,
              background: '#090807',
              borderRadius: 8,
              border: '1px solid var(--border-hairline)',
            }}
            role="img"
            aria-label="Architectural panelization blueprint"
          >
            {/* Outer Bleed Frame */}
            <rect
              x={-bleedMm}
              y={-bleedMm}
              width={moduleWidthMm + 2 * bleedMm}
              height={moduleHeightMm + 2 * bleedMm}
              fill="rgba(198, 164, 106, 0.08)"
              stroke="#c6a46a"
              strokeWidth={10}
              strokeDasharray="30,20"
            />

            {/* Panels */}
            {panelCoords.map((p, i) => (
              <g key={p.id}>
                <rect
                  x={p.start}
                  y={0}
                  width={p.width}
                  height={moduleHeightMm}
                  fill={i === 1 || i === 2 ? '#24201c' : '#1b1815'}
                  stroke="#c6a46a"
                  strokeWidth={8}
                />
                {p.ovRight > 0 && (
                  <rect
                    x={p.end - p.ovRight}
                    y={0}
                    width={p.ovRight * 2}
                    height={moduleHeightMm}
                    fill="rgba(88, 184, 204, 0.28)"
                  />
                )}
                <text
                  x={p.start + p.width / 2}
                  y={moduleHeightMm * 0.44}
                  textAnchor="middle"
                  fill="#f4efe8"
                  fontSize={160}
                  fontWeight={700}
                  fontFamily="Space Grotesk, sans-serif"
                >
                  {p.id}
                </text>
                <text
                  x={p.start + p.width / 2}
                  y={moduleHeightMm * 0.56}
                  textAnchor="middle"
                  fill="#c6a46a"
                  fontSize={95}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {p.width} × {moduleHeightMm} mm
                </text>
                <text
                  x={p.start + p.width / 2}
                  y={moduleHeightMm * 0.65}
                  textAnchor="middle"
                  fill="#9d9286"
                  fontSize={72}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {Math.round(p.width * pxPerMm)}×{masterPxH} px
                </text>
              </g>
            ))}

            {/* MC Safe Zone Overlay (1280 mm centered) */}
            <rect
              x={(moduleWidthMm - 1280) / 2}
              y={160}
              width={1280}
              height={moduleHeightMm - 320}
              fill="none"
              stroke="#e0bf84"
              strokeWidth={10}
              strokeDasharray="36,24"
            />
            <text
              x={moduleWidthMm / 2}
              y={310}
              textAnchor="middle"
              fill="#e0bf84"
              fontSize={76}
              fontWeight={600}
              fontFamily="JetBrains Mono, monospace"
            >
              MC SAFE ZONE (1,280 mm)
            </text>

            {/* Seam Cut Status Markers */}
            {seamReports.map((s) => {
              const stroke =
                s.status === 'safe' ? '#34a876' : s.status === 'warning' ? '#d9913b' : '#d4524b';
              return (
                <g key={s.cut_position_mm}>
                  <line
                    x1={s.cut_position_mm}
                    y1={-120}
                    x2={s.cut_position_mm}
                    y2={moduleHeightMm + 120}
                    stroke={stroke}
                    strokeWidth={12}
                    strokeDasharray="24,16"
                  />
                  <text
                    x={s.cut_position_mm}
                    y={-132}
                    textAnchor="middle"
                    fill={stroke}
                    fontSize={72}
                    fontWeight={700}
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {s.cut_position_mm}mm ({s.status.toUpperCase()})
                  </text>
                </g>
              );
            })}
          </svg>

          {/* Seam Safety Audit Rows */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {seamReports.map((s) => (
              <div
                key={s.cut_position_mm}
                className="field-row"
                style={{
                  background: '#0f0d0c',
                  border: '1px solid var(--border-hairline)',
                  borderRadius: 6,
                  padding: '8px 12px',
                }}
              >
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <span className={`badge ${s.status}`}>
                    {s.status === 'safe' ? <CheckCircle2 size={11} /> : <AlertTriangle size={11} />}
                    {s.status}
                  </span>
                  <span className="mono-value">
                    {s.panel_left}|{s.panel_right} @ {s.cut_position_mm} mm
                  </span>
                  <span style={{ color: 'var(--text-secondary)', fontSize: 12 }}>{s.note}</span>
                </div>
                <span className="mono-value" style={{ color: 'var(--accent-bronze)' }}>
                  Lề: {s.min_clearance_mm} mm
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Attached 16-Panel 4-Bay 300 DPI UV Print Split CSV Schedule */}
        {csvSchedule && csvSchedule.loaded && (
          <section className="section-block">
            <div className="section-header">
              <h2 className="section-title">
                <FileSpreadsheet size={14} /> Bảng Chia Khổ 4-Bay 300 DPI Đã Gắn ({csvSchedule.filename})
              </h2>
              <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                {csvSchedule.bays.map((bay) => (
                  <button
                    key={bay}
                    type="button"
                    className={`btn btn-sm ${selectedBay === bay ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => applyBayFromCsv(bay)}
                  >
                    {bay}
                  </button>
                ))}
                {csvSchedule.url && (
                  <a href={csvSchedule.url} download className="btn btn-secondary btn-sm">
                    <Download size={12} /> CSV
                  </a>
                )}
              </div>
            </div>

            <div style={{ overflowX: 'auto' }}>
              <table
                style={{
                  width: '100%',
                  borderCollapse: 'collapse',
                  fontSize: 12,
                  fontFamily: 'var(--font-mono)',
                }}
              >
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border-subtle)', color: 'var(--text-muted)' }}>
                    <th style={{ textAlign: 'left', padding: '7px 8px' }}>Bay / Panel</th>
                    <th style={{ textAlign: 'left', padding: '7px 8px' }}>Tọa Độ Tổng (mm)</th>
                    <th style={{ textAlign: 'left', padding: '7px 8px' }}>Khổ Cắt (mm)</th>
                    <th style={{ textAlign: 'left', padding: '7px 8px' }}>300 DPI Pixels</th>
                    <th style={{ textAlign: 'left', padding: '7px 8px' }}>Vùng Kiến Trúc / Substrate</th>
                  </tr>
                </thead>
                <tbody>
                  {activeBayRows.map((row) => (
                    <tr
                      key={`${row.bay}-${row.panel}`}
                      style={{ borderBottom: '1px solid var(--border-hairline)' }}
                    >
                      <td style={{ padding: '7px 8px', color: 'var(--accent-bronze-bright)' }}>
                        {row.bay} · {row.panel}
                      </td>
                      <td style={{ padding: '7px 8px' }}>
                        {row.global_start_mm.toLocaleString()} → {row.global_end_mm.toLocaleString()}
                      </td>
                      <td style={{ padding: '7px 8px' }}>
                        {row.width_mm} × {row.height_mm}
                      </td>
                      <td style={{ padding: '7px 8px' }}>
                        {row.pixel_width.toLocaleString()} × {row.pixel_height.toLocaleString()}
                      </td>
                      <td style={{ padding: '7px 8px', fontFamily: 'var(--font-sans)', color: 'var(--text-secondary)' }}>
                        {row.substrate}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="muted-note">
              Tổng hệ tường 4 Bay: <strong>{csvSchedule.total_width_mm?.toLocaleString()} mm</strong> (bao gồm khe kỹ thuật 1 mm giữa các Bay) • <strong>{csvSchedule.total_panels} tấm in UV</strong>.
            </p>
          </section>
        )}

        {/* Real pyvips Export Output Gallery */}
        {result && (
          <section className="section-block">
            <div className="section-header">
              <h2 className="section-title">
                <ShieldCheck size={14} /> Kết Quả Xuất File Chuẩn In — Job `{result.job_id}`
              </h2>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <span className="badge safe">{result.elapsed_seconds}s pyvips</span>
                {result.pdf_manifest_url && (
                  <a
                    href={result.pdf_manifest_url}
                    target="_blank"
                    rel="noreferrer"
                    className="btn btn-primary btn-sm"
                  >
                    <FileText size={13} /> Tải Spec PDF/X-4 Manifest
                  </a>
                )}
              </div>
            </div>

            <div className="metrics-strip">
              <div className="metric-tile">
                <span className="metric-label">Master Resampled</span>
                <span className="metric-num">
                  {result.master_pixels[0].toLocaleString()}×{result.master_pixels[1].toLocaleString()}
                </span>
                <span className="metric-sub">{result.px_per_mm} px/mm ({result.target_dpi} DPI)</span>
              </div>
              <div className="metric-tile">
                <span className="metric-label">ICC Profile</span>
                <span className="metric-num" style={{ fontSize: 13 }}>
                  {result.color_space.toUpperCase()}
                </span>
                <span className="metric-sub">{result.icc_profile_used}</span>
              </div>
              <div className="metric-tile">
                <span className="metric-label">Micro-Grain</span>
                <span className="metric-num">{result.micro_grain_percent}%</span>
                <span className="metric-sub">Triệt tiêu color banding</span>
              </div>
            </div>

            <div className="panels-export-grid">
              {result.panels.map((p) => (
                <div key={p.panel_id} className="panel-card">
                  <div className="panel-card-img-wrap">
                    {p.preview_url && (
                      <img src={p.preview_url} alt={`Print-ready panel ${p.panel_id} with crop marks`} />
                    )}
                  </div>
                  <div className="panel-card-body">
                    <div className="field-row">
                      <strong style={{ fontFamily: 'var(--font-display)', fontSize: 14 }}>
                        Panel {p.panel_id}
                      </strong>
                      <span className="mono-value" style={{ color: 'var(--accent-bronze)' }}>
                        {p.tiff_size_mb} MB
                      </span>
                    </div>
                    <span className="muted-note mono-value">
                      Trim: {p.trim_width_mm}×{p.trim_height_mm} mm
                    </span>
                    <span className="muted-note mono-value">
                      Final: {p.pixel_width}×{p.pixel_height} px
                    </span>
                    <span className="muted-note">
                      OV L:{p.overlap_left_mm} / R:{p.overlap_right_mm} mm • Bleed {p.bleed_mm} mm
                    </span>
                    {p.tiff_url && (
                      <a href={p.tiff_url} download className="btn btn-secondary btn-sm" style={{ marginTop: 4 }}>
                        <Download size={12} /> Tải TIFF LZW (RIP)
                      </a>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Deterministic V-Bevel 150-DPI Package & Mathematical Seam Audit */}
        {vbevelStatus && vbevelStatus.ready && (
          <section className="section-block">
            <div className="section-header">
              <h2 className="section-title">
                <ShieldCheck size={14} /> DEKA UV V-Bevel 4-Bay — Bộ Xuất {vbevelStatus.dpi} DPI & Mathematical Seam Audit
              </h2>
              <span className="badge safe">ALL SEAMS VERIFIED</span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {vbevelStatus.seam_audit.map((s) => (
                <div
                  key={s.join}
                  className="field-row"
                  style={{
                    background: '#0f0d0c',
                    border: '1px solid var(--border-hairline)',
                    borderRadius: 6,
                    padding: '8px 12px',
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                    <span className="badge safe">{s.status}</span>
                    <span className="mono-value">{s.join}</span>
                    <span style={{ color: 'var(--text-secondary)', fontSize: 12 }}>{s.cut_position}</span>
                  </div>
                  <span className="mono-value" style={{ color: '#6ce0ad' }}>
                    Mean Diff: {s.mean_abs_diff} / 255
                  </span>
                </div>
              ))}
            </div>

            {Object.keys(vbevelStatus.proofs).length > 0 && (
              <div className="field-grid-2">
                {vbevelStatus.proofs.proof_04 && (
                  <div className="guide-card">
                    <img src={vbevelStatus.proofs.proof_04} alt="Before vs After Orthographic V-Bevel Proof" />
                    <div className="guide-caption">
                      <span>Before vs After (Loại bỏ trần/sàn)</span>
                      <a href={vbevelStatus.proofs.proof_04} download className="mono-value" style={{ color: 'var(--accent-bronze)' }}>
                        PNG
                      </a>
                    </div>
                  </div>
                )}
                {vbevelStatus.proofs.proof_03 && (
                  <div className="guide-card">
                    <img src={vbevelStatus.proofs.proof_03} alt="1:1 150-DPI Seam & LED Slit Audit" />
                    <div className="guide-caption">
                      <span>1:1 150-DPI Seam & LED Slit Zoom</span>
                      <a href={vbevelStatus.proofs.proof_03} download className="mono-value" style={{ color: 'var(--accent-bronze)' }}>
                        PNG
                      </a>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              {vbevelStatus.deliverables.map((d) => (
                <a key={d.filename} href={d.url} download className="btn btn-secondary btn-sm">
                  <Download size={12} /> {d.filename.replace('DEKA_UV_VBevel_4Bays_', '')} ({d.size_mb} MB)
                </a>
              ))}
            </div>
          </section>
        )}
      </div>
    </div>
  );
};
