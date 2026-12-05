#!/usr/bin/env python3
"""Headless CLI for DEKA Wall AI Studio Print-Prep & Export Engine."""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parents[2]
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from backend.models import PrintPrepRequest
from backend.print_prep.engine import PrintPrepEngine


def main() -> None:
    parser = argparse.ArgumentParser(
        description="DEKA Wall AI Studio — Auto-Panelization & Print-Ready TIFF/PDF CLI"
    )
    parser.add_argument(
        "--input",
        default="Proof_01_Single_Module_A_4200x2500.png",
        help="Input master image path or filename inside assets/deka_sig_v01/proofs",
    )
    parser.add_argument("--module-width-mm", type=float, default=4200.0)
    parser.add_argument("--module-height-mm", type=float, default=2500.0)
    parser.add_argument(
        "--panels",
        default="900,1200,1200,900",
        help="Comma-separated panel widths in mm (e.g. 900,1200,1200,900)",
    )
    parser.add_argument("--max-roll-mm", type=float, default=1200.0)
    parser.add_argument("--bleed-mm", type=float, default=25.0)
    parser.add_argument("--overlap-mm", type=float, default=15.0)
    parser.add_argument("--dpi", type=float, default=76.2, help="Target print DPI (76.2 = 3px/mm, 150, 300)")
    parser.add_argument(
        "--color-space",
        choices=["cmyk_fogra39", "cmyk_default", "srgb", "adobergb"],
        default="cmyk_fogra39",
    )
    parser.add_argument("--icc", default=None, help="Optional path to custom .icc profile")
    parser.add_argument("--micro-grain", type=float, default=1.5, help="Micro-grain strength (0–5%)")
    parser.add_argument("--prefix", default="A", help="Panel ID prefix (A -> A1, A2, A3, A4)")
    parser.add_argument("--no-crop-marks", action="store_true")
    parser.add_argument("--out-dir", default=str(ROOT_DIR / "exports"))
    args = parser.parse_args()

    panel_widths = [float(x.strip()) for x in args.panels.split(",") if x.strip()]
    req = PrintPrepRequest(
        source_asset=args.input,
        module_width_mm=args.module_width_mm,
        module_height_mm=args.module_height_mm,
        panel_widths_mm=panel_widths,
        max_roll_width_mm=args.max_roll_mm,
        bleed_mm=args.bleed_mm,
        overlap_mm=args.overlap_mm,
        target_dpi=args.dpi,
        color_space=args.color_space,
        micro_grain_percent=args.micro_grain,
        add_crop_marks=not args.no_crop_marks,
        panel_prefix=args.prefix,
        icc_profile_path=args.icc,
    )

    engine = PrintPrepEngine(
        assets_dir=ROOT_DIR / "assets" / "deka_sig_v01",
        exports_dir=Path(args.out_dir),
    )
    result = engine.process_print_job(req)
    print(json.dumps(result.model_dump(), indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
