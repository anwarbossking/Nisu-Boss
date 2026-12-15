#!/data/data/com.termux/files/usr/bin/bash
# Starts the NISU AI license server + admin panel inside Termux.
# First time:  bash start-termux.sh      (it asks for the admin password)
cd "$(dirname "$0")"
command -v node >/dev/null 2>&1 || { echo "Installing Node.js..."; pkg install -y nodejs; }
if [ ! -f data/licenses.json ] && [ -z "$ADMIN_PASSWORD" ]; then
  read -r -s -p "Choose an admin password (8+ characters): " ADMIN_PASSWORD; echo
  export ADMIN_PASSWORD
fi
command -v termux-wake-lock >/dev/null 2>&1 && termux-wake-lock
echo "Admin panel: http://127.0.0.1:3000/   (open it in the phone's browser)"
exec node server.js
