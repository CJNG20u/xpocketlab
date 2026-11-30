import React, {useEffect, useMemo, useState} from 'react';
import {
  Bookmark,
  Check,
  ExternalLink,
  Film,
  Loader2,
  Play,
  Plus,
  Settings,
  Subtitles,
  X,
} from 'lucide-react';
import {
  addonSupportsResource,
  fetchMeta,
  fetchStreams,
  fetchSubtitles,
} from '../services/stremioClient';
import type {
  InstalledAddon,
  StremioMeta,
  StremioStream,
  StremioSubtitleTrack,
  StremioVideo,
} from '../types/stremio';
import {MediaArtwork} from './MediaArtwork';

interface DetailsSheetProps {
  initialMeta: StremioMeta;
  addons: InstalledAddon[];
  prioritizeMp4: boolean;
  inLibrary: boolean;
  initialEpisodeId?: string;
  onToggleLibrary: (meta: StremioMeta) => void;
  onPlayStream: (params: {
    meta: StremioMeta;
    stream: StremioStream;
    subtitles: StremioSubtitleTrack[];
    episode?: StremioVideo;
  }) => void;
  onOpenAddonsSettings: () => void;
  onClose: () => void;
}

const SAMPLE_CC_STREAMS: Array<{label: string; url: string; subtitleUrl?: string}> = [
  {
    label: 'Sintel (1080p MP4 · Blender Foundation)',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/Sintel.mp4',
  },
  {
    label: 'Big Buck Bunny (1080p MP4 · Blender Foundation)',
    url: 'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4',
  },
];

