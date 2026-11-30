import React, {useEffect, useRef, useState} from 'react';
import {ChevronLeft, ChevronRight} from 'lucide-react';
import type {StremioMeta} from '../types/stremio';
import {MediaArtwork} from './MediaArtwork';
import {PWAInstallButton} from './PWAStatus';

interface HeroBannerProps {
  items: StremioMeta[];
  onViewDetails: (meta: StremioMeta) => void;
  accentColor: 'crimson' | 'amber' | 'emerald' | 'sky';
}

export const HeroBanner: React.FC<HeroBannerProps> = ({items, onViewDetails}) => {
  const featured = items.slice(0, 7);
  const [activeIndex, setActiveIndex] = useState(0);
  const touchStartX = useRef<number | null>(null);

  useEffect(() => {
    if (featured.length <= 1) return;
    const timer = window.setInterval(() => {
      setActiveIndex((prev) => (prev + 1) % featured.length);
    }, 7500);
    return () => window.clearInterval(timer);
  }, [featured.length]);

  useEffect(() => {
    if (activeIndex >= featured.length && featured.length > 0) {
      setActiveIndex(0);
    }
  }, [activeIndex, featured.length]);

  if (featured.length === 0) {
    return (
      <section className="relative w-full h-[54vh] min-h-[380px] flex flex-col items-center justify-center bg-gradient-to-b from-zinc-950 to-black px-6 text-center">
        <div className="max-w-md space-y-3">
          <svg width="56" height="56" viewBox="0 0 120 120" aria-hidden="true" className="mx-auto mb-1">
            <rect x="30" y="12" width="60" height="96" rx="16" fill="none" stroke="#E53935" strokeWidth="7" />
            <path d="M52 44 L77 60 L52 76 Z" fill="#E53935" />
            <line x1="52" y1="96" x2="68" y2="96" stroke="#E53935" strokeWidth="5" strokeLinecap="round" />
          </svg>
          <h1 className="font-display text-3xl font-extrabold tracking-tight text-white">
            <span className="text-[#E53935]">x</span>PocketLab
          </h1>
          <p className="text-sm text-zinc-400">
            Loading featured titles from your configured Stremio add-ons…
          </p>
        </div>
      </section>
    );
  }

  const current = featured[activeIndex] || featured[0];
  const backdropUrl =
    current.background ||
    (current.id?.startsWith('tt')
      ? `https://images.metahub.space/background/medium/${current.id}/img`
      : current.poster);
  const logoUrl =
    current.logo ||
    (current.id?.startsWith('tt')
      ? `https://images.metahub.space/logo/medium/${current.id}/img`
      : undefined);

  const typeLabel = current.type === 'series' ? 'Series' : 'Movie';
  const primaryGenre = current.genres?.[0];
  const runtime = current.runtime;
  const year = current.releaseInfo || (current.year ? String(current.year) : undefined);
  const rating = current.imdbRating;

  const metaParts: string[] = [typeLabel];
  if (primaryGenre) metaParts.push(primaryGenre);
  if (runtime) metaParts.push(runtime);
  if (year) metaParts.push(year);

  const goPrev = () => {
    setActiveIndex((prev) => (prev - 1 + featured.length) % featured.length);
  };

  const goNext = () => {
    setActiveIndex((prev) => (prev + 1) % featured.length);
  };

  return (
    <section
      aria-label="Featured media"
      className="relative w-full h-[63vh] min-h-[460px] sm:h-[68vh] lg:h-[74vh] max-h-[760px] overflow-hidden select-none bg-black"
      onTouchStart={(e) => {
        touchStartX.current = e.touches[0]?.clientX ?? null;
      }}
      onTouchEnd={(e) => {
        if (touchStartX.current === null) return;
        const endX = e.changedTouches[0]?.clientX ?? touchStartX.current;
        const delta = endX - touchStartX.current;
        touchStartX.current = null;
        if (Math.abs(delta) > 45) {
          if (delta < 0) goNext();
          else goPrev();
        }
      }}
    >
      {/* Full-bleed Backdrop */}
      <MediaArtwork
        key={current.id}
        src={backdropUrl}
        alt={current.name}
        fallbackTitle={current.name}
        variant="backdrop"
        className="absolute inset-0 w-full h-full object-cover object-center transition-opacity duration-500"
      />

      {/* Contrast Scrims */}
      <div className="absolute inset-0 bg-gradient-to-t from-black via-black/45 to-black/25 pointer-events-none" />
      <div className="absolute inset-x-0 bottom-0 h-48 bg-gradient-to-t from-black via-black/80 to-transparent pointer-events-none" />

      {/* Top safe-area install action */}
      <div className="absolute top-0 right-0 left-0 z-20 flex items-center justify-end px-4 pt-safe pointer-events-none">
        <div className="pointer-events-auto">
          <PWAInstallButton compact />
        </div>
      </div>

      {/* Desktop Prev/Next Arrows */}
      {featured.length > 1 && (
        <>
          <button
            type="button"
            onClick={goPrev}
            aria-label="Previous featured title"
            className="hidden md:flex absolute left-5 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-black/45 backdrop-blur-md border border-white/10 items-center justify-center text-white/80 hover:text-white hover:bg-black/70 transition"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={goNext}
            aria-label="Next featured title"
            className="hidden md:flex absolute right-5 top-1/2 -translate-y-1/2 z-20 w-11 h-11 rounded-full bg-black/45 backdrop-blur-md border border-white/10 items-center justify-center text-white/80 hover:text-white hover:bg-black/70 transition"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </>
      )}

      {/* Centered Logo, Metadata & CTA */}
      <div className="relative z-10 h-full flex flex-col items-center justify-end pb-7 px-5 max-w-4xl mx-auto text-center">
        <div className="mb-3.5 max-w-[260px] sm:max-w-[340px] max-h-[110px] flex items-center justify-center">
          <MediaArtwork
            key={`logo-${current.id}`}
            src={logoUrl}
            alt={current.name}
            fallbackTitle={current.name}
            variant="logo"
            className="max-h-[104px] w-auto object-contain drop-shadow-[0_6px_24px_rgba(0,0,0,0.85)]"
          />
        </div>

        {/* Clean Unboxed Metadata Row */}
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-[13px] sm:text-sm font-medium text-zinc-200/95 mb-4">
          {metaParts.map((part, index) => (
            <React.Fragment key={`${part}-${index}`}>
              {index > 0 && (
                <span aria-hidden="true" className="text-zinc-400">
                  •
                </span>
              )}
              <span className="tabular-nums">{part}</span>
            </React.Fragment>
          ))}
          {rating && (
            <>
              <span aria-hidden="true" className="text-zinc-400">
                •
              </span>
              <span className="inline-flex items-center gap-1 tabular-nums">
                <span className="text-zinc-300">IMDb</span>
                <span className="text-amber-400 font-semibold">{rating}</span>
              </span>
            </>
          )}
        </div>

        {/* Primary White CTA Button */}
        <button
          type="button"
          onClick={() => onViewDetails(current)}
          className="min-h-[46px] px-8 py-3 rounded-full bg-white text-black font-display font-bold text-[15px] tracking-tight shadow-[0_8px_28px_rgba(0,0,0,0.5)] hover:bg-zinc-200 active:scale-[0.97] transition"
        >
          View Details
        </button>

        {/* Carousel Indicators */}
        {featured.length > 1 && (
          <div
            className="mt-5 flex items-center justify-center gap-2"
            role="tablist"
            aria-label="Featured slides"
          >
            {featured.map((item, idx) => {
              const isActive = idx === activeIndex;
              return (
                <button
                  key={item.id}
                  type="button"
                  role="tab"
                  aria-selected={isActive}
                  aria-label={`Show ${item.name}`}
                  onClick={() => setActiveIndex(idx)}
                  className="py-2 px-0.5 flex items-center justify-center"
                >
                  <span
                    className={`block h-1.5 rounded-full transition-all duration-300 ${
                      isActive ? 'w-6 bg-white' : 'w-1.5 bg-white/35 hover:bg-white/60'
                    }`}
                  />
                </button>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
