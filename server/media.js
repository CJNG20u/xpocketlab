// FFmpeg-powered media helpers: probing, on-the-fly fMP4 remuxing and HLS
// sessions. Video is always stream-copied (near-zero CPU); only audio is
// re-encoded to AAC when the browser can't decode it (AC3, EAC3, DTS, TrueHD...).
import {spawn, spawnSync} from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {USER_AGENT} from './net.js';

export const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
export const FFPROBE = process.env.FFPROBE_PATH || 'ffprobe';
const AUDIO_BITRATE = process.env.AUDIO_BITRATE || '192k';
const AUDIO_CHANNELS = Number(process.env.AUDIO_CHANNELS || 2);
const MAX_SESSIONS = Math.max(1, Number(process.env.MAX_TRANSCODES || 4));
const HLS_IDLE_MS = Math.max(15, Number(process.env.HLS_IDLE_TIMEOUT || 60)) * 1000;
const ALLOW_VIDEO_TRANSCODE = /^(1|true|yes)$/i.test(process.env.ALLOW_VIDEO_TRANSCODE || '');
export const HLS_ROOT = path.resolve(process.env.HLS_DIR || path.join(os.tmpdir(), 'xpocketlab-hls'));

const PROTOCOLS = 'http,https,tcp,tls,crypto,httpproxy,hls,data';

// Codecs every mobile browser decodes inside MP4.
const COPYABLE_VIDEO = new Set(['h264', 'hevc', 'av1', 'vp9']);
const BROWSER_AUDIO = new Set(['aac', 'mp3']);

// ---------------------------------------------------------------------------
// Capability detection
// ---------------------------------------------------------------------------

let caps = null;
export function ffmpegCapabilities() {
  if (caps) return caps;
  const version = spawnSync(FFMPEG, ['-hide_banner', '-version'], {encoding: 'utf8'});
  if (version.error || version.status !== 0) {
    caps = {available: false, version: null, readrate: false, readrateBurst: false};
    return caps;
  }
  const help = spawnSync(FFMPEG, ['-hide_banner', '-h', 'long'], {encoding: 'utf8', maxBuffer: 16 * 1024 * 1024});
  const helpText = `${help.stdout || ''}${help.stderr || ''}`;
  caps = {
    available: true,
    version: (version.stdout.match(/ffmpeg version (\S+)/) || [])[1] || 'unknown',
    readrate: /-readrate\b/.test(helpText),
    readrateBurst: /-readrate_initial_burst\b/.test(helpText),
  };
  return caps;
}

function headerArgs(headers = {}) {
  const args = [];
  const entries = Object.entries(headers);
  const ua = entries.find(([k]) => k.toLowerCase() === 'user-agent');
  args.push('-user_agent', ua ? ua[1] : USER_AGENT);
  const rest = entries.filter(([k]) => k.toLowerCase() !== 'user-agent');
  if (rest.length) {
    args.push('-headers', rest.map(([k, v]) => `${k}: ${v}`).join('\r\n') + '\r\n');
  }
  return args;
}

function isHttpInput(url) {
  return /^https?:/i.test(url);
}

function networkInputArgs(url) {
  if (!isHttpInput(url)) return [];
  return [
    '-reconnect', '1',
    '-reconnect_streamed', '1',
    '-reconnect_on_network_error', '1',
    '-reconnect_delay_max', '10',
    '-rw_timeout', '30000000',
  ];
}

// ---------------------------------------------------------------------------
// Probe
// ---------------------------------------------------------------------------

const probeCache = new Map(); // key -> {at, promise}
const PROBE_TTL_MS = 15 * 60 * 1000;

function cacheKey(url, headers) {
  return crypto.createHash('sha1').update(`${url}\n${JSON.stringify(headers || {})}`).digest('hex');
}

