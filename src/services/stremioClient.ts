import type {
  InstalledAddon,
  MediaType,
  StremioManifest,
  StremioMeta,
  StremioResourceObj,
  StremioStream,
  StremioSubtitleTrack,
} from '../types/stremio';

export const CINEMETA_MANIFEST_URL = 'https://v3-cinemeta.strem.io/manifest.json';
export const OPENSUBTITLES_V3_URL = 'https://opensubtitles-v3.strem.io/manifest.json';

export function normalizeManifestUrl(input: string): string {
  let trimmed = input.trim();
  if (!trimmed) {
    throw new Error('Please enter a manifest URL');
  }
  if (trimmed.startsWith('stremio://')) {
    trimmed = 'https://' + trimmed.slice('stremio://'.length);
  }
  if (!/^https?:\/\//i.test(trimmed)) {
    trimmed = 'https://' + trimmed;
  }
  const parsed = new URL(trimmed);
  if (!parsed.pathname.endsWith('.json')) {
    parsed.pathname = parsed.pathname.replace(/\/+$/, '') + '/manifest.json';
  }
  return parsed.toString();
}

export function getAddonBaseUrl(manifestUrl: string): string {
  return manifestUrl.replace(/\/manifest\.json(\?.*)?$/i, '');
}

async function fetchViaProxy<T>(targetUrl: string): Promise<T> {
  const proxyUrl = `/api/stremio/proxy?url=${encodeURIComponent(targetUrl)}`;
  const res = await fetch(proxyUrl);
  if (!res.ok) {
    let detail = `HTTP ${res.status}`;
    try {
      const errBody = (await res.json()) as {error?: string};
      if (errBody?.error) detail = errBody.error;
    } catch {
      // ignore non-json error body
    }
    throw new Error(detail);
  }
  return (await res.json()) as T;
}

export async function fetchManifest(manifestUrlInput: string): Promise<{
  url: string;
  baseUrl: string;
  manifest: StremioManifest;
}> {
  const url = normalizeManifestUrl(manifestUrlInput);
  const manifest = await fetchViaProxy<StremioManifest>(url);
  if (!manifest || !manifest.id || !manifest.name || !Array.isArray(manifest.resources)) {
    throw new Error('Response is not a valid Stremio add-on manifest');
  }
  return {
    url,
    baseUrl: getAddonBaseUrl(url),
    manifest,
  };
}

export function addonSupportsResource(
  manifest: StremioManifest,
  resourceName: string,
  type?: MediaType,
  id?: string,
): boolean {
  for (const res of manifest.resources || []) {
    if (typeof res === 'string') {
      if (res === resourceName) {
        const typesMatch = !type || !manifest.types || manifest.types.includes(type);
        const prefixMatch =
          !id ||
          !manifest.idPrefixes ||
          manifest.idPrefixes.length === 0 ||
          manifest.idPrefixes.some((p) => id.startsWith(p));
        if (typesMatch && prefixMatch) return true;
      }
    } else {
      const obj = res as StremioResourceObj;
      if (obj.name === resourceName) {
        const types = obj.types ?? manifest.types;
        const prefixes = obj.idPrefixes ?? manifest.idPrefixes;
        const typesMatch = !type || !types || types.includes(type);
        const prefixMatch =
          !id || !prefixes || prefixes.length === 0 || prefixes.some((p) => id.startsWith(p));
        if (typesMatch && prefixMatch) return true;
      }
    }
  }
  return false;
}

export async function fetchCatalog(
  addon: InstalledAddon,
  type: MediaType,
  catalogId: string,
  extra?: Record<string, string>,
): Promise<StremioMeta[]> {
  let path = `/catalog/${encodeURIComponent(type)}/${encodeURIComponent(catalogId)}`;
  if (extra && Object.keys(extra).length > 0) {
    const extraSegments = Object.entries(extra)
      .filter(([, v]) => v !== '')
      .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
      .join('&');
    if (extraSegments) {
      path += `/${extraSegments}`;
    }
  }
  path += '.json';
  const data = await fetchViaProxy<{metas?: StremioMeta[]}>(`${addon.baseUrl}${path}`);
  return Array.isArray(data.metas) ? data.metas : [];
}

export async function fetchMeta(
  addons: InstalledAddon[],
  type: MediaType,
  id: string,
): Promise<StremioMeta | null> {
  const candidates = addons.filter(
    (a) => a.enabled && addonSupportsResource(a.manifest, 'meta', type, id),
  );
  for (const addon of candidates) {
    try {
      const url = `${addon.baseUrl}/meta/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json`;
      const data = await fetchViaProxy<{meta?: StremioMeta}>(url);
      if (data?.meta) {
        return data.meta;
      }
    } catch {
      // Try next meta add-on
    }
  }
  return null;
}

