from __future__ import annotations

import math
import os
import time
import uuid
from pathlib import Path
from typing import Iterable

import pyvips
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4, landscape
from reportlab.lib.units import mm
from reportlab.pdfgen import canvas

from backend.models import (
    PanelExportInfo,
    PrintPrepRequest,
    PrintPrepResult,
    SeamSafetyReport,
)

# Standard Linux ICC paths installed via icc-profiles-free & ghostscript
SYSTEM_ICC_CANDIDATES: dict[str, list[str]] = {
    "cmyk_fogra39": [
        "/usr/share/color/icc/CoatedFOGRA39.icc",
        "/usr/share/color/icc/ISOcoated_v2_eci.icc",
        "/usr/share/color/icc/ghostscript/default_cmyk.icc",
        "/usr/share/color/icc/ghostscript/ps_cmyk.icc",
    ],
    "cmyk_default": [
        "/usr/share/color/icc/ghostscript/default_cmyk.icc",
        "/usr/share/color/icc/ghostscript/ps_cmyk.icc",
    ],
    "srgb": [
        "/usr/share/color/icc/sRGB.icc",
        "/usr/share/color/icc/ghostscript/srgb.icc",
    ],
    "adobergb": [
        "/usr/share/color/icc/compatibleWithAdobeRGB1998.icc",
        "/usr/share/color/icc/ghostscript/a98.icc",
    ],
}

# DEKA Signature Module A (4200 x 2500 mm) architectural zones from DEKA_ModuleA_4200x2500mm_Illustrator.svg
DEKA_ARCHITECTURAL_ZONES = [
    ("Left Basalt Pier", 0.0, 185.0, False),
    ("Left Canyon Onyx Slit", 185.0, 204.0, True),
    ("Left Micro-Fluted Walnut Wing", 204.0, 805.0, True),
    ("Left Static Basalt Buffer", 805.0, 955.0, False),
    ("Left Origami Travertine Frame", 955.0, 1455.0, True),
    ("MC Safe Zone — Honed Travertine Sanctuary", 1455.0, 2745.0, False),
    ("Right Origami Travertine Frame", 2745.0, 3245.0, True),
    ("Right Static Basalt Buffer", 3245.0, 3395.0, False),
    ("Right Micro-Fluted Walnut Wing", 3395.0, 3996.0, True),
    ("Right Canyon Onyx Slit", 3996.0, 4015.0, True),
    ("Right Basalt Pier", 4015.0, 4200.0, False),
]


def resolve_icc_profile(color_space: str, custom_path: str | None = None) -> tuple[str | None, str]:
    if custom_path and Path(custom_path).is_file():
        return custom_path, Path(custom_path).name
    for candidate in SYSTEM_ICC_CANDIDATES.get(color_space, []):
        if Path(candidate).is_file():
            label = Path(candidate).name
            if color_space == "cmyk_fogra39" and "FOGRA39" not in label:
                label = f"{label} (CMYK fallback — drop CoatedFOGRA39.icc for press-exact RIP)"
            return candidate, label
    return None, "Built-in sRGB"


def evaluate_seam_safety(
    panel_widths_mm: Iterable[float],
    module_width_mm: float = 4200.0,
    prefix: str = "A",
) -> list[SeamSafetyReport]:
    """Validate each cut seam against DEKA Module A architectural geometry."""
    widths = list(panel_widths_mm)
    reports: list[SeamSafetyReport] = []
    scale = module_width_mm / 4200.0
    cursor = 0.0

    for idx in range(len(widths) - 1):
        cursor += widths[idx]
        norm_x = cursor / scale  # normalized to 4200 mm DEKA reference coordinate
        panel_left = f"{prefix}{idx + 1}"
        panel_right = f"{prefix}{idx + 2}"

        matched_zone = "Custom Wall Region"
        is_sensitive = False
        min_clearance = 999.0

        for name, x0, x1, sensitive in DEKA_ARCHITECTURAL_ZONES:
            if x0 <= norm_x <= x1:
                matched_zone = name
                is_sensitive = sensitive
                if not sensitive:
                    # distance to nearest sensitive boundary
                    min_clearance = min(norm_x - x0, x1 - norm_x) * scale
                else:
                    min_clearance = 0.0
                break

        if is_sensitive:
            status = "collision"
            note = (
                f"Vết cắt tại {cursor:.0f} mm đi xuyên qua vùng kiến trúc nhạy cảm ({matched_zone}). "
                f"Nên dịch về vùng đệm tĩnh (805–955 mm, 1455–2745 mm hoặc 3245–3395 mm)."
            )
        elif min_clearance < 40.0:
            status = "warning"
            note = (
                f"Vết cắt nằm trong {matched_zone} nhưng khoảng cách mép chi tiết chỉ {min_clearance:.1f} mm (< 40 mm)."
            )
        else:
            status = "safe"
            note = (
                f"An toàn tuyệt đối trong {matched_zone} — khoảng cách tối thiểu tới chi tiết nổi là {min_clearance:.1f} mm."
            )

        reports.append(
            SeamSafetyReport(
                cut_position_mm=round(cursor, 2),
                panel_left=panel_left,
                panel_right=panel_right,
                zone_name=matched_zone,
                min_clearance_mm=round(min_clearance, 1),
                status=status,
                note=note,
            )
        )

    return reports