function runProbe(url, headers, timeoutMs) {
  return new Promise((resolve, reject) => {
    const args = [
      '-v', 'error',
      '-protocol_whitelist', PROTOCOLS,
      ...headerArgs(headers),
      ...(isHttpInput(url) ? ['-rw_timeout', '20000000'] : []),
      '-probesize', '10M',
      '-analyzeduration', '10M',
      '-show_entries',
      'format=duration,format_name,bit_rate:stream=index,codec_type,codec_name,profile,channels,width,height:stream_tags=language,title:stream_disposition=default,forced',
      '-of', 'json',
      url,
    ];
    const child = spawn(FFPROBE, args, {stdio: ['ignore', 'pipe', 'pipe']});
    let out = '';
    let err = '';
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject(new Error('Probe timed out'));
    }, timeoutMs);
    child.stdout.on('data', (d) => {
      out += d;
      if (out.length > 4 * 1024 * 1024) child.kill('SIGKILL');
    });
    child.stderr.on('data', (d) => {
      if (err.length < 8192) err += d;
    });
    child.on('error', (e) => {
      clearTimeout(timer);
      reject(e);
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) {
        reject(new Error(err.trim().split('\n').pop() || `ffprobe exited with ${code}`));
        return;
      }
      try {
        resolve(JSON.parse(out));
      } catch {
        reject(new Error('ffprobe returned invalid JSON'));
      }
    });
  });
}

export function summarizeProbe(raw) {
  const streams = Array.isArray(raw?.streams) ? raw.streams : [];
  const fmt = raw?.format || {};
  const formatName = String(fmt.format_name || '');
  const video = streams.find((s) => s.codec_type === 'video' && !/^(mjpeg|png|bmp|gif)$/.test(s.codec_name));
  const audio = streams
    .filter((s) => s.codec_type === 'audio')
    .map((s) => ({
      index: s.index,
      codec: s.codec_name,
      channels: s.channels || 0,
      language: s.tags?.language || null,
      title: s.tags?.title || null,
      default: Boolean(s.disposition?.default),
    }));
  const subtitles = streams
    .filter((s) => s.codec_type === 'subtitle')
    .map((s) => ({
      index: s.index,
      codec: s.codec_name,
      language: s.tags?.language || null,
      title: s.tags?.title || null,
      forced: Boolean(s.disposition?.forced),
      textBased: /^(subrip|srt|ass|ssa|webvtt|mov_text|text)$/.test(s.codec_name || ''),
    }));

  const isMp4Family = /(^|,)(mov|mp4|m4a|3gp|3g2|mj2)(,|$)/.test(formatName);
  const isHls = /(^|,)hls(,|$)/.test(formatName);
  const videoCodec = video?.codec_name || null;
  const defaultAudio = audio.find((a) => a.default) || audio[0] || null;
  const audioOk = !defaultAudio || BROWSER_AUDIO.has(defaultAudio.codec);
  const videoOk = !video || COPYABLE_VIDEO.has(videoCodec);
  const duration = Number(fmt.duration);

  const reasons = [];
  if (!isMp4Family && !isHls) reasons.push(`${formatName.split(',')[0] || 'unknown'} container`);
  if (!audioOk) reasons.push(`${defaultAudio.codec.toUpperCase()} audio`);
  if (!videoOk) reasons.push(`${String(videoCodec).toUpperCase()} video`);

  return {
    duration: Number.isFinite(duration) && duration > 0 ? duration : null,
    container: formatName,
    video: video
      ? {codec: videoCodec, profile: video.profile || null, width: video.width || null, height: video.height || null}
      : null,
    audio,
    subtitles,
    // Plays natively in mobile Safari / Chrome without help.
    directPlayable: (isMp4Family || isHls) && audioOk && videoOk,
    // Can be fixed by remuxing (video copied) — false means the video codec itself is unsupported.
    remuxable: videoOk || ALLOW_VIDEO_TRANSCODE,
    reasons,
  };
}

export async function probeMedia(url, headers = {}, {timeoutMs = 25000} = {}) {
  const key = cacheKey(url, headers);
  const hit = probeCache.get(key);
  if (hit && Date.now() - hit.at < PROBE_TTL_MS) return hit.promise;
  const promise = runProbe(url, headers, timeoutMs).then(summarizeProbe);
  probeCache.set(key, {at: Date.now(), promise});
  promise.catch(() => probeCache.delete(key));
  if (probeCache.size > 200) {
    const oldest = [...probeCache.entries()].sort((a, b) => a[1].at - b[1].at)[0];
    if (oldest) probeCache.delete(oldest[0]);
  }
  return promise;
}

