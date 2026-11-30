import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowLeft,
  Gauge,
  Maximize,
  Minimize,
  Pause,
  PictureInPicture2,
  Play,
  RotateCcw,
  RotateCw,
  Shield,
  Subtitles,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  buildVideoStreamUrl,
  buildVttSubtitleUrl,
  formatDurationTimestamp,
} from '../services/stremioClient';
import type {
  PlaybackSettings,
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
  initialTime?: number;
  playbackSettings: PlaybackSettings;
  onProgressUpdate: (entry: Omit<WatchProgressItem, 'updatedAt' | 'isStarter'>) => void;
  onClose: () => void;
}

const SPEED_OPTIONS = [0.5, 0.75, 1, 1.25, 1.5, 2];

function convertClientSrtToVtt(text: string): string {
  const cleaned = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n').trim();
  if (/^WEBVTT/i.test(cleaned)) return cleaned;
  const lines = cleaned.split('\n');
  const out: string[] = ['WEBVTT', ''];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const next = lines[i + 1] ?? '';
    if (/^\d+$/.test(line.trim()) && /-->/.test(next)) continue;
    out.push(/-->/.test(line) ? line.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2') : line);
  }
  return out.join('\n');
}

export const VideoPlayer: React.FC<VideoPlayerProps> = ({
  meta,
  stream,
  subtitles: initialSubtitles,
  episode,
  initialTime = 0,
  playbackSettings,
  onProgressUpdate,
  onClose,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const hideTimerRef = useRef<number | null>(null);

  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(initialTime);
  const [duration, setDuration] = useState(0);
  const [isMuted, setIsMuted] = useState(false);
  const [volume, setVolume] = useState(1);
  const [speed, setSpeed] = useState(playbackSettings.defaultSpeed || 1);
  const [useProxy, setUseProxy] = useState(playbackSettings.proxyStreamsByDefault);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [showControls, setShowControls] = useState(true);
  const [openMenu, setOpenMenu] = useState<'none' | 'speed' | 'subtitles'>('none');
  const [videoError, setVideoError] = useState<string | null>(null);

  const [tracks, setTracks] = useState<StremioSubtitleTrack[]>(initialSubtitles);
  const [activeTrackIndex, setActiveTrackIndex] = useState<number>(() => {
    if (initialSubtitles.length === 0) return -1;
    const pref = playbackSettings.defaultSubtitleLang.toLowerCase();
    const matchIdx = initialSubtitles.findIndex((t) =>
      (t.lang || '').toLowerCase().startsWith(pref),
    );
    return matchIdx >= 0 ? matchIdx : -1;
  });
  const [customSubUrl, setCustomSubUrl] = useState('');

  const resolvedVideoSrc = useMemo(
    () => buildVideoStreamUrl(stream.url || '', useProxy),
    [stream.url, useProxy],
  );

  // Sync playbackRate
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.playbackRate = speed;
    }
  }, [speed]);

  // Sync active subtitle track mode on native <video> element
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;
    const applyTrackModes = () => {
      for (let i = 0; i < video.textTracks.length; i++) {
        video.textTracks[i].mode = i === activeTrackIndex ? 'showing' : 'hidden';
      }
    };
    applyTrackModes();
    const timer = window.setTimeout(applyTrackModes, 250);
    return () => window.clearTimeout(timer);
  }, [activeTrackIndex, tracks]);

  // Auto-hide controls
  const scheduleHideControls = () => {
    if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    setShowControls(true);
    if (isPlaying && openMenu === 'none') {
      hideTimerRef.current = window.setTimeout(() => {
        setShowControls(false);
      }, 3500);
    }
  };

  useEffect(() => {
    scheduleHideControls();
    return () => {
      if (hideTimerRef.current) window.clearTimeout(hideTimerRef.current);
    };
  }, [isPlaying, openMenu]);

  // Persist watch progress helper
  const saveProgress = (time: number, dur: number) => {
    if (!Number.isFinite(dur) || dur <= 0) return;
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
      currentTime: time,
      duration: dur,
      streamUrl: stream.url,
    });
  };

  // Periodic watch progress save
  useEffect(() => {
    const interval = window.setInterval(() => {
      const v = videoRef.current;
      if (v && v.duration > 0 && !v.paused) {
        saveProgress(v.currentTime, v.duration);
      }
    }, 5000);
    return () => window.clearInterval(interval);
  }, [meta.id, episode?.id]);

  // Listen for fullscreen changes
  useEffect(() => {
    const handler = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', handler);
    return () => document.removeEventListener('fullscreenchange', handler);
  }, []);

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) {
      v.play().catch(() => {});
    } else {
      v.pause();
      saveProgress(v.currentTime, v.duration);
    }
    scheduleHideControls();
  };

  const seekBy = (deltaSeconds: number) => {
    const v = videoRef.current;
    if (!v) return;
    v.currentTime = Math.max(0, Math.min(v.duration || 0, v.currentTime + deltaSeconds));
    setCurrentTime(v.currentTime);
    scheduleHideControls();
  };

  const toggleFullscreen = async () => {
    if (!containerRef.current) return;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await containerRef.current.requestFullscreen();
      }
    } catch {
      // iOS Safari handles native video fullscreen fallback via webkitEnterFullscreen
      const v = videoRef.current as HTMLVideoElement & {webkitEnterFullscreen?: () => void};
      if (v?.webkitEnterFullscreen) {
        v.webkitEnterFullscreen();
      }
    }
  };

  const togglePiP = async () => {
    const v = videoRef.current;
    if (!v || !document.pictureInPictureEnabled) return;
    try {
      if (document.pictureInPictureElement) {
        await document.exitPictureInPicture();
      } else {
        await v.requestPictureInPicture();
      }
    } catch {
      // ignore PiP errors
    }
  };

  const handleUploadLocalSubtitle = async (file: File) => {
    const raw = await file.text();
    const vtt = convertClientSrtToVtt(raw);
    const blob = new Blob([vtt], {type: 'text/vtt'});
    const blobUrl = URL.createObjectURL(blob);
    const nextTrack: StremioSubtitleTrack = {
      id: `local_${Date.now()}`,
      url: blobUrl,
      lang: 'custom',
      label: file.name,
      sourceAddon: 'Local File',
    };
    setTracks((prev) => {
      const updated = [...prev, nextTrack];
      setActiveTrackIndex(updated.length - 1);
      return updated;
    });
    setOpenMenu('none');
  };

  const handleAddSubtitleUrl = (e: React.FormEvent) => {
    e.preventDefault();
    const clean = customSubUrl.trim();
    if (!clean) return;
    const nextTrack: StremioSubtitleTrack = {
      id: `url_${Date.now()}`,
      url: clean,
      lang: 'custom',
      label: 'External Subtitle URL',
      sourceAddon: 'Custom',
    };
    setTracks((prev) => {
      const updated = [...prev, nextTrack];
      setActiveTrackIndex(updated.length - 1);
      return updated;
    });
    setCustomSubUrl('');
    setOpenMenu('none');
  };

  const handleClose = () => {
    const v = videoRef.current;
    if (v && v.duration > 0) {
      saveProgress(v.currentTime, v.duration);
    }
    onClose();
  };

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-50 bg-black select-none flex items-center justify-center overflow-hidden"
      onMouseMove={scheduleHideControls}
      onClick={() => {
        if (openMenu !== 'none') {
          setOpenMenu('none');
        } else {
          setShowControls((prev) => !prev);
        }
      }}
    >
      <video
        ref={videoRef}
        src={resolvedVideoSrc}
        playsInline
        autoPlay
        crossOrigin="anonymous"
        onLoadedMetadata={(e) => {
          const v = e.currentTarget;
          setDuration(v.duration || 0);
          v.playbackRate = speed;
          if (initialTime > 0 && initialTime < (v.duration || 0) - 5) {
            v.currentTime = initialTime;
          }
          setVideoError(null);
        }}
        onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => {
          const v = videoRef.current;
          if (v) saveProgress(v.duration, v.duration);
          setIsPlaying(false);
        }}
        onError={() => {
          setVideoError(
            useProxy
              ? 'Unable to decode or reach this video stream in the browser.'
              : 'Direct playback failed (often due to missing CORS headers). Try enabling Stream Proxy.',
          );
        }}
        className="w-full h-full object-contain bg-black"
      >
        {tracks.map((track, idx) => (
          <track
            key={`${track.id}-${idx}`}
            kind="subtitles"
            src={buildVttSubtitleUrl(track.url)}
            srcLang={track.lang || 'en'}
            label={track.label || track.lang || `Subtitle ${idx + 1}`}
            default={idx === activeTrackIndex}
          />
        ))}
      </video>

      {/* Error Recovery Overlay */}
      {videoError && (
        <div
          className="absolute inset-0 z-30 flex items-center justify-center bg-black/85 p-6"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="max-w-sm w-full rounded-3xl bg-[#141416] border border-white/10 p-6 text-center space-y-4">
            <p className="text-sm text-zinc-200 leading-relaxed">{videoError}</p>
            <div className="flex flex-col gap-2.5">
              {!useProxy && (
                <button
                  type="button"
                  onClick={() => {
                    setVideoError(null);
                    setUseProxy(true);
                  }}
                  className="min-h-[44px] rounded-full bg-white text-black font-semibold text-sm hover:bg-zinc-200 transition"
                >
                  Retry via Backend Stream Proxy
                </button>
              )}
              <button
                type="button"
                onClick={handleClose}
                className="min-h-[44px] rounded-full bg-white/10 text-white font-semibold text-sm hover:bg-white/15 transition"
              >
                Back to Streams
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Custom Cinema Controls Overlay */}
      <div
        className={`absolute inset-0 z-20 flex flex-col justify-between transition-opacity duration-200 ${
          showControls ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      >
        {/* Top Bar */}
        <div
          className="pt-safe px-4 sm:px-6 pb-8 bg-gradient-to-b from-black/85 via-black/45 to-transparent flex items-center justify-between gap-3"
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
              <h2 className="font-display text-sm sm:text-base font-bold text-white truncate">
                {meta.name}
              </h2>
              <p className="text-xs text-zinc-300 truncate">
                {episode
                  ? `S${episode.season ?? 1} · E${episode.episode ?? 1}${
                      episode.title ? ` — ${episode.title}` : ''
                    }`
                  : stream.formatLabel || 'Native Player'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setUseProxy((p) => !p)}
              title="Toggle backend CORS stream proxy"
              className={`min-h-[40px] px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition ${
                useProxy
                  ? 'bg-[#2a1215] border-red-500/40 text-red-400'
                  : 'bg-black/50 border-white/10 text-zinc-200 hover:bg-white/10'
              }`}
            >
              <Shield className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Proxy</span>
            </button>

            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'speed' ? 'none' : 'speed'))}
              className="min-h-[40px] px-3 rounded-full bg-black/50 border border-white/10 text-xs font-semibold text-white inline-flex items-center gap-1.5 hover:bg-white/10 transition tabular-nums"
            >
              <Gauge className="w-3.5 h-3.5" />
              {speed}x
            </button>

            <button
              type="button"
              onClick={() => setOpenMenu((m) => (m === 'subtitles' ? 'none' : 'subtitles'))}
              className={`min-h-[40px] px-3 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition ${
                activeTrackIndex >= 0
                  ? 'bg-white text-black border-white'
                  : 'bg-black/50 border-white/10 text-white hover:bg-white/10'
              }`}
            >
              <Subtitles className="w-4 h-4" />
              <span className="hidden sm:inline">CC</span>
            </button>
          </div>
        </div>

        {/* Center Play / Seek Controls */}
        <div
          className="flex items-center justify-center gap-8 sm:gap-12"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={() => seekBy(-10)}
            aria-label="Rewind 10 seconds"
            className="w-13 h-13 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-white flex items-center justify-center hover:bg-white/15 active:scale-95 transition"
          >
            <RotateCcw className="w-6 h-6" />
          </button>

          <button
            type="button"
            onClick={togglePlay}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="w-16 h-16 rounded-full bg-white text-black flex items-center justify-center shadow-2xl hover:bg-zinc-200 active:scale-95 transition"
          >
            {isPlaying ? (
              <Pause className="w-7 h-7" fill="currentColor" />
            ) : (
              <Play className="w-7 h-7 ml-0.5" fill="currentColor" />
            )}
          </button>

          <button
            type="button"
            onClick={() => seekBy(10)}
            aria-label="Forward 10 seconds"
            className="w-13 h-13 rounded-full bg-black/55 backdrop-blur-md border border-white/15 text-white flex items-center justify-center hover:bg-white/15 active:scale-95 transition"
          >
            <RotateCw className="w-6 h-6" />
          </button>
        </div>

        {/* Bottom Scrubber & Utility Bar */}
        <div
          className="pb-safe px-4 sm:px-6 pt-8 bg-gradient-to-t from-black/90 via-black/55 to-transparent space-y-2.5"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono text-zinc-200 tabular-nums w-14 text-right">
              {formatDurationTimestamp(currentTime)}
            </span>
            <input
              type="range"
              min={0}
              max={duration || 100}
              step={0.5}
              value={Math.min(currentTime, duration || 100)}
              onChange={(e) => {
                const next = Number(e.target.value);
                setCurrentTime(next);
                if (videoRef.current) videoRef.current.currentTime = next;
              }}
              aria-label="Seek timeline"
              className="flex-1 h-1.5 accent-red-600 cursor-pointer"
            />
            <span className="text-xs font-mono text-zinc-400 tabular-nums w-14">
              {formatDurationTimestamp(duration)}
            </span>
          </div>

          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  const next = !isMuted;
                  setIsMuted(next);
                  if (videoRef.current) videoRef.current.muted = next;
                }}
                aria-label={isMuted ? 'Unmute' : 'Mute'}
                className="w-10 h-10 rounded-full flex items-center justify-center text-zinc-200 hover:text-white hover:bg-white/10 transition"
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="w-5 h-5" />
                ) : (
                  <Volume2 className="w-5 h-5" />
                )}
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
            </div>

            <div className="flex items-center gap-1.5">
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
                onClick={toggleFullscreen}
                aria-label={isFullscreen ? 'Exit fullscreen' : 'Enter fullscreen'}
                className="w-10 h-10 rounded-full flex items-center justify-center text-zinc-200 hover:text-white hover:bg-white/10 transition"
              >
                {isFullscreen ? (
                  <Minimize className="w-5 h-5" />
                ) : (
                  <Maximize className="w-5 h-5" />
                )}
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Playback Speed Menu */}
      {openMenu === 'speed' && (
        <div
          className="absolute top-16 right-4 sm:right-6 z-40 w-44 rounded-2xl bg-[#141416]/95 backdrop-blur-xl border border-white/10 p-2 shadow-2xl"
          onClick={(e) => e.stopPropagation()}
        >
          <p className="px-3 py-1.5 text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
            Playback Speed
          </p>
          {SPEED_OPTIONS.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => {
                setSpeed(opt);
                setOpenMenu('none');
              }}
              className={`w-full text-left px-3 py-2 rounded-xl text-sm font-medium tabular-nums transition ${
                speed === opt ? 'bg-white text-black' : 'text-zinc-200 hover:bg-white/10'
              }`}
            >
              {opt}x {opt === 1 ? '(Normal)' : ''}
            </button>
          ))}
        </div>
      )}

      {/* Subtitles Menu (.srt / .vtt) */}
      {openMenu === 'subtitles' && (
        <div
          className="absolute top-16 right-4 sm:right-6 z-40 w-80 max-w-[calc(100vw-2rem)] rounded-3xl bg-[#141416]/95 backdrop-blur-xl border border-white/10 p-4 shadow-2xl space-y-3"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white">Subtitles (.srt / .vtt)</h3>
            <button
              type="button"
              onClick={() => setOpenMenu('none')}
              className="w-8 h-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
            <button
              type="button"
              onClick={() => {
                setActiveTrackIndex(-1);
                setOpenMenu('none');
              }}
              className={`w-full text-left px-3 py-2 rounded-xl text-xs font-medium transition ${
                activeTrackIndex === -1
                  ? 'bg-white text-black font-semibold'
                  : 'text-zinc-300 hover:bg-white/10'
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
                  activeTrackIndex === idx
                    ? 'bg-white text-black font-semibold'
                    : 'text-zinc-200 hover:bg-white/10'
                }`}
              >
                <span className="block truncate">
                  {track.label || track.lang?.toUpperCase() || `Track ${idx + 1}`}
                </span>
                {track.sourceAddon && (
                  <span className="text-[10px] opacity-70">{track.sourceAddon}</span>
                )}
              </button>
            ))}
          </div>

          <form onSubmit={handleAddSubtitleUrl} className="pt-2 border-t border-white/10 space-y-2">
            <input
              type="url"
              value={customSubUrl}
              onChange={(e) => setCustomSubUrl(e.target.value)}
              placeholder="Paste .srt or .vtt URL…"
              className="w-full min-h-[38px] px-3 rounded-xl bg-black border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none"
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                disabled={!customSubUrl.trim()}
                className="flex-1 min-h-[36px] rounded-xl bg-white text-black text-xs font-semibold hover:bg-zinc-200 disabled:opacity-45"
              >
                Load URL
              </button>
              <label className="min-h-[36px] px-3 rounded-xl bg-white/10 text-xs font-semibold text-zinc-200 hover:bg-white/15 cursor-pointer inline-flex items-center gap-1.5">
                <Upload className="w-3.5 h-3.5" />
                File
                <input
                  type="file"
                  accept=".srt,.vtt,text/vtt,application/x-subrip"
                  className="hidden"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    if (file) handleUploadLocalSubtitle(file);
                  }}
                />
              </label>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};
