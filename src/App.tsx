import {useEffect, useMemo, useState} from 'react';
import {BottomNav, type NavTab} from './components/BottomNav';
import {CatalogRow} from './components/CatalogRow';
import {ContinueWatchingRow} from './components/ContinueWatchingRow';
import {DetailsSheet} from './components/DetailsSheet';
import {HeroBanner} from './components/HeroBanner';
import {LibraryView} from './components/LibraryView';
import {OfflineIndicator} from './components/PWAStatus';
import {SearchView} from './components/SearchView';
import {SettingsView} from './components/SettingsView';
import {VideoPlayer} from './components/VideoPlayer';
import {useAppState} from './hooks/useAppState';
import {addonSupportsResource, fetchCatalog} from './services/stremioClient';
import type {
  StremioMeta,
  StremioStream,
  StremioSubtitleTrack,
  StremioVideo,
  WatchProgressItem,
} from './types/stremio';

interface CatalogSectionData {
  key: string;
  title: string;
  subtitle?: string;
  items: StremioMeta[];
}

interface ActivePlaybackState {
  meta: StremioMeta;
  stream: StremioStream;
  subtitles: StremioSubtitleTrack[];
  episode?: StremioVideo;
  initialTime?: number;
}

const ACCENT_BAR_CLASS: Record<'crimson' | 'amber' | 'emerald' | 'sky', string> = {
  crimson: 'bg-[#e53935]',
  amber: 'bg-amber-400',
  emerald: 'bg-emerald-400',
  sky: 'bg-sky-400',
};

