from __future__ import annotations

import json
import shutil
from pathlib import Path

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles

from backend.ai_pipeline import (
    ComfyUIClient,
    DEFAULT_REGIONAL_ZONES,
    build_base_controlnet_workflow,
    build_tiled_upscale_workflow,
    estimate_hardware_requirements,
    export_default_workflows,
    generate_controlnet_guides_from_svg,
)
from backend.models import (
    ComfyQueueRequest,
    ComfyWorkflowRequest,
    PrintPrepRequest,
    PrintPrepResult,
    SeamSafetyReport,
)
from backend.print_prep import PrintPrepEngine, evaluate_seam_safety

ROOT_DIR = Path(__file__).resolve().parent.parent
ASSETS_DIR = ROOT_DIR / "assets" / "deka_sig_v01"
EXPORTS_DIR = ROOT_DIR / "exports"
WORKFLOWS_DIR = ROOT_DIR / "workflows"
UPLOADS_DIR = ASSETS_DIR / "uploads"

EXPORTS_DIR.mkdir(parents=True, exist_ok=True)
UPLOADS_DIR.mkdir(parents=True, exist_ok=True)

# Pre-export ready-to-import ComfyUI JSON workflows
export_default_workflows(WORKFLOWS_DIR)

engine = PrintPrepEngine(assets_dir=ASSETS_DIR, exports_dir=EXPORTS_DIR)

