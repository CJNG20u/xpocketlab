// Platform detection and playback decisions for mobile browsers.
import type {ProbeResult, StremioStream} from '../types/stremio';

const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';

export const isIOS =
  /iPad|iPhone|iPod/.test(ua) ||
  (typeof navigator !== 'undefined' && navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
export const isAndroid = /Android/i.test(ua);
const isDesktopSafari = !isIOS && /^((?!chrome|chromium|crios|android|edg|fxios).)*safari/i.test(ua);

let probeVideo: HTMLVideoElement | null = null;
function canPlay(mime: string): boolean {
  if (typeof document === 'undefined') return false;
  probeVideo = probeVideo || document.createElement('video');
  return probeVideo.canPlayType(mime) !== '';
}

/**
 * Remuxed streams go out as HLS on Apple WebKit (Safari needs byte-range
 * responses for progressive MP4, which a live pipe can't provide) and as
 * fragmented MP4 everywhere else.
 */
export function preferredRemuxFormat(): 'hls' | 'mp4' {
  if (isIOS || isDesktopSafari) return 'hls';
  if (!isAndroid && canPlay('application/vnd.apple.mpegurl') && !canPlay('video/mp4; codecs="avc1.42E01E, mp4a.40.2"')) {
    return 'hls';
  }
  return 'mp4';
}

const AUDIO_MIME: Record<string, string> = {
  aac: 'mp4a.40.2',
  mp3: 'mp4a.69',
  ac3: 'ac-3',
  eac3: 'ec-3',
  opus: 'opus',
  flac: 'flac',
  alac: 'alac',
  dts: 'dtsc',
  truehd: 'mlpa',
};

const VIDEO_MIME: Record<string, string> = {
  h264: 'avc1.640028',
  hevc: 'hvc1.1.6.L120.90',
  av1: 'av01.0.08M.08',
  vp9: 'vp09.00.40.08',
};

export function browserSupportsAudio(codec: string | undefined | null): boolean {
  if (!codec) return true;
  const mime = AUDIO_MIME[codec];
  return Boolean(mime && canPlay(`video/mp4; codecs="${mime}"`));
}

export function browserSupportsVideo(codec: string | undefined | null): boolean {
  if (!codec) return true;
  const mime = VIDEO_MIME[codec];
  return Boolean(mime && canPlay(`video/mp4; codecs="${mime}"`));
}

export interface CompatVerdict {
  needsRemux: boolean;
  /** The video codec itself can't be decoded here; only an external player will help. */
  videoUnsupported: boolean;
  reason: string;
}

/** Decides from an ffprobe summary whether this browser needs the remuxed stream. */
export function judgeCompatibility(probe: ProbeResult, audioIndex?: number): CompatVerdict {
  const container = probe.container || '';
  const mp4Family = /(^|,)(mov|mp4)(,|$)/.test(container);
  const hls = /(^|,)hls(,|$)/.test(container);
  const audio =
    probe.audio.find((a) => a.index === audioIndex) || probe.audio.find((a) => a.default) || probe.audio[0];
  const videoCodec = probe.video?.codec;
  const videoOk = browserSupportsVideo(videoCodec);
  const audioOk = !audio || browserSupportsAudio(audio.codec);
  const reasons: string[] = [];
  if (!mp4Family && !hls) reasons.push(`${container.split(',')[0].toUpperCase() || 'Unknown'} container`);
  if (!audioOk && audio) reasons.push(`${audio.codec.toUpperCase()} audio`);
  if (!videoOk && videoCodec) reasons.push(`${videoCodec.toUpperCase()} video`);
  return {
    needsRemux: !mp4Family && !hls ? true : !audioOk,
    videoUnsupported: !videoOk,
    reason: reasons.join(' · '),
  };
}

/** Quick guess before probing: containers no mobile browser plays directly. */
export function looksIncompatible(stream: StremioStream): boolean {
  const url = (stream.url || '').toLowerCase().split('?')[0];
  const filename = (stream.behaviorHints?.filename || '').toLowerCase();
  if (/\.(mkv|avi|wmv|flv|ts|m2ts|mpg|mpeg|vob)$/.test(url) || /\.(mkv|avi|wmv|ts|m2ts)$/.test(filename)) return true;
  const text = `${stream.name || ''} ${stream.title || ''} ${stream.description || ''}`;
  if (/\b(DTS|TrueHD|Atmos|DDP|DD\+|EAC3|E-AC-3|AC3)\b/i.test(text) && !stream.isMp4) return true;
  return false;
}

export const isMixedContent = (url: string) =>
  typeof location !== 'undefined' && location.protocol === 'https:' && /^http:\/\//i.test(url);

// ---------------------------------------------------------------------------
// External players
// ---------------------------------------------------------------------------

export interface ExternalPlayerLink {
  id: string;
  label: string;
  href: string;
}

function androidIntent(url: string, title: string, pkg?: string): string {
  const u = new URL(url);
  const scheme = u.protocol.replace(':', '');
  const rest = `${u.host}${u.pathname}${u.search}`;
  return `intent://${rest}#Intent;scheme=${scheme};action=android.intent.action.VIEW;type=video/*;${
    pkg ? `package=${pkg};` : ''
  }S.title=${encodeURIComponent(title)};end`;
}

export function externalPlayerLinks(url: string, title: string): ExternalPlayerLink[] {
  if (!/^https?:\/\//i.test(url)) return [];
  const enc = encodeURIComponent(url);
  if (isIOS) {
    return [
      {id: 'outplayer', label: 'Outplayer', href: `outplayer://${url}`},
      {id: 'infuse', label: 'Infuse', href: `infuse://x-callback-url/play?url=${enc}`},
      {id: 'vlc', label: 'VLC', href: `vlc-x-callback://x-callback-url/stream?url=${enc}`},
    ];
  }
  if (isAndroid) {
    return [
      {id: 'android', label: 'Choose app…', href: androidIntent(url, title)},
      {id: 'vlc', label: 'VLC', href: androidIntent(url, title, 'org.videolan.vlc')},
      {id: 'mx', label: 'MX Player', href: androidIntent(url, title, 'com.mxtech.videoplayer.ad')},
      {id: 'just', label: 'Just Player', href: androidIntent(url, title, 'com.brouken.player')},
    ];
  }
  return [{id: 'vlc', label: 'VLC', href: `vlc://${url}`}];
}

// ---------------------------------------------------------------------------
// Subtitle time shifting for local (blob) tracks
// ---------------------------------------------------------------------------

function toMs(h: string | undefined, m: string, s: string, ms: string) {
  return ((Number(h || 0) * 60 + Number(m)) * 60 + Number(s)) * 1000 + Number(ms.padEnd(3, '0'));
}

function fmt(ms: number) {
  const v = Math.max(0, Math.round(ms));
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  return `${p(Math.floor(v / 3600000))}:${p(Math.floor((v % 3600000) / 60000))}:${p(Math.floor((v % 60000) / 1000))}.${p(v % 1000, 3)}`;
}

/** Shifts every cue in a WebVTT document by shiftMs, dropping cues that end before 0. */
export function shiftVtt(vtt: string, shiftMs: number): string {
  if (!shiftMs) return vtt;
  const re = /(?:(\d{1,3}):)?(\d{2}):(\d{2})\.(\d{1,3})\s*-->\s*(?:(\d{1,3}):)?(\d{2}):(\d{2})\.(\d{1,3})([^\n]*)\n([\s\S]*?)(?=\n\n|$)/g;
  const header = 'WEBVTT\n\n';
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(vtt))) {
    const start = toMs(m[1], m[2], m[3], m[4]) + shiftMs;
    const end = toMs(m[5], m[6], m[7], m[8]) + shiftMs;
    if (end <= 0) continue;
    out.push(`${fmt(start)} --> ${fmt(end)}${m[9]}\n${m[10]}`);
  }
  return header + out.join('\n\n') + '\n';
}

