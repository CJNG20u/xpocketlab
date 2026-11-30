// Client for the xpocketlab backend (/api/*).
import type {
  AppearanceSettings,
  InstalledAddon,
  LibraryItem,
  PlaybackSettings,
  ProbeResult,
  ServerState,
  UserProfile,
  WatchProgressItem,
} from '../types/stremio';

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit & {timeoutMs?: number} = {}): Promise<T> {
  const {timeoutMs = 20000, ...rest} = init;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(path, {
      ...rest,
      signal: rest.signal ?? controller.signal,
      headers: {
        Accept: 'application/json',
        ...(rest.body ? {'Content-Type': 'application/json'} : {}),
        ...(rest.headers || {}),
      },
    });
    if (!res.ok) {
      let message = `HTTP ${res.status}`;
      try {
        const body = (await res.json()) as {error?: string};
        if (body?.error) message = body.error;
      } catch {
        // non-JSON error body
      }
      throw new ApiError(res.status, message);
    }
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (controller.signal.aborted) throw new ApiError(0, 'Request timed out');
    throw new ApiError(0, err instanceof Error ? err.message : 'Network error');
  } finally {
    window.clearTimeout(timer);
  }
}

const json = (body: unknown) => JSON.stringify(body);
const enc = encodeURIComponent;

export interface MutationResult {
  ok: true;
  rev: number;
}

// ---------------------------------------------------------------------------
// Stremio add-on proxy
// ---------------------------------------------------------------------------

export function proxyJson<T>(targetUrl: string): Promise<T> {
  return request<T>(`/api/proxy?url=${enc(targetUrl)}`, {timeoutMs: 25000});
}

// ---------------------------------------------------------------------------
// State sync
// ---------------------------------------------------------------------------

export const stateApi = {
  get: (sinceRev?: number) =>
    request<ServerState | {rev: number; unchanged: true}>(
      `/api/state${sinceRev !== undefined ? `?since=${sinceRev}` : ''}`,
      {cache: 'no-store'},
    ),
  importLegacy: (payload: unknown) =>
    request<MutationResult>('/api/state/import', {method: 'POST', body: json(payload)}),
  setAddons: (addons: InstalledAddon[]) =>
    request<MutationResult>('/api/state/addons', {method: 'PUT', body: json({addons})}),
  setSettings: (settings: {playbackSettings?: PlaybackSettings; appearanceSettings?: AppearanceSettings}) =>
    request<MutationResult>('/api/state/settings', {method: 'PUT', body: json(settings)}),
  addProfile: (name: string, avatarColor: string) =>
    request<MutationResult & {profile: UserProfile}>('/api/state/profiles', {
      method: 'POST',
      body: json({name, avatarColor}),
    }),
  updateProfile: (id: string, patch: Partial<Pick<UserProfile, 'name' | 'avatarColor'>>) =>
    request<MutationResult & {profile: UserProfile}>(`/api/state/profiles/${enc(id)}`, {
      method: 'PATCH',
      body: json(patch),
    }),
  deleteProfile: (id: string) =>
    request<MutationResult>(`/api/state/profiles/${enc(id)}`, {method: 'DELETE'}),
  putLibraryItem: (profileId: string, item: LibraryItem) =>
    request<MutationResult>(`/api/state/profiles/${enc(profileId)}/library/${enc(item.id)}`, {
      method: 'PUT',
      body: json(item),
    }),
  deleteLibraryItem: (profileId: string, itemId: string) =>
    request<MutationResult>(`/api/state/profiles/${enc(profileId)}/library/${enc(itemId)}`, {
      method: 'DELETE',
    }),
  putProgress: (profileId: string, entry: WatchProgressItem) =>
    request<MutationResult>(`/api/state/profiles/${enc(profileId)}/progress`, {
      method: 'PUT',
      body: json(entry),
      // keepalive lets the final save survive the page/app being closed
      keepalive: true,
    }),
  deleteProgress: (profileId: string, itemId: string) =>
    request<MutationResult>(`/api/state/profiles/${enc(profileId)}/progress/${enc(itemId)}`, {
      method: 'DELETE',
    }),
  clearProgress: (profileId: string) =>
    request<MutationResult>(`/api/state/profiles/${enc(profileId)}/progress`, {method: 'DELETE'}),
};

// ---------------------------------------------------------------------------
// Server info
// ---------------------------------------------------------------------------

export interface ServerInfo {
  name: string;
  version: string;
  ffmpeg: boolean;
  ffmpegVersion: string | null;
  activeStreams: number;
  allowPrivateNetworks: boolean;
}

export const getServerInfo = () => request<ServerInfo>('/api/info', {cache: 'no-store'});

// ---------------------------------------------------------------------------
// Media
// ---------------------------------------------------------------------------

export interface MediaSourceOptions {
  headers?: Record<string, string>;
  start?: number;
  audioIndex?: number;
}

function mediaQuery(url: string, {headers, start, audioIndex}: MediaSourceOptions = {}): string {
  const params = new URLSearchParams({url});
  if (headers && Object.keys(headers).length) params.set('headers', JSON.stringify(headers));
  if (start && start > 0) params.set('t', start.toFixed(3));
  if (audioIndex !== undefined && audioIndex >= 0) params.set('audio', String(audioIndex));
  return params.toString();
}

/** Byte-range passthrough: fixes CORS / mixed-content without touching the stream. */
export const passthroughUrl = (url: string, opts?: MediaSourceOptions) =>
  `/api/stream?${mediaQuery(url, {headers: opts?.headers})}`;

/** Fragmented MP4 remux (video copied, audio -> AAC). */
export const remuxMp4Url = (url: string, opts?: MediaSourceOptions) => `/api/remux?${mediaQuery(url, opts)}`;

/** HLS remux (iOS Safari). */
export const remuxHlsUrl = (url: string, opts?: MediaSourceOptions) =>
  `/api/hls/index.m3u8?${mediaQuery(url, opts)}`;

export const subtitleVttUrl = (url: string, shiftSeconds = 0) =>
  `/api/subtitles?url=${enc(url)}${shiftSeconds ? `&shift=${shiftSeconds.toFixed(3)}` : ''}`;

/** Converts a subtitle file picked on the device (SRT/ASS/VTT, any encoding) to WebVTT on the server. */
export async function convertSubtitleFile(file: File): Promise<string> {
  const res = await fetch('/api/subtitles/convert', {
    method: 'POST',
    headers: {'Content-Type': 'application/octet-stream'},
    body: file,
  });
  if (!res.ok) throw new ApiError(res.status, `Could not convert ${file.name}`);
  return res.text();
}

export const probeStream = (url: string, headers?: Record<string, string>) =>
  request<ProbeResult>(`/api/probe?${mediaQuery(url, {headers})}`, {timeoutMs: 30000});

export async function resolveSeekStart(url: string, t: number, headers?: Record<string, string>) {
  if (!(t > 0)) return 0;
  try {
    const res = await request<{start: number}>(`/api/seek?${mediaQuery(url, {headers, start: t})}`, {
      timeoutMs: 15000,
    });
    return Number.isFinite(res.start) ? res.start : t;
  } catch {
    return t;
  }
}
