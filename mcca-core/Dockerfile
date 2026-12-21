# Multi-stage enterprise container for MCCA sandboxed execution
FROM node:22-bullseye-slim

LABEL maintainer="MCCA Team"
LABEL description="Sandboxed headless container environment for Mercury Computer Control Agent"

# Install X11, virtual framebuffer, VNC, noVNC, and desktop automation tools
RUN apt-get update && apt-get install -y --no-install-recommends \
    xvfb \
    fluxbox \
    x11vnc \
    novnc \
    websockify \
    xdotool \
    scrot \
    libnss3 \
    libatk1.0-0 \
    libatk-bridge2.0-0 \
    libcups2 \
    libdrm2 \
    libxkbcommon0 \
    libxcomposite1 \
    libxdamage1 \
    libxfixes3 \
    libxrandr2 \
    libgbm1 \
    libasound2 \
    curl \
    ca-certificates \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Copy project manifest and install dependencies
COPY package*.json tsconfig.json ./
RUN npm install --ignore-scripts || true

# Copy MCCA source and test files
COPY . .

# Set permissions for entrypoint script
RUN chmod +x entrypoint.sh

# Environment settings
ENV DISPLAY=:99
ENV NODE_ENV=production
ENV SCREEN_RESOLUTION=1920x1080x24

# Ports:
# 6080: noVNC web viewer
# 5900: Raw VNC server
# 3000: MCCA Web HUD / Prometheus metrics
EXPOSE 6080 5900 3000

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["node", "--experimental-strip-types", "bin/mcca.ts", "web", "--port", "3000"]
