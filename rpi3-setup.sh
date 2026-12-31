#!/usr/bin/env bash
set -euo pipefail

# NYE-2026 Raspberry Pi 3 Auto-Boot Kiosk Setup (Feed 2 — Saloon Window Visuals)
TARGET_URL="${1:-http://192.168.1.221:8096/window.html?feed=2}"
PI_USER="${SUDO_USER:-$USER}"
PI_HOME="$(eval echo "~$PI_USER")"

echo "=== Configuring NYE-2026 Kiosk for user: $PI_USER ==="
echo "=== Target URL: $TARGET_URL ==="

sudo apt-get update -y
sudo apt-get install -y unclutter xdotool || true

# Detect Chromium binary
CHROMIUM_BIN="$(command -v chromium-browser || command -v chromium || true)"
if [ -z "$CHROMIUM_BIN" ]; then
  sudo apt-get install -y chromium-browser || sudo apt-get install -y chromium
  CHROMIUM_BIN="$(command -v chromium-browser || command -v chromium)"
fi

# Create resilient kiosk launcher script
LAUNCH_SCRIPT="$PI_HOME/nye2026-kiosk.sh"
cat > "$LAUNCH_SCRIPT" <<EOF
#!/usr/bin/env bash
export DISPLAY=:0
xset s off 2>/dev/null || true
xset -dpms 2>/dev/null || true
xset s noblank 2>/dev/null || true
unclutter -idle 0.5 -root >/dev/null 2>&1 &

# Wait for network/server before launching
for i in \$(seq 1 30); do
  if curl -s --max-time 2 "$TARGET_URL" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

while true; do
  "$CHROMIUM_BIN" \\
    --kiosk \\
    --noerrdialogs \\
    --disable-infobars \\
    --disable-session-crashed-bubble \\
    --disable-restore-session-state \\
    --check-for-update-interval=31536000 \\
    --autoplay-policy=no-user-gesture-required \\
    --incognito \\
    "$TARGET_URL"
  sleep 2
done
EOF
chmod +x "$LAUNCH_SCRIPT"
chown "$PI_USER:$PI_USER" "$LAUNCH_SCRIPT"

# 1. XDG Autostart (.desktop) — works on LXDE, Pixel, Wayfire, Labwc
mkdir -p "$PI_HOME/.config/autostart"
cat > "$PI_HOME/.config/autostart/nye2026-kiosk.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=NYE-2026 Window Feed 2 Kiosk
Exec=$LAUNCH_SCRIPT
X-GNOME-Autostart-enabled=true
EOF
chown -R "$PI_USER:$PI_USER" "$PI_HOME/.config/autostart"

# 2. LXDE-pi autostart fallback (Bullseye / X11)
if [ -d "$PI_HOME/.config/lxsession/LXDE-pi" ] || [ -d "/etc/xdg/lxsession/LXDE-pi" ]; then
  mkdir -p "$PI_HOME/.config/lxsession/LXDE-pi"
  AUTOSTART_FILE="$PI_HOME/.config/lxsession/LXDE-pi/autostart"
  touch "$AUTOSTART_FILE"
  grep -qxF "@$LAUNCH_SCRIPT" "$AUTOSTART_FILE" || echo "@$LAUNCH_SCRIPT" >> "$AUTOSTART_FILE"
  chown -R "$PI_USER:$PI_USER" "$PI_HOME/.config/lxsession"
fi

# 3. Labwc autostart fallback (Bookworm Wayland)
if [ -d "$PI_HOME/.config/labwc" ]; then
  LABWC_AUTO="$PI_HOME/.config/labwc/autostart"
  touch "$LABWC_AUTO"
  grep -qxF "$LAUNCH_SCRIPT &" "$LABWC_AUTO" || echo "$LAUNCH_SCRIPT &" >> "$LABWC_AUTO"
  chown -R "$PI_USER:$PI_USER" "$PI_HOME/.config/labwc"
fi

echo "=== Done! Rebooting or running $LAUNCH_SCRIPT will auto-load Feed 2 fullscreen ==="
