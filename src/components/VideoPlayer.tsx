import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowLeft,
  AudioLines,
  Copy,
  ExternalLink,
  Gauge,
  Loader2,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  SkipForward,
  Subtitles,
  Upload,
  Volume2,
  VolumeX,
  Wand2,
  X,
} from 'lucide-react';
import {
  convertSubtitleFile,
  passthroughUrl,
  probeStream,
  remuxHlsUrl,
  remuxMp4Url,
  resolveSeekStart,
  subtitleVttUrl,
} from '../services/api';
import {
  externalPlayerLinks,
  isMixedContent,
  judgeCompatibility,
  languageLabel,
  looksIncompatible,
  normLang,
  preferredRemuxFormat,
  shiftVtt,
} from '../services/playback';
import {formatDurationTimestamp} from '../services/stremioClient';
import type {
  PlaybackSettings,
  ProbeResult,
  StremioMeta,
  StremioStream,
  StremioSubtitleTrack,
  StremioVideo,
  WatchProgressItem,
} from '../types/stremio';

interface VideoPlayerProps {
  meta: StremioMeta;
  stream: StremioStream;
  subtitles: StremioSubtitleTrack[];
  episode?: StremioVideo;
  nextEpisode?: StremioVideo;
  initialTime?: number;
  playbackSettings: PlaybackSettings;
  onProgressUpdate: (entry: Omit<WatchProgressItem, 'updatedAt'>) => void;
  onPlayNext?: () => Promise<void> | void;
  onClose: () => void;
}

type Mode = 'direct' | 'passthrough' | 'remux';
type Menu = 'none' | 'speed' | 'subtitles' | 'audio' | 'external';

interface Source {
  mode: Mode;
  /** Position (source seconds) requested from the server for remux mode. */
  requestT: number;
  /** Source time that video.currentTime === 0 corresponds to. */
  offset: number;
  audioIndex?: number;
}

interface PlayerTrack extends StremioSubtitleTrack {
  /** WebVTT text for tracks loaded from the device. */
  vtt?: string;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2];
const PROGRESS_SAVE_MS = 10000;
const UP_NEXT_WINDOW_S = 25;
const UP_NEXT_COUNTDOWN_S = 10;

