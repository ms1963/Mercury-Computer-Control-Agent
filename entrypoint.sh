#!/usr/bin/env bash
set -e

export DISPLAY=:99
export RESOLUTION="${SCREEN_RESOLUTION:-1920x1080x24}"

echo ">>> [MCCA Sandbox] Starting virtual X11 display (Xvfb) on $DISPLAY ($RESOLUTION)..."
Xvfb :99 -screen 0 "$RESOLUTION" -ac +extension GLX +render -noreset &
XVFB_PID=$!
sleep 1

echo ">>> [MCCA Sandbox] Starting lightweight window manager (Fluxbox)..."
fluxbox &
sleep 1

echo ">>> [MCCA Sandbox] Starting VNC server on port 5900..."
x11vnc -display :99 -forever -nopw -shared -rfbport 5900 &
sleep 1

echo ">>> [MCCA Sandbox] Starting noVNC HTML5 bridge on port 6080..."
websockify --web /usr/share/novnc 6080 localhost:5900 &
sleep 1

echo ">>> [MCCA Sandbox] Desktop environment live at http://localhost:6080/vnc.html"
echo ">>> [MCCA Sandbox] Executing MCCA entrypoint..."

exec "$@"
