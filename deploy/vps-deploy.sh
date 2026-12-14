#!/usr/bin/env bash
# Production Ubuntu/Debian VPS Deployment Script for CashFlow Guard AI (cashflowguardai.click)
# Usage on VPS (as root or sudo):
#   git clone https://github.com/cuonghk1108/HACKATHON-SUPERVIBECODE.git /opt/cashflow-guard-ai
#   sudo bash /opt/cashflow-guard-ai/deploy/vps-deploy.sh

set -euo pipefail

APP_DIR="${APP_DIR:-/opt/cashflow-guard-ai}"
DOMAIN="${DOMAIN:-cashflowguardai.click}"

echo "=== [1/6] Installing system packages (Python 3, Node.js 22 LTS, Nginx, Certbot) ==="
apt-get update -y
apt-get install -y python3 python3-venv python3-pip nginx certbot python3-certbot-nginx curl openssl

if ! command -v node >/dev/null 2>&1 || [ "$(node -v | sed 's/v//' | cut -d. -f1)" -lt 22 ]; then
  echo "Installing Node.js 22 LTS..."
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  apt-get install -y nodejs
fi

NPM_BIN="$(command -v npm)"

echo "=== [2/6] Preparing .env files & persistent SQLite data directory ==="
mkdir -p "$APP_DIR/backend/data"

if [ ! -f "$APP_DIR/backend/.env" ]; then
  echo "[INFO] backend/.env not found — initializing from .env.example with random secrets..."
  cp "$APP_DIR/backend/.env.example" "$APP_DIR/backend/.env"
  S_SEC="$(openssl rand -hex 32)"
  J_SEC="$(openssl rand -hex 32)"
  V_PWD="$(openssl rand -base64 24 | tr -dc 'A-Za-z0-9' | head -c 24)"
  sed -i "s|^SESSION_SECRET=.*|SESSION_SECRET=${S_SEC}|" "$APP_DIR/backend/.env"
  sed -i "s|^JWT_SECRET=.*|JWT_SECRET=${J_SEC}|" "$APP_DIR/backend/.env"
  sed -i "s|^VIETQR_CALLBACK_USERNAME=.*|VIETQR_CALLBACK_USERNAME=vqr_cb_cashflowguard|" "$APP_DIR/backend/.env"
  sed -i "s|^VIETQR_CALLBACK_PASSWORD=.*|VIETQR_CALLBACK_PASSWORD=${V_PWD}|" "$APP_DIR/backend/.env"
fi
chmod 600 "$APP_DIR/backend/.env"

if [ ! -f "$APP_DIR/frontend/.env.local" ]; then
  cp "$APP_DIR/frontend/.env.example" "$APP_DIR/frontend/.env.local"
fi
chmod 600 "$APP_DIR/frontend/.env.local"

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
"$NPM_BIN" ci --include=dev
"$NPM_BIN" run build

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
Environment=BACKEND_INTERNAL_URL=http://127.0.0.1:8000
ExecStart=$APP_DIR/frontend/node_modules/.bin/next start -H 127.0.0.1 -p 3000
Restart=always
RestartSec=3

[Install]
WantedBy=multi-user.target
EOF

systemctl daemon-reload
systemctl enable --now cashflow-backend cashflow-frontend

echo "=== [6/6] Configuring HTTP Nginx reverse proxy first (safe before Certbot SSL) ==="
cat >"/etc/nginx/sites-available/$DOMAIN" <<EOF
server {
    listen 80;
    listen [::]:80;
    server_name $DOMAIN www.$DOMAIN;

    client_max_body_size 15M;

    location ~ ^/(api|bank/api|vqr/api)/ {
        proxy_pass http://127.0.0.1:8000;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_read_timeout 60s;
    }

    location / {
        proxy_pass http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header Upgrade \$http_upgrade;
        proxy_set_header Connection "upgrade";
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
    }
}
EOF

ln -sf "/etc/nginx/sites-available/$DOMAIN" "/etc/nginx/sites-enabled/$DOMAIN"
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx

echo ""
echo "=================================================================="
echo " Deployment succeeded! Services running on 127.0.0.1:8000 & :3000"
echo " After pointing DNS A records (@ and www) for $DOMAIN to this VPS:"
echo "   sudo certbot --nginx -d $DOMAIN -d www.$DOMAIN --redirect"
echo ""
echo " Bootstrap initial Super Admin account (first deploy):"
echo "   cd $APP_DIR && $APP_DIR/.venv/bin/python backend/scripts/bootstrap_superadmin.py"
echo "=================================================================="
