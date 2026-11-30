#!/bin/sh
# Make sure the mounted data folder is writable, then drop root privileges.
set -e
DATA_DIR="${DATA_DIR:-/data}"
if [ "$(id -u)" = "0" ]; then
  mkdir -p "$DATA_DIR"
  chown -R node:node "$DATA_DIR" 2>/dev/null || echo "[xpocketlab] warning: could not chown $DATA_DIR"
  exec su-exec node "$@"
fi
exec "$@"
