#!/usr/bin/env bash
set -e

export DISPLAY=:99
export RESOLUTION="${SCREEN_RESOLUTION:-1920x1080x24}"

echo ">>> [MCCA Sandbox] Starting virtual X11 display (Xvfb) on $DISPLAY ($RESOLUTION)..."
Xvfb :99 -screen 0 "$RESOLUTION" -ac +extension GLX +render -noreset &
for _ in $(seq 1 50); do [ -e /tmp/.X11-unix/X99 ] && break; sleep 0.1; done

echo ">>> [MCCA Sandbox] Starting lightweight window manager (Fluxbox)..."
fluxbox &
sleep 1

echo ">>> [MCCA Sandbox] Starting VNC server on port 5900..."
# No password: publish 5900/6080 on the host loopback only (see docker-compose.yml).
x11vnc -display :99 -forever -nopw -shared -rfbport 5900 &
sleep 1

echo ">>> [MCCA Sandbox] Starting noVNC HTML5 bridge on port 6080..."
websockify --web /usr/share/novnc 6080 localhost:5900 &
sleep 1

echo ">>> [MCCA Sandbox] Desktop environment live at http://localhost:6080/vnc.html"
mkdir -p "${MCCA_HOME:-/data/mcca}"
echo ">>> [MCCA Sandbox] Running: $*"

exec "$@"
