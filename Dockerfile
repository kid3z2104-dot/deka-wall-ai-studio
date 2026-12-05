# Stage 1: Build React + TypeScript + Three.js Frontend
FROM node:22-slim AS frontend-builder
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend/ ./
RUN npm run build

# Stage 2: Production Python FastAPI + pyvips + LittleCMS2 + ReportLab Server
FROM python:3.12-slim
ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PORT=8000

RUN apt-get update -qq && apt-get install -y --no-install-recommends \
    libvips-dev \
    liblcms2-dev \
    icc-profiles-free \
    ghostscript \
    fonts-dejavu-core \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY backend/requirements.txt ./backend/requirements.txt
RUN pip install --no-cache-dir -r backend/requirements.txt

COPY backend/ ./backend/
COPY workflows/ ./workflows/
COPY assets/ ./assets/
COPY --from=frontend-builder /app/frontend/dist ./frontend/dist

RUN mkdir -p /app/exports /app/assets/deka_sig_v01/uploads

EXPOSE 8000
CMD ["sh", "-c", "uvicorn backend.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
