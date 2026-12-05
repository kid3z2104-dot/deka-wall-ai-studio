"""Automated verification suite for DEKA Wall AI Studio backend, Print-Prep, AI Workflows, and V-Bevel APIs."""
from __future__ import annotations

from fastapi.testclient import TestClient

from backend.main import app
from backend.print_prep import evaluate_seam_safety

client = TestClient(app)


def test_health_and_assets() -> None:
    r = client.get("/api/health")
    assert r.status_code == 200
    body = r.json()
    assert body["status"] == "ok"
    assert body["assets_loaded"] is True

    r2 = client.get("/api/project-assets")
    assert r2.status_code == 200
    proj = r2.json()
    assert proj["default_wall"]["total_width_mm"] == 16800
    assert len(proj["proofs"]) >= 1
    assert len(proj["models_3d"]) >= 1


def test_csv_300dpi_schedule() -> None:
    r = client.get("/api/print-prep/csv-schedule")
    assert r.status_code == 200
    data = r.json()
    assert data["loaded"] is True
    assert data["total_bays"] == 4
    assert data["total_panels"] == 16
    assert data["total_width_mm"] == 16802.0


def test_seam_safety_pass_and_collision() -> None:
    safe_res = evaluate_seam_safety([900, 1200, 1200, 900], module_width_mm=4200.0)
    assert all(s.status == "safe" for s in safe_res)

    bad_res = evaluate_seam_safety([1050, 1050, 1050, 1050], module_width_mm=4200.0)
    assert any(s.status == "collision" for s in bad_res)


def test_comfy_workflow_and_hardware_estimator() -> None:
    r = client.post(
        "/api/ai/build-workflow",
        json={
            "workflow_type": "tiled_upscale_16k_24k",
            "upscale_factor": 4.0,
            "tile_size_px": 1024,
            "tile_overlap_px": 128,
            "gpu_profile": "rtx_4090_24gb",
        },
    )
    assert r.status_code == 200
    body = r.json()
    est = body["hardware_estimate"]
    assert est["target_pixels"] == [16384, 9728]
    assert est["fits_gpu_vram"] is True
    assert "8" in body["workflow_json"]


def test_vbevel_status_endpoint() -> None:
    r = client.get("/api/vbevel/status")
    assert r.status_code == 200
    assert "ready" in r.json()


if __name__ == "__main__":
    test_health_and_assets()
    test_csv_300dpi_schedule()
    test_seam_safety_pass_and_collision()
    test_comfy_workflow_and_hardware_estimator()
    test_vbevel_status_endpoint()
    print("ALL_STUDIO_API_TESTS_PASSED")
