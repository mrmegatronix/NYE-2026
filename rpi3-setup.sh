#!/usr/bin/env bash
set -euo pipefail

# NYE-2026 Raspberry Pi 3 Bulletproof Kiosk Auto-Boot Setup (TV 2 — Feed 2)
# Fullscreen | No Toolbars | No Screensaver/DPMS/Sleep | No KB/Mouse Needed | Auto-Restart on Crash
TARGET_URL="${1:-http://192.168.1.221:8096/window.html?feed=2}"
PI_USER="${SUDO_USER:-$USER}"
PI_HOME="$(eval echo "~$PI_USER")"

echo "=== [1/6] Configuring NYE-2026 TV 2 Kiosk for user: $PI_USER ==="
echo "=== Target URL: $TARGET_URL ==="

sudo apt-get update -y
sudo apt-get install -y unclutter xdotool curl || true

# Detect or install Chromium
CHROMIUM_BIN="$(command -v chromium-browser || command -v chromium || true)"
if [ -z "$CHROMIUM_BIN" ]; then
  sudo apt-get install -y chromium-browser || sudo apt-get install -y chromium
  CHROMIUM_BIN="$(command -v chromium-browser || command -v chromium)"
fi

echo "=== [2/6] Enabling Desktop Auto-Login (No Keyboard/Mouse Required) ==="
if command -v raspi-config >/dev/null 2>&1; then
  sudo raspi-config nonint do_boot_behaviour B4 || true
  sudo raspi-config nonint do_blanking 1 || true
fi

echo "=== [3/6] Disabling Monitor Power-Save, Blanking & Forcing 1080p HDMI ==="
BOOT_CFG="/boot/firmware/config.txt"
[ -f "$BOOT_CFG" ] || BOOT_CFG="/boot/config.txt"
if [ -f "$BOOT_CFG" ]; then
  grep -q '^hdmi_force_hotplug=1' "$BOOT_CFG" || echo 'hdmi_force_hotplug=1' | sudo tee -a "$BOOT_CFG" >/dev/null
  grep -q '^hdmi_blanking=0' "$BOOT_CFG" || echo 'hdmi_blanking=0' | sudo tee -a "$BOOT_CFG" >/dev/null
fi

CMDLINE="/boot/firmware/cmdline.txt"
[ -f "$CMDLINE" ] || CMDLINE="/boot/cmdline.txt"
if [ -f "$CMDLINE" ] && ! grep -q 'consoleblank=0' "$CMDLINE"; then
  sudo sed -i 's/$/ consoleblank=0/' "$CMDLINE"
fi

# Disable LightDM X11 screensaver / DPMS at X server level
if [ -f /etc/lightdm/lightdm.conf ]; then
  if grep -q '^#xserver-command=X' /etc/lightdm/lightdm.conf; then
    sudo sed -i 's/^#xserver-command=X.*/xserver-command=X -s 0 -dpms/' /etc/lightdm/lightdm.conf
  elif ! grep -q '^xserver-command=X -s 0 -dpms' /etc/lightdm/lightdm.conf; then
    sudo sed -i '/^\[Seat:\*\]/a xserver-command=X -s 0 -dpms' /etc/lightdm/lightdm.conf
  fi
fi

# Disable any xscreensaver / swayidle / power manager
sudo pkill -f xscreensaver 2>/dev/null || true
sudo pkill -f swayidle 2>/dev/null || true

echo "=== [4/6] Creating Resilient Auto-Restart Kiosk Launcher ==="
LAUNCH_SCRIPT="$PI_HOME/nye2026-kiosk.sh"
cat > "$LAUNCH_SCRIPT" <<EOF
#!/usr/bin/env bash
export DISPLAY="\${DISPLAY:-:0}"

# Disable screensaver, DPMS, monitor sleep & hide cursor
xset s off 2>/dev/null || true
xset s noblank 2>/dev/null || true
xset -dpms 2>/dev/null || true
unclutter -idle 0 -root >/dev/null 2>&1 &

