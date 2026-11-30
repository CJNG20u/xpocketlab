import React, {useEffect, useMemo, useState} from 'react';
import {Loader2, Search, X} from 'lucide-react';
import {addonSupportsResource, fetchCatalog} from '../services/stremioClient';
import type {InstalledAddon, StremioMeta} from '../types/stremio';
import {MediaArtwork} from './MediaArtwork';

interface SearchViewProps {
  addons: InstalledAddon[];
  onSelect: (meta: StremioMeta) => void;
}

const QUICK_GENRES = [
  'Action',
  'Comedy',
  'Drama',
  'Sci-Fi',
  'Thriller',
  'Horror',
  'Animation',
  'Documentary',
];

export const SearchView: React.FC<SearchViewProps> = ({addons, onSelect}) => {
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState<'all' | 'movie' | 'series'>('all');
  const [selectedGenre, setSelectedGenre] = useState<string | null>(null);
  const [results, setResults] = useState<StremioMeta[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const searchableCatalogs = useMemo(() => {
    const list: Array<{addon: InstalledAddon; type: string; id: string}> = [];
    for (const addon of addons) {
      if (!addon.enabled || !addonSupportsResource(addon.manifest, 'catalog')) continue;
      for (const cat of addon.manifest.catalogs || []) {
        const supportsSearch = cat.extra?.some((e) => e.name === 'search');
        if (supportsSearch || cat.id === 'top') {
          list.push({addon, type: cat.type, id: cat.id});
        }
      }
    }
    return list;
  }, [addons]);

  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed && !selectedGenre) {
      setResults([]);
      setError(null);
      return;
    }

    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      setError(null);
      try {
        const targets = searchableCatalogs.filter((c) =>
          typeFilter === 'all' ? c.type === 'movie' || c.type === 'series' : c.type === typeFilter,
        );

        // Deduplicate per addon + type (prefer first matching catalog per type per addon)
        const seenKey = new Set<string>();
        const uniqueTargets = targets.filter((t) => {
          const k = `${t.addon.manifest.id}:${t.type}`;
          if (seenKey.has(k)) return false;
          seenKey.add(k);
          return true;
        });

        const settled = await Promise.allSettled(
          uniqueTargets.slice(0, 6).map((t) =>
            fetchCatalog(
              t.addon,
              t.type,
              t.id,
              trimmed ? {search: trimmed} : selectedGenre ? {genre: selectedGenre} : undefined,
            ),
          ),
        );

        if (cancelled) return;

        const merged: StremioMeta[] = [];
        const seenIds = new Set<string>();
        for (const res of settled) {
          if (res.status === 'fulfilled') {
            for (const item of res.value) {
              if (!seenIds.has(item.id)) {
                seenIds.add(item.id);
                merged.push(item);
              }
            }
          }
        }
        setResults(merged);
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : 'Search failed');
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, trimmed ? 320 : 50);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [query, typeFilter, selectedGenre, searchableCatalogs]);

  return (
    <div className="min-h-screen px-4 sm:px-6 lg:px-8 pt-safe pb-28 max-w-7xl mx-auto">
      <header className="pt-4 pb-5">
        <h1 className="font-display text-3xl font-extrabold tracking-tight text-white mb-4">
          Search
        </h1>

        <div className="relative">
          <Search className="w-4 h-4 text-zinc-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="search"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              if (e.target.value.trim()) setSelectedGenre(null);
            }}
            placeholder="Movies, series, or IMDb titles…"
            aria-label="Search movies and series"
            className="w-full min-h-[48px] pl-11 pr-11 rounded-2xl bg-[#141416] border border-white/[0.08] text-white placeholder:text-zinc-500 text-[15px] focus:outline-none focus:border-white/25 transition"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:text-white"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        {/* Type filter tabs */}
        <div className="flex items-center gap-2 mt-3">
          {(['all', 'movie', 'series'] as const).map((t) => {
            const active = typeFilter === t;
            const label = t === 'all' ? 'All' : t === 'movie' ? 'Movies' : 'Series';
            return (
              <button
                key={t}
                type="button"
                onClick={() => setTypeFilter(t)}
                className={`min-h-[38px] px-4 rounded-full text-xs font-semibold transition whitespace-nowrap ${
                  active
                    ? 'bg-white text-black'
                    : 'bg-[#141416] text-zinc-300 border border-white/[0.06] hover:bg-zinc-900'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>
      </header>

      {/* Genre quick browse when no search query */}
      {!query.trim() && (
        <section className="mb-6">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-3">
            Browse Genres
          </h2>
          <div className="flex flex-wrap gap-2">
            {QUICK_GENRES.map((genre) => {
              const active = selectedGenre === genre;
              return (
                <button
                  key={genre}
                  type="button"
                  onClick={() => setSelectedGenre(active ? null : genre)}
                  className={`min-h-[40px] px-4 rounded-xl text-sm font-medium transition ${
                    active
                      ? 'bg-[#2a1215] text-red-400 border border-red-500/35'
                      : 'bg-[#141416] text-zinc-200 border border-white/[0.06] hover:bg-zinc-900'
                  }`}
                >
                  {genre}
                </button>
              );
            })}
          </div>
        </section>
      )}

      {/* Results */}
      {loading && (
        <div className="flex items-center justify-center py-16 text-zinc-400 gap-2.5 text-sm">
          <Loader2 className="w-4 h-4 animate-spin" />
          <span>Searching add-on catalogs…</span>
        </div>
      )}

      {!loading && error && (
        <div className="rounded-2xl bg-[#141416] border border-red-500/20 p-5 text-sm text-red-400">
          {error}
        </div>
      )}

      {!loading && !error && (query.trim() || selectedGenre) && results.length === 0 && (
        <div className="rounded-2xl bg-[#141416] border border-white/[0.06] p-8 text-center">
          <p className="text-sm text-zinc-300 font-medium">No matching titles found</p>
          <p className="text-xs text-zinc-500 mt-1">
            Try another keyword or enable additional catalog add-ons in Profile settings.
          </p>
        </div>
      )}

      {!loading && results.length > 0 && (
        <div className="grid grid-cols-3 sm:grid-cols-4 md:grid-cols-5 lg:grid-cols-6 gap-3.5">
          {results.map((item) => (
            <button
              key={`${item.type}-${item.id}`}
              type="button"
              onClick={() => onSelect(item)}
              className="group text-left focus-visible:outline-none"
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
              <p className="text-[11px] text-zinc-500 truncate">
                {item.type === 'series' ? 'Series' : 'Movie'}
                {item.releaseInfo ? ` · ${item.releaseInfo}` : ''}
              </p>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