export const DetailsSheet: React.FC<DetailsSheetProps> = ({
  initialMeta,
  addons,
  prioritizeMp4,
  inLibrary,
  initialEpisodeId,
  onToggleLibrary,
  onPlayStream,
  onOpenAddonsSettings,
  onClose,
}) => {
  const [meta, setMeta] = useState<StremioMeta>(initialMeta);
  const [loadingMeta, setLoadingMeta] = useState(true);
  const [selectedSeason, setSelectedSeason] = useState<number>(1);
  const [selectedEpisode, setSelectedEpisode] = useState<StremioVideo | null>(null);

  const [streams, setStreams] = useState<StremioStream[]>([]);
  const [subtitles, setSubtitles] = useState<StremioSubtitleTrack[]>([]);
  const [loadingStreams, setLoadingStreams] = useState(false);
  const [customStreamUrl, setCustomStreamUrl] = useState('');
  const [showDirectInput, setShowDirectInput] = useState(false);

  const hasStreamAddon = useMemo(
    () =>
      addons.some(
        (a) => a.enabled && addonSupportsResource(a.manifest, 'stream', meta.type, meta.id),
      ),
    [addons, meta.type, meta.id],
  );

  // Fetch full meta
  useEffect(() => {
    let cancelled = false;
    setLoadingMeta(true);
    fetchMeta(addons, initialMeta.type, initialMeta.id)
      .then((full) => {
        if (cancelled) return;
        if (full) {
          setMeta(full);
          if (full.type === 'series' && Array.isArray(full.videos) && full.videos.length > 0) {
            const epMatch = initialEpisodeId
              ? full.videos.find((v) => v.id === initialEpisodeId)
              : undefined;
            const firstRegular =
              epMatch ||
              full.videos.find((v) => (v.season ?? 0) > 0) ||
              full.videos[0];
            if (firstRegular) {
              setSelectedSeason(firstRegular.season ?? 1);
              setSelectedEpisode(firstRegular);
            }
          }
        }
      })
      .finally(() => {
        if (!cancelled) setLoadingMeta(false);
      });

    return () => {
      cancelled = true;
    };
  }, [addons, initialMeta.id, initialMeta.type, initialEpisodeId]);

  const targetPlayId = useMemo(() => {
    if (meta.type === 'series') {
      return selectedEpisode?.id || meta.behaviorHints?.defaultVideoId || meta.id;
    }
    return meta.id;
  }, [meta.id, meta.type, meta.behaviorHints?.defaultVideoId, selectedEpisode?.id]);

  // Fetch streams & subtitles for target item/episode
  useEffect(() => {
    if (meta.type === 'series' && loadingMeta && !selectedEpisode) return;
    let cancelled = false;
    setLoadingStreams(true);

    Promise.all([
      fetchStreams(addons, meta.type, targetPlayId, prioritizeMp4),
      fetchSubtitles(addons, meta.type, targetPlayId),
    ])
      .then(([foundStreams, foundSubs]) => {
        if (cancelled) return;
        setStreams(foundStreams);
        setSubtitles(foundSubs);
      })
      .finally(() => {
        if (!cancelled) setLoadingStreams(false);
      });

    return () => {
      cancelled = true;
    };
  }, [addons, meta.type, targetPlayId, prioritizeMp4, loadingMeta, selectedEpisode]);

  const seasons = useMemo(() => {
    if (!meta.videos || meta.videos.length === 0) return [];
    const set = new Set<number>();
    for (const v of meta.videos) {
      if (typeof v.season === 'number') set.add(v.season);
    }
    return Array.from(set).sort((a, b) => a - b);
  }, [meta.videos]);

  const seasonEpisodes = useMemo(() => {
    if (!meta.videos) return [];
    return meta.videos
      .filter((v) => (v.season ?? 1) === selectedSeason)
      .sort((a, b) => (a.episode ?? 0) - (b.episode ?? 0));
  }, [meta.videos, selectedSeason]);

  const backdropUrl =
    meta.background ||
    (meta.id.startsWith('tt')
      ? `https://images.metahub.space/background/medium/${meta.id}/img`
      : meta.poster);
  const logoUrl =
    meta.logo ||
    (meta.id.startsWith('tt')
      ? `https://images.metahub.space/logo/medium/${meta.id}/img`
      : undefined);

  const primaryPlayableStream = streams.find((s) => s.url);

  const handlePlayBest = () => {
    if (primaryPlayableStream) {
      onPlayStream({
        meta,
        stream: primaryPlayableStream,
        subtitles: [...(primaryPlayableStream.subtitles || []), ...subtitles],
        episode: selectedEpisode || undefined,
      });
    } else {
      setShowDirectInput(true);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/85 backdrop-blur-md flex items-end sm:items-center justify-center sm:p-5"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={meta.name}
        className="relative w-full sm:max-w-3xl max-h-[92vh] bg-[#0b0b0d] border border-white/10 rounded-t-3xl sm:rounded-3xl overflow-hidden flex flex-col shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Close button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Close details"
          className="absolute top-4 right-4 z-30 w-10 h-10 rounded-full bg-black/65 backdrop-blur-md border border-white/15 text-white flex items-center justify-center hover:bg-black transition"
        >
          <X className="w-5 h-5" />
        </button>

        <div className="overflow-y-auto flex-1 pb-8">
          {/* Backdrop Header */}
          <div className="relative h-64 sm:h-80 w-full bg-black">
            <MediaArtwork
              src={backdropUrl}
              alt={meta.name}
              fallbackTitle={meta.name}
              variant="backdrop"
              className="w-full h-full object-cover"
            />
            <div className="absolute inset-0 bg-gradient-to-t from-[#0b0b0d] via-[#0b0b0d]/50 to-transparent" />

            <div className="absolute inset-x-5 bottom-4 flex flex-col items-start gap-2">
              <div className="max-w-[240px] max-h-[76px]">
                <MediaArtwork
                  src={logoUrl}
                  alt={meta.name}
                  fallbackTitle={meta.name}
                  variant="logo"
                  className="max-h-[72px] w-auto object-contain"
                />
              </div>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm text-zinc-300">
                <span>{meta.type === 'series' ? 'Series' : 'Movie'}</span>
                {meta.genres?.slice(0, 2).map((g) => (
                  <React.Fragment key={g}>
                    <span aria-hidden="true">•</span>
                    <span>{g}</span>
                  </React.Fragment>
                ))}
                {meta.runtime && (
                  <>
                    <span aria-hidden="true">•</span>
                    <span>{meta.runtime}</span>
                  </>
                )}
                {(meta.releaseInfo || meta.year) && (
                  <>
                    <span aria-hidden="true">•</span>
                    <span className="tabular-nums">{meta.releaseInfo || meta.year}</span>
                  </>
                )}
                {meta.imdbRating && (
                  <>
                    <span aria-hidden="true">•</span>
                    <span className="tabular-nums">
                      IMDb <strong className="text-amber-400">{meta.imdbRating}</strong>
                    </span>
                  </>
                )}
              </div>
            </div>
          </div>

          <div className="px-5 pt-3 space-y-6">
            {/* Primary Action Row */}
            <div className="flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={handlePlayBest}
                disabled={loadingStreams}
                className="flex-1 sm:flex-none min-h-[46px] px-7 rounded-full bg-white text-black font-display font-bold text-sm inline-flex items-center justify-center gap-2 hover:bg-zinc-200 active:scale-[0.98] transition disabled:opacity-60"
              >
                {loadingStreams ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Play className="w-4 h-4" fill="currentColor" />
                )}
                {primaryPlayableStream
                  ? `Play ${primaryPlayableStream.isMp4 ? 'MP4' : 'Stream'}`
                  : meta.type === 'series' && selectedEpisode
                    ? `Play S${selectedEpisode.season ?? 1} · E${selectedEpisode.episode ?? 1}`
                    : 'Watch Now'}
              </button>

              <button
                type="button"
                onClick={() => onToggleLibrary(meta)}
                className={`min-h-[46px] px-5 rounded-full font-semibold text-sm inline-flex items-center justify-center gap-2 border transition ${
                  inLibrary
                    ? 'bg-[#2a1215] border-red-500/40 text-red-400'
                    : 'bg-white/[0.06] border-white/10 text-white hover:bg-white/10'
                }`}
              >
                {inLibrary ? <Check className="w-4 h-4" /> : <Bookmark className="w-4 h-4" />}
                {inLibrary ? 'In Library' : 'Add to Library'}
              </button>
            </div>

            {/* Synopsis */}
            {meta.description && (
              <p className="text-sm text-zinc-300 leading-relaxed">{meta.description}</p>
            )}

            {(meta.cast?.length || meta.director?.length) && (
              <div className="text-xs text-zinc-400 space-y-1">
                {meta.director && meta.director.length > 0 && (
                  <p>
                    <span className="text-zinc-500">Director:</span> {meta.director.join(', ')}
                  </p>
                )}
                {meta.cast && meta.cast.length > 0 && (
                  <p>
                    <span className="text-zinc-500">Cast:</span> {meta.cast.slice(0, 6).join(', ')}
                  </p>
                )}
              </div>
            )}

            {/* Series Episode Picker */}
            {meta.type === 'series' && seasons.length > 0 && (
              <section>
                <div className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-3">
                  {seasons.map((s) => (
                    <button
                      key={s}
                      type="button"
                      onClick={() => setSelectedSeason(s)}
                      className={`min-h-[36px] px-4 rounded-full text-xs font-semibold whitespace-nowrap shrink-0 transition ${
                        selectedSeason === s
                          ? 'bg-white text-black'
                          : 'bg-[#161619] text-zinc-300 border border-white/[0.06]'
                      }`}
                    >
                      {s === 0 ? 'Specials' : `Season ${s}`}
                    </button>
                  ))}
                </div>

                <div className="space-y-2.5 max-h-72 overflow-y-auto pr-1">
                  {seasonEpisodes.map((ep) => {
                    const isSelected = selectedEpisode?.id === ep.id;
                    return (
                      <button
                        key={ep.id}
                        type="button"
                        onClick={() => setSelectedEpisode(ep)}
                        className={`w-full flex items-center gap-3 p-2.5 rounded-2xl border text-left transition ${
                          isSelected
                            ? 'bg-[#2a1215]/60 border-red-500/40'
                            : 'bg-[#141416] border-white/[0.06] hover:bg-white/[0.04]'
                        }`}
                      >
                        <div className="w-28 aspect-video rounded-xl overflow-hidden bg-black shrink-0 relative">
                          <MediaArtwork
                            src={ep.thumbnail || backdropUrl}
                            alt={ep.title || ep.name || `Episode ${ep.episode}`}
                            fallbackTitle={`E${ep.episode ?? ''}`}
                            variant="backdrop"
                            className="w-full h-full object-cover"
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-white truncate">
                            {ep.episode ? `${ep.episode}. ` : ''}
                            {ep.title || ep.name || `Episode ${ep.episode}`}
                          </p>
                          {ep.overview && (
                            <p className="text-[11px] text-zinc-400 line-clamp-2 mt-0.5">
                              {ep.overview}
                            </p>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {/* Streams Section */}
            <section className="space-y-3 pt-2 border-t border-white/[0.06]">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-base font-bold text-white">
                    Available Streams
                  </h3>
                  <p className="text-xs text-zinc-400">
                    {subtitles.length > 0
                      ? `${subtitles.length} subtitle tracks discovered from add-ons`
                      : 'MP4 streams are prioritized for native playback'}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowDirectInput((v) => !v)}
                  className="text-xs font-medium text-zinc-300 hover:text-white px-3 py-1.5 rounded-lg bg-white/[0.06] transition"
                >
                  {showDirectInput ? 'Hide Custom URL' : '+ Direct URL'}
                </button>
              </div>

              {loadingStreams ? (
                <div className="flex items-center gap-2.5 py-6 text-sm text-zinc-400">
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Querying configured Stremio stream add-ons…</span>
                </div>
              ) : streams.length > 0 ? (
                <div className="space-y-2">
                  {streams.map((stream, idx) => {
                    const playable = Boolean(stream.url);
                    return (
                      <div
                        key={`${stream.addonId || 's'}-${idx}`}
                        className="rounded-2xl bg-[#141416] border border-white/[0.08] p-3.5 flex items-center justify-between gap-3"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 text-xs font-semibold text-white">
                            <span
                              className={
                                stream.isMp4 ? 'text-emerald-400' : 'text-zinc-300'
                              }
                            >
                              {stream.formatLabel}
                            </span>
                            {stream.qualityLabel && (
                              <>
                                <span className="text-zinc-600">·</span>
                                <span className="tabular-nums">{stream.qualityLabel}</span>
                              </>
                            )}
                            {stream.addonName && (
                              <>
                                <span className="text-zinc-600">·</span>
                                <span className="text-zinc-400 font-normal truncate">
                                  {stream.addonName}
                                </span>
                              </>
                            )}
                          </div>
                          <p className="text-xs text-zinc-300 mt-1 line-clamp-2 whitespace-pre-line">
                            {stream.title || stream.description || stream.name || 'Stream source'}
                          </p>
                        </div>

                        {playable ? (
                          <button
                            type="button"
                            onClick={() =>
                              onPlayStream({
                                meta,
                                stream,
                                subtitles: [...(stream.subtitles || []), ...subtitles],
                                episode: selectedEpisode || undefined,
                              })
                            }
                            className="min-h-[40px] px-4 rounded-full bg-white text-black text-xs font-bold hover:bg-zinc-200 transition inline-flex items-center gap-1.5 shrink-0"
                          >
                            <Play className="w-3.5 h-3.5" fill="currentColor" />
                            Play
                          </button>
                        ) : stream.externalUrl ? (
                          <a
                            href={stream.externalUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="min-h-[40px] px-4 rounded-full bg-white/10 text-white text-xs font-semibold hover:bg-white/15 transition inline-flex items-center gap-1.5 shrink-0"
                          >
                            Open
                            <ExternalLink className="w-3.5 h-3.5" />
                          </a>
                        ) : (
                          <span className="text-[11px] text-zinc-500 shrink-0">
                            Requires bridge
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <div className="rounded-2xl bg-[#141416] border border-white/[0.06] p-4 space-y-3">
                  <div className="flex items-start gap-3">
                    <Film className="w-5 h-5 text-zinc-400 shrink-0 mt-0.5" />
                    <div className="text-xs text-zinc-300 leading-relaxed">
                      {hasStreamAddon ? (
                        <p>
                          No playable streams were returned for{' '}
                          <span className="font-mono text-zinc-200">{targetPlayId}</span> from your
                          current stream add-ons.
                        </p>
                      ) : (
                        <p>
                          Cinemeta provides catalogs &amp; metadata. Install a Stremio stream add-on
                          in Settings to fetch playable `.mp4` streams automatically, or paste a
                          direct stream URL below.
                        </p>
                      )}
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenAddonsSettings();
                      }}
                      className="min-h-[38px] px-4 rounded-xl bg-[#2a1215] text-red-400 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-[#3a1618] transition"
                    >
                      <Settings className="w-3.5 h-3.5" />
                      Configure Stream Add-ons
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowDirectInput(true)}
                      className="min-h-[38px] px-4 rounded-xl bg-white/[0.06] text-zinc-200 text-xs font-semibold hover:bg-white/10 transition"
                    >
                      Play Direct MP4 / Test Stream
                    </button>
                  </div>
                </div>
              )}

              {/* Direct MP4 URL & Public Domain Test Player */}
              {showDirectInput && (
                <div className="rounded-2xl bg-black/70 border border-white/10 p-4 space-y-3">
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const clean = customStreamUrl.trim();
                      if (!clean) return;
                      onPlayStream({
                        meta,
                        stream: {
                          url: clean,
                          name: 'Direct Stream',
                          title: meta.name,
                          isMp4: /\.mp4/i.test(clean),
                          isWebPlayable: true,
                          formatLabel: /\.mp4/i.test(clean) ? 'MP4' : 'Stream',
                        },
                        subtitles,
                        episode: selectedEpisode || undefined,
                      });
                    }}
                    className="flex flex-col sm:flex-row gap-2"
                  >
                    <input
                      type="url"
                      value={customStreamUrl}
                      onChange={(e) => setCustomStreamUrl(e.target.value)}
                      placeholder="https://example.com/video.mp4"
                      className="flex-1 min-h-[42px] px-3.5 rounded-xl bg-[#141416] border border-white/10 text-xs text-white placeholder:text-zinc-500 focus:outline-none"
                    />
                    <button
                      type="submit"
                      disabled={!customStreamUrl.trim()}
                      className="min-h-[42px] px-4 rounded-xl bg-white text-black text-xs font-bold hover:bg-zinc-200 disabled:opacity-50 inline-flex items-center justify-center gap-1.5"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Play URL
                    </button>
                  </form>

                  <div className="pt-2 border-t border-white/[0.06]">
                    <p className="text-[11px] text-zinc-500 mb-2 flex items-center gap-1.5">
                      <Subtitles className="w-3.5 h-3.5" />
                      Public-domain sample MP4 streams (supports speed &amp; .srt/.vtt subtitles):
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {SAMPLE_CC_STREAMS.map((sample) => (
                        <button
                          key={sample.url}
                          type="button"
                          onClick={() =>
                            onPlayStream({
                              meta,
                              stream: {
                                url: sample.url,
                                name: sample.label,
                                title: sample.label,
                                isMp4: true,
                                isWebPlayable: true,
                                formatLabel: 'MP4',
                                qualityLabel: '1080p',
                              },
                              subtitles,
                              episode: selectedEpisode || undefined,
                            })
                          }
                          className="px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/10 text-xs text-zinc-200 transition"
                        >
                          {sample.label}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
              )}
            </section>
          </div>
        </div>
      </div>
    </div>
  );
};
