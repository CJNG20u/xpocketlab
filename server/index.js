// xpocketlab production server: serves the PWA, proxies Stremio add-ons, fixes
// incompatible audio with FFmpeg, converts subtitles and syncs app state.
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {Readable} from 'node:stream';
import {fileURLToPath} from 'node:url';
import {
  activeSessionCount,
  ffmpegCapabilities,
  findSeekStart,
  probeMedia,
  resetHlsRoot,
  serveHlsFile,
  serveHlsPlaylist,
  stopAllSessions,
  streamRemux,
} from './media.js';
import {
  ALLOW_PRIVATE_NETWORKS,
  HttpError,
  errorMessage,
  errorStatus,
  parseExtraHeaders,
  readLimited,
  safeFetch,
  validateExternalUrl,
} from './net.js';
import {StateStore} from './state.js';
import {decodeSubtitleBuffer, toWebVtt} from './subtitles.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const DATA_DIR = path.resolve(process.env.DATA_DIR || '/data');
const DIST_DIR = path.resolve(process.env.DIST_DIR || path.join(ROOT, 'dist'));
const IS_PROD = process.env.NODE_ENV === 'production';
const PROXY_TIMEOUT_MS = Number(process.env.PROXY_TIMEOUT_MS || 15000);
const MAX_JSON_BYTES = 10 * 1024 * 1024;
const MAX_SUBTITLE_BYTES = 5 * 1024 * 1024;

const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const store = await new StateStore(DATA_DIR).load();
await resetHlsRoot();

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);
app.set('etag', false);

// ---------------------------------------------------------------------------
// CORS for every API route (mobile Safari / Chrome, and other front ends)
// ---------------------------------------------------------------------------
app.use('/api', (req, res, next) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range, Accept');
  res.setHeader(
    'Access-Control-Expose-Headers',
    'Content-Length, Content-Range, Accept-Ranges, Content-Type, X-Media-Duration',
  );
  res.setHeader('Access-Control-Max-Age', '86400');
  if (req.method === 'OPTIONS') {
    res.status(204).end();
    return;
  }
  next();
});

const asyncRoute = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

function requireUrl(req) {
  const url = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!url) throw new HttpError(400, 'Missing url query parameter');
  return url;
}

function numberParam(value, fallback = 0) {
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
}

function mediaParams(req) {
  const audio = req.query.audio;
  return {
    url: requireUrl(req),
    headers: parseExtraHeaders(typeof req.query.headers === 'string' ? req.query.headers : ''),
    start: Math.min(numberParam(req.query.t), 7 * 24 * 3600),
    audioIndex: audio !== undefined && audio !== '' && Number.isInteger(Number(audio)) ? Number(audio) : undefined,
  };
}

// ---------------------------------------------------------------------------
// Health & info
// ---------------------------------------------------------------------------
app.get('/api/health', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({status: 'ok'});
});

app.get('/api/info', (_req, res) => {
  const caps = ffmpegCapabilities();
  res.setHeader('Cache-Control', 'no-store');
  res.json({
    name: 'xPocketLab',
    version: pkg.version,
    ffmpeg: caps.available,
    ffmpegVersion: caps.version,
    activeStreams: activeSessionCount(),
    allowPrivateNetworks: ALLOW_PRIVATE_NETWORKS,
  });
});

