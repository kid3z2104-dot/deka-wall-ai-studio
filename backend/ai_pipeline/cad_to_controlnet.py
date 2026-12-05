from __future__ import annotations

import xml.etree.ElementTree as ET
from pathlib import Path

import pyvips


def _svg_lineart_from_deka(svg_path: Path) -> bytes:
    """Convert DEKA Module A vector CAD SVG into crisp white-on-black architectural Lineart for ControlNet."""
    tree = ET.parse(svg_path)
    root = tree.getroot()
    ns = "{http://www.w3.org/2000/svg}"

    out_lines = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="2100" height="1250" viewBox="0 0 4200 2500">',
        '<rect x="0" y="0" width="4200" height="2500" fill="#000000"/>',
    ]

    for g in root.findall(f"{ns}g"):
        gid = g.attrib.get("id", "")
        if "NonPrinting" in gid:
            continue
        stroke_color = "#FFFFFF"
        stroke_w = "5"
        if "MicroFluted" in gid:
            stroke_w = "3.2"
        elif "Bronze" in gid:
            stroke_w = "4.5"
        elif "Origami" in gid:
            stroke_w = "6.5"

        for elem in g:
            tag = elem.tag.replace(ns, "")
            if tag == "rect":
                x = elem.attrib.get("x", "0")
                y = elem.attrib.get("y", "0")
                w = elem.attrib.get("width", "0")
                h = elem.attrib.get("height", "0")
                out_lines.append(
                    f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="none" '
                    f'stroke="{stroke_color}" stroke-width="{stroke_w}"/>'
                )
            elif tag == "path":
                d = elem.attrib.get("d", "")
                out_lines.append(
                    f'<path d="{d}" fill="none" stroke="{stroke_color}" stroke-width="{stroke_w}"/>'
                )
            elif tag == "line":
                x1 = elem.attrib.get("x1", "0")
                y1 = elem.attrib.get("y1", "0")
                x2 = elem.attrib.get("x2", "0")
                y2 = elem.attrib.get("y2", "0")
                out_lines.append(
                    f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{stroke_color}" stroke-width="{stroke_w}"/>'
                )

    out_lines.append("</svg>")
    return "\n".join(out_lines).encode("utf-8")


def _svg_depth_from_deka(svg_path: Path) -> bytes:
    """Synthesize an exact architectural Depth Map (closer = brighter) from DEKA Module A CAD layers."""
    tree = ET.parse(svg_path)
    root = tree.getroot()
    ns = "{http://www.w3.org/2000/svg}"

    # Depth intensities (0..255 grayscale; higher = closer to camera)
    depth_by_group = {
        "01_Hero_Travertine_Monolith_And_Piers": "#6E6E6E",
        "02_Canyon_Onyx_Light_Slits": "#262626",  # recessed light slot
        "03_MicroFluted_Smoked_Walnut_Wings": "#A8A8A8",  # proud timber slats
        "04_Origami_Travertine_Sanctuary": "#D8D8D8",  # sculptural origami relief
        "05_Shadow_Soffit_And_Floating_Plinth": "#E8E8E8",  # top/bottom frame
        "06_Aged_Champagne_Bronze_Hairlines": "#F2F2F2",  # hairline metallic trim
    }

    out_lines = [
        '<svg xmlns="http://www.w3.org/2000/svg" width="2100" height="1250" viewBox="0 0 4200 2500">',
        '<rect x="0" y="0" width="4200" height="2500" fill="#525252"/>',
    ]

    for g in root.findall(f"{ns}g"):
        gid = g.attrib.get("id", "")
        if "NonPrinting" in gid:
            continue
        tone = depth_by_group.get(gid, "#808080")
        for idx, elem in enumerate(g):
            tag = elem.tag.replace(ns, "")
            fill_tone = tone
            # Differentiate basalt piers vs base monolith in group 01
            if gid == "01_Hero_Travertine_Monolith_And_Piers":
                fill_tone = "#585858" if idx == 0 else "#969696"
            elif gid == "03_MicroFluted_Smoked_Walnut_Wings":
                w_val = float(elem.attrib.get("width", "0"))
                fill_tone = "#444444" if w_val > 500 else ("#B8B8B8" if w_val < 30 else "#8C8C8C")

            if tag == "rect":
                x = elem.attrib.get("x", "0")
                y = elem.attrib.get("y", "0")
                w = elem.attrib.get("width", "0")
                h = elem.attrib.get("height", "0")
                out_lines.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" fill="{fill_tone}"/>')
            elif tag == "path":
                d = elem.attrib.get("d", "")
                if elem.attrib.get("fill", "none") == "none":
                    out_lines.append(f'<path d="{d}" fill="none" stroke="#F0F0F0" stroke-width="6"/>')
                else:
                    out_lines.append(f'<path d="{d}" fill="{fill_tone}"/>')
            elif tag == "line":
                x1 = elem.attrib.get("x1", "0")
                y1 = elem.attrib.get("y1", "0")
                x2 = elem.attrib.get("x2", "0")
                y2 = elem.attrib.get("y2", "0")
                out_lines.append(
                    f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{fill_tone}" stroke-width="6"/>'
                )

    out_lines.append("</svg>")
    return "\n".join(out_lines).encode("utf-8")