// ---------------------------------------------------------------------------
// Languages (Stremio add-ons mostly use ISO 639-2 codes such as "eng", "ger")
// ---------------------------------------------------------------------------

const ISO639_2_TO_1: Record<string, string> = {
  eng: 'en', spa: 'es', fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', ita: 'it', por: 'pt', pob: 'pt-BR',
  rus: 'ru', jpn: 'ja', chi: 'zh', zho: 'zh', kor: 'ko', ara: 'ar', hin: 'hi', dut: 'nl', nld: 'nl',
  pol: 'pl', tur: 'tr', swe: 'sv', nor: 'no', nob: 'nb', dan: 'da', fin: 'fi', gre: 'el', ell: 'el',
  heb: 'he', cze: 'cs', ces: 'cs', hun: 'hu', rum: 'ro', ron: 'ro', tha: 'th', vie: 'vi', ind: 'id',
  may: 'ms', msa: 'ms', ukr: 'uk', bul: 'bg', hrv: 'hr', srp: 'sr', slv: 'sl', slo: 'sk', slk: 'sk',
  per: 'fa', fas: 'fa', tam: 'ta', tel: 'te', ben: 'bn', cat: 'ca', est: 'et', lav: 'lv', lit: 'lt',
  ice: 'is', isl: 'is', alb: 'sq', sqi: 'sq', mac: 'mk', mkd: 'mk', bos: 'bs', tgl: 'tl', fil: 'fil',
};

/** Normalises "eng", "en", "en-US", "English" style codes to a base ISO 639-1 code where possible. */
export function normLang(code: string | null | undefined): string {
  if (!code) return '';
  const c = code.trim().toLowerCase();
  if (ISO639_2_TO_1[c]) return ISO639_2_TO_1[c].split('-')[0];
  if (/^[a-z]{2}([-_].*)?$/.test(c)) return c.slice(0, 2);
  return c;
}

let displayNames: Intl.DisplayNames | null = null;
export function languageLabel(code: string | null | undefined): string {
  if (!code) return '';
  const base = ISO639_2_TO_1[code.toLowerCase()] || code;
  try {
    displayNames = displayNames || new Intl.DisplayNames([navigator.language || 'en'], {type: 'language'});
    const label = displayNames.of(base);
    return label && label.toLowerCase() !== base.toLowerCase() ? label : code.toUpperCase();
  } catch {
    return code.toUpperCase();
  }
}