function classifyStream(stream: StremioStream, addonName: string, addonId: string): StremioStream {
  const url = (stream.url || '').toLowerCase();
  const filename = (stream.behaviorHints?.filename || '').toLowerCase();
  const titleText = `${stream.name || ''} ${stream.title || ''} ${stream.description || ''}`;
  const lowerTitle = titleText.toLowerCase();

  const isMp4 =
    /\.mp4(\?|$|#)/i.test(url) ||
    /\.mp4$/i.test(filename) ||
    /\bmp4\b/i.test(lowerTitle);

  const isHls = /\.m3u8(\?|$|#)/i.test(url) || /\bhls\b|\bm3u8\b/i.test(lowerTitle);
  const isWebM = /\.webm(\?|$|#)/i.test(url) || /\.webm$/i.test(filename);
  const isMkv = /\.mkv(\?|$|#)/i.test(url) || /\.mkv$/i.test(filename);

  const isWebPlayable = Boolean(
    stream.url &&
      /^https?:\/\//i.test(stream.url) &&
      !stream.behaviorHints?.notWebReady &&
      (isMp4 || isWebM || !isMkv),
  );

  let formatLabel = 'Stream';
  if (isMp4) formatLabel = 'MP4';
  else if (isWebM) formatLabel = 'WebM';
  else if (isHls) formatLabel = 'HLS';
  else if (isMkv) formatLabel = 'MKV';
  else if (stream.infoHash) formatLabel = 'Torrent';
  else if (stream.externalUrl) formatLabel = 'External';

  let qualityLabel = '';
  const qMatch = titleText.match(/\b(2160p|4k|1440p|1080p|720p|480p|360p)\b/i);
  if (qMatch) {
    qualityLabel = qMatch[1].toUpperCase() === '4K' ? '4K' : qMatch[1].toLowerCase();
  }

  return {
    ...stream,
    addonName,
    addonId,
    isMp4,
    isWebPlayable,
    formatLabel,
    qualityLabel,
  };
}

export async function fetchStreams(
  addons: InstalledAddon[],
  type: MediaType,
  id: string,
  prioritizeMp4 = true,
): Promise<StremioStream[]> {
  const candidates = addons.filter(
    (a) => a.enabled && addonSupportsResource(a.manifest, 'stream', type, id),
  );

  const results = await Promise.allSettled(
    candidates.map(async (addon) => {
      const url = `${addon.baseUrl}/stream/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json`;
      const data = await fetchViaProxy<{streams?: StremioStream[]}>(url);
      const list = Array.isArray(data.streams) ? data.streams : [];
      return list.map((s) => classifyStream(s, addon.manifest.name, addon.manifest.id));
    }),
  );

  const combined: StremioStream[] = [];
  for (const res of results) {
    if (res.status === 'fulfilled') {
      combined.push(...res.value);
    }
  }

  if (prioritizeMp4) {
    combined.sort((a, b) => {
      const score = (s: StremioStream) => {
        if (s.isMp4 && s.url) return 4;
        if (s.isWebPlayable && s.url) return 3;
        if (s.url) return 2;
        if (s.externalUrl) return 1;
        return 0;
      };
      return score(b) - score(a);
    });
  }

  return combined;
}

export async function fetchSubtitles(
  addons: InstalledAddon[],
  type: MediaType,
  id: string,
): Promise<StremioSubtitleTrack[]> {
  const candidates = addons.filter(
    (a) => a.enabled && addonSupportsResource(a.manifest, 'subtitles', type, id),
  );

  const results = await Promise.allSettled(
    candidates.map(async (addon) => {
      const url = `${addon.baseUrl}/subtitles/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json`;
      const data = await fetchViaProxy<{subtitles?: StremioSubtitleTrack[]}>(url);
      const subs = Array.isArray(data.subtitles) ? data.subtitles : [];
      return subs
        .filter((sub) => sub && sub.url)
        .map((sub) => ({
          ...sub,
          sourceAddon: addon.manifest.name,
          label: sub.label || `${sub.lang?.toUpperCase() || 'CC'} (${addon.manifest.name})`,
        }));
    }),
  );

  const tracks: StremioSubtitleTrack[] = [];
  for (const res of results) {
    if (res.status === 'fulfilled') {
      tracks.push(...res.value);
    }
  }
  return tracks;
}

export function buildVttSubtitleUrl(rawSubtitleUrl: string): string {
  if (rawSubtitleUrl.startsWith('blob:') || rawSubtitleUrl.startsWith('/api/subtitles/vtt')) {
    return rawSubtitleUrl;
  }
  return `/api/subtitles/vtt?url=${encodeURIComponent(rawSubtitleUrl)}`;
}

export function buildVideoStreamUrl(rawVideoUrl: string, useProxy: boolean): string {
  if (!useProxy || rawVideoUrl.startsWith('blob:') || rawVideoUrl.startsWith('/api/stream/proxy')) {
    return rawVideoUrl;
  }
  return `/api/stream/proxy?url=${encodeURIComponent(rawVideoUrl)}`;
}

export function formatTimeRemaining(currentTime: number, duration: number): string {
  const remaining = Math.max(0, Math.round(duration - currentTime));
  const hours = Math.floor(remaining / 3600);
  const mins = Math.floor((remaining % 3600) / 60);
  if (hours > 0) {
    return `${hours}h ${mins}m left`;
  }
  if (mins > 0) {
    return `${mins}m left`;
  }
  return `${remaining}s left`;
}

export function formatDurationTimestamp(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const hrs = Math.floor(total / 3600);
  const mins = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${mins}:${String(secs).padStart(2, '0')}`;
}