app = FastAPI(
    title="DEKA Wall AI Studio API",
    version="1.0.0",
    description="Local-First Print-Grade AI Pipeline, 3D Studio Camera Check & Streaming pyvips Print-Prep Engine",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Mount real DEKA sig_v01 assets and generated print exports
app.mount("/deka-assets", StaticFiles(directory=str(ASSETS_DIR)), name="deka-assets")
app.mount("/exports", StaticFiles(directory=str(EXPORTS_DIR)), name="exports")


@app.get("/api/health")
def health() -> dict:
    import pyvips

    return {
        "status": "ok",
        "service": "DEKA Wall AI Studio",
        "pyvips_version": pyvips.__version__,
        "libvips_version": f"{pyvips.version(0)}.{pyvips.version(1)}.{pyvips.version(2)}",
        "assets_loaded": (ASSETS_DIR / "proofs" / "Proof_01_Single_Module_A_4200x2500.png").is_file(),
    }


@app.get("/api/project-assets")
def list_project_assets() -> dict:
    """List connected DEKA sig_v01 proofs, 3D GLB models, CAD vectors, PBR materials, and uploaded masters."""
    def _scan(sub: str, url_prefix: str) -> list[dict]:
        folder = ASSETS_DIR / sub
        if not folder.is_dir():
            return []
        items = []
        for f in sorted(folder.iterdir()):
            if f.is_file():
                items.append(
                    {
                        "name": f.name,
                        "url": f"/deka-assets/{url_prefix}/{f.name}",
                        "size_kb": round(f.stat().st_size / 1024.0, 1),
                    }
                )
        return items

    print_guide_path = ASSETS_DIR / "PRINT_GUIDE.md"
    return {
        "project_name": "DEKA Signature Quiet Monolith (sig_v01)",
        "default_wall": {
            "total_width_mm": 16800,
            "total_height_mm": 2500,
            "module_count": 4,
            "module_width_mm": 4200,
            "panel_widths_mm": [900, 1200, 1200, 900],
            "mc_safe_zone_mm": 1280,
        },
        "proofs": _scan("proofs", "proofs"),
        "uploads": _scan("uploads", "uploads"),
        "models_3d": _scan("3d", "3d"),
        "cad_vectors": _scan("cad", "cad"),
        "pbr_materials": _scan("pbr", "pbr"),
        "print_guide_excerpt": print_guide_path.read_text(encoding="utf-8")[:1500]
        if print_guide_path.is_file()
        else "",
    }


@app.post("/api/upload-master")
async def upload_master(file: UploadFile = File(...)) -> dict:
    """Upload a custom master wall design (PNG/TIFF/JPG) for 3D Camera Check & Print-Prep."""
    if not file.filename:
        raise HTTPException(status_code=400, detail="Missing filename")
    safe_name = Path(file.filename).name.replace(" ", "_")
    dest = UPLOADS_DIR / safe_name
    with dest.open("wb") as out:
        shutil.copyfileobj(file.file, out)
    return {
        "name": safe_name,
        "url": f"/deka-assets/uploads/{safe_name}",
        "size_kb": round(dest.stat().st_size / 1024.0, 1),
    }


@app.post("/api/print-prep/validate-seams", response_model=list[SeamSafetyReport])
def validate_seams(payload: dict) -> list[SeamSafetyReport]:
    panel_widths = payload.get("panel_widths_mm", [900, 1200, 1200, 900])
    module_width = float(payload.get("module_width_mm", 4200.0))
    prefix = str(payload.get("panel_prefix", "A"))
    return evaluate_seam_safety(panel_widths, module_width_mm=module_width, prefix=prefix)


@app.get("/api/print-prep/csv-schedule")
def get_csv_print_schedule() -> dict:
    """Parse the attached DEKA 4-Bay 300 DPI UV Print Split CSV schedule."""
    import csv

    csv_path = ASSETS_DIR / "cad" / "DEKA_UV_VBevel_4Bays_UV_Print_Split_300DPI.csv"
    if not csv_path.is_file():
        return {"loaded": False, "filename": None, "rows": [], "bays": []}

    rows: list[dict] = []
    bays_set: list[str] = []
    with csv_path.open("r", encoding="utf-8-sig", newline="") as f:
        reader = csv.DictReader(f)
        for row in reader:
            bay = row.get("Bay", "").strip()
            if bay and bay not in bays_set:
                bays_set.append(bay)
            rows.append(
                {
                    "bay": bay,
                    "panel": row.get("Panel", "").strip(),
                    "global_start_mm": float(row.get("Global_Start_mm", 0)),
                    "global_end_mm": float(row.get("Global_End_mm", 0)),
                    "width_mm": float(row.get("Width_mm", 0)),
                    "height_mm": float(row.get("Height_mm", 0)),
                    "dpi": float(row.get("DPI", 300)),
                    "pixel_width": int(row.get("Pixel_Width", 0)),
                    "pixel_height": int(row.get("Pixel_Height", 0)),
                    "substrate": row.get("Substrate", "").strip(),
                }
            )

    total_width_mm = max((r["global_end_mm"] for r in rows), default=16800.0)
    return {
        "loaded": True,
        "filename": csv_path.name,
        "url": f"/deka-assets/cad/{csv_path.name}",
        "total_panels": len(rows),
        "total_bays": len(bays_set),
        "bays": bays_set,
        "total_width_mm": total_width_mm,
        "rows": rows,
    }


@app.post("/api/print-prep/export", response_model=PrintPrepResult)
def run_print_prep(req: PrintPrepRequest) -> PrintPrepResult:
    try:
        return engine.process_print_job(req)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Print-Prep execution failed: {exc}") from exc


@app.get("/api/ai/regional-zones")
def get_default_regional_zones() -> list[dict]:
    return [z.model_dump() for z in DEFAULT_REGIONAL_ZONES]


@app.post("/api/ai/generate-controlnet-guides")
def generate_controlnet_guides() -> dict:
    svg_path = ASSETS_DIR / "cad" / "DEKA_ModuleA_4200x2500mm_Illustrator.svg"
    if not svg_path.is_file():
        raise HTTPException(status_code=404, detail="DEKA CAD SVG not found")
    out_dir = EXPORTS_DIR / "controlnet"
    guides = generate_controlnet_guides_from_svg(svg_path, out_dir)
    return {
        "status": "generated",
        "cad_source": svg_path.name,
        "resolution_px": [2100, 1250],
        **guides,
    }


@app.post("/api/ai/build-workflow")
def build_workflow(req: ComfyWorkflowRequest) -> dict:
    if req.workflow_type == "tiled_upscale_16k_24k":
        wf = build_tiled_upscale_workflow(req)
    else:
        wf = build_base_controlnet_workflow(req)
    estimate = estimate_hardware_requirements(req)
    return {
        "workflow_type": req.workflow_type,
        "hardware_estimate": estimate.model_dump(),
        "workflow_json": wf,
    }


@app.get("/api/ai/comfy/health")
async def comfy_health(url: str = "http://127.0.0.1:8188") -> dict:
    client = ComfyUIClient(url)
    return await client.check_health()


@app.post("/api/ai/comfy/queue")
async def comfy_queue(req: ComfyQueueRequest) -> JSONResponse:
    wf_req = req.workflow_request
    wf = (
        build_tiled_upscale_workflow(wf_req)
        if wf_req.workflow_type == "tiled_upscale_16k_24k"
        else build_base_controlnet_workflow(wf_req)
    )
    client = ComfyUIClient(req.comfy_url)
    health_status = await client.check_health()
    if not health_status.get("online"):
        return JSONResponse(
            status_code=503,
            content={
                "status": "comfyui_offline",
                "message": "Local ComfyUI GPU server is unreachable. Download the generated JSON workflow and import it directly into ComfyUI on your RTX 4090 workstation.",
                "comfy_url": req.comfy_url,
                "workflow_json": wf,
            },
        )
    queued = await client.queue_prompt(wf)
    return JSONResponse(content={"status": "queued", "response": queued, "workflow_json": wf})


VBEVEL_OUT_DIR = Path("/home/antigravity/DEKA_UV_VBevel_Redesign/output")
if not VBEVEL_OUT_DIR.exists():
    VBEVEL_OUT_DIR = EXPORTS_DIR / "vbevel"
VBEVEL_OUT_DIR.mkdir(parents=True, exist_ok=True)
app.mount("/vbevel-output", StaticFiles(directory=str(VBEVEL_OUT_DIR)), name="vbevel-output")


@app.get("/api/vbevel/status")
def vbevel_status() -> dict:
    """Return latest DEKA UV V-Bevel 150-DPI render package, proof URLs, and Mathematical Seam Audit."""
    manifest_path = VBEVEL_OUT_DIR / "vbevel_manifest.json"
    if not manifest_path.is_file():
        return {"ready": False, "deliverables": [], "seam_audit": [], "proofs": {}}
    data = json.loads(manifest_path.read_text(encoding="utf-8"))
    proofs_urls = {
        k: f"/vbevel-output/proofs/{Path(v).name}"
        for k, v in data.get("proofs", {}).items()
        if Path(v).is_file()
    }
    deliverables = []
    for d in data.get("deliverables", []):
        deliverables.append(
            {
                **d,
                "url": f"/vbevel-output/{d['filename']}",
            }
        )
    return {
        "ready": True,
        "generated_at": data.get("generated_at"),
        "dpi": data.get("dpi"),
        "params": data.get("params"),
        "total_elapsed_sec": data.get("total_elapsed_sec"),
        "deliverables": deliverables,
        "seam_audit": data.get("seam_audit", []),
        "proofs": proofs_urls,
    }


@app.post("/api/vbevel/render")
def vbevel_render(payload: dict | None = None) -> dict:
    """Trigger deterministic V-Bevel orthographic PBR render (default quick 76.2 DPI or full 150 DPI)."""
    from backend.vbevel.render_deka_vbevel import RenderParams, run_full_vbevel_pipeline

    cfg = payload or {}
    dpi = float(cfg.get("dpi", 76.2))
    params = RenderParams(
        flute_pitch_mm=float(cfg.get("flute_pitch_mm", 28.0)),
        led_intensity=float(cfg.get("led_intensity", 1.0)),
        bevel_depth=float(cfg.get("bevel_depth", 1.0)),
        micro_grain=float(cfg.get("micro_grain", 1.4)),
    )
    run_full_vbevel_pipeline(out_dir=VBEVEL_OUT_DIR, dpi=dpi, also_3pxmm=True, params=params)
    return vbevel_status()


# Serve built frontend bundle when available (single-port production mode)
FRONTEND_DIST = ROOT_DIR / "frontend" / "dist"
if FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=str(FRONTEND_DIST), html=True), name="frontend")


