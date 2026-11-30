import React from 'react';
import type {StremioMeta} from '../types/stremio';
import {MediaArtwork} from './MediaArtwork';

interface CatalogRowProps {
  title: string;
  subtitle?: string;
  items: StremioMeta[];
  loading?: boolean;
  compact?: boolean;
  onSelect: (meta: StremioMeta) => void;
}

export const CatalogRow: React.FC<CatalogRowProps> = ({
  title,
  subtitle,
  items,
  loading = false,
  compact = false,
  onSelect,
}) => {
  if (!loading && items.length === 0) return null;

  const cardWidth = compact
    ? 'w-[116px] sm:w-[140px] lg:w-[160px]'
    : 'w-[132px] sm:w-[158px] lg:w-[180px]';

  return (
    <section className="py-3.5">
      <div className="px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto mb-3 flex items-baseline justify-between gap-4">
        <h2 className="font-display text-lg sm:text-xl font-bold tracking-tight text-white">
          {title}
        </h2>
        {subtitle && <span className="text-xs text-zinc-500 shrink-0">{subtitle}</span>}
      </div>

      <div className="flex gap-3 overflow-x-auto no-scrollbar px-4 sm:px-6 lg:px-8 max-w-7xl mx-auto snap-x snap-mandatory">
        {loading
          ? Array.from({length: 8}).map((_, idx) => (
              <div
                key={`skel-${idx}`}
                className={`flex-none ${cardWidth} aspect-[2/3] rounded-2xl bg-zinc-900/90 animate-pulse`}
              />
            ))
          : items.map((item) => (
              <button
                key={`${item.type}-${item.id}`}
                type="button"
                onClick={() => onSelect(item)}
                className={`group flex-none ${cardWidth} text-left snap-start focus-visible:outline-none`}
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
                <p className="mt-1.5 text-xs sm:text-[13px] font-medium text-zinc-200 truncate group-hover:text-white transition-colors">
                  {item.name}
                </p>
              </button>
            ))}
      </div>
    </section>
  );
};
