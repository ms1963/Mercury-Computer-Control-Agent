# Sandboxed Linux desktop (Xvfb + Fluxbox + VNC) in which MCCA operates.
# Not verified live by the maintainers yet: build and test it before relying on it.
FROM node:22-bookworm-slim

LABEL maintainer="Michael Stal <michael.stal@gmail.com>"
LABEL org.opencontainers.image.source="https://github.com/ms1963/Mercury-Computer-Control-Agent"
LABEL org.opencontainers.image.licenses="MIT"
LABEL description="Sandboxed X11 desktop for the Mercury Computer Control Agent"

# Install X11, virtual framebuffer, VNC, noVNC, and desktop automation tools
RUN apt-get update && apt-get install -y --no-install-recommends \
    xvfb \
    fluxbox \
    x11vnc \
    novnc \
    websockify \
    xdotool \
    scrot \
    imagemagick \
    tesseract-ocr \
    xclip \
    xinput \
    x11-xserver-utils \
    x11-utils \
    x11-apps \
    xterm \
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
# No runtime dependencies; dev tools are not needed in the image.
RUN npm install --omit=dev --ignore-scripts --no-audit

# Copy MCCA source and test files
COPY . .

# Set permissions for entrypoint script
RUN chmod +x entrypoint.sh

# Environment settings
ENV DISPLAY=:99
ENV NODE_ENV=production
ENV MCCA_HOME=/data/mcca
ENV SCREEN_RESOLUTION=1920x1080x24

# Ports:
# 6080: noVNC web viewer
# 5900: Raw VNC server
# The MCCA web console listens on 127.0.0.1 inside the container only (by design);
# use "docker exec" to run goals and watch them through noVNC.
EXPOSE 6080 5900

ENTRYPOINT ["/app/entrypoint.sh"]
CMD ["node", "--experimental-strip-types", "--disable-warning=ExperimentalWarning", "bin/mcca.ts", "doctor"]