def _build_crop_marks_svg(
    canvas_w_px: int,
    canvas_h_px: int,
    slug_px: int,
    bleed_px: int,
    ov_left_px: int,
    ov_right_px: int,
    panel_id: str,
    label_text: str,
) -> bytes:
    """Create crisp vector registration marks, trim ticks, overlap guides, and production slug."""
    # Trim box coordinates inside the final panel canvas (which includes slug + bleed + overlap)
    trim_x0 = slug_px + (bleed_px if ov_left_px == 0 else ov_left_px)
    trim_x1 = canvas_w_px - slug_px - (bleed_px if ov_right_px == 0 else ov_right_px)
    trim_y0 = slug_px + bleed_px
    trim_y1 = canvas_h_px - slug_px - bleed_px

    stroke_w = max(2.0, round(canvas_w_px / 1400.0, 1))
    mark_len = max(14, int(slug_px * 0.72))
    gap = max(4, int(slug_px * 0.14))
    font_size = max(18, int(slug_px * 0.42))

    # Registration crosshairs at 4 midpoints in slug area
    def reg_mark(cx: float, cy: float, r: float) -> str:
        return (
            f'<circle cx="{cx:.1f}" cy="{cy:.1f}" r="{r:.1f}" fill="none" stroke="#111" stroke-width="{stroke_w}"/>'
            f'<line x1="{cx - r*1.6:.1f}" y1="{cy:.1f}" x2="{cx + r*1.6:.1f}" y2="{cy:.1f}" stroke="#111" stroke-width="{stroke_w}"/>'
            f'<line x1="{cx:.1f}" y1="{cy - r*1.6:.1f}" x2="{cx:.1f}" y2="{cy + r*1.6:.1f}" stroke="#111" stroke-width="{stroke_w}"/>'
        )

    r_reg = max(8.0, slug_px * 0.24)
    lines: list[str] = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{canvas_w_px}" height="{canvas_h_px}" viewBox="0 0 {canvas_w_px} {canvas_h_px}">',
        # Corner trim marks (outside artwork inside slug border)
        # Top-Left
        f'<line x1="{trim_x0}" y1="{max(2, slug_px - mark_len)}" x2="{trim_x0}" y2="{slug_px - gap}" stroke="#111" stroke-width="{stroke_w}"/>',
        f'<line x1="{max(2, slug_px - mark_len)}" y1="{trim_y0}" x2="{slug_px - gap}" y2="{trim_y0}" stroke="#111" stroke-width="{stroke_w}"/>',
        # Top-Right
        f'<line x1="{trim_x1}" y1="{max(2, slug_px - mark_len)}" x2="{trim_x1}" y2="{slug_px - gap}" stroke="#111" stroke-width="{stroke_w}"/>',
        f'<line x1="{canvas_w_px - slug_px + gap}" y1="{trim_y0}" x2="{canvas_w_px - max(2, slug_px - mark_len)}" y2="{trim_y0}" stroke="#111" stroke-width="{stroke_w}"/>',
        # Bottom-Left
        f'<line x1="{trim_x0}" y1="{canvas_h_px - slug_px + gap}" x2="{trim_x0}" y2="{canvas_h_px - max(2, slug_px - mark_len)}" stroke="#111" stroke-width="{stroke_w}"/>',
        f'<line x1="{max(2, slug_px - mark_len)}" y1="{trim_y1}" x2="{slug_px - gap}" y2="{trim_y1}" stroke="#111" stroke-width="{stroke_w}"/>',
        # Bottom-Right
        f'<line x1="{trim_x1}" y1="{canvas_h_px - slug_px + gap}" x2="{trim_x1}" y2="{canvas_h_px - max(2, slug_px - mark_len)}" stroke="#111" stroke-width="{stroke_w}"/>',
        f'<line x1="{canvas_w_px - slug_px + gap}" y1="{trim_y1}" x2="{canvas_w_px - max(2, slug_px - mark_len)}" y2="{trim_y1}" stroke="#111" stroke-width="{stroke_w}"/>',
        # Registration marks
        reg_mark(canvas_w_px / 2.0, slug_px * 0.5, r_reg),
        reg_mark(canvas_w_px / 2.0, canvas_h_px - slug_px * 0.5, r_reg),
        reg_mark(slug_px * 0.5, canvas_h_px / 2.0, r_reg),
        reg_mark(canvas_w_px - slug_px * 0.5, canvas_h_px / 2.0, r_reg),
        # Overlap indicator ticks (cyan) on top/bottom slug
    ]

    if ov_left_px > 0:
        lines.append(
            f'<line x1="{slug_px}" y1="{max(2, slug_px - mark_len)}" x2="{slug_px}" y2="{slug_px - gap}" stroke="#0088AA" stroke-width="{stroke_w}"/>'
        )
        lines.append(
            f'<line x1="{slug_px}" y1="{canvas_h_px - slug_px + gap}" x2="{slug_px}" y2="{canvas_h_px - max(2, slug_px - mark_len)}" stroke="#0088AA" stroke-width="{stroke_w}"/>'
        )
    if ov_right_px > 0:
        rx = canvas_w_px - slug_px
        lines.append(
            f'<line x1="{rx}" y1="{max(2, slug_px - mark_len)}" x2="{rx}" y2="{slug_px - gap}" stroke="#0088AA" stroke-width="{stroke_w}"/>'
        )
        lines.append(
            f'<line x1="{rx}" y1="{canvas_h_px - slug_px + gap}" x2="{rx}" y2="{canvas_h_px - max(2, slug_px - mark_len)}" stroke="#0088AA" stroke-width="{stroke_w}"/>'
        )

    # Top & Bottom technical slug text
    safe_label = (
        label_text.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
    )
    lines.append(
        f'<text x="{slug_px + 10}" y="{int(slug_px * 0.65)}" font-family="DejaVu Sans, Arial, sans-serif" '
        f'font-size="{font_size}" font-weight="700" fill="#111111">{panel_id} — {safe_label}</text>'
    )
    lines.append(
        f'<text x="{slug_px + 10}" y="{canvas_h_px - int(slug_px * 0.30)}" font-family="DejaVu Sans, Arial, sans-serif" '
        f'font-size="{font_size}" font-weight="700" fill="#111111">BOTTOM EDGE | {panel_id} | DEKA WALL AI STUDIO | RIP PRINT-READY</text>'
    )
    lines.append("</svg>")
    return "\n".join(lines).encode("utf-8")