# Wait for network & NYE-2026 server to come online after boot
for i in \$(seq 1 45); do
  if curl -fsS --max-time 2 "$TARGET_URL" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

# Infinite crash-recovery loop: if Chromium crashes or exits, wipe crash flags & relaunch immediately
while true; do
  # Clear Chromium "didn't shut down correctly" flags
  PREFS="$PI_HOME/.config/chromium/Default/Preferences"
  if [ -f "\$PREFS" ]; then
    sed -i 's/"exited_cleanly":false/"exited_cleanly":true/' "\$PREFS" 2>/dev/null || true
    sed -i 's/"exit_type":"Crashed"/"exit_type":"Normal"/' "\$PREFS" 2>/dev/null || true
  fi

  # Re-enforce no blanking on every cycle
  xset s off 2>/dev/null || true
  xset s noblank 2>/dev/null || true
  xset -dpms 2>/dev/null || true

  "$CHROMIUM_BIN" \\
    --kiosk \\
    --start-fullscreen \\
    --noerrdialogs \\
    --disable-infobars \\
    --disable-session-crashed-bubble \\
    --disable-restore-session-state \\
    --disable-features=TranslateUI \\
    --no-first-run \\
    --fast \\
    --fast-start \\
    --check-for-update-interval=31536000 \\
    --autoplay-policy=no-user-gesture-required \\
    --overscroll-history-navigation=0 \\
    --incognito \\
    "$TARGET_URL"

  sleep 2
done
EOF
chmod +x "$LAUNCH_SCRIPT"
chown "$PI_USER:$PI_USER" "$LAUNCH_SCRIPT"

echo "=== [5/6] Wiring Autostart (XDG + LXDE-pi + Labwc + Wayfire) ==="
# 1. XDG Autostart (.desktop)
mkdir -p "$PI_HOME/.config/autostart"
cat > "$PI_HOME/.config/autostart/nye2026-kiosk.desktop" <<EOF
[Desktop Entry]
Type=Application
Name=NYE-2026 TV2 Kiosk
Exec=$LAUNCH_SCRIPT
X-GNOME-Autostart-enabled=true
EOF
chown -R "$PI_USER:$PI_USER" "$PI_HOME/.config/autostart"

# 2. LXDE-pi autostart (X11)
mkdir -p "$PI_HOME/.config/lxsession/LXDE-pi"
LXDE_AUTO="$PI_HOME/.config/lxsession/LXDE-pi/autostart"
cat > "$LXDE_AUTO" <<EOF
@xset s off
@xset -dpms
@xset s noblank
@unclutter -idle 0 -root
@$LAUNCH_SCRIPT
EOF
chown -R "$PI_USER:$PI_USER" "$PI_HOME/.config/lxsession"

# 3. Labwc autostart (Bookworm Wayland)
if [ -d "$PI_HOME/.config/labwc" ] || command -v labwc >/dev/null 2>&1; then
  mkdir -p "$PI_HOME/.config/labwc"
  LABWC_AUTO="$PI_HOME/.config/labwc/autostart"
  touch "$LABWC_AUTO"
  grep -qxF "$LAUNCH_SCRIPT &" "$LABWC_AUTO" || echo "$LAUNCH_SCRIPT &" >> "$LABWC_AUTO"
  chown -R "$PI_USER:$PI_USER" "$PI_HOME/.config/labwc"
fi

# 4. Wayfire autostart (Bookworm Wayfire)
if [ -f "$PI_HOME/.config/wayfire.ini" ]; then
  if ! grep -q "nye2026_kiosk" "$PI_HOME/.config/wayfire.ini"; then
    cat >> "$PI_HOME/.config/wayfire.ini" <<EOF

[autostart]
nye2026_kiosk = $LAUNCH_SCRIPT
EOF
  fi
fi

echo "=== [6/6] Setup Complete! Reboot now to auto-boot directly into TV 2 fullscreen kiosk ==="
