#!/usr/bin/env bash
# Production Ubuntu/Debian VPS Deployment Script for CashFlow Guard AI (cashflowguardai.click)
# Usage on VPS (as root or sudo):
#   git clone -b enterprise/cashflow-guard-v2 https://github.com/cuonghk1108/HACKATHON-SUPERVIBECODE.git /opt/cashflow-guard-ai
#   # Then copy backend/.env and frontend/.env.local via SSH/SCP from your local machine
#   sudo bash /opt/cashflow-guard-ai/deploy/vps-deploy.sh

set -euo pipefail

APP_DIR="${APP_DIR:-/opt/cashflow-guard-ai}"
DOMAIN="${DOMAIN:-cashflowguardai.click}"

echo "=== [1/6] Checking prerequisites & installing system packages ==="
apt-get update -y
apt-get install -y python3 python3-venv python3-pip nginx certbot python3-certbot-nginx curl

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 20 ]; then
  echo "Installing Node.js 20 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_20.x | bash -
  apt-get install -y nodejs
fi

echo "=== [2/6] Verifying .env files (kept outside Git for security) ==="
if [ ! -f "$APP_DIR/backend/.env" ]; then
  echo "[ERROR] Missing $APP_DIR/backend/.env!"
  echo "Copy it securely from your local machine first using:"
  echo "  powershell -File CashFlowSync/deploy/upload-env-to-vps.ps1 -VpsHost root@<YOUR_VPS_IP>"
  exit 1
fi
chmod 600 "$APP_DIR/backend/.env"

if [ ! -f "$APP_DIR/frontend/.env.local" ]; then
  cp "$APP_DIR/frontend/.env.example" "$APP_DIR/frontend/.env.local"
fi
chmod 600 "$APP_DIR/frontend/.env.local"

# Ensure production HTTPS cookie flag is enabled on VPS
if grep -q '^COOKIE_SECURE=' "$APP_DIR/backend/.env"; then
  sed -i 's/^COOKIE_SECURE=.*/COOKIE_SECURE=true/' "$APP_DIR/backend/.env"
else
  echo "COOKIE_SECURE=true" >> "$APP_DIR/backend/.env"
fi

echo "=== [3/6] Setting up Python virtualenv & Backend dependencies ==="
cd "$APP_DIR"
python3 -m venv "$APP_DIR/.venv"
"$APP_DIR/.venv/bin/pip" install --upgrade pip
"$APP_DIR/.venv/bin/pip" install -r "$APP_DIR/backend/requirements.txt"

echo "=== [4/6] Building Next.js Frontend production bundle ==="
cd "$APP_DIR/frontend"
npm ci
npm run build

echo "=== [5/6] Installing systemd services (cashflow-backend & cashflow-frontend) ==="
cat >/etc/systemd/system/cashflow-backend.service <<EOF
[Unit]
Description=CashFlow Guard AI - FastAPI Backend
After=network.target

[Service]
Type=simple
WorkingDirectory=$APP_DIR
Environment=CASHFLOW_DB_PATH=backend/data/cashflow-prod.sqlite3
Environment=CASHFLOW_INIT=demo
Environment=APP_ENV=production
ExecStart=$APP_DIR/.venv/bin/uvicorn backend.app.main:app --host 127.0.0.1 --port 8000 --workers 1
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

cat >/etc/systemd/system/cashflow-frontend.service <<EOF
[Unit]
Description=CashFlow Guard AI - Next.js Frontend
After=network.target cashflow-backend.service

[Service]
Type=simple
WorkingDirectory=$APP_DIR/frontend
Environment=NODE_ENV=production
Environment=PORT=3000
ExecStart=/usr/bin/npm run start
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now cashflow-backend cashflow-frontend

echo "=== [6/6] Configuring Nginx reverse proxy for $DOMAIN ==="
cp "$APP_DIR/deploy/nginx-cashflowguardai.click.conf" "/etc/nginx/sites-available/$DOMAIN"
ln -sf "/etc/nginx/sites-available/$DOMAIN" "/etc/nginx/sites-enabled/$DOMAIN"
rm -f /etc/nginx/sites-enabled/default

echo ""
echo "=================================================================="
echo " Backend & Frontend are running on 127.0.0.1:8000 and 127.0.0.1:3000"
echo " Next: point DNS A records (@ and www) for $DOMAIN to this VPS IP,"
echo " then issue free SSL certificate:"
echo "   sudo certbot --nginx -d $DOMAIN -d www.$DOMAIN"
echo "   sudo systemctl reload nginx"
echo ""
echo " Bootstrap initial Super Admin account (if first deploy):"
echo "   cd $APP_DIR && $APP_DIR/.venv/bin/python backend/scripts/bootstrap_superadmin.py"
echo "=================================================================="
