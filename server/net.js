// Outbound networking helpers: URL validation (SSRF guard), timed fetches,
// size-limited body reads and parsing of per-stream request headers.
import dns from 'node:dns/promises';
import net from 'node:net';

export const USER_AGENT =
  process.env.UPSTREAM_USER_AGENT ||
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Mobile Safari/537.36 xpocketlab/1.0';

// Self-hosted add-ons on the LAN (AIOStreams, Jackett bridges, ...) need this.
// Off by default so a publicly reachable instance is not an open proxy into your network.
export const ALLOW_PRIVATE_NETWORKS = /^(1|true|yes)$/i.test(process.env.ALLOW_PRIVATE_NETWORKS || '');

export class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function isPrivateIPv4(ip) {
  const parts = ip.split('.').map(Number);
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) return true;
  const [a, b] = parts;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a >= 224) return true;
  return false;
}

function isPrivateIP(ip) {
  const cleaned = ip.toLowerCase();
  if (net.isIPv4(cleaned)) return isPrivateIPv4(cleaned);
  if (net.isIPv6(cleaned)) {
    if (cleaned === '::' || cleaned === '::1') return true;
    if (cleaned.startsWith('fe80:') || cleaned.startsWith('fc') || cleaned.startsWith('fd')) return true;
    if (cleaned.startsWith('::ffff:')) {
      const mapped = cleaned.slice(7);
      if (net.isIPv4(mapped)) return isPrivateIPv4(mapped);
    }
    return false;
  }
  return true;
}

export async function validateExternalUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch {
    throw new HttpError(400, 'Invalid URL');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new HttpError(400, 'Only http and https URLs are allowed');
  }
  if (ALLOW_PRIVATE_NETWORKS) return parsed;

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !hostname ||
    hostname === 'localhost' ||
    hostname.endsWith('.localhost') ||
    hostname.endsWith('.local') ||
    hostname.endsWith('.internal') ||
    hostname.endsWith('.lan') ||
    hostname.endsWith('.home.arpa')
  ) {
    throw new HttpError(403, 'Local hostnames are blocked (set ALLOW_PRIVATE_NETWORKS=true to allow)');
  }
  if (net.isIP(hostname)) {
    if (isPrivateIP(hostname)) {
      throw new HttpError(403, 'Private IP addresses are blocked (set ALLOW_PRIVATE_NETWORKS=true to allow)');
    }
    return parsed;
  }
  let records;
  try {
    records = await dns.lookup(hostname, {all: true});
  } catch {
    throw new HttpError(502, `Could not resolve ${hostname}`);
  }
  if (!records.length) throw new HttpError(502, `Could not resolve ${hostname}`);
  if (records.some((r) => isPrivateIP(r.address))) {
    throw new HttpError(403, 'Host resolves to a private address (set ALLOW_PRIVATE_NETWORKS=true to allow)');
  }
  return parsed;
}

/**
 * Parses the optional `headers` query parameter: a JSON object of extra request
 * headers some Stremio streams require (behaviorHints.proxyHeaders.request).
 */
export function parseExtraHeaders(raw) {
  if (!raw || typeof raw !== 'string') return {};
  let obj;
  try {
    obj = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return {};
  const out = {};
  const blocked = new Set(['host', 'connection', 'content-length', 'transfer-encoding', 'cookie2']);
  for (const [k, v] of Object.entries(obj)) {
    const key = String(k).trim();
    if (!/^[A-Za-z0-9-]{1,64}$/.test(key) || blocked.has(key.toLowerCase())) continue;
    const val = String(v).replace(/[\r\n]/g, '').slice(0, 2048);
    out[key] = val;
  }
  return out;
}

/**
 * fetch() with SSRF validation on every redirect hop and a timeout that covers
 * the time until response headers arrive. Returns {response, finalUrl, cancel}.
 * Call cancel() if the body will not be consumed.
 */
export async function safeFetch(targetUrl, {headers = {}, timeoutMs = 15000, method = 'GET', maxRedirects = 5} = {}) {
  let currentUrl = targetUrl;
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const validated = await validateExternalUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(new HttpError(504, 'Upstream request timed out')), timeoutMs);
    let response;
    try {
      response = await fetch(validated.toString(), {
        method,
        redirect: 'manual',
        signal: controller.signal,
        headers: {
          'User-Agent': USER_AGENT,
          Accept: '*/*',
          ...headers,
        },
      });
    } catch (err) {
      clearTimeout(timer);
      if (controller.signal.aborted) throw new HttpError(504, 'Upstream request timed out');
      throw new HttpError(502, `Upstream request failed: ${err?.cause?.code || err?.message || 'network error'}`);
    }
    clearTimeout(timer);

    const location = response.headers.get('location');
    if (response.status >= 300 && response.status < 400 && location) {
      response.body?.cancel().catch(() => {});
      currentUrl = new URL(location, validated).toString();
      continue;
    }
    return {
      response,
      finalUrl: validated.toString(),
      signal: controller.signal,
      abort: () => controller.abort(),
    };
  }
  throw new HttpError(502, 'Too many redirects');
}

/** Reads a response body into a Buffer, enforcing a byte cap and a deadline. */
export async function readLimited(response, maxBytes, timeoutMs = 20000) {
  const declared = Number(response.headers.get('content-length') || 0);
  if (declared > maxBytes) {
    response.body?.cancel().catch(() => {});
    throw new HttpError(413, 'Upstream payload is too large');
  }
  if (!response.body) return Buffer.alloc(0);
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  const deadline = setTimeout(() => reader.cancel().catch(() => {}), timeoutMs);
  try {
    while (true) {
      const {done, value} = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => {});
        throw new HttpError(413, 'Upstream payload is too large');
      }
      chunks.push(Buffer.from(value));
    }
  } finally {
    clearTimeout(deadline);
  }
  return Buffer.concat(chunks);
}

export function errorStatus(err, fallback = 502) {
  return err instanceof HttpError ? err.status : fallback;
}

export function errorMessage(err) {
  return err instanceof Error ? err.message : String(err);
}
