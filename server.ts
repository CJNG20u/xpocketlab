import 'dotenv/config';
import express from 'express';
import type {Request, Response} from 'express';
import dns from 'node:dns/promises';
import net from 'node:net';
import path from 'node:path';
import {Readable} from 'node:stream';
import {fileURLToPath} from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const MAX_PROXY_BYTES = 8 * 1024 * 1024; // 8 MB cap for JSON/subtitle payloads

function isPrivateIPv4(ip: string): boolean {
  const parts = ip.split('.').map((n) => Number(n));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local & metadata
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isPrivateIP(ip: string): boolean {
  const cleaned = ip.toLowerCase();
  if (net.isIPv4(cleaned)) {
    return isPrivateIPv4(cleaned);
  }
  if (net.isIPv6(cleaned)) {
    if (cleaned === '::' || cleaned === '::1') return true;
    if (cleaned.startsWith('fe80:') || cleaned.startsWith('fc') || cleaned.startsWith('fd')) {
      return true;
    }
    if (cleaned.startsWith('::ffff:')) {
      const mapped = cleaned.slice(7);
      if (net.isIPv4(mapped)) {
        return isPrivateIPv4(mapped);
      }
    }
    return false;
  }
  return true;
}

async function validateExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid URL format');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP and HTTPS protocols are allowed');
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal')
  ) {
    throw new Error('Local or internal hostnames are blocked');
  }

  if (net.isIP(hostname)) {
    if (isPrivateIP(hostname)) {
      throw new Error('Private IP addresses are blocked');
    }
    return parsed;
  }

  const records = await dns.lookup(hostname, {all: true});
  if (!records || records.length === 0) {
    throw new Error('Hostname could not be resolved');
  }
  for (const record of records) {
    if (isPrivateIP(record.address)) {
      throw new Error('Resolved IP address is private or restricted');
    }
  }

  return parsed;
}

async function safeFetch(
  targetUrl: string,
  init: RequestInit & {timeoutMs?: number} = {},
  maxRedirects = 3,
): Promise<globalThis.Response> {
  let currentUrl = targetUrl;
  const timeoutMs = init.timeoutMs ?? 12000;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validated = await validateExternalUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const response = await fetch(validated.toString(), {
        ...init,
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': 'KinoPWA/1.0 (+StremioAddonClient)',
          Accept: 'application/json, text/vtt, text/plain, */*',
          ...(init.headers || {}),
        },
      });

      if (
        response.status >= 300 &&
        response.status < 400 &&
        response.headers.get('location')
      ) {
        const location = response.headers.get('location')!;
        currentUrl = new URL(location, validated).toString();
        continue;
      }

      return response;
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error('Too many redirects');
}

function srtToVtt(rawText: string): string {
  const cleaned = rawText.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (/^WEBVTT/i.test(cleaned)) {
    return cleaned;
  }

  const lines = cleaned.split('\n');
  const out: string[] = ['WEBVTT', ''];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const nextLine = lines[i + 1] ?? '';
    // Skip standalone numeric SRT cue index right before a timestamp line
    if (/^\d+$/.test(line.trim()) && /-->/.test(nextLine)) {
      continue;
    }
    if (/-->/.test(line)) {
      // Convert comma milliseconds (00:01:23,456) to WebVTT dot milliseconds (00:01:23.456)
      out.push(line.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2'));
    } else {
      out.push(line);
    }
  }

  return out.join('\n');
}

async function readLimitedText(response: globalThis.Response, maxBytes: number): Promise<string> {
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (contentLength > maxBytes) {
    throw new Error('Payload exceeds maximum allowed size');
  }
  if (!response.body) {
    return '';
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;

  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    if (value) {
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel();
        throw new Error('Payload exceeds maximum allowed size');
      }
      chunks.push(value);
    }
  }

  return Buffer.concat(chunks.map((c) => Buffer.from(c))).toString('utf-8');
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Stremio Add-on JSON Proxy (prevents CORS errors from external add-ons)
  app.get('/api/stremio/proxy', async (req: Request, res: Response) => {
    const targetUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!targetUrl) {
      res.status(400).json({error: 'Missing url query parameter'});
      return;
    }

    try {
      const upstream = await safeFetch(targetUrl, {timeoutMs: 12000});
      if (!upstream.ok) {
        res.status(upstream.status).json({
          error: `Add-on responded with HTTP ${upstream.status}`,
        });
        return;
      }

      const text = await readLimitedText(upstream, MAX_PROXY_BYTES);
      const contentType = upstream.headers.get('content-type') || 'application/json';

      if (contentType.includes('json') || text.trimStart().startsWith('{') || text.trimStart().startsWith('[')) {
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        res.setHeader('Cache-Control', 'public, max-age=120');
        res.send(text);
        return;
      }

      res.setHeader('Content-Type', 'text/plain; charset=utf-8');
      res.send(text);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Proxy request failed';
      const status = message.includes('blocked') || message.includes('Invalid') ? 400 : 502;
      res.status(status).json({error: message});
    }
  });

  // External Subtitle Proxy & .srt -> .vtt Converter
  app.get('/api/subtitles/vtt', async (req: Request, res: Response) => {
    const targetUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!targetUrl) {
      res.status(400).send('Missing url parameter');
      return;
    }

    try {
      const upstream = await safeFetch(targetUrl, {timeoutMs: 12000});
      if (!upstream.ok) {
        res.status(upstream.status).send(`Subtitle fetch failed (${upstream.status})`);
        return;
      }

      const rawText = await readLimitedText(upstream, MAX_PROXY_BYTES);
      const vttText = srtToVtt(rawText);

      res.setHeader('Content-Type', 'text/vtt; charset=utf-8');
      res.setHeader('Cache-Control', 'public, max-age=3600');
      res.send(vttText);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Subtitle proxy failed';
      const status = message.includes('blocked') || message.includes('Invalid') ? 400 : 502;
      res.status(status).send(message);
    }
  });

  // Range-capable Video Stream Proxy (fallback for CORS-restricted .mp4 streams)
  app.get('/api/stream/proxy', async (req: Request, res: Response) => {
    const targetUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!targetUrl) {
      res.status(400).json({error: 'Missing url parameter'});
      return;
    }

    try {
      const headers: Record<string, string> = {};
      if (typeof req.headers.range === 'string') {
        headers.Range = req.headers.range;
      }

      const upstream = await safeFetch(targetUrl, {headers, timeoutMs: 20000});
      if (!upstream.ok && upstream.status !== 206) {
        res.status(upstream.status).json({error: `Stream responded with HTTP ${upstream.status}`});
        return;
      }

      const forwardHeaders = [
        'content-type',
        'content-length',
        'content-range',
        'accept-ranges',
        'etag',
        'last-modified',
      ];
      for (const h of forwardHeaders) {
        const val = upstream.headers.get(h);
        if (val) {
          res.setHeader(h, val);
        }
      }
      if (!upstream.headers.get('accept-ranges')) {
        res.setHeader('Accept-Ranges', 'bytes');
      }

      res.status(upstream.status);

      if (!upstream.body) {
        res.end();
        return;
      }

      const nodeStream = Readable.fromWeb(upstream.body as Parameters<typeof Readable.fromWeb>[0]);
      req.on('close', () => {
        nodeStream.destroy();
      });
      nodeStream.on('error', () => {
        if (!res.headersSent) {
          res.status(502).end();
        } else {
          res.end();
        }
      });
      nodeStream.pipe(res);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Stream proxy failed';
      if (!res.headersSent) {
        res.status(502).json({error: message});
      }
    }
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Kino server running at http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
