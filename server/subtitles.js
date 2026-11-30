// Subtitle normalisation: SRT / VTT / ASS / SSA (optionally gzipped, any common
// encoding) -> clean WebVTT for HTML5 <track> elements.
import zlib from 'node:zlib';

/** Decodes subtitle bytes: gunzip if needed, strip BOM, fall back to Windows-1252. */
export function decodeSubtitleBuffer(buf) {
  let bytes = buf;
  if (bytes.length > 2 && bytes[0] === 0x1f && bytes[1] === 0x8b) {
    bytes = zlib.gunzipSync(bytes);
  }
  // UTF-16 BOMs
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe) {
    return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  }
  if (bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff) {
    return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  }
  const utf8 = new TextDecoder('utf-8').decode(bytes);
  const bad = (utf8.match(/�/g) || []).length;
  if (bad > 0 && bad / Math.max(1, utf8.length) > 0.0005) {
    try {
      return new TextDecoder('windows-1252').decode(bytes);
    } catch {
      return new TextDecoder('latin1').decode(bytes);
    }
  }
  return utf8.replace(/^﻿/, '');
}

function pad(n, width = 2) {
  return String(n).padStart(width, '0');
}

function formatVttTime(totalMs) {
  const ms = Math.max(0, Math.round(totalMs));
  const h = Math.floor(ms / 3600000);
  const m = Math.floor((ms % 3600000) / 60000);
  const s = Math.floor((ms % 60000) / 1000);
  return `${pad(h)}:${pad(m)}:${pad(s)}.${pad(ms % 1000, 3)}`;
}

/** Parses "1:02:03,456", "01:02:03.4", "02:03,456" or "2:03" into milliseconds. */
function parseTimestamp(raw) {
  const m = String(raw)
    .trim()
    .match(/^(?:(\d{1,3}):)?(\d{1,2}):(\d{1,2})(?:[,.:](\d{1,3}))?$/);
  if (!m) return null;
  const h = Number(m[1] || 0);
  const min = Number(m[2]);
  const s = Number(m[3]);
  const frac = m[4] ? Number(m[4].padEnd(3, '0')) : 0;
  return ((h * 60 + min) * 60 + s) * 1000 + frac;
}

const TIMING_RE = /^\s*([\d:.,]+)\s*-->\s*([\d:.,]+)(.*)$/;

/** Removes formatting WebVTT does not understand while keeping <i>, <b>, <u>. */
function cleanCueText(text) {
  return text
    .replace(/\{\\[^}]*\}/g, '') // {\an8}, {\i1} ASS override tags
    .replace(/<\/?(?:font|span|div|p)[^>]*>/gi, '')
    .replace(/<(\/?)(i|b|u)(?:\s[^>]*)?>/gi, '<$1$2>')
    .replace(/<(?!\/?(?:i|b|u|c|v|ruby|rt|lang)\b)[^>]*>/gi, '')
    .replace(/&(?![a-z]+;|#\d+;|#x[0-9a-f]+;)/gi, '&amp;')
    .replace(/<(?![/a-z])/gi, '&lt;')
    .replace(/-->/g, '→')
    .split('\n')
    .map((l) => l.trimEnd())
    .filter((l, i, arr) => l !== '' || (i > 0 && i < arr.length - 1))
    .join('\n')
    .trim();
}

function srtLikeToVtt(text) {
  const blocks = text.split(/\n{2,}/);
  const cues = [];
  for (const block of blocks) {
    const lines = block.split('\n');
    const timingIdx = lines.findIndex((l) => TIMING_RE.test(l));
    if (timingIdx === -1) continue;
    const match = lines[timingIdx].match(TIMING_RE);
    const start = parseTimestamp(match[1]);
    const end = parseTimestamp(match[2]);
    if (start === null || end === null || end <= start) continue;
    // Keep valid VTT cue settings (position, align, line...) if present.
    const settings = (match[3] || '')
      .trim()
      .split(/\s+/)
      .filter((s) => /^(?:vertical|line|position|size|align|region):\S+$/.test(s))
      .join(' ');
    const body = cleanCueText(lines.slice(timingIdx + 1).join('\n'));
    if (!body) continue;
    cues.push({start, end, settings, body});
  }
  cues.sort((a, b) => a.start - b.start);
  return cues;
}

function assTimeToMs(raw) {
  const m = String(raw).trim().match(/^(\d+):(\d{1,2}):(\d{1,2})[.:](\d{1,3})$/);
  if (!m) return null;
  const frac = Number(m[4].padEnd(3, '0'));
  return ((Number(m[1]) * 60 + Number(m[2])) * 60 + Number(m[3])) * 1000 + frac;
}

function assToCues(text) {
  const lines = text.split('\n');
  let inEvents = false;
  let format = ['layer', 'start', 'end', 'style', 'name', 'marginl', 'marginr', 'marginv', 'effect', 'text'];
  const cues = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^\[events\]$/i.test(trimmed)) {
      inEvents = true;
      continue;
    }
    if (/^\[.*\]$/.test(trimmed)) {
      inEvents = false;
      continue;
    }
    if (!inEvents) continue;
    if (/^format:/i.test(trimmed)) {
      format = trimmed
        .slice(7)
        .split(',')
        .map((f) => f.trim().toLowerCase());
      continue;
    }
    if (!/^dialogue:/i.test(trimmed)) continue;
    const parts = trimmed.slice(9).split(',');
    const textIdx = format.indexOf('text');
    const fields = parts.slice(0, textIdx);
    const rawText = parts.slice(textIdx).join(',');
    const start = assTimeToMs(fields[format.indexOf('start')]);
    const end = assTimeToMs(fields[format.indexOf('end')]);
    if (start === null || end === null || end <= start) continue;
    let body = rawText
      .replace(/\{\\i1\}/g, '<i>')
      .replace(/\{\\i0\}/g, '</i>')
      .replace(/\{\\b1\}/g, '<b>')
      .replace(/\{\\b0\}/g, '</b>')
      .replace(/\\N/gi, '\n')
      .replace(/\\h/g, ' ');
    body = cleanCueText(body);
    if (!body) continue;
    // Drawing commands ({\p1}) leave junk like "m 0 0 l ..."; skip those cues.
    if (/^m\s+-?\d/.test(body)) continue;
    cues.push({start, end, settings: '', body});
  }
  cues.sort((a, b) => a.start - b.start);
  return cues;
}

/**
 * Converts SRT, VTT, ASS or SSA text into a valid WebVTT document.
 * Accepts a time shift in milliseconds (positive delays subtitles).
 */
export function toWebVtt(rawText, {shiftMs = 0} = {}) {
  const text = String(rawText || '')
    .replace(/^﻿/, '')
    .replace(/\r\n?/g, '\n')
    .replace(/\u0000/g, '');

  const isAss = /^\s*\[script info\]/i.test(text) || /^\s*dialogue:/im.test(text) && /\[events\]/i.test(text);
  let cues = isAss ? assToCues(text) : srtLikeToVtt(text.replace(/^\s*WEBVTT[^\n]*\n/i, '\n'));

  if (shiftMs) {
    cues = cues
      .map((c) => ({...c, start: c.start + shiftMs, end: c.end + shiftMs}))
      .filter((c) => c.end > 0)
      .map((c) => ({...c, start: Math.max(0, c.start)}));
  }

  const out = ['WEBVTT', ''];
  for (const cue of cues) {
    out.push(`${formatVttTime(cue.start)} --> ${formatVttTime(cue.end)}${cue.settings ? ` ${cue.settings}` : ''}`);
    out.push(cue.body);
    out.push('');
  }
  return out.join('\n');
}
