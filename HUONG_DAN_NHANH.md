# DEKA WALL AI STUDIO — HƯỚNG DẪN NHANH

## 1. Cấu Trúc Thư Mục Google Drive (`design project 3d/`)
- `00_DOCS_HUONG_DAN/` — Hướng dẫn nhanh này + quy chuẩn in ấn (`PRINT_SPEC_AND_SEAM_GUIDE.md`).
- `01_CAD_AND_CUT_SCHEDULE/` — Bản vẽ CAD vector (`SVG/PDF`) + bảng chia khổ 4-Bay 300 DPI (`DEKA_UV_VBevel_4Bays_UV_Print_Split_300DPI.csv`).
- `02_PRINT_READY_VBEVEL_150DPI/` — **File xuất xưởng chính thức** (4 tấm `Panel_A..D` 150 DPI + Master `3 px/mm` trực giao 0°, không lỗi trần/sàn, đã kiểm định liền mạch seam).
- `03_PRINT_LEGACY_SIG_V01_3PXMM/` — Bản lưu dự phòng đời `sig_v01`.
- `04_VISUAL_PROOFS/` — Ảnh duyệt mẫu `VBevel_Redesign/` (Before/After, Zoom 1:1 150 DPI) và `Signature_V01/`.
- `05_3D_MODELS_AND_PBR/` — File 3D hợp lệ (`GLB/OBJ/MTL`, đã loại bỏ file `.blend`/`.fbx` lỗi) + 21 bản đồ vật liệu PBR.
- `06_AI_WORKFLOWS_COMFYUI/` — 2 Workflow ComfyUI JSON (`Base 4K ControlNet` & `Tiled Upscale 16K–24K`) + 3 bản đồ Lineart/Depth/Mask.
- `99_ARCHIVE_CONCEPTS/` — Tư liệu concept tham khảo cũ.

## 2. Gửi Xưởng In UV (3 Bước)
1. Gửi toàn bộ thư mục `02_PRINT_READY_VBEVEL_150DPI/` + file `PRINT_SPEC_AND_SEAM_GUIDE.md` cho xưởng in.
2. Yêu cầu chất liệu **Decal UV Velvet Matte** (phản xạ `< 3%`), in tỷ lệ `1:1` theo profile **Coated FOGRA39 / ICC máy in thực tế**.
3. In test 1 dải swatch `300 × 600 mm` qua khe LED `2700K` và nan gỗ `28 mm` trước khi in full 4 Bay (`16 tấm = 16.8 m`).

## 3. Chạy App DEKA Wall AI Studio Trên Cloud (1 Click)
- **GitHub Repo:** https://github.com/kid3z2104-dot/deka-wall-ai-studio
- **Deploy lên Render (Miễn phí):**
  https://render.com/deploy?repo=https://github.com/kid3z2104-dot/deka-wall-ai-studio
- **Deploy lên Google Cloud Run:**
  ```bash
  gcloud run deploy deka-wall-ai-studio --source . --region asia-southeast1 --allow-unauthenticated
  ```
- **Chạy local trên máy trạm GPU NVIDIA:**
  ```bash
  git clone https://github.com/kid3z2104-dot/deka-wall-ai-studio.git
  cd deka-wall-ai-studio && ./start_studio.sh
  ```
