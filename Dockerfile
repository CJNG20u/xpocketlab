# syntax=docker/dockerfile:1
ARG NODE_VERSION=20

# ---- build the PWA -------------------------------------------------------
FROM node:${NODE_VERSION}-alpine AS builder
WORKDIR /app
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --no-audit --no-fund; else npm install --no-audit --no-fund; fi
COPY . .
RUN npm run build

# ---- production dependencies only (express) ------------------------------
FROM node:${NODE_VERSION}-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then npm ci --omit=dev --no-audit --no-fund; else npm install --omit=dev --no-audit --no-fund; fi \
 && npm cache clean --force

# ---- runtime -------------------------------------------------------------
FROM node:${NODE_VERSION}-alpine
RUN apk add --no-cache ffmpeg tini su-exec
ENV NODE_ENV=production \
    PORT=3000 \
    HOST=0.0.0.0 \
    DATA_DIR=/data
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
COPY --from=builder /app/dist ./dist
COPY docker/entrypoint.sh /usr/local/bin/xpocketlab-entrypoint
RUN chmod +x /usr/local/bin/xpocketlab-entrypoint && mkdir -p /data && chown node:node /data
EXPOSE 3000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD wget -qO- "http://127.0.0.1:${PORT}/api/health" >/dev/null || exit 1
ENTRYPOINT ["/sbin/tini", "--", "xpocketlab-entrypoint"]
CMD ["node", "server/index.js"]
