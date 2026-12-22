FROM python:3.12-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

# Headless Blender runtime libraries.
RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl xz-utils \
    libxi6 libxrender1 libxxf86vm1 libxfixes3 libxkbcommon0 libsm6 libice6 \
    libgl1 libegl1 libglx0 libopengl0 libglvnd0 libgomp1 \
    libx11-6 libxext6 libxrandr2 libxcursor1 libxinerama1 libfontconfig1 libfreetype6 \
    && rm -rf /var/lib/apt/lists/*

# Blender 4.5 LTS for headless template artwork and GLB export.
RUN curl -fsSL https://download.blender.org/release/Blender4.5/blender-4.5.9-linux-x64.tar.xz -o /tmp/blender.tar.xz \
    && mkdir -p /opt/blender \
    && tar -xJf /tmp/blender.tar.xz -C /opt/blender --strip-components=1 \
    && rm /tmp/blender.tar.xz \
    && /opt/blender/blender --version

WORKDIR /app/backend
COPY requirements.txt ./
RUN pip install -r requirements.txt
COPY . .
RUN mkdir -p /data
VOLUME ["/data"]

ENV HOME=/data \
    LOCAL_DATA_DIR=/data \
    BLENDER_BIN=/opt/blender/blender \
    PORT=8080

EXPOSE 8080
CMD ["sh", "-c", "uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8080} --workers 1 --proxy-headers --forwarded-allow-ips='*'"]