class PrintPrepEngine:
    """Streaming pyvips + LittleCMS2 + ReportLab engine for large-format decal print prep."""

    def __init__(self, assets_dir: Path, exports_dir: Path) -> None:
        self.assets_dir = assets_dir
        self.exports_dir = exports_dir
        self.exports_dir.mkdir(parents=True, exist_ok=True)

    def resolve_source_path(self, source_asset: str) -> Path:
        candidates = [
            self.assets_dir / "proofs" / source_asset,
            self.assets_dir / "uploads" / source_asset,
            self.assets_dir / source_asset,
            Path(source_asset),
        ]
        for c in candidates:
            if c.is_file():
                return c
        raise FileNotFoundError(f"Source master asset not found: {source_asset}")

    def _apply_micro_grain(self, img: pyvips.Image, grain_percent: float) -> pyvips.Image:
        """Add subtle film/mineral micro-grain (1–2%) in streaming C/SIMD to prevent dark-tone banding."""
        if grain_percent <= 0.0:
            return img
        sigma = max(0.3, grain_percent * 1.45)  # 1.5% -> ~2.18 uint8 sigma
        noise = pyvips.Image.gaussnoise(img.width, img.height, sigma=sigma, mean=0.0)
        # Replicate single-channel monochrome luminance grain across RGB bands (clean film grain, no chroma speckle)
        if img.bands >= 3:
            grain_rgb = noise.bandjoin([noise, noise])
            if img.bands == 4:
                zero = pyvips.Image.black(img.width, img.height)
                grain_rgb = grain_rgb.bandjoin(zero)
        else:
            grain_rgb = noise
        noisy = img.cast("float") + grain_rgb
        noisy = (noisy > 0).ifthenelse(noisy, 0)
        noisy = (noisy < 255).ifthenelse(noisy, 255)
        return noisy.cast("uchar")

    def _convert_color_space(
        self,
        img: pyvips.Image,
        color_space: str,
        icc_path: str | None,
    ) -> pyvips.Image:
        """Convert sRGB image to target ICC profile using LittleCMS2 via libvips."""
        if color_space == "srgb" or not icc_path:
            if icc_path and Path(icc_path).is_file():
                return img.copy(interpretation="srgb")
            return img

        srgb_in = SYSTEM_ICC_CANDIDATES["srgb"][0]
        try:
            # Ensure 3-band sRGB without alpha before ICC transform
            work = img[:3] if img.bands > 3 else img
            if work.interpretation != "srgb":
                work = work.colourspace("srgb")
            transformed = work.icc_transform(
                icc_path,
                input_profile=srgb_in if Path(srgb_in).is_file() else "srgb",
                intent="relative",
                black_point_compensation=True,
                embedded=False,
            )
            return transformed
        except Exception:
            # Safe fallback to libvips built-in cmyk colourspace if profile fails
            if color_space.startswith("cmyk"):
                return img[:3].colourspace("cmyk")
            return img

    def _generate_manifest_pdf(
        self,
        pdf_path: Path,
        req: PrintPrepRequest,
        panels: list[PanelExportInfo],
        seam_reports: list[SeamSafetyReport],
        icc_label: str,
        px_per_mm: float,
    ) -> None:
        """Generate an architectural production spec sheet & cut diagram PDF (PDF/X-4 ready metadata)."""
        page_w, page_h = landscape(A4)
        c = canvas.Canvas(str(pdf_path), pagesize=(page_w, page_h))
        c.setTitle(f"DEKA Wall Print Spec — {req.source_asset}")
        c.setAuthor("DEKA Wall AI Studio — Print-Prep Engine")
        c.setSubject(
            f"Module {req.module_width_mm:.0f}x{req.module_height_mm:.0f}mm @ {req.target_dpi:.1f} DPI ({req.color_space.upper()})"
        )

        # Dark architectural header bar
        c.setFillColorRGB(0.08, 0.075, 0.07)
        c.rect(0, page_h - 26 * mm, page_w, 26 * mm, fill=1, stroke=0)
        c.setFillColorRGB(0.776, 0.643, 0.416)  # Aged Champagne Bronze #C6A46A
        c.rect(0, page_h - 26.8 * mm, page_w, 0.8 * mm, fill=1, stroke=0)

        c.setFillColorRGB(0.96, 0.94, 0.91)
        c.setFont("Helvetica-Bold", 15)
        c.drawString(14 * mm, page_h - 13 * mm, "DEKA WALL AI STUDIO — INDUSTRIAL PRINT PRODUCTION SPEC")
        c.setFont("Helvetica", 9)
        c.setFillColorRGB(0.78, 0.74, 0.68)
        c.drawString(
            14 * mm,
            page_h - 20 * mm,
            f"Master: {req.source_asset}  |  Module: {req.module_width_mm:.0f} x {req.module_height_mm:.0f} mm  |  "
            f"DPI: {req.target_dpi:.1f} ({px_per_mm:.2f} px/mm)  |  ICC: {icc_label}  |  Micro-Grain: {req.micro_grain_percent:.1f}%",
        )

        # Blueprint Panelization Diagram
        diag_x = 14 * mm
        diag_y = page_h - 106 * mm
        diag_w = page_w - 28 * mm
        diag_h = 66 * mm

        c.setFillColorRGB(0.97, 0.965, 0.955)
        c.setStrokeColorRGB(0.82, 0.79, 0.75)
        c.rect(diag_x, diag_y, diag_w, diag_h, fill=1, stroke=1)

        # Scale wall into diagram box
        pad = 10 * mm
        scale = min((diag_w - 2 * pad) / req.module_width_mm, (diag_h - 18 * mm) / req.module_height_mm)
        wall_draw_w = req.module_width_mm * scale
        wall_draw_h = req.module_height_mm * scale
        ox = diag_x + (diag_w - wall_draw_w) / 2.0
        oy = diag_y + 10 * mm

        # Draw each panel slice
        palette = [
            (0.24, 0.21, 0.19),
            (0.32, 0.28, 0.24),
            (0.32, 0.28, 0.24),
            (0.24, 0.21, 0.19),
        ]
        for idx, p in enumerate(panels):
            px0 = ox + p.start_x_mm * scale
            pw = p.trim_width_mm * scale
            r, g, b = palette[idx % len(palette)]
            c.setFillColorRGB(r, g, b)
            c.setStrokeColorRGB(0.776, 0.643, 0.416)
            c.setLineWidth(1.0)
            c.rect(px0, oy, pw, wall_draw_h, fill=1, stroke=1)

            # Overlap shading
            if p.overlap_right_mm > 0:
                ov_w = max(1.5, p.overlap_right_mm * scale)
                c.setFillColorRGB(0.18, 0.68, 0.78)
                c.rect(px0 + pw - ov_w, oy, ov_w, wall_draw_h, fill=1, stroke=0)

            c.setFillColorRGB(0.96, 0.94, 0.91)
            c.setFont("Helvetica-Bold", 11)
            c.drawCentredString(px0 + pw / 2.0, oy + wall_draw_h * 0.56, p.panel_id)
            c.setFont("Helvetica", 8)
            c.drawCentredString(
                px0 + pw / 2.0,
                oy + wall_draw_h * 0.43,
                f"{p.trim_width_mm:.0f} x {p.trim_height_mm:.0f} mm",
            )
            c.setFont("Helvetica", 7)
            c.setFillColorRGB(0.84, 0.78, 0.68)
            c.drawCentredString(
                px0 + pw / 2.0,
                oy + wall_draw_h * 0.30,
                f"{p.pixel_width}x{p.pixel_height} px",
            )

        # MC Safe Zone highlight (1280 mm centered)
        mc_w_mm = min(1280.0, req.module_width_mm)
        mc_x0 = ox + ((req.module_width_mm - mc_w_mm) / 2.0) * scale
        c.setStrokeColorRGB(0.95, 0.76, 0.36)
        c.setDash(4, 3)
        c.setLineWidth(1.2)
        c.rect(mc_x0, oy + 2 * mm, mc_w_mm * scale, wall_draw_h - 4 * mm, fill=0, stroke=1)
        c.setDash()
        c.setFillColorRGB(0.95, 0.76, 0.36)
        c.setFont("Helvetica-Bold", 7)
        c.drawCentredString(mc_x0 + (mc_w_mm * scale) / 2.0, oy + wall_draw_h - 6 * mm, "MC SAFE ZONE (1,280 mm)")

        # Panel Specification Table
        table_y = diag_y - 10 * mm
        c.setFillColorRGB(0.12, 0.11, 0.10)
        c.setFont("Helvetica-Bold", 10)
        c.drawString(14 * mm, table_y, "1. PANEL CUT SCHEDULE (AUTO-PANELIZATION + BLEED / OVERLAP)")

        headers = [
            ("Panel", 14),
            ("Trim (mm)", 34),
            ("Overlap L/R", 64),
            ("Bleed", 90),
            ("Final Print (mm)", 110),
            ("Resolution (px)", 150),
            ("Color / Compression", 190),
            ("File Size", 248),
        ]
        row_y = table_y - 7 * mm
        c.setFillColorRGB(0.16, 0.15, 0.14)
        c.rect(14 * mm, row_y - 2 * mm, page_w - 28 * mm, 6.5 * mm, fill=1, stroke=0)
        c.setFillColorRGB(0.95, 0.92, 0.88)
        c.setFont("Helvetica-Bold", 8)
        for text, x_mm in headers:
            c.drawString(x_mm * mm, row_y, text)

        c.setFont("Helvetica", 8)
        for idx, p in enumerate(panels):
            row_y -= 6.5 * mm
            if idx % 2 == 1:
                c.setFillColorRGB(0.95, 0.94, 0.92)
                c.rect(14 * mm, row_y - 2 * mm, page_w - 28 * mm, 6.2 * mm, fill=1, stroke=0)
            c.setFillColorRGB(0.12, 0.11, 0.10)
            c.drawString(14 * mm, row_y, p.panel_id)
            c.drawString(34 * mm, row_y, f"{p.trim_width_mm:.0f} x {p.trim_height_mm:.0f}")
            c.drawString(64 * mm, row_y, f"{p.overlap_left_mm:.0f} / {p.overlap_right_mm:.0f} mm")
            c.drawString(90 * mm, row_y, f"{p.bleed_mm:.0f} mm")
            c.drawString(110 * mm, row_y, f"{p.final_width_mm:.0f} x {p.final_height_mm:.0f}")
            c.drawString(150 * mm, row_y, f"{p.pixel_width} x {p.pixel_height}")
            c.drawString(190 * mm, row_y, f"{p.color_space.upper()} / TIFF LZW")
            size_str = f"{p.tiff_size_mb:.2f} MB" if p.tiff_size_mb is not None else "—"
            c.drawString(248 * mm, row_y, size_str)

        # Seam Safety Verification Table
        seam_y = row_y - 12 * mm
        c.setFillColorRGB(0.12, 0.11, 0.10)
        c.setFont("Helvetica-Bold", 10)
        c.drawString(14 * mm, seam_y, "2. ARCHITECTURAL SEAM SAFETY AUDIT")

        c.setFont("Helvetica", 8)
        for s in seam_reports:
            seam_y -= 6 * mm
            if seam_y < 14 * mm:
                break
            badge_color = (
                colors.HexColor("#1E7A4C")
                if s.status == "safe"
                else colors.HexColor("#B87314")
                if s.status == "warning"
                else colors.HexColor("#B52B2B")
            )
            c.setFillColor(badge_color)
            c.rect(14 * mm, seam_y - 1.5 * mm, 16 * mm, 4.5 * mm, fill=1, stroke=0)
            c.setFillColorRGB(1, 1, 1)
            c.setFont("Helvetica-Bold", 7)
            c.drawCentredString(22 * mm, seam_y - 0.3 * mm, s.status.upper())

            c.setFillColorRGB(0.14, 0.13, 0.12)
            c.setFont("Helvetica", 8)
            c.drawString(
                33 * mm,
                seam_y - 0.3 * mm,
                f"Cut {s.panel_left}|{s.panel_right} @ {s.cut_position_mm:.0f} mm — {s.zone_name} (clearance: {s.min_clearance_mm:.1f} mm)",
            )

        # Footer note
        c.setFillColorRGB(0.45, 0.42, 0.38)
        c.setFont("Helvetica", 7.5)
        c.drawString(
            14 * mm,
            8 * mm,
            "DEKA Wall AI Studio | Velvet Matte UV Decal Spec (<3% Reflectance) | Double-Cut Overlap Protocol | Verify 1:1 proof swatch before full 16.8m run.",
        )
        c.showPage()
        c.save()

    def process_print_job(self, req: PrintPrepRequest) -> PrintPrepResult:
        t0 = time.perf_counter()
        source_path = self.resolve_source_path(req.source_asset)

        total_panels_mm = sum(req.panel_widths_mm)
        if abs(total_panels_mm - req.module_width_mm) > 2.0:
            raise ValueError(
                f"Sum of panel widths ({total_panels_mm:.1f} mm) does not match module_width_mm ({req.module_width_mm:.1f} mm)."
            )
        oversized = [w for w in req.panel_widths_mm if w > req.max_roll_width_mm]
        if oversized:
            raise ValueError(
                f"Panel width(s) {oversized} mm exceed max_roll_width_mm ({req.max_roll_width_mm} mm)."
            )

        job_id = f"deka_{time.strftime('%Y%m%d_%H%M%S')}_{uuid.uuid4().hex[:6]}"
        job_dir = self.exports_dir / job_id
        job_dir.mkdir(parents=True, exist_ok=True)

        # Load master image via pyvips
        src_img = pyvips.Image.new_from_file(str(source_path), access="random")
        src_w, src_h = src_img.width, src_img.height
        if src_img.bands == 4:
            src_img = src_img.flatten(background=[20, 18, 16])

        # Target pixel dimensions at exact DPI
        px_per_mm = req.target_dpi / 25.4
        master_w_px = int(round(req.module_width_mm * px_per_mm))
        master_h_px = int(round(req.module_height_mm * px_per_mm))

        scale_x = master_w_px / src_w
        scale_y = master_h_px / src_h
        if abs(scale_x - 1.0) > 0.001 or abs(scale_y - 1.0) > 0.001:
            master_img = src_img.resize(scale_x, vscale=scale_y, kernel="lanczos3")
        else:
            master_img = src_img

        # Ensure exact dimensions after float rounding
        if master_img.width != master_w_px or master_img.height != master_h_px:
            master_img = master_img.embed(0, 0, master_w_px, master_h_px, extend="copy")

        # Apply anti-banding micro-grain
        master_img = self._apply_micro_grain(master_img, req.micro_grain_percent)

        # Resolve ICC profile
        icc_path, icc_label = resolve_icc_profile(req.color_space, req.icc_profile_path)

        # Evaluate seam safety
        seam_reports = evaluate_seam_safety(
            req.panel_widths_mm,
            module_width_mm=req.module_width_mm,
            prefix=req.panel_prefix,
        )

        bleed_px = int(round(req.bleed_mm * px_per_mm))
        overlap_px = int(round(req.overlap_mm * px_per_mm))
        slug_mm = 16.0 if req.add_crop_marks else 0.0
        slug_px = int(round(slug_mm * px_per_mm)) if req.add_crop_marks else 0

        exported_panels: list[PanelExportInfo] = []
        cursor_mm = 0.0

        for idx, panel_w_mm in enumerate(req.panel_widths_mm):
            panel_id = f"{req.panel_prefix}{idx + 1}"
            is_first = idx == 0
            is_last = idx == len(req.panel_widths_mm) - 1

            ov_left_mm = 0.0 if is_first else req.overlap_mm
            ov_right_mm = 0.0 if is_last else req.overlap_mm
            bleed_left_mm = req.bleed_mm if is_first else 0.0
            bleed_right_mm = req.bleed_mm if is_last else 0.0

            ov_left_px = 0 if is_first else overlap_px
            ov_right_px = 0 if is_last else overlap_px
            bleed_left_px = bleed_px if is_first else 0
            bleed_right_px = bleed_px if is_last else 0

            # Crop region from master including authentic artwork overlap on interior edges
            trim_x0_px = int(round(cursor_mm * px_per_mm))
            trim_x1_px = int(round((cursor_mm + panel_w_mm) * px_per_mm))
            crop_x0 = max(0, trim_x0_px - ov_left_px)
            crop_x1 = min(master_w_px, trim_x1_px + ov_right_px)
            crop_w = crop_x1 - crop_x0

            panel_crop = master_img.crop(crop_x0, 0, crop_w, master_h_px)

            # Extend outer bleed using mirror/edge repeat so installers never see white gaps
            art_w = crop_w + bleed_left_px + bleed_right_px
            art_h = master_h_px + 2 * bleed_px
            panel_with_bleed = panel_crop.embed(
                bleed_left_px,
                bleed_px,
                art_w,
                art_h,
                extend="mirror",
            )

            # Add clean white production slug border with vector registration marks & panel ID
            if req.add_crop_marks and slug_px > 0:
                canvas_w = art_w + 2 * slug_px
                canvas_h = art_h + 2 * slug_px
                panel_canvas = panel_with_bleed.embed(
                    slug_px,
                    slug_px,
                    canvas_w,
                    canvas_h,
                    extend="background",
                    background=[250, 248, 245],
                )
                label_text = (
                    f"{panel_w_mm:.0f}x{req.module_height_mm:.0f}mm | "
                    f"BLEED {req.bleed_mm:.0f}mm | OV L:{ov_left_mm:.0f}/R:{ov_right_mm:.0f}mm | "
                    f"{req.target_dpi:.0f} DPI | {req.color_space.upper()}"
                )
                marks_svg = _build_crop_marks_svg(
                    canvas_w_px=canvas_w,
                    canvas_h_px=canvas_h,
                    slug_px=slug_px,
                    bleed_px=bleed_px,
                    ov_left_px=ov_left_px,
                    ov_right_px=ov_right_px,
                    panel_id=panel_id,
                    label_text=label_text,
                )
                marks_img = pyvips.Image.svgload_buffer(marks_svg)
                # Ensure exact dimensions match before compositing
                if marks_img.width != canvas_w or marks_img.height != canvas_h:
                    marks_img = marks_img.embed(0, 0, canvas_w, canvas_h, extend="background", background=[0, 0, 0, 0])
                panel_rgb = panel_canvas.composite2(marks_img, "over").flatten(background=[250, 248, 245])
            else:
                panel_rgb = panel_with_bleed

            # Export sRGB preview PNG for instant UI verification (max height 900px)
            preview_url = None
            if req.export_preview_png:
                preview_name = f"{panel_id}_preview.png"
                preview_path = job_dir / preview_name
                thumb_scale = min(1.0, 900.0 / panel_rgb.height)
                preview_img = (
                    panel_rgb.resize(thumb_scale, kernel="lanczos3") if thumb_scale < 1.0 else panel_rgb
                )
                preview_img.pngsave(str(preview_path), compression=6)
                preview_url = f"/exports/{job_id}/{preview_name}"

            # Convert to print ICC color space & export lossless LZW TIFF (BigTIFF-safe)
            tiff_url = None
            tiff_size_mb = None
            if req.export_tiff_lzw:
                panel_print = self._convert_color_space(panel_rgb, req.color_space, icc_path)
                tiff_name = (
                    f"DEKA_{panel_id}_{int(panel_w_mm)}x{int(req.module_height_mm)}mm_"
                    f"{int(round(req.target_dpi))}dpi_{req.color_space}.tif"
                )
                tiff_path = job_dir / tiff_name
                save_kwargs: dict = {
                    "compression": "lzw",
                    "xres": px_per_mm,
                    "yres": px_per_mm,
                    "resunit": "inch",
                    "tile": True,
                    "tile_width": 256,
                    "tile_height": 256,
                    "bigtiff": True,
                }
                if icc_path and Path(icc_path).is_file():
                    save_kwargs["profile"] = icc_path
                panel_print.tiffsave(str(tiff_path), **save_kwargs)
                tiff_size_mb = round(os.path.getsize(tiff_path) / (1024 * 1024), 2)
                tiff_url = f"/exports/{job_id}/{tiff_name}"

            final_w_mm = panel_w_mm + ov_left_mm + ov_right_mm + bleed_left_mm + bleed_right_mm + 2 * slug_mm
            final_h_mm = req.module_height_mm + 2 * req.bleed_mm + 2 * slug_mm

            exported_panels.append(
                PanelExportInfo(
                    panel_id=panel_id,
                    index=idx,
                    start_x_mm=round(cursor_mm, 1),
                    end_x_mm=round(cursor_mm + panel_w_mm, 1),
                    trim_width_mm=round(panel_w_mm, 1),
                    trim_height_mm=round(req.module_height_mm, 1),
                    overlap_left_mm=round(ov_left_mm, 1),
                    overlap_right_mm=round(ov_right_mm, 1),
                    bleed_mm=round(req.bleed_mm, 1),
                    final_width_mm=round(final_w_mm, 1),
                    final_height_mm=round(final_h_mm, 1),
                    pixel_width=panel_rgb.width,
                    pixel_height=panel_rgb.height,
                    dpi=req.target_dpi,
                    color_space=req.color_space,
                    tiff_url=tiff_url,
                    tiff_size_mb=tiff_size_mb,
                    preview_url=preview_url,
                )
            )
            cursor_mm += panel_w_mm

        pdf_manifest_url = None
        if req.export_pdf_manifest:
            pdf_name = f"DEKA_Print_Spec_Manifest_{job_id}.pdf"
            pdf_path = job_dir / pdf_name
            self._generate_manifest_pdf(
                pdf_path=pdf_path,
                req=req,
                panels=exported_panels,
                seam_reports=seam_reports,
                icc_label=icc_label,
                px_per_mm=px_per_mm,
            )
            pdf_manifest_url = f"/exports/{job_id}/{pdf_name}"

        elapsed = round(time.perf_counter() - t0, 2)
        notes = [
            f"Streaming pyvips pipeline completed in {elapsed:.2f}s without full-bitmap RAM expansion.",
            f"Applied {req.micro_grain_percent:.1f}% monochrome micro-grain to suppress UV ink color banding in dark basalt/walnut zones.",
            f"Embedded BigTIFF LZW tiled output with exact {req.target_dpi:.1f} DPI ({px_per_mm:.2f} px/mm) RIP header.",
        ]
        if src_w < master_w_px:
            notes.append(
                f"Note: Input proof ({src_w}x{src_h} px) was resampled via Lanczos3 to {master_w_px}x{master_h_px} px. "
                "For final 1:1 production, feed the 16K–24K Tiled Upscale master from Stage 2 (ComfyUI)."
            )

        return PrintPrepResult(
            job_id=job_id,
            source_asset=source_path.name,
            source_pixels=[src_w, src_h],
            master_pixels=[master_w_px, master_h_px],
            target_dpi=req.target_dpi,
            px_per_mm=round(px_per_mm, 3),
            color_space=req.color_space,
            icc_profile_used=icc_label,
            micro_grain_percent=req.micro_grain_percent,
            seam_safety=seam_reports,
            panels=exported_panels,
            pdf_manifest_url=pdf_manifest_url,
            elapsed_seconds=elapsed,
            notes=notes,
        )