// ---------------------------------------------------------------------------
// Stremio add-on proxy (manifest, catalog, meta, stream, subtitles)
// ---------------------------------------------------------------------------
app.get(
  '/api/proxy',
  asyncRoute(async (req, res) => {
    const url = requireUrl(req);
    const {response} = await safeFetch(url, {
      timeoutMs: PROXY_TIMEOUT_MS,
      headers: {Accept: 'application/json, text/plain, */*'},
    });
    const body = await readLimited(response, MAX_JSON_BYTES, PROXY_TIMEOUT_MS);
    if (!response.ok) {
      res.status(response.status === 404 ? 404 : 502).json({
        error: `Add-on responded with HTTP ${response.status}`,
      });
      return;
    }
    const text = body.toString('utf8');
    const contentType = response.headers.get('content-type') || '';
    const looksJson = contentType.includes('json') || /^\s*[[{]/.test(text);
    if (looksJson) {
      try {
        JSON.parse(text);
      } catch {
        res.status(502).json({error: 'Add-on returned malformed JSON'});
        return;
      }
    }
    res.setHeader('Content-Type', looksJson ? 'application/json; charset=utf-8' : contentType || 'text/plain; charset=utf-8');
    const upstreamCache = response.headers.get('cache-control');
    res.setHeader('Cache-Control', upstreamCache && !/no-store/.test(upstreamCache) ? upstreamCache : 'public, max-age=60');
    res.send(text);
  }),
);

// ---------------------------------------------------------------------------
// Range-capable passthrough for direct streams (fixes CORS and http:// streams
// on an https PWA without touching the bytes)
// ---------------------------------------------------------------------------
app.get(
  '/api/stream',
  asyncRoute(async (req, res) => {
    const url = requireUrl(req);
    const extra = parseExtraHeaders(typeof req.query.headers === 'string' ? req.query.headers : '');
    const headers = {...extra};
    if (typeof req.headers.range === 'string') headers.Range = req.headers.range;
    const {response, abort} = await safeFetch(url, {headers, timeoutMs: 30000});
    if (!response.ok && response.status !== 206) {
      response.body?.cancel().catch(() => {});
      res.status(response.status === 416 ? 416 : 502).json({error: `Stream responded with HTTP ${response.status}`});
      return;
    }
    for (const h of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified']) {
      const v = response.headers.get(h);
      if (v) res.setHeader(h, v);
    }
    if (!response.headers.get('accept-ranges')) res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Cache-Control', 'no-store');
    res.status(response.status);
    if (!response.body || req.method === 'HEAD') {
      res.end();
      return;
    }
    const body = Readable.fromWeb(response.body);
    const stop = () => {
      body.destroy();
      abort();
    };
    req.on('close', stop);
    body.on('error', () => res.destroy());
    body.pipe(res);
  }),
);

// ---------------------------------------------------------------------------
// FFmpeg: probe, fMP4 remux, HLS
// ---------------------------------------------------------------------------
function requireFfmpeg() {
  if (!ffmpegCapabilities().available) throw new HttpError(503, 'FFmpeg is not installed on the server');
}

app.get(
  '/api/probe',
  asyncRoute(async (req, res) => {
    requireFfmpeg();
    const {url, headers} = mediaParams(req);
    await validateExternalUrl(url);
    try {
      const info = await probeMedia(url, headers);
      res.setHeader('Cache-Control', 'private, max-age=600');
      res.json(info);
    } catch (err) {
      throw new HttpError(502, `Could not read stream: ${errorMessage(err)}`);
    }
  }),
);

// Exact start time a remux/HLS request with ?t= will begin at (nearest earlier keyframe).
app.get(
  '/api/seek',
  asyncRoute(async (req, res) => {
    requireFfmpeg();
    const {url, headers, start} = mediaParams(req);
    await validateExternalUrl(url);
    res.setHeader('Cache-Control', 'private, max-age=600');
    res.json({requested: start, start: await findSeekStart(url, headers, start)});
  }),
);

app.get(
  '/api/remux',
  asyncRoute(async (req, res) => {
    requireFfmpeg();
    const params = mediaParams(req);
    await validateExternalUrl(params.url);
    await streamRemux(req, res, params);
  }),
);

app.get(
  '/api/hls/index.m3u8',
  asyncRoute(async (req, res) => {
    requireFfmpeg();
    const params = mediaParams(req);
    await validateExternalUrl(params.url);
    await serveHlsPlaylist(req, res, params);
  }),
);

app.get(
  '/api/hls/:id/:file',
  asyncRoute(async (req, res) => {
    await serveHlsFile(req, res, req.params.id, req.params.file);
  }),
);

// ---------------------------------------------------------------------------
// Subtitles -> WebVTT
// ---------------------------------------------------------------------------
const subtitleCache = new Map(); // url -> {at, vtt}
const SUB_TTL_MS = 6 * 60 * 60 * 1000;

app.get(
  '/api/subtitles',
  asyncRoute(async (req, res) => {
    const url = requireUrl(req);
    const shiftMs = Math.round(Number(req.query.shift || 0) * 1000) || 0;
    let vttBase;
    const cached = subtitleCache.get(url);
    if (cached && Date.now() - cached.at < SUB_TTL_MS) {
      vttBase = cached.raw;
    } else {
      const {response} = await safeFetch(url, {timeoutMs: PROXY_TIMEOUT_MS});
      const buf = await readLimited(response, MAX_SUBTITLE_BYTES, PROXY_TIMEOUT_MS);
      if (!response.ok) throw new HttpError(502, `Subtitle source responded with HTTP ${response.status}`);
      vttBase = decodeSubtitleBuffer(buf);
      subtitleCache.set(url, {at: Date.now(), raw: vttBase});
      if (subtitleCache.size > 300) subtitleCache.delete(subtitleCache.keys().next().value);
    }
    const vtt = toWebVtt(vttBase, {shiftMs});
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=3600');
    res.send(vtt);
  }),
);

app.post(
  '/api/subtitles/convert',
  express.raw({type: () => true, limit: '6mb'}),
  (req, res) => {
    const buf = Buffer.isBuffer(req.body) ? req.body : Buffer.from(String(req.body || ''));
    if (!buf.length) throw new HttpError(400, 'Empty subtitle file');
    res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.send(toWebVtt(decodeSubtitleBuffer(buf)));
  },
);

// ---------------------------------------------------------------------------
// State sync
// ---------------------------------------------------------------------------
const stateRouter = express.Router();
stateRouter.use(express.json({limit: '4mb'}));
stateRouter.use((_req, res, next) => {
  res.setHeader('Cache-Control', 'no-store');
  next();
});

stateRouter.get('/', (req, res) => {
  const s = store.snapshot();
  const since = Number(req.query.since);
  if (Number.isFinite(since) && since === s.rev) {
    res.json({rev: s.rev, unchanged: true});
    return;
  }
  res.json(s);
});

const ok = (res, rev, extra = {}) => res.json({ok: true, rev, ...extra});

stateRouter.put('/addons', (req, res) => ok(res, store.setAddons(req.body?.addons)));
stateRouter.put('/settings', (req, res) => ok(res, store.setSettings(req.body || {})));
stateRouter.post('/import', (req, res) => ok(res, store.importLegacy(req.body)));

stateRouter.post('/profiles', (req, res) => {
  const profile = store.addProfile(req.body || {});
  ok(res, store.snapshot().rev, {profile});
});
stateRouter.patch('/profiles/:id', (req, res) => {
  const profile = store.updateProfile(req.params.id, req.body || {});
  ok(res, store.snapshot().rev, {profile});
});
stateRouter.delete('/profiles/:id', (req, res) => ok(res, store.deleteProfile(req.params.id)));

stateRouter.put('/profiles/:id/library/:itemId', (req, res) =>
  ok(res, store.putLibraryItem(req.params.id, {...req.body, id: req.params.itemId})),
);
stateRouter.delete('/profiles/:id/library/:itemId', (req, res) =>
  ok(res, store.deleteLibraryItem(req.params.id, req.params.itemId)),
);
stateRouter.put('/profiles/:id/progress', (req, res) => ok(res, store.putProgress(req.params.id, req.body)));
stateRouter.delete('/profiles/:id/progress', (req, res) => ok(res, store.clearProgress(req.params.id)));
stateRouter.delete('/profiles/:id/progress/:itemId', (req, res) =>
  ok(res, store.deleteProgress(req.params.id, req.params.itemId)),
);

app.use('/api/state', stateRouter);

app.use('/api', (_req, res) => {
  res.status(404).json({error: 'Not found'});
});

// API error handler
app.use('/api', (err, _req, res, _next) => {
  const status = err?.status || errorStatus(err, 500);
  if (status >= 500) console.error('[api]', errorMessage(err));
  if (res.headersSent) {
    res.destroy();
    return;
  }
  res.status(err?.type === 'entity.too.large' ? 413 : status).json({error: errorMessage(err)});
});

// ---------------------------------------------------------------------------
// PWA hosting
// ---------------------------------------------------------------------------
const NO_CACHE_FILES = new Set(['sw.js', 'registerSW.js', 'manifest.json', 'manifest.webmanifest', 'index.html']);

function setStaticHeaders(res, filePath) {
  const base = path.basename(filePath);
  if (base === 'manifest.json' || base.endsWith('.webmanifest')) {
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  }
  if (NO_CACHE_FILES.has(base)) {
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    if (base === 'sw.js') res.setHeader('Service-Worker-Allowed', '/');
  } else if (filePath.includes(`${path.sep}assets${path.sep}`) && /-[A-Za-z0-9_-]{8,}\.\w+$/.test(base)) {
    res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  } else {
    res.setHeader('Cache-Control', 'public, max-age=86400');
  }
}

function sendIndex(res, indexPath) {
  res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.sendFile(indexPath);
}

if (!IS_PROD) {
  // Development: Vite middleware with HMR (devDependencies required).
  const {createServer} = await import('vite');
  const vite = await createServer({root: ROOT, server: {middlewareMode: true}, appType: 'spa'});
  app.use(vite.middlewares);
} else {
  const indexPath = path.join(DIST_DIR, 'index.html');
  if (!fs.existsSync(indexPath)) {
    console.error(`[xpocketlab] ${indexPath} not found — run "npm run build" first.`);
    process.exit(1);
  }
  app.use(express.static(DIST_DIR, {index: false, setHeaders: setStaticHeaders, fallthrough: true}));
  app.get('*', (req, res) => {
    // Missing static files with an extension are real 404s, not SPA routes.
    if (path.extname(req.path)) {
      res.status(404).end();
      return;
    }
    sendIndex(res, indexPath);
  });
}

const server = app.listen(PORT, HOST, () => {
  const caps = ffmpegCapabilities();
  console.log(
    `[xpocketlab] v${pkg.version} listening on http://${HOST}:${PORT} · data: ${DATA_DIR} · ffmpeg: ${
      caps.available ? caps.version : 'NOT FOUND'
    }${ALLOW_PRIVATE_NETWORKS ? ' · private networks allowed' : ''}`,
  );
});
server.keepAliveTimeout = 65000;
server.headersTimeout = 66000;
server.requestTimeout = 0; // long-lived video responses

let shuttingDown = false;
function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[xpocketlab] ${signal} received, shutting down`);
  stopAllSessions();
  try {
    store.flushSync();
  } catch (err) {
    console.error('[state] final save failed', err);
  }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 5000).unref();
}
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