function inRanges(ranges: TimeRanges, t: number) {
  for (let i = 0; i < ranges.length; i++) {
    if (t >= ranges.start(i) && t <= ranges.end(i) - 0.5) return true;
  }
  return false;
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  meta,
  stream,
  subtitles: initialSubtitles,
  episode,
  nextEpisode,
  initialTime = 0,
  playbackSettings,
  onProgressUpdate,
  onPlayNext,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);

  const rawUrl = stream.url || '';
  const requestHeaders = stream.behaviorHints?.proxyHeaders?.request;
  const compat = playbackSettings.compatibilityMode || 'auto';
  const remuxFormat = useMemo(preferredRemuxFormat, []);

  const initialMode = useMemo<Mode>(() => {
    if (compat === 'always') return 'remux';
    if (compat !== 'off' && (looksIncompatible(stream) || stream.behaviorHints?.notWebReady)) return 'remux';
    if (requestHeaders || playbackSettings.proxyStreamsByDefault || isMixedContent(rawUrl)) return 'passthrough';
    return 'direct';
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const [source, setSource] = useState<Source | null>(null);
  const [probe, setProbe] = useState<ProbeResult | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [loading, setLoading] = useState(true);
  const [currentTime, setCurrentTime] = useState(initialTime);
  const [mediaDuration, setMediaDuration] = useState(0);
  const [scrubValue, setScrubValue] = useState<number | null>(null);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [speed, setSpeed] = useState(playbackSettings.defaultSpeed || 1);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [hideNonce, setHideNonce] = useState(0);
  const [openMenu, setOpenMenu] = useState<Menu>('none');
  const [videoError, setVideoError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [tapFlash, setTapFlash] = useState<'back' | 'fwd' | null>(null);
  const [upNextDismissed, setUpNextDismissed] = useState(false);
  const [upNextCountdown, setUpNextCountdown] = useState<number | null>(null);
  const [nextBusy, setNextBusy] = useState(false);
  const [copied, setCopied] = useState(false);

  const [tracks, setTracks] = useState<PlayerTrack[]>(initialSubtitles);
  const [activeTrackIndex, setActiveTrackIndex] = useState<number>(() => {
    if (initialSubtitles.length === 0) return -1;
    const pref = normLang(playbackSettings.defaultSubtitleLang);
    if (!pref || pref === 'off') return -1;
    return initialSubtitles.findIndex((t) => normLang(t.lang) === pref);
  });
  const [customSubUrl, setCustomSubUrl] = useState('');

  const triedRemux = useRef(false);
  const triedPassthrough = useRef(false);
  const pendingDirectSeek = useRef<number>(initialTime);
  const seekDebounce = useRef<number | null>(null);
  const lastTap = useRef<{t: number; x: number} | null>(null);
  const singleTapTimer = useRef<number | null>(null);
  const nextTriggered = useRef(false);

  const duration = probe?.duration || mediaDuration;
  const displayTime = scrubValue ?? currentTime;

  // Latest values for timers and event handlers.
  const live = useRef({source, duration, currentTime, isPlaying});
  live.current = {source, duration, currentTime, isPlaying};

  const showNotice = useCallback((msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice((n) => (n === msg ? null : n)), 4000);
  }, []);

  const absTime = useCallback((v: HTMLVideoElement) => {
    const s = live.current.source;
    return (s?.mode === 'remux' ? s.offset : 0) + (v.currentTime || 0);
  }, []);

  // ------------------------------------------------------------ sources

  const switchToRemux = useCallback(
    async (at: number, note?: string, audioIndex?: number) => {
      triedRemux.current = true;
      setLoading(true);
      setVideoError(null);
      const t = Math.max(0, at);
      const start = await resolveSeekStart(rawUrl, t, requestHeaders);
      setSource({mode: 'remux', requestT: t, offset: start, audioIndex});
      setCurrentTime(t);
      if (note) showNotice(note);
    },
    [rawUrl, requestHeaders, showNotice],
  );

  const switchToNative = useCallback(
    (mode: 'direct' | 'passthrough', at: number) => {
      pendingDirectSeek.current = at;
      setLoading(true);
      setVideoError(null);
      setSource({mode, requestT: 0, offset: 0});
    },
    [],
  );

  // Initial source.
  useEffect(() => {
    if (!rawUrl) {
      setVideoError('This stream has no playable URL.');
      return;
    }
    if (initialMode === 'remux') {
      void switchToRemux(initialTime);
    } else {
      setSource({mode: initialMode, requestT: 0, offset: 0});
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Probe in the background: exact duration, audio tracks, and whether this browser needs the fix.
  useEffect(() => {
    if (!rawUrl || compat === 'off') return;
    let cancelled = false;
    probeStream(rawUrl, requestHeaders)
      .then((p) => {
        if (!cancelled) setProbe(p);
      })
      .catch(() => {
        // Server couldn't read it (or no ffmpeg); native playback decides.
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rawUrl]);

  // Auto-fix: direct stream whose audio/container this browser can't decode (e.g. EAC3 in MP4 on Chrome).
  useEffect(() => {
    if (!probe || !source || source.mode === 'remux' || compat !== 'auto') return;
    const verdict = judgeCompatibility(probe, source.audioIndex);
    if (verdict.videoUnsupported) {
      showNotice(`${verdict.reason} may not play on this device — try an external player if the picture is blank.`);
    }
    if (verdict.needsRemux && probe.remuxable) {
      const v = videoRef.current;
      void switchToRemux(v ? absTime(v) : pendingDirectSeek.current, `Compatibility mode: fixing ${verdict.reason}`);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [probe, source?.mode]);

  const srcUrl = useMemo(() => {
    if (!source || !rawUrl) return undefined;
    if (source.mode === 'direct') return rawUrl;
    if (source.mode === 'passthrough') return passthroughUrl(rawUrl, {headers: requestHeaders});
    const opts = {headers: requestHeaders, start: source.requestT, audioIndex: source.audioIndex};
    return remuxFormat === 'hls' ? remuxHlsUrl(rawUrl, opts) : remuxMp4Url(rawUrl, opts);
  }, [source, rawUrl, requestHeaders, remuxFormat]);

  // ------------------------------------------------------------ subtitles

  const subtitleOffset = source?.mode === 'remux' ? source.offset : 0;
  const trackSrcs = useMemo(
    () =>
      tracks.map((t) => {
        if (t.vtt !== undefined) {
          const blob = new Blob([shiftVtt(t.vtt, -subtitleOffset * 1000)], {type: 'text/vtt'});
          return URL.createObjectURL(blob);
        }
        return subtitleVttUrl(t.url, -subtitleOffset);
      }),
    [tracks, subtitleOffset],
  );
  useEffect(
    () => () => {
      for (const u of trackSrcs) if (u.startsWith('blob:')) URL.revokeObjectURL(u);
    },
    [trackSrcs],
  );

  const applyTrackModes = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    for (let i = 0; i < v.textTracks.length; i++) {
      v.textTracks[i].mode = i === activeTrackIndex ? 'showing' : 'disabled';
    }
  }, [activeTrackIndex]);

  useEffect(() => {
    applyTrackModes();
    const timers = [150, 600, 1500].map((ms) => window.setTimeout(applyTrackModes, ms));
    const v = videoRef.current;
    v?.textTracks.addEventListener?.('addtrack', applyTrackModes);
    return () => {
      timers.forEach((t) => window.clearTimeout(t));
      v?.textTracks.removeEventListener?.('addtrack', applyTrackModes);
    };
  }, [applyTrackModes, trackSrcs, srcUrl]);

  const addTrack = (track: PlayerTrack) => {
    setTracks((prev) => {
      const updated = [...prev, track];
      setActiveTrackIndex(updated.length - 1);
      return updated;
    });
    setOpenMenu('none');
  };

  const handleUploadLocalSubtitle = async (file: File) => {
    try {
      const vtt = await convertSubtitleFile(file);
      addTrack({id: `local_${Date.now()}`, url: '', lang: 'custom', label: file.name, sourceAddon: 'This device', vtt});
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not load subtitle file');
    }
  };

  const handleAddSubtitleUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = customSubUrl.trim();
    if (!clean) return;
    addTrack({id: `url_${Date.now()}`, url: clean, lang: 'custom', label: 'Subtitle URL', sourceAddon: 'Custom'});
    setCustomSubUrl('');
  };

  // ------------------------------------------------------------ progress

  const saveProgress = useCallback(
    (final = false) => {
      const v = videoRef.current;
      const dur = live.current.duration;
      if (!v || !Number.isFinite(dur) || dur <= 0) return;
      const t = final ? dur : absTime(v);
      if (!final && t < 1) return;
      onProgressUpdate({
        id: meta.id,
        type: meta.type,
        name: meta.name,
        poster: meta.poster,
        background: meta.background || meta.poster,
        logo: meta.logo,
        episodeId: episode?.id,
        episodeTitle: episode?.title || episode?.name,
        season: episode?.season,
        episode: episode?.episode,
        currentTime: Math.min(t, dur),
        duration: dur,
        streamUrl: stream.url,
      });
    },
    [absTime, episode, meta, onProgressUpdate, stream.url],
  );

  useEffect(() => {
    const interval = window.setInterval(() => {
      const v = videoRef.current;
      if (v && !v.paused && !v.ended) saveProgress();
    }, PROGRESS_SAVE_MS);
    const onHide = () => {
      if (document.visibilityState === 'hidden') saveProgress();
    };
    const onPageHide = () => saveProgress();
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onPageHide);
    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onPageHide);
    };
  }, [saveProgress]);

  // ------------------------------------------------------------ playback controls

  useEffect(() => {
    if (videoRef.current) videoRef.current.playbackRate = speed;
  }, [speed, srcUrl]);

  const poke = useCallback(() => {
    setShowControls(true);
    setHideNonce((n) => n + 1);
  }, []);

  useEffect(() => {
    if (!showControls || !isPlaying || openMenu !== 'none') return;
    const t = window.setTimeout(() => setShowControls(false), 3500);
    return () => window.clearTimeout(t);
  }, [showControls, isPlaying, openMenu, hideNonce]);

  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
    }
    poke();
  }, [poke]);

  /** Seeks to an absolute source time; restarts the remux when the target isn't buffered. */
  const requestSeek = useCallback(
    (target: number) => {
      const v = videoRef.current;
      const s = live.current.source;
      if (!v || !s) return;
      const dur = live.current.duration;
      const t = Math.max(0, dur > 0 ? Math.min(target, dur - 1) : target);
      if (seekDebounce.current) window.clearTimeout(seekDebounce.current);

      if (s.mode !== 'remux') {
        v.currentTime = t;
        setCurrentTime(t);
        setScrubValue(null);
        return;
      }
      const rel = t - s.offset;
      const ranges = remuxFormat === 'hls' ? v.seekable : v.buffered;
      if (rel >= 0 && inRanges(ranges, rel)) {
        v.currentTime = rel;
        setCurrentTime(t);
        setScrubValue(null);
        return;
      }
      // Outside what's been remuxed so far: start a new remux at the target.
      setScrubValue(t);
      seekDebounce.current = window.setTimeout(() => {
        seekDebounce.current = null;
        void switchToRemux(t, undefined, s.audioIndex).then(() => setScrubValue(null));
      }, 450);
    },
    [remuxFormat, switchToRemux],
  );

  const seekBy = useCallback(
    (delta: number) => {
      const base = scrubValue ?? live.current.currentTime;
      requestSeek(base + delta);
      poke();
    },
    [poke, requestSeek, scrubValue],
  );

  const scrubTimer = useRef<number | null>(null);
  const onScrub = (value: number) => {
    setScrubValue(value);
    poke();
    if (scrubTimer.current) window.clearTimeout(scrubTimer.current);
    scrubTimer.current = window.setTimeout(() => requestSeek(value), 250);
  };

  const toggleFullscreen = async () => {
    const el = containerRef.current as (HTMLDivElement & {webkitRequestFullscreen?: () => void}) | null;
    const v = videoRef.current as (HTMLVideoElement & {webkitEnterFullscreen?: () => void}) | null;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }
      if (el?.requestFullscreen) {
        await el.requestFullscreen();
        const orientation = screen.orientation as ScreenOrientation & {lock?: (o: string) => Promise<void>};
        orientation?.lock?.('landscape').catch(() => {});
        return;
      }
      if (el?.webkitRequestFullscreen) {
        el.webkitRequestFullscreen();
        return;
      }
      v?.webkitEnterFullscreen?.(); // iPhone: native fullscreen player
    } catch {
      v?.webkitEnterFullscreen?.();
    }
  };

  const togglePiP = async () => {
    const v = videoRef.current as (HTMLVideoElement & {webkitSetPresentationMode?: (m: string) => void}) | null;
    if (!v) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else if (document.pictureInPictureEnabled) {
        await v.requestPictureInPicture();
      } else {
        v.webkitSetPresentationMode?.('picture-in-picture');
      }
    } catch {
      // PiP not allowed for this source
    }
  };

  useEffect(() => {
    const handler = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  const handleClose = useCallback(() => {
    saveProgress();
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    onClose();
  }, [onClose, saveProgress]);

  const playNext = useCallback(async () => {
    if (!onPlayNext || nextBusy) return;
    nextTriggered.current = true;
    setNextBusy(true);
    setUpNextCountdown(null);
    saveProgress(true);
    try {
      await onPlayNext();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not load the next episode');
      nextTriggered.current = false;
    } finally {
      setNextBusy(false);
    }
  }, [nextBusy, onPlayNext, saveProgress, showNotice]);

  // Keyboard shortcuts (desktop / tablets with keyboards).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if (e.key === ' ' || e.key === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'ArrowLeft') seekBy(-10);
      else if (e.key === 'ArrowRight') seekBy(10);
      else if (e.key === 'f') void toggleFullscreen();
      else if (e.key === 'm' && videoRef.current) {
        videoRef.current.muted = !videoRef.current.muted;
        setIsMuted(videoRef.current.muted);
      } else if (e.key === 'Escape' && !document.fullscreenElement) handleClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [togglePlay, seekBy, handleClose]);

  // Lock-screen / notification controls.
  useEffect(() => {
    if (!('mediaSession' in navigator)) return;
    const ms = navigator.mediaSession;
    try {
      ms.metadata = new MediaMetadata({
        title: episode ? `${episode.title || episode.name || `Episode ${episode.episode}`}` : meta.name,
        artist: episode ? `${meta.name} · S${episode.season ?? 1} E${episode.episode ?? 1}` : meta.releaseInfo || '',
        artwork: [meta.poster, meta.background].filter(Boolean).map((src) => ({src: src as string, sizes: '512x512'})),
      });
      ms.setActionHandler('play', () => videoRef.current?.play());
      ms.setActionHandler('pause', () => videoRef.current?.pause());
      ms.setActionHandler('seekbackward', () => seekBy(-10));
      ms.setActionHandler('seekforward', () => seekBy(10));
      ms.setActionHandler('seekto', (d) => {
        if (typeof d.seekTime === 'number') requestSeek(d.seekTime);
      });
      ms.setActionHandler('nexttrack', nextEpisode && onPlayNext ? () => void playNext() : null);
    } catch {
      // partial Media Session support
    }
    return () => {
      for (const a of ['play', 'pause', 'seekbackward', 'seekforward', 'seekto', 'nexttrack'] as MediaSessionAction[]) {
        try {
          ms.setActionHandler(a, null);
        } catch {
          // ignore
        }
      }
    };
  }, [episode, meta, nextEpisode, onPlayNext, playNext, requestSeek, seekBy]);

  // ------------------------------------------------------------ up next

  const remaining = duration > 0 ? duration - displayTime : Infinity;
  const showUpNext = Boolean(nextEpisode && onPlayNext && !upNextDismissed && remaining <= UP_NEXT_WINDOW_S);

  useEffect(() => {
    if (!showUpNext || !playbackSettings.autoPlayNext || nextTriggered.current) {
      setUpNextCountdown(null);
      return;
    }
    setUpNextCountdown((c) => c ?? UP_NEXT_COUNTDOWN_S);
  }, [showUpNext, playbackSettings.autoPlayNext]);

  useEffect(() => {
    if (upNextCountdown === null) return;
    if (upNextCountdown <= 0) {
      void playNext();
      return;
    }
    const t = window.setTimeout(() => setUpNextCountdown((c) => (c === null ? null : c - 1)), 1000);
    return () => window.clearTimeout(t);
  }, [upNextCountdown, playNext]);

  // ------------------------------------------------------------ video events

  const onVideoError = () => {
    const v = videoRef.current;
    const at = v ? absTime(v) : currentTime;
    const code = v?.error?.code;
    if (!source) return;
    if (source.mode !== 'remux' && compat !== 'off' && !triedRemux.current) {
      void switchToRemux(at, 'Direct playback failed — retrying in compatibility mode');
      return;
    }
    if (source.mode === 'direct' && !triedPassthrough.current) {
      triedPassthrough.current = true;
      switchToNative('passthrough', at);
      showNotice('Retrying through the server');
      return;
    }
    setLoading(false);
    setVideoError(
      source.mode === 'remux'
        ? 'The server could not prepare this stream. The link may have expired, or its video format is not supported in the browser.'
        : code === 4
          ? 'This browser cannot play this stream format.'
          : 'The stream could not be loaded.',
    );
  };

  const onTapSurface = (e: React.MouseEvent<HTMLDivElement>) => {
    if (openMenu !== 'none') {
      setOpenMenu('none');
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    const x = (e.clientX - rect.left) / Math.max(1, rect.width);
    const now = Date.now();
    const last = lastTap.current;
    if (last && now - last.t < 300 && Math.abs(x - last.x) < 0.2) {
      if (singleTapTimer.current) window.clearTimeout(singleTapTimer.current);
      lastTap.current = null;
      if (x < 0.38) {
        seekBy(-10);
        setTapFlash('back');
      } else if (x > 0.62) {
        seekBy(10);
        setTapFlash('fwd');
      } else {
        togglePlay();
      }
      window.setTimeout(() => setTapFlash(null), 450);
      return;
    }
    lastTap.current = {t: now, x};
    if (singleTapTimer.current) window.clearTimeout(singleTapTimer.current);
    singleTapTimer.current = window.setTimeout(() => {
      setShowControls((prev) => !prev);
      setHideNonce((n) => n + 1);
    }, 260);
  };

  // ------------------------------------------------------------ derived UI

  const externalLinks = useMemo(
    () => externalPlayerLinks(rawUrl, episode ? `${meta.name} S${episode.season}E${episode.episode}` : meta.name),
    [rawUrl, meta.name, episode],
  );
  const audioTracks = probe?.audio || [];
  const modeLabel =
    source?.mode === 'remux'
      ? `Compatibility · ${remuxFormat === 'hls' ? 'HLS' : 'fMP4'}`
      : source?.mode === 'passthrough'
        ? 'Server proxy'
        : stream.formatLabel || 'Direct';

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(rawUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      showNotice('Copy failed — long-press the link instead');
    }
  };

  const toggleCompat = () => {
    const v = videoRef.current;
    const at = v ? absTime(v) : currentTime;
    if (source?.mode === 'remux') {
      triedRemux.current = true; // don't bounce straight back on error
      switchToNative(requestHeaders || isMixedContent(rawUrl) ? 'passthrough' : 'direct', at);
      showNotice('Compatibility mode off');
    } else {
      void switchToRemux(at, 'Compatibility mode on — audio converted to AAC');
    }
  };

  const selectAudio = (index: number) => {
    const v = videoRef.current;
    void switchToRemux(v ? absTime(v) : currentTime, 'Switching audio track', index);
    setOpenMenu('none');
  };

  const subtitleSizeClass = `subs-${playbackSettings.subtitleSize || 'medium'}`;

  return (
    <div
      ref={containerRef}
      className={`fixed inset-0 z-50 bg-black select-none flex items-center justify-center overflow-hidden ${subtitleSizeClass} ${
        showControls ? '' : 'cursor-none'
      }`}
      onMouseMove={poke}
      onClick={onTapSurface}
    >
      <video
        ref={videoRef}
        src={srcUrl}
        playsInline
        autoPlay
        preload="auto"
        x-webkit-airplay="allow"
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          v.playbackRate = speed;
          if (source?.mode !== 'remux' && pendingDirectSeek.current > 0) {
            const target = pendingDirectSeek.current;
            pendingDirectSeek.current = 0;
            if (!Number.isFinite(v.duration) || target < v.duration - 5) v.currentTime = target;
          }
          setVideoError(null);
          applyTrackModes();
        }}
        onDurationChange={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setMediaDuration((source?.mode === 'remux' ? source.offset : 0) + d);
        }}
        onTimeUpdate={(e) => {
          if (scrubValue === null) setCurrentTime(absTime(e.currentTarget));
        }}
        onPlay={() => setIsPlaying(true)}
        onPlaying={() => setLoading(false)}
        onCanPlay={() => setLoading(false)}
        onWaiting={() => setLoading(true)}
        onPause={() => {
          setIsPlaying(false);
          saveProgress();
        }}
        onEnded={() => {
          setIsPlaying(false);
          saveProgress(true);
          if (nextEpisode && onPlayNext && playbackSettings.autoPlayNext && !nextTriggered.current) void playNext();
        }}
        onError={onVideoError}
        className="w-full h-full object-contain bg-black"
      >
        {tracks.map((track, idx) => (
          <track
            key={`${track.id}-${idx}-${subtitleOffset}`}
            kind="subtitles"
            src={trackSrcs[idx]}
            srcLang={(track.lang || 'en').slice(0, 3)}
            label={track.label || languageLabel(track.lang) || `Subtitle ${idx + 1}`}
            default={idx === activeTrackIndex}
          />
        ))}
      </video>

      {/* Double-tap seek feedback */}
      {tapFlash && (
        <div
          className={`pointer-events-none absolute inset-y-0 z-10 w-2/5 flex items-center justify-center bg-white/[0.06] ${
            tapFlash === 'back' ? 'left-0 rounded-r-[50%]' : 'right-0 rounded-l-[50%]'
          }`}
        >
          <div className="flex flex-col items-center gap-1 text-white">
            {tapFlash === 'back' ? <RotateCcw className="w-8 h-8" /> : <RotateCw className="w-8 h-8" />}
            <span className="text-xs font-semibold">10 seconds</span>
          </div>
        </div>
      )}

      {/* Buffering spinner */}
      {loading && !videoError && (
        <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center">
          <Loader2 className="w-12 h-12 text-white/85 animate-spin" />
        </div>
      )}

      {/* Transient notices */}
      {notice && (
        <div className="pointer-events-none absolute top-[calc(env(safe-area-inset-top)+4.5rem)] inset-x-0 z-40 flex justify-center px-4">
          <p className="max-w-md rounded-full bg-black/80 border border-white/10 px-4 py-2 text-xs font-medium text-zinc-100 text-center backdrop-blur-md">
            {notice}
          </p>
        </div>
      )}

      {/* Error recovery */}
      {videoError && (
        <div
          className="absolute inset-0 z-30 flex items-center justify-center bg-black/85 p-6"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="max-w-sm w-full rounded-3xl bg-[#141416] border border-white/10 p-6 text-center space-y-4">
            <p className="text-sm text-zinc-200 leading-relaxed">{videoError}</p>
            <div className="flex flex-col gap-2.5">
              {source?.mode !== 'remux' && (
                <button
                  type="button"
                  onClick={() => void switchToRemux(currentTime, 'Compatibility mode on')}
                  className="min-h-[44px] rounded-full bg-white text-black font-semibold text-sm hover:bg-zinc-200 transition"
                >
                  Try Compatibility Mode
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  if (source?.mode === 'remux') void switchToRemux(currentTime, undefined, source.audioIndex);
                  else switchToNative(source?.mode || 'direct', currentTime);
                }}
                className="min-h-[44px] rounded-full bg-white/10 text-white font-semibold text-sm hover:bg-white/15 transition"
              >
                Retry
              </button>
              {externalLinks.length > 0 && (
                <div className="pt-1 space-y-2">
                  <p className="text-[11px] uppercase tracking-wider text-zinc-500 font-semibold">Open in external player</p>
                  <div className="flex flex-wrap justify-center gap-2">
                    {externalLinks.map((l) => (
                      <a
                        key={l.id}
                        href={l.href}
                        onClick={() => saveProgress()}
                        className="min-h-[40px] px-4 rounded-full bg-white/[0.08] text-zinc-100 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-white/15"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        {l.label}
                      </a>
                    ))}
                  </div>
                </div>
              )}
              <button
                type="button"
                onClick={handleClose}
                className="min-h-[44px] rounded-full text-zinc-400 font-semibold text-sm hover:text-white transition"
              >
                Back to Streams
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Up next */}
      {showUpNext && nextEpisode && (
        <div
          className="absolute right-4 sm:right-6 bottom-[calc(env(safe-area-inset-bottom)+7.5rem)] z-30 w-72 max-w-[calc(100vw-2rem)] rounded-2xl bg-[#141416]/95 border border-white/10 p-3.5 shadow-2xl backdrop-blur-xl"
          onClick={(e) => e.stopPropagation()}
        >
          <p className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">Up next</p>
          <p className="text-sm font-semibold text-white mt-0.5 truncate">
            S{nextEpisode.season} · E{nextEpisode.episode}
            {nextEpisode.title || nextEpisode.name ? ` — ${nextEpisode.title || nextEpisode.name}` : ''}
          </p>
          <div className="flex items-center gap-2 mt-3">
            <button
              type="button"
              onClick={() => void playNext()}
              disabled={nextBusy}
              className="flex-1 min-h-[40px] rounded-full bg-white text-black text-xs font-bold inline-flex items-center justify-center gap-1.5 disabled:opacity-60"
            >
              {nextBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <SkipForward className="w-3.5 h-3.5" fill="currentColor" />}
              {upNextCountdown !== null && !nextBusy ? `Play in ${upNextCountdown}s` : 'Play now'}
            </button>
            <button
              type="button"
              onClick={() => {
                setUpNextDismissed(true);
                setUpNextCountdown(null);
              }}
              className="min-h-[40px] px-3 rounded-full bg-white/10 text-zinc-200 text-xs font-semibold"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Controls overlay */}
      <div
        className={`absolute inset-0 z-20 flex flex-col justify-between transition-opacity duration-200 ${
          showControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Top bar */}
        <div
          className="pt-safe px-3 sm:px-6 pb-8 bg-gradient-to-b from-black/85 via-black/45 to-transparent flex items-center justify-between gap-2"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={handleClose}
              aria-label="Exit player"
              className="w-11 h-11 rounded-full bg-black/50 backdrop-blur-md border border-white/10 text-white flex items-center justify-center hover:bg-white/15 transition shrink-0"
            >
              <ArrowLeft className="w-5 h-5" />
            </button>
            <div className="min-w-0">
              <h2 className="font-display text-sm sm:text-base font-bold text-white truncate">{meta.name}</h2>
              <p className="text-xs text-zinc-300 truncate">
                {episode
                  ? `S${episode.season ?? 1} · E${episode.episode ?? 1}${episode.title ? ` — ${episode.title}` : ''}`
                  : modeLabel}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {compat !== 'off' && (
              <button
                type="button"
                onClick={toggleCompat}
                title="Fix audio / compatibility mode"
                aria-pressed={source?.mode === 'remux'}
                className={`min-h-[40px] px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition ${
                  source?.mode === 'remux'
                    ? 'bg-[#2a1215] border-red-500/40 text-red-300'
                    : 'bg-black/50 border-white/10 text-zinc-200 hover:bg-white/10'
                }`}
              >
                <Wand2 className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Fix Audio</span>
              </button>
            )}
            {audioTracks.length > 1 && (
              <button
                type="button"
                onClick={() => setOpenMenu((m) => (m === 'audio' ? 'none' : 'audio'))}
                aria-label="Audio tracks"
                className="min-h-[40px] px-3 rounded-full bg-black/50 border border-white/10 text-white inline-flex items-center gap-1.5 hover:bg-white/10 transition"
              >
                <AudioLines className="w-4 h-4" />
              </button>
            )}
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'speed' ? 'none' : 'speed'))}
              aria-label="Playback speed"
              className="min-h-[40px] px-3 rounded-full bg-black/50 border border-white/10 text-xs font-semibold text-white inline-flex items-center gap-1.5 hover:bg-white/10 transition tabular-nums"
            >
              <Gauge className="w-3.5 h-3.5" />
              {speed}x
            </button>
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'subtitles' ? 'none' : 'subtitles'))}
              aria-label="Subtitles"
              className={`min-h-[40px] px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition ${
                activeTrackIndex >= 0 ? 'bg-white text-black border-white' : 'bg-black/50 border-white/10 text-white hover:bg-white/10'
              }`}
            >
              <Subtitles className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'external' ? 'none' : 'external'))}
              aria-label="Open in external player"
              className="min-h-[40px] px-3 rounded-full bg-black/50 border border-white/10 text-white inline-flex items-center hover:bg-white/10 transition"
            >
              <ExternalLink className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Center controls */}
        <div className="flex items-center justify-center gap-8 sm:gap-12" onClick={(e) => e.stopPropagation()}>
          <button
            type="button"
            onClick={() => seekBy(-10)}
            aria-label="Rewind 10 seconds"
            className="w-14 h-14 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-white flex items-center justify-center hover:bg-white/15 active:scale-95 transition"
          >
            <RotateCcw className="w-6 h-6" />
          </button>
          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="w-[72px] h-[72px] rounded-full bg-white text-black flex items-center justify-center shadow-2xl hover:bg-zinc-200 active:scale-95 transition"
          >
            {isPlaying ? <Pause className="w-8 h-8" fill="currentColor" /> : <Play className="w-8 h-8 ml-1" fill="currentColor" />}
          </button>
          <button
            type="button"
            onClick={() => seekBy(10)}
            aria-label="Forward 10 seconds"
            className="w-14 h-14 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-white flex items-center justify-center hover:bg-white/15 active:scale-95 transition"
          >
            <RotateCw className="w-6 h-6" />
          </button>
        </div>

        {/* Bottom bar */}
        <div
          className="pb-safe px-4 sm:px-6 pt-8 bg-gradient-to-t from-black/90 via-black/55 to-transparent space-y-2"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono text-zinc-200 tabular-nums w-16 text-right">
              {formatDurationTimestamp(displayTime)}
            </span>
            <input
              type="range"
              min={0}
              max={duration > 0 ? duration : Math.max(displayTime + 1, 1)}
              step={1}
              value={Math.min(displayTime, duration > 0 ? duration : displayTime)}
              onChange={(e) => onScrub(Number(e.target.value))}
              disabled={!(duration > 0)}
              aria-label="Seek"
              className="flex-1 h-6 accent-red-600 cursor-pointer touch-none disabled:opacity-50"
            />
            <span className="text-xs font-mono text-zinc-400 tabular-nums w-16">
              {duration > 0 ? `-${formatDurationTimestamp(Math.max(0, duration - displayTime))}` : '--:--'}
            </span>
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  const v = videoRef.current;
                  if (!v) return;
                  v.muted = !v.muted;
                  setIsMuted(v.muted);
                }}
                aria-label={isMuted ? 'Unmute' : 'Mute'}
                className="w-10 h-10 rounded-full flex items-center justify-center text-zinc-200 hover:text-white hover:bg-white/10 transition"
              >
                {isMuted || volume === 0 ? <VolumeX className="w-5 h-5" /> : <Volume2 className="w-5 h-5" />}
              </button>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={isMuted ? 0 : volume}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setVolume(val);
                  setIsMuted(val === 0);
                  if (videoRef.current) {
                    videoRef.current.volume = val;
                    videoRef.current.muted = val === 0;
                  }
                }}
                aria-label="Volume"
                className="hidden sm:block w-24 h-1 accent-white cursor-pointer"
              />
              <span className="hidden sm:inline text-[11px] text-zinc-500 ml-2">{modeLabel}</span>
            </div>

            <div className="flex items-center gap-1">
              {nextEpisode && onPlayNext && (
                <button
                  type="button"
                  onClick={() => void playNext()}
                  disabled={nextBusy}
                  className="min-h-[40px] px-3 rounded-full flex items-center gap-1.5 text-xs font-semibold text-zinc-100 hover:bg-white/10 transition disabled:opacity-50"
                >
                  {nextBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <SkipForward className="w-4 h-4" />}
                  Next
                </button>
              )}
              <button
                type="button"
                onClick={togglePiP}
                aria-label="Picture in Picture"
                className="w-10 h-10 rounded-full flex items-center justify-center text-zinc-200 hover:text-white hover:bg-white/10 transition"
              >
                <PictureInPicture2 className="w-5 h-5" />
              </button>
              <button
                type="button"
                onClick={() => void toggleFullscreen()}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                className="w-10 h-10 rounded-full flex items-center justify-center text-zinc-200 hover:text-white hover:bg-white/10 transition"
              >
                {isFullscreen ? <Minimize className="w-5 h-5" /> : <Maximize className="w-5 h-5" />}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Menus */}
      {openMenu !== 'none' && (
        <div
          className="absolute top-[calc(env(safe-area-inset-top)+4rem)] right-3 sm:right-6 z-40 w-80 max-w-[calc(100vw-1.5rem)] max-h-[70vh] overflow-y-auto rounded-3xl bg-[#141416]/95 backdrop-blur-xl border border-white/10 p-3 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between px-2 pb-2">
            <h3 className="text-sm font-bold text-white">
              {openMenu === 'speed'
                ? 'Playback Speed'
                : openMenu === 'audio'
                  ? 'Audio'
                  : openMenu === 'external'
                    ? 'External Player'
                    : 'Subtitles'}
            </h3>
            <button
              type="button"
              onClick={() => setOpenMenu('none')}
              aria-label="Close menu"
              className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {openMenu === 'speed' && (
            <div className="grid grid-cols-4 gap-1.5">
              {SPEED_OPTIONS.map((opt) => (
                <button
                  key={opt}
                  type="button"
                  onClick={() => {
                    setSpeed(opt);
                    setOpenMenu('none');
                  }}
                  className={`min-h-[42px] rounded-xl text-sm font-semibold tabular-nums transition ${
                    speed === opt ? 'bg-white text-black' : 'bg-black/40 text-zinc-200 hover:bg-white/10'
                  }`}
                >
                  {opt}x
                </button>
              ))}
            </div>
          )}

          {openMenu === 'audio' && (
            <div className="space-y-1.5">
              {audioTracks.map((a, i) => {
                const current =
                  source?.audioIndex !== undefined ? source.audioIndex === a.index : a.default || (i === 0 && !audioTracks.some((x) => x.default));
                return (
                  <button
                    key={a.index}
                    type="button"
                    onClick={() => selectAudio(a.index)}
                    className={`w-full text-left px-3 py-2.5 rounded-xl text-xs transition ${
                      current ? 'bg-white text-black font-semibold' : 'text-zinc-200 hover:bg-white/10'
                    }`}
                  >
                    <span className="block truncate">
                      {a.title || languageLabel(a.language) || `Track ${i + 1}`}
                    </span>
                    <span className="text-[10px] opacity-70 uppercase">
                      {a.codec} · {a.channels > 2 ? `${a.channels - 1}.1` : a.channels === 1 ? 'mono' : 'stereo'}
                    </span>
                  </button>
                );
              })}
              <p className="px-2 pt-1 text-[11px] text-zinc-500">Switching tracks uses compatibility mode.</p>
            </div>
          )}

          {openMenu === 'external' && (
            <div className="space-y-2">
              {externalLinks.length > 0 ? (
                <div className="grid grid-cols-2 gap-1.5">
                  {externalLinks.map((l) => (
                    <a
                      key={l.id}
                      href={l.href}
                      onClick={() => {
                        videoRef.current?.pause();
                        saveProgress();
                      }}
                      className="min-h-[44px] rounded-xl bg-black/40 text-zinc-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-white/10"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                      {l.label}
                    </a>
                  ))}
                </div>
              ) : (
                <p className="px-2 text-xs text-zinc-400">No external player links for this stream.</p>
              )}
              <button
                type="button"
                onClick={() => void copyLink()}
                className="w-full min-h-[44px] rounded-xl bg-white/[0.06] text-zinc-100 text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-white/10"
              >
                <Copy className="w-3.5 h-3.5" />
                {copied ? 'Copied' : 'Copy stream link'}
              </button>
            </div>
          )}

          {openMenu === 'subtitles' && (
            <div className="space-y-3">
              <div className="space-y-1">
                <button
                  type="button"
                  onClick={() => {
                    setActiveTrackIndex(-1);
                    setOpenMenu('none');
                  }}
                  className={`w-full text-left px-3 py-2 rounded-xl text-xs font-medium transition ${
                    activeTrackIndex === -1 ? 'bg-white text-black font-semibold' : 'text-zinc-300 hover:bg-white/10'
                  }`}
                >
                  Off
                </button>
                {tracks.map((track, idx) => (
                  <button
                    key={`${track.id}-${idx}`}
                    type="button"
                    onClick={() => {
                      setActiveTrackIndex(idx);
                      setOpenMenu('none');
                    }}
                    className={`w-full text-left px-3 py-2 rounded-xl text-xs transition ${
                      activeTrackIndex === idx ? 'bg-white text-black font-semibold' : 'text-zinc-200 hover:bg-white/10'
                    }`}
                  >
                    <span className="block truncate">
                      {track.label && track.label !== track.lang
                        ? track.label
                        : languageLabel(track.lang) || `Track ${idx + 1}`}
                    </span>
                    {track.sourceAddon && <span className="text-[10px] opacity-70">{track.sourceAddon}</span>}
                  </button>
                ))}
              </div>

              <form onSubmit={handleAddSubtitleUrl} className="pt-2 border-t border-white/10 space-y-2">
                <input
                  type="url"
                  value={customSubUrl}
                  onChange={(e) => setCustomSubUrl(e.target.value)}
                  placeholder="Paste .srt / .vtt / .ass URL…"
                  className="w-full min-h-[40px] px-3 rounded-xl bg-black border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none"
                />
                <div className="flex items-center gap-2">
                  <button
                    type="submit"
                    disabled={!customSubUrl.trim()}
                    className="flex-1 min-h-[38px] rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-45"
                  >
                    Load URL
                  </button>
                  <label className="min-h-[38px] px-3 rounded-xl bg-white/10 text-xs font-semibold text-zinc-200 hover:bg-white/15 cursor-pointer inline-flex items-center gap-1.5">
                    <Upload className="w-3.5 h-3.5" />
                    File
                    <input
                      type="file"
                      accept=".srt,.vtt,.ass,.ssa,text/vtt,application/x-subrip"
                      className="hidden"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        if (file) void handleUploadLocalSubtitle(file);
                        e.target.value = '';
                      }}
                    />
                  </label>
                </div>
              </form>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
