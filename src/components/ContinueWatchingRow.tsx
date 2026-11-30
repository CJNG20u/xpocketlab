import React from 'react';
import {X} from 'lucide-react';
import {formatTimeRemaining} from '../services/stremioClient';
import type {WatchProgressItem} from '../types/stremio';
import {MediaArtwork} from './MediaArtwork';

interface ContinueWatchingRowProps {
  items: WatchProgressItem[];
  onSelect: (item: WatchProgressItem) => void;
  onRemove: (id: string) => void;
  accentClass: string;
}

export const ContinueWatchingRow: React.FC<ContinueWatchingRowProps> = ({
  items,
  onSelect,
  onRemove,
  accentClass,
}) => {
  if (items.length === 0) return null;

  return (
    <section aria-labelledby="continue-watching-heading" className="pt-2 pb-4">
      <div className="px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto mb-3.5 flex items-center justify-between">
        <h2
          id="continue-watching-heading"
          className="font-display text-lg sm:text-xl font-bold tracking-tight text-white"
        >
          Continue Watching
        </h2>
      </div>

      <div className="flex gap-3.5 overflow-x-auto no-scrollbar px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto snap-x snap-mandatory">
        {items.map((item) => {
          const pct =
            item.duration > 0
              ? Math.min(100, Math.max(4, (item.currentTime / item.duration) * 100))
              : 15;
          const timeLeft = formatTimeRemaining(item.currentTime, item.duration);
          const backdrop =
            item.background ||
            (item.id.startsWith('tt')
              ? `https://images.metahub.space/background/medium/${item.id}/img`
              : item.poster);

          return (
            <div
              key={`${item.id}-${item.episodeId || 'main'}`}
              className="group relative flex-none w-[245px] sm:w-[285px] lg:w-[320px] aspect-video rounded-2xl overflow-hidden bg-zinc-950 snap-start border border-white/[0.06]"
            >
              <button
                type="button"
                onClick={() => onSelect(item)}
                className="w-full h-full text-left block focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <MediaArtwork
                  src={backdrop}
                  alt={item.name}
                  fallbackTitle={item.name}
                  variant="backdrop"
                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                />

                {/* Bottom scrim */}
                <div className="absolute inset-0 bg-gradient-to-t from-black/90 via-black/25 to-transparent pointer-events-none" />

                {/* Top-right time remaining */}
                <div className="absolute top-2.5 right-2.5 px-2 py-0.5 rounded-md bg-black/65 backdrop-blur-md text-[11px] font-medium text-white/95 tabular-nums">
                  {timeLeft}
                </div>

                {/* Title & optional episode indicator */}
                <div className="absolute inset-x-3 bottom-3 pr-2">
                  {item.season !== undefined && item.episode !== undefined && (
                    <p className="text-[11px] font-medium text-zinc-300 tabular-nums mb-0.5">
                      S{item.season} · E{item.episode}
                    </p>
                  )}
                  <h3 className="text-sm font-semibold text-white truncate drop-shadow-sm">
                    {item.name}
                  </h3>
                </div>

                {/* Bottom crimson progress indicator */}
                <div className="absolute inset-x-0 bottom-0 h-[3px] bg-white/20">
                  <div
                    className={`h-full ${accentClass} transition-all duration-300`}
                    style={{width: `${pct}%`}}
                  />
                </div>
              </button>

              {/* Subtle dismiss button */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onRemove(item.id);
                }}
                aria-label={`Remove ${item.name} from Continue Watching`}
                className="absolute top-2 left-2 w-7 h-7 rounded-full bg-black/65 backdrop-blur-md text-zinc-300 hover:text-white opacity-0 group-hover:opacity-100 focus:opacity-100 transition-opacity flex items-center justify-center"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
};
