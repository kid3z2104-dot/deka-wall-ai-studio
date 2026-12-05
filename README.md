# DEKA Wall AI Studio

Ứng dụng **Cloud + Local-First** thiết kế, kiểm tra góc nhìn 3D studio (`35/50/85mm`, Velvet Matte `<3%`, `2700K`), sinh workflow AI ComfyUI (ControlNet + Tiled Upscale 16K–24K), render trực giao PBR **DEKA UV V-Bevel 4-Bay** và tự động chia khổ xuất file RIP (`BigTIFF LZW CMYK + Spec PDF`).

[![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/kid3z2104-dot/deka-wall-ai-studio)

## Chạy nhanh trên Cloud
- **Render.com (1-Click):** Bấm nút **Deploy to Render** phía trên (tự đọc [`render.yaml`](./render.yaml) và [`Dockerfile`](./Dockerfile)).
- **Railway:** Kết nối repo GitHub `kid3z2104-dot/deka-wall-ai-studio` (tự nhận [`railway.json`](./railway.json)).
- **Google Cloud Run:**
  ```bash
  gcloud run deploy deka-wall-ai-studio \
    --source . \
    --region asia-southeast1 \
    --memory 4Gi \
    --allow-unauthenticated
  ```

## Chạy local trên máy trạm GPU NVIDIA
```bash
sudo apt-get install -y libvips-dev liblcms2-dev icc-profiles-free
pip install -r backend/requirements.txt
cd frontend && npm install && npm run build && cd ..
uvicorn backend.main:app --host 0.0.0.0 --port 8000
```

Xem hướng dẫn rút gọn in ấn & cấu trúc thư mục tại [`HUONG_DAN_NHANH.md`](./HUONG_DAN_NHANH.md).