def _svg_regional_mask_map() -> bytes:
    """Create a color-coded Regional Prompting / Inpainting Zone Mask matching DEKA 4200x2500mm."""
    svg = """<svg xmlns="http://www.w3.org/2000/svg" width="2100" height="1250" viewBox="0 0 4200 2500">
  <!-- Background Basalt Piers -->
  <rect x="0" y="0" width="4200" height="2500" fill="#2A2F36"/>
  <!-- Canyon Onyx Slits (Warm Amber) -->
  <rect x="185" y="70" width="19" height="2360" fill="#E8A23A"/>
  <rect x="3996" y="70" width="19" height="2360" fill="#E8A23A"/>
  <!-- Smoked Walnut Micro-Fluted Wings (Terracotta Brown) -->
  <rect x="204" y="70" width="601" height="2360" fill="#7D4927"/>
  <rect x="3395" y="70" width="601" height="2360" fill="#7D4927"/>
  <!-- Static Seam Buffer Piers (Slate Blue) -->
  <rect x="805" y="70" width="150" height="2360" fill="#3B5568"/>
  <rect x="3245" y="70" width="150" height="2360" fill="#3B5568"/>
  <!-- Origami Travertine Wings (Warm Sand) -->
  <rect x="955" y="70" width="500" height="2360" fill="#A68C6D"/>
  <rect x="2745" y="70" width="500" height="2360" fill="#A68C6D"/>
  <!-- Central MC Safe Zone — Honed Travertine Monolith (Emerald Highlight) -->
  <rect x="1455" y="240" width="1290" height="2190" fill="#2E7D5B"/>
  <!-- Top Header + Plinth -->
  <rect x="0" y="0" width="4200" height="70" fill="#181818"/>
  <rect x="0" y="2430" width="4200" height="70" fill="#181818"/>
  <!-- Production Cut Guides (900 | 2100 | 3300 mm) -->
  <line x1="900" y1="0" x2="900" y2="2500" stroke="#5CD6FF" stroke-width="5" stroke-dasharray="18,12"/>
  <line x1="2100" y1="0" x2="2100" y2="2500" stroke="#5CD6FF" stroke-width="5" stroke-dasharray="18,12"/>
  <line x1="3300" y1="0" x2="3300" y2="2500" stroke="#5CD6FF" stroke-width="5" stroke-dasharray="18,12"/>
</svg>"""
    return svg.encode("utf-8")


def generate_controlnet_guides_from_svg(svg_path: Path, out_dir: Path) -> dict[str, str]:
    """Rasterize DEKA CAD SVG into pixel-aligned ControlNet Lineart, Depth Map, and Regional Mask PNGs."""
    out_dir.mkdir(parents=True, exist_ok=True)

    lineart_path = out_dir / "controlnet_lineart_deka_moduleA.png"
    depth_path = out_dir / "controlnet_depth_deka_moduleA.png"
    regions_path = out_dir / "regional_prompt_zones_deka_moduleA.png"

    lineart_img = pyvips.Image.svgload_buffer(_svg_lineart_from_deka(svg_path))
    lineart_img.pngsave(str(lineart_path), compression=6)

    depth_img = pyvips.Image.svgload_buffer(_svg_depth_from_deka(svg_path))
    # Subtle Gaussian blur softens depth edges so ControlNet Depth produces smooth architectural reliefs
    depth_img = depth_img.gaussblur(2.0)
    depth_img.pngsave(str(depth_path), compression=6)

    regions_img = pyvips.Image.svgload_buffer(_svg_regional_mask_map())
    regions_img.pngsave(str(regions_path), compression=6)

    return {
        "lineart_file": str(lineart_path),
        "depth_file": str(depth_path),
        "regions_file": str(regions_path),
        "lineart_url": f"/exports/controlnet/{lineart_path.name}",
        "depth_url": f"/exports/controlnet/{depth_path.name}",
        "regions_url": f"/exports/controlnet/{regions_path.name}",
    }
