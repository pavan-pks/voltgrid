# VoltGrid — single-container deploy (frontend build + FastAPI demo server).
# Serves the React console, REST API, WebSocket fleet stream and the
# telemetry simulator from one process on $PORT (default 8000).

# --- Stage 1: build the React console -------------------------------------
FROM node:20-slim AS frontend
WORKDIR /build
COPY frontend/package.json frontend/package-lock.json ./frontend/
RUN cd frontend && npm ci
COPY frontend/ ./frontend/
RUN cd frontend && npm run build

# --- Stage 2: Python runtime ---------------------------------------------
FROM python:3.11-slim
WORKDIR /app

# System libs for confluent-kafka wheels are bundled; keep the image lean.
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/ ./backend/
COPY simulator/ ./simulator/
COPY condense_pipeline/ ./condense_pipeline/
COPY scripts/ ./scripts/
COPY voltgrid_common.py pytest.ini ./
COPY --from=frontend /build/frontend/dist ./frontend/dist

ENV PYTHONUNBUFFERED=1
EXPOSE 8000

# Health check matches Render's healthCheckPath (/health).
CMD ["python", "scripts/demo_server.py"]