/**
 * Returns the source time (seconds) at which `ffmpeg -ss t -c:v copy` will
 * actually start: the keyframe at or before the seek point. FFmpeg seeks
 * 3/23 s earlier for containers without exact PTS seeking (e.g. Matroska),
 * so mirror that to keep the player's timeline exact.
 */
export async function findSeekStart(url, headers, t) {
  if (!(t > 0)) return 0;
  const probe = await probeQuietly(url, headers);
  const exactPts = /(^|,)(mov|mp4)(,|$)/.test(probe?.container || '');
  const target = Math.max(0, exactPts ? t : t - 3 / 23);
  return new Promise((resolve) => {
    const args = [
      '-v', 'error',
      '-protocol_whitelist', PROTOCOLS,
      ...headerArgs(headers),
      ...(isHttpInput(url) ? ['-rw_timeout', '15000000'] : []),
      '-select_streams', 'V:0',
      '-read_intervals', `${target.toFixed(3)}%+#1`,
      '-show_entries', 'packet=pts_time,dts_time,flags',
      '-of', 'json',
      url,
    ];
    const child = spawn(FFPROBE, args, {stdio: ['ignore', 'pipe', 'ignore']});
    let out = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 15000);
    child.stdout.on('data', (d) => (out += d));
    child.on('error', () => resolve(t));
    child.on('close', () => {
      clearTimeout(timer);
      try {
        const pkt = JSON.parse(out).packets?.[0];
        const ts = Number(pkt?.pts_time ?? pkt?.dts_time);
        resolve(Number.isFinite(ts) && ts >= 0 && ts <= t + 0.5 ? ts : t);
      } catch {
        resolve(t);
      }
    });
  });
}