export default function App() {
  const {
    addons,
    addAddonByUrl,
    toggleAddon,
    removeAddon,
    refreshAddon,
    profiles,
    activeProfile,
    setActiveProfileId,
    addProfile,
    watchHistory,
    updateWatchProgress,
    removeWatchProgress,
    clearWatchHistory,
    seedStarterContinueWatchingFromCatalog,
    library,
    isInLibrary,
    toggleLibraryItem,
    playbackSettings,
    setPlaybackSettings,
    appearanceSettings,
    setAppearanceSettings,
  } = useAppState();

  const [activeTab, setActiveTab] = useState<NavTab>('home');
  const [catalogSections, setCatalogSections] = useState<CatalogSectionData[]>([]);
  const [catalogsLoading, setCatalogsLoading] = useState(true);
  const [catalogError, setCatalogError] = useState<string | null>(null);

  const [selectedMeta, setSelectedMeta] = useState<{
    meta: StremioMeta;
    episodeId?: string;
  } | null>(null);
  const [activePlayback, setActivePlayback] = useState<ActivePlaybackState | null>(null);

  // Build catalog descriptors from enabled add-ons
  const homeCatalogTargets = useMemo(() => {
    const list: Array<{
      key: string;
      addon: (typeof addons)[number];
      type: string;
      id: string;
      title: string;
      subtitle: string;
    }> = [];

    for (const addon of addons) {
      if (!addon.enabled || !addonSupportsResource(addon.manifest, 'catalog')) continue;
      for (const cat of addon.manifest.catalogs || []) {
        const hasRequiredExtra = cat.extra?.some((e) => e.isRequired);
        if (hasRequiredExtra) continue;
        const typeLabel = cat.type === 'series' ? 'Series' : cat.type === 'movie' ? 'Movies' : cat.type;
        const baseTitle = cat.name || cat.id;
        const title =
          baseTitle.toLowerCase().includes(typeLabel.toLowerCase()) ||
          baseTitle.toLowerCase() === 'top' ||
          baseTitle.toLowerCase() === 'popular'
            ? baseTitle === 'top' || baseTitle === 'Popular'
              ? cat.type === 'movie'
                ? 'Popular'
                : `Popular ${typeLabel}`
              : baseTitle
            : `${baseTitle} · ${typeLabel}`;

        list.push({
          key: `${addon.manifest.id}:${cat.type}:${cat.id}`,
          addon,
          type: cat.type,
          id: cat.id,
          title,
          subtitle: addon.manifest.name,
        });
      }
    }
    return list.slice(0, 8);
  }, [addons]);

  // Fetch catalogs via Node.js proxy
  useEffect(() => {
    if (homeCatalogTargets.length === 0) {
      setCatalogSections([]);
      setCatalogsLoading(false);
      return;
    }

    let cancelled = false;
    setCatalogsLoading(true);
    setCatalogError(null);

    Promise.allSettled(
      homeCatalogTargets.map(async (target) => {
        const metas = await fetchCatalog(target.addon, target.type, target.id);
        return {
          key: target.key,
          title: target.title,
          subtitle: target.subtitle,
          items: metas,
        };
      }),
    )
      .then((results) => {
        if (cancelled) return;
        const loaded: CatalogSectionData[] = [];
        for (const r of results) {
          if (r.status === 'fulfilled' && r.value.items.length > 0) {
            loaded.push(r.value);
          }
        }
        setCatalogSections(loaded);
        if (loaded.length === 0) {
          setCatalogError('Could not load catalogs from configured add-ons.');
        } else {
          const allPopular = loaded.flatMap((s) => s.items);
          seedStarterContinueWatchingFromCatalog(allPopular.slice(2, 8));
        }
      })
      .finally(() => {
        if (!cancelled) setCatalogsLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [homeCatalogTargets]);

  const heroItems = useMemo(() => {
    const firstMovieCat = catalogSections.find((s) => s.items.some((m) => m.type === 'movie'));
    const pool = firstMovieCat?.items || catalogSections[0]?.items || [];
    return pool.slice(0, 7);
  }, [catalogSections]);

  const handleSelectContinueWatching = (item: WatchProgressItem) => {
    setSelectedMeta({
      meta: {
        id: item.id,
        type: item.type,
        name: item.name,
        poster: item.poster,
        background: item.background,
        logo: item.logo,
      },
      episodeId: item.episodeId,
    });
  };

  return (
    <div className="min-h-screen bg-black text-white">
      <OfflineIndicator />

      {activeTab === 'home' && (
        <main className="pb-28">
          {appearanceSettings.showHeroBanner && (
            <HeroBanner
              items={heroItems}
              onViewDetails={(meta) => setSelectedMeta({meta})}
              accentColor={appearanceSettings.accentColor}
            />
          )}

          <div className={appearanceSettings.showHeroBanner ? 'pt-2' : 'pt-safe pt-4'}>
            {appearanceSettings.showContinueWatching && (
              <ContinueWatchingRow
                items={watchHistory}
                onSelect={handleSelectContinueWatching}
                onRemove={removeWatchProgress}
                accentClass={ACCENT_BAR_CLASS[appearanceSettings.accentColor]}
              />
            )}

            {catalogsLoading && catalogSections.length === 0 ? (
              <div className="space-y-4">
                <CatalogRow
                  title="Popular"
                  items={[]}
                  loading
                  compact={appearanceSettings.compactCards}
                  onSelect={() => {}}
                />
                <CatalogRow
                  title="Popular Series"
                  items={[]}
                  loading
                  compact={appearanceSettings.compactCards}
                  onSelect={() => {}}
                />
              </div>
            ) : catalogError && catalogSections.length === 0 ? (
              <div className="px-4 sm:px-6 lg:px-8 max-w-3xl mx-auto py-12">
                <div className="rounded-3xl bg-[#141416] border border-white/[0.08] p-6 text-center space-y-3">
                  <p className="text-sm font-medium text-zinc-200">{catalogError}</p>
                  <button
                    type="button"
                    onClick={() => setActiveTab('profile')}
                    className="min-h-[42px] px-5 rounded-full bg-white text-black text-xs font-bold hover:bg-zinc-200 transition"
                  >
                    Manage Add-ons in Settings
                  </button>
                </div>
              </div>
            ) : (
              catalogSections.map((section) => (
                <CatalogRow
                  key={section.key}
                  title={section.title}
                  subtitle={
                    section.subtitle && section.subtitle !== 'Cinemeta'
                      ? section.subtitle
                      : undefined
                  }
                  items={section.items}
                  compact={appearanceSettings.compactCards}
                  onSelect={(meta) => setSelectedMeta({meta})}
                />
              ))
            )}
          </div>
        </main>
      )}

      {activeTab === 'search' && (
        <SearchView addons={addons} onSelect={(meta) => setSelectedMeta({meta})} />
      )}

      {activeTab === 'library' && (
        <LibraryView
          library={library}
          watchHistory={watchHistory}
          onSelectMeta={(meta) => setSelectedMeta({meta})}
          onRemoveFromLibrary={toggleLibraryItem}
          onRemoveHistory={removeWatchProgress}
        />
      )}

      {activeTab === 'profile' && (
        <SettingsView
          addons={addons}
          onAddAddon={addAddonByUrl}
          onToggleAddon={toggleAddon}
          onRemoveAddon={removeAddon}
          onRefreshAddon={refreshAddon}
          profiles={profiles}
          activeProfile={activeProfile}
          onSelectProfile={setActiveProfileId}
          onAddProfile={addProfile}
          playbackSettings={playbackSettings}
          onChangePlayback={setPlaybackSettings}
          appearanceSettings={appearanceSettings}
          onChangeAppearance={setAppearanceSettings}
          watchHistoryCount={watchHistory.length}
          libraryCount={library.length}
          onClearWatchHistory={clearWatchHistory}
        />
      )}

      {/* Floating Glassmorphic Bottom Navigation Bar */}
      <BottomNav
        activeTab={activeTab}
        onChange={setActiveTab}
        profile={activeProfile}
        accentColor={appearanceSettings.accentColor}
      />

      {/* Media Details & Stream Picker Modal */}
      {selectedMeta && (
        <DetailsSheet
          initialMeta={selectedMeta.meta}
          initialEpisodeId={selectedMeta.episodeId}
          addons={addons}
          prioritizeMp4={playbackSettings.prioritizeMp4}
          inLibrary={isInLibrary(selectedMeta.meta.id)}
          onToggleLibrary={toggleLibraryItem}
          onPlayStream={({meta, stream, subtitles, episode}) => {
            const historyMatch = watchHistory.find(
              (h) => h.id === meta.id && (!episode || h.episodeId === episode.id),
            );
            setSelectedMeta(null);
            setActivePlayback({
              meta,
              stream,
              subtitles,
              episode,
              initialTime: historyMatch && !historyMatch.isStarter ? historyMatch.currentTime : 0,
            });
          }}
          onOpenAddonsSettings={() => setActiveTab('profile')}
          onClose={() => setSelectedMeta(null)}
        />
      )}

      {/* Full-Screen Custom HTML5 Video Player */}
      {activePlayback && (
        <VideoPlayer
          meta={activePlayback.meta}
          stream={activePlayback.stream}
          subtitles={activePlayback.subtitles}
          episode={activePlayback.episode}
          initialTime={activePlayback.initialTime}
          playbackSettings={playbackSettings}
          onProgressUpdate={updateWatchProgress}
          onClose={() => setActivePlayback(null)}
        />
      )}
    </div>
  );
}
