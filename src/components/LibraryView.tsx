import React, {useMemo, useState} from 'react';
import {Archive, Trash2} from 'lucide-react';
import {formatTimeRemaining} from '../services/stremioClient';
import type {LibraryItem, StremioMeta, WatchProgressItem} from '../types/stremio';
import {MediaArtwork} from './MediaArtwork';

interface LibraryViewProps {
  library: LibraryItem[];
  watchHistory: WatchProgressItem[];
  onSelectMeta: (meta: StremioMeta) => void;
  onRemoveFromLibrary: (meta: StremioMeta) => void;
  onRemoveHistory: (id: string) => void;
}

export const LibraryView: React.FC<LibraryViewProps> = ({
  library,
  watchHistory,
  onSelectMeta,
  onRemoveFromLibrary,
  onRemoveHistory,
}) => {
  const [filter, setFilter] = useState<'saved' | 'history' | 'movie' | 'series'>('saved');

  const filteredLibrary = useMemo(() => {
    if (filter === 'movie') return library.filter((i) => i.type === 'movie');
    if (filter === 'series') return library.filter((i) => i.type === 'series');
    return library;
  }, [filter, library]);

  return (
    <div className="min-h-screen px-4 sm:px-6 lg:px-8 pt-safe pb-28 max-w-7xl mx-auto">
      <header className="pt-4 pb-5">
        <h1 className="font-display text-3xl font-extrabold tracking-tight text-white mb-4">
          Library
        </h1>

        <div className="flex items-center gap-2 overflow-x-auto no-scrollbar">
          {(
            [
              {id: 'saved', label: `Saved (${library.length})`},
              {id: 'history', label: `History (${watchHistory.length})`},
              {id: 'movie', label: 'Movies'},
              {id: 'series', label: 'Series'},
            ] as const
          ).map((tab) => {
            const active = filter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilter(tab.id)}
                className={`min-h-[38px] px-4 rounded-full text-xs font-semibold transition whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-black'
                    : 'bg-[#141416] text-zinc-300 border border-white/[0.06] hover:bg-zinc-900'
                }`}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
      </header>

      {filter === 'history' ? (
        watchHistory.length === 0 ? (
          <EmptyLibrary message="No watch history yet. Start playing any movie or episode to track progress here." />
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {watchHistory.map((item) => {
              const pct =
                item.duration > 0
                  ? Math.min(100, Math.max(4, (item.currentTime / item.duration) * 100))
                  : 10;
              return (
                <div
                  key={`${item.id}-${item.episodeId || 'main'}`}
                  className="group relative rounded-2xl overflow-hidden bg-[#141416] border border-white/[0.06]"
                >
                  <button
                    type="button"
                    onClick={() =>
                      onSelectMeta({
                        id: item.id,
                        type: item.type,
                        name: item.name,
                        poster: item.poster,
                        background: item.background,
                        logo: item.logo,
                      })
                    }
                    className="w-full text-left flex items-center gap-3.5 p-3 hover:bg-white/[0.03] transition"
                  >
                    <div className="relative w-32 aspect-video rounded-xl overflow-hidden bg-black shrink-0">
                      <MediaArtwork
                        src={item.background || item.poster}
                        alt={item.name}
                        fallbackTitle={item.name}
                        variant="backdrop"
                        className="w-full h-full object-cover"
                      />
                      <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/20">
                        <div className="h-full bg-red-500" style={{width: `${pct}%`}} />
                      </div>
                    </div>
                    <div className="min-w-0 flex-1 pr-7">
                      <h3 className="text-sm font-semibold text-white truncate">{item.name}</h3>
                      {item.season !== undefined && item.episode !== undefined && (
                        <p className="text-xs text-zinc-400 mt-0.5 tabular-nums">
                          Season {item.season} · Episode {item.episode}
                        </p>
                      )}
                      <p className="text-xs text-zinc-500 mt-1 tabular-nums">
                        {formatTimeRemaining(item.currentTime, item.duration)}
                      </p>
                    </div>
                  </button>
                  <button
                    type="button"
                    onClick={() => onRemoveHistory(item.id)}
                    aria-label={`Remove ${item.name} from history`}
                    className="absolute top-3 right-3 w-8 h-8 rounded-full flex items-center justify-center text-zinc-500 hover:text-red-400 hover:bg-white/[0.06] transition"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              );
            })}
          </div>
        )
      ) : filteredLibrary.length === 0 ? (
        <EmptyLibrary message="Your library is empty. Open any title and tap Add to Library to save it here." />
      ) : (
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3.5">
          {filteredLibrary.map((item) => (
            <div key={`${item.type}-${item.id}`} className="group relative">
              <button
                type="button"
                onClick={() =>
                  onSelectMeta({
                    id: item.id,
                    type: item.type,
                    name: item.name,
                    poster: item.poster,
                    background: item.background,
                    releaseInfo: item.releaseInfo,
                    imdbRating: item.imdbRating,
                  })
                }
                className="w-full text-left focus-visible:outline-none"
              >
                <div className="relative w-full aspect-[2/3] rounded-2xl overflow-hidden bg-zinc-950 border border-white/[0.06]">
                  <MediaArtwork
                    src={item.poster}
                    alt={item.name}
                    fallbackTitle={item.name}
                    variant="poster"
                    className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.04]"
                  />
                </div>
                <p className="mt-1.5 text-xs font-medium text-zinc-200 truncate group-hover:text-white">
                  {item.name}
                </p>
              </button>
              <button
                type="button"
                onClick={() =>
                  onRemoveFromLibrary({
                    id: item.id,
                    type: item.type,
                    name: item.name,
                  })
                }
                aria-label={`Remove ${item.name} from library`}
                className="absolute top-2 right-2 w-7 h-7 rounded-full bg-black/70 backdrop-blur-md text-zinc-300 hover:text-red-400 opacity-0 group-hover:opacity-100 focus:opacity-100 transition flex items-center justify-center"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};

const EmptyLibrary: React.FC<{message: string}> = ({message}) => (
  <div className="rounded-3xl bg-[#141416] border border-white/[0.06] py-14 px-6 text-center max-w-md mx-auto mt-6">
    <div className="w-12 h-12 rounded-full bg-[#2a1215] text-red-400 flex items-center justify-center mx-auto mb-3.5">
      <Archive className="w-5 h-5" />
    </div>
    <p className="text-sm font-medium text-zinc-200 leading-relaxed">{message}</p>
  </div>
);
