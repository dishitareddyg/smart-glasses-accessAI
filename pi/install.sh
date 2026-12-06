#!/usr/bin/env bash
# AccessAI Pi installer for Raspberry Pi OS Lite 64-bit.
# Run from this pi/ directory:  sudo bash install.sh
set -euo pipefail

APP_DIR="/opt/accessai"
APP_USER="accessai"
APP_GROUP="accessai"
DATA_DIR="/var/lib/accessai"
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

if [ "$(id -u)" -ne 0 ]; then
    echo "Run this installer as root: sudo bash install.sh" >&2
    exit 1
fi

echo "==> Installing packages"
export DEBIAN_FRONTEND=noninteractive
apt-get update
apt-get install -y python3-venv python3-picamera2 python3-gpiozero python3-lgpio i2c-tools

echo "==> Enabling I2C bus 1"
if command -v raspi-config >/dev/null 2>&1; then
    raspi-config nonint do_i2c 0 || true
fi

CONFIG_TXT="/boot/firmware/config.txt"
if [ ! -f "$CONFIG_TXT" ]; then
    CONFIG_TXT="/boot/config.txt"
fi

OVERLAY="dtoverlay=i2c-gpio,bus=3,i2c_gpio_sda=17,i2c_gpio_scl=27"
NEED_REBOOT=0
if ! grep -qF "$OVERLAY" "$CONFIG_TXT"; then
    echo "==> Adding software I2C bus 3 to $CONFIG_TXT"
    printf '\n# AccessAI MPU6500 software I2C\n%s\n' "$OVERLAY" >> "$CONFIG_TXT"
    NEED_REBOOT=1
fi
if ! grep -qE '^dtparam=i2c_arm=on' "$CONFIG_TXT"; then
    echo "dtparam=i2c_arm=on" >> "$CONFIG_TXT"
    NEED_REBOOT=1
fi

echo "==> Creating service user"
if ! getent group "$APP_GROUP" >/dev/null 2>&1; then
    groupadd --system "$APP_GROUP"
fi
if ! id -u "$APP_USER" >/dev/null 2>&1; then
    useradd --system --gid "$APP_GROUP" --create-home --home-dir "$DATA_DIR" \
        --shell /usr/sbin/nologin "$APP_USER"
fi
for group in i2c gpio video; do
    if getent group "$group" >/dev/null 2>&1; then
        usermod -aG "$group" "$APP_USER"
    fi
done

echo "==> Installing application to $APP_DIR"
install -d -m 755 "$APP_DIR"
install -d -o "$APP_USER" -g "$APP_GROUP" -m 755 "$DATA_DIR"
install -m 644 "$SCRIPT_DIR"/*.py "$APP_DIR"/
install -m 644 "$SCRIPT_DIR/requirements.txt" "$APP_DIR"/
install -m 644 "$SCRIPT_DIR/README.md" "$APP_DIR"/
install -m 644 "$SCRIPT_DIR/.env.example" "$APP_DIR"/.env.example

if [ ! -f "$APP_DIR/.env" ]; then
    install -m 600 -o "$APP_USER" -g "$APP_GROUP" \
        "$SCRIPT_DIR/.env.example" "$APP_DIR"/.env
fi
chown root:root "$APP_DIR"/*.py "$APP_DIR"/requirements.txt "$APP_DIR"/README.md \
    "$APP_DIR"/.env.example
chown "$APP_USER:$APP_GROUP" "$APP_DIR/.env"
chmod 600 "$APP_DIR/.env"

echo "==> Creating Python environment"
if [ ! -x "$APP_DIR/.venv/bin/python" ]; then
    python3 -m venv --system-site-packages "$APP_DIR/.venv"
fi
"$APP_DIR/.venv/bin/pip" install -r "$APP_DIR/requirements.txt"

echo "==> Installing systemd service"
sed \
    -e "s|__PI_DIR__|$APP_DIR|g" \
    -e "s|__PI_USER__|$APP_USER|g" \
    -e "s|__PI_GROUP__|$APP_GROUP|g" \
    "$SCRIPT_DIR/accessai-pi.service" > /etc/systemd/system/accessai-pi.service
chmod 644 /etc/systemd/system/accessai-pi.service

echo "i2c-dev" > /etc/modules-load.d/accessai.conf
modprobe i2c-dev 2>/dev/null || true

systemctl daemon-reload
systemctl enable accessai-pi.service

if grep -qE '^(PUBLIC_URL=https://your-machine|DEVICE_TOKEN=replace-with)' "$APP_DIR/.env"; then
    echo
    echo "==> Edit $APP_DIR/.env with PUBLIC_URL, DEVICE_TOKEN and DEVICE_ID,"
    echo "    then start the service: sudo systemctl start accessai-pi"
else
    systemctl restart accessai-pi.service
fi

echo
echo "Done. Installation directory: $APP_DIR"
echo "Follow logs with: journalctl -u accessai-pi -f"
if [ "$NEED_REBOOT" -eq 1 ]; then
    echo "A reboot is required for the I2C bus 3 overlay: sudo reboot"
fi
