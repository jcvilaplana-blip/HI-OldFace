#!/bin/bash
# setup-vps.sh — infraestructura de Comida a domicilio en el VPS (ejecutar como root, idempotente). Como la del taxi:
#   · servicio systemd oldface-delivery (puerto 4200) + reinicio por fichero para el script de despliegue
#   · proxy nginx /delivery/ → 127.0.0.1:4200 (API, Socket.IO, fotos y panel /delivery/admin/)
#   · DELIVERY_INTERNAL_URL, DELIVERY_PORT y STORAGE_DELIVERY_DIR en httpdocs/backend/.env
#   · paso de este servidor en ~/deploy-oldface.sh
# Aparte, a mano: supabase-setup.sql en Supabase y las variables DELIVERY_SUPABASE_* en el .env.
set -euo pipefail

DOMAIN=oldface.app
SUB_USER=oldface.app_k1i7f62xmt8
BASE=/var/www/vhosts/$DOMAIN
ENV_FILE=$BASE/httpdocs/backend/.env
DIR=$BASE/delivery-server
NODE=/opt/plesk/node/24/bin/node
CONF_DIR=/var/www/vhosts/system/$DOMAIN/conf
DEPLOY=$(getent passwd "$SUB_USER" | cut -d: -f6)/deploy-oldface.sh
TS=$(date +%Y%m%d%H%M%S)

echo "== 1. Variables en $ENV_FILE"
cp -a "$ENV_FILE" "$ENV_FILE.bak.$TS"
[ -z "$(tail -c1 "$ENV_FILE")" ] || echo >> "$ENV_FILE"
add_env() { grep -q "^$1=" "$ENV_FILE" || { echo "$1=$2" >> "$ENV_FILE"; echo "  + $1"; }; }
add_env OLDFACE_API_URL "https://$DOMAIN/api"
add_env DELIVERY_PORT 4200
add_env DELIVERY_INTERNAL_URL http://127.0.0.1:4200
add_env STORAGE_DELIVERY_DIR "$DIR/data/uploads"
chown "$SUB_USER":psacln "$ENV_FILE"; chmod 600 "$ENV_FILE"

echo "== 2. Servicio systemd oldface-delivery"
install -d -o "$SUB_USER" -g psacln "$DIR"
# Datos y documentos: solo el usuario del servicio. Las carpetas de archivos se crean ya para que la copia en Storage las encuentre
install -d -m 700 -o "$SUB_USER" -g psacln "$DIR/data" "$DIR/data/uploads" "$DIR/data/uploads/public" "$DIR/data/uploads/private"
cat > /etc/systemd/system/oldface-delivery.service <<EOF
[Unit]
Description=OldFace Comida a domicilio (API + Socket.IO + panel)
After=network-online.target
Wants=network-online.target

[Service]
User=$SUB_USER
Group=psacln
WorkingDirectory=$DIR
Environment=NODE_ENV=production
Environment=ENV_FILE=$ENV_FILE
ExecStart=$NODE $DIR/server.js
Restart=always
RestartSec=2
LimitNOFILE=65536

[Install]
WantedBy=multi-user.target
EOF
# Reinicio sin root: el despliegue hace "touch $DIR/.restart"
cat > /etc/systemd/system/oldface-delivery-restart.path <<EOF
[Unit]
Description=Reinicia oldface-delivery al tocar .restart
[Path]
PathChanged=$DIR/.restart
[Install]
WantedBy=multi-user.target
EOF
cat > /etc/systemd/system/oldface-delivery-restart.service <<EOF
[Unit]
Description=Reinicio de oldface-delivery
[Service]
Type=oneshot
ExecStart=/usr/bin/systemctl restart oldface-delivery.service
EOF
systemctl daemon-reload
systemctl enable oldface-delivery.service oldface-delivery-restart.path >/dev/null 2>&1
systemctl restart oldface-delivery-restart.path

echo "== 3. nginx: /delivery/"
VHOST_NGINX=$CONF_DIR/vhost_nginx.conf
[ -f "$VHOST_NGINX" ] && cp -a "$VHOST_NGINX" "$VHOST_NGINX.bak.$TS"
if ! grep -q "oldface-delivery" "$VHOST_NGINX" 2>/dev/null; then
cat >> "$VHOST_NGINX" <<'EOF'
# oldface-delivery — API, tiempo real (Socket.IO), fotos y panel /delivery/admin/. La API interna no se publica
location ^~ /delivery/api/internal/ { return 404; }
location ^~ /delivery/ {
    proxy_pass http://127.0.0.1:4200;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    client_max_body_size 15m;
}
EOF
fi
/usr/local/psa/admin/sbin/httpdmng --reconfigure-domain "$DOMAIN" >/dev/null
grep -q vhost_nginx.conf "$CONF_DIR/nginx.conf" && echo "  incluido en nginx.conf" || echo "  AVISO: vhost_nginx.conf NO incluido"
nginx -t 2>&1 | tail -1
systemctl reload nginx

echo "== 4. Paso de Comida a domicilio en $DEPLOY"
if ! grep -q "delivery-server" "$DEPLOY"; then
cp -a "$DEPLOY" "$DEPLOY.bak.$TS"
python3 - "$DEPLOY" <<'PY'
import sys
p = sys.argv[1]; s = open(p).read()
block = r'''# Comida a domicilio (servicio systemd oldface-delivery, ver delivery-server/setup-vps.sh)
if [ -d "$REPO/delivery-server" ]; then
  DELIVERY=$BASE/delivery-server
  mkdir -p "$DELIVERY"
  tar -C "$REPO/delivery-server" --exclude=node_modules --exclude=data --exclude=test -cf - . | tar -C "$DELIVERY" -xf -
  (cd "$DELIVERY" && npm ci --omit=dev --no-audit --no-fund)
  touch "$DELIVERY/.restart"
fi
'''
marker = '# Reinicio de la app Node (Phusion Passenger)'
s = s.replace(marker, block + marker, 1) if marker in s else s.replace('echo "Deploy OK', block + 'echo "Deploy OK', 1)
open(p, 'w').write(s)
PY
chown "$SUB_USER":psacln "$DEPLOY"
echo "  + paso añadido"
fi

echo "== OK (el código llega con el siguiente despliegue: python deploy-vps.py)"