async function probeQuietly(url, headers) {
  try {
    return await probeMedia(url, headers, {timeoutMs: 20000});
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Shared ffmpeg argument builder
// ---------------------------------------------------------------------------

function buildCodecArgs(probe, audioIndex) {
  const args = [];
  // Video: first real video stream (skips embedded cover art).
  args.push('-map', '0:V:0?');
  if (Number.isInteger(audioIndex) && audioIndex >= 0) {
    args.push('-map', `0:${audioIndex}?`);
  } else {
    args.push('-map', '0:a:0?');
  }

  const videoCodec = probe?.video?.codec;
  if (videoCodec && !COPYABLE_VIDEO.has(videoCodec) && ALLOW_VIDEO_TRANSCODE) {
    args.push('-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p');
  } else {
    args.push('-c:v', 'copy');
    // Safari only plays HEVC in MP4 when tagged hvc1.
    if (videoCodec === 'hevc') args.push('-tag:v', 'hvc1');
  }

  const chosenAudio =
    probe?.audio?.find((a) => a.index === audioIndex) ||
    probe?.audio?.find((a) => a.default) ||
    probe?.audio?.[0];
  if (chosenAudio && chosenAudio.codec === 'aac' && (chosenAudio.channels || 2) <= 2) {
    args.push('-c:a', 'copy');
  } else {
    args.push('-c:a', 'aac', '-b:a', AUDIO_BITRATE);
    if (AUDIO_CHANNELS > 0) args.push('-ac', String(AUDIO_CHANNELS));
  }

  args.push('-sn', '-dn', '-map_metadata', '-1', '-map_chapters', '-1');
  args.push('-avoid_negative_ts', 'make_zero', '-max_muxing_queue_size', '4096');
  return args;
}

function inputArgs(url, headers, startSeconds, {throttle = false} = {}) {
  const args = ['-hide_banner', '-nostdin', '-loglevel', 'error', '-protocol_whitelist', PROTOCOLS];
  args.push(...networkInputArgs(url));
  args.push(...headerArgs(headers));
  if (throttle) {
    const c = ffmpegCapabilities();
    if (c.readrate) {
      args.push('-readrate', '4');
      if (c.readrateBurst) args.push('-readrate_initial_burst', '45');
    }
  }
  if (startSeconds > 0) args.push('-ss', startSeconds.toFixed(3));
  args.push('-fflags', '+genpts+discardcorrupt', '-i', url);
  return args;
}

// ---------------------------------------------------------------------------
// Session bookkeeping (shared limit for fMP4 pipes and HLS jobs)
// ---------------------------------------------------------------------------

const active = new Map(); // id -> {kind, child, lastAccess, dir?, ...}

function killChild(child) {
  if (!child || child.exitCode !== null || child.signalCode) return;
  child.kill('SIGTERM');
  setTimeout(() => {
    if (child.exitCode === null && !child.signalCode) child.kill('SIGKILL');
  }, 3000).unref();
}

function stopSession(id) {
  const s = active.get(id);
  if (!s) return;
  active.delete(id);
  killChild(s.child);
  if (s.dir) fsp.rm(s.dir, {recursive: true, force: true}).catch(() => {});
}

function makeRoom() {
  while (active.size >= MAX_SESSIONS) {
    // Evict the least recently used job (usually an abandoned seek position).
    const oldest = [...active.entries()].sort((a, b) => a[1].lastAccess - b[1].lastAccess)[0];
    if (!oldest) break;
    stopSession(oldest[0]);
  }
}

export function activeSessionCount() {
  return active.size;
}

export function stopAllSessions() {
  for (const id of [...active.keys()]) stopSession(id);
}

setInterval(() => {
  const now = Date.now();
  for (const [id, s] of active) {
    if (s.kind === 'hls' && now - s.lastAccess > HLS_IDLE_MS) stopSession(id);
  }
}, 10000).unref();

// ---------------------------------------------------------------------------
// Progressive fragmented MP4 (Android Chrome, desktop browsers)
// ---------------------------------------------------------------------------

export async function streamRemux(req, res, {url, headers, start = 0, audioIndex}) {
  const probe = await probeQuietly(url, headers);
  makeRoom();
  const id = `mp4-${crypto.randomUUID()}`;
  const args = [
    ...inputArgs(url, headers, start),
    ...buildCodecArgs(probe, audioIndex),
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
    '-frag_duration', '2000000',
    '-f', 'mp4',
    'pipe:1',
  ];
  const child = spawn(FFMPEG, args, {stdio: ['ignore', 'pipe', 'pipe']});
  active.set(id, {kind: 'mp4', child, lastAccess: Date.now()});

  let stderr = '';
  child.stderr.on('data', (d) => {
    if (stderr.length < 4096) stderr += d;
  });

  let started = false;
  const cleanup = () => stopSession(id);
  req.on('close', cleanup);
  res.on('close', cleanup);

  child.on('error', (err) => {
    cleanup();
    if (!res.headersSent) res.status(500).json({error: `ffmpeg failed to start: ${err.message}`});
  });

  child.stdout.once('data', (first) => {
    started = true;
    res.status(200);
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Accept-Ranges', 'none');
    if (probe?.duration) res.setHeader('X-Media-Duration', String(probe.duration - start));
    res.write(first);
    child.stdout.pipe(res);
  });

  child.on('close', (code) => {
    active.delete(id);
    if (!started && !res.headersSent) {
      const msg = stderr.trim().split('\n').pop() || `ffmpeg exited with code ${code}`;
      res.status(502).json({error: msg});
    } else if (!res.writableEnded) {
      res.end();
    }
  });
}

// ---------------------------------------------------------------------------
// HLS (iOS Safari requires byte-range responses for progressive MP4, which a
// live pipe can't give; HLS is its native streaming path)
// ---------------------------------------------------------------------------

export function hlsSessionId({url, headers, start, audioIndex}) {
  return crypto
    .createHash('sha1')
    .update(JSON.stringify([url, headers || {}, Math.round((start || 0) * 10) / 10, audioIndex ?? null]))
    .digest('hex')
    .slice(0, 20);
}

async function waitFor(check, timeoutMs, intervalMs = 250) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return true;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
  return false;
}

async function startHlsSession(id, {url, headers, start, audioIndex}) {
  const probe = await probeQuietly(url, headers);
  makeRoom();
  const dir = path.join(HLS_ROOT, id);
  await fsp.rm(dir, {recursive: true, force: true});
  await fsp.mkdir(dir, {recursive: true});
  const args = [
    ...inputArgs(url, headers, start, {throttle: true}),
    ...buildCodecArgs(probe, audioIndex),
    '-f', 'hls',
    '-hls_time', '4',
    '-hls_list_size', '0',
    '-hls_playlist_type', 'event',
    '-hls_segment_type', 'fmp4',
    '-hls_fmp4_init_filename', 'init.mp4',
    '-hls_flags', 'independent_segments+temp_file',
    '-hls_segment_filename', path.join(dir, 'seg_%05d.m4s'),
    path.join(dir, 'index.m3u8'),
  ];
  const child = spawn(FFMPEG, args, {stdio: ['ignore', 'ignore', 'pipe']});
  const session = {kind: 'hls', child, dir, lastAccess: Date.now(), probe, error: null, exited: false};
  active.set(id, session);
  child.stderr.on('data', (d) => {
    if (!session.error || session.error.length < 4096) session.error = `${session.error || ''}${d}`;
  });
  child.on('error', (err) => {
    session.error = err.message;
    session.exited = true;
  });
  child.on('close', () => {
    session.exited = true;
  });
  return session;
}

async function playlistReady(session) {
  try {
    const text = await fsp.readFile(path.join(session.dir, 'index.m3u8'), 'utf8');
    return /#EXTINF/.test(text);
  } catch {
    return false;
  }
}

export async function serveHlsPlaylist(req, res, params) {
  const id = hlsSessionId(params);
  let session = active.get(id);
  if (!session || session.kind !== 'hls' || (session.exited && !fs.existsSync(path.join(session.dir, 'index.m3u8')))) {
    if (session) stopSession(id);
    session = await startHlsSession(id, params);
  }
  session.lastAccess = Date.now();

  const ok = await waitFor(async () => (await playlistReady(session)) || session.exited, 45000);
  if (!ok || !(await playlistReady(session))) {
    const msg = (session.error || '').trim().split('\n').pop() || 'Timed out preparing the stream';
    stopSession(id);
    res.status(502).json({error: msg});
    return;
  }

  let text = await fsp.readFile(path.join(session.dir, 'index.m3u8'), 'utf8');
  // Start at the beginning of the event playlist instead of the live edge,
  // and point segment URIs at this session.
  text = text.replace(/^(#EXTM3U\s*\n)/, '$1#EXT-X-START:TIME-OFFSET=0,PRECISE=YES\n');
  text = text.replace(/^(?!#)(\S+)$/gm, (line) => `/api/hls/${id}/${path.basename(line)}`);
  text = text.replace(/URI="([^"]+)"/g, (_m, uri) => `URI="/api/hls/${id}/${path.basename(uri)}"`);

  res.setHeader('Content-Type', 'application/vnd.apple.mpegurl');
  res.setHeader('Cache-Control', 'no-cache, no-store');
  res.send(text);
}

export async function serveHlsFile(req, res, id, file) {
  if (!/^[a-f0-9]{20}$/.test(id) || !/^(init\.mp4|seg_\d{5}\.m4s)$/.test(file)) {
    res.status(400).end();
    return;
  }
  const session = active.get(id);
  if (!session || session.kind !== 'hls') {
    res.status(404).json({error: 'Stream session expired'});
    return;
  }
  session.lastAccess = Date.now();
  const filePath = path.join(session.dir, file);
  const exists = await waitFor(async () => fs.existsSync(filePath) || session.exited, 20000);
  if (!exists || !fs.existsSync(filePath)) {
    res.status(404).end();
    return;
  }
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.sendFile(filePath, (err) => {
    if (err && !res.headersSent) res.status(500).end();
  });
}

export async function resetHlsRoot() {
  await fsp.rm(HLS_ROOT, {recursive: true, force: true});
  await fsp.mkdir(HLS_ROOT, {recursive: true});
}
