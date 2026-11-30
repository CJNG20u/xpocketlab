import {useCallback, useEffect, useState} from 'react';
import {CINEMETA_MANIFEST_URL, fetchManifest, getAddonBaseUrl} from '../services/stremioClient';
import type {
  AppearanceSettings,
  InstalledAddon,
  LibraryItem,
  PlaybackSettings,
  StremioMeta,
  UserProfile,
  WatchProgressItem,
} from '../types/stremio';

const DEFAULT_CINEMETA_ADDON: InstalledAddon = {
  url: CINEMETA_MANIFEST_URL,
  baseUrl: getAddonBaseUrl(CINEMETA_MANIFEST_URL),
  enabled: true,
  addedAt: 0,
  manifest: {
    id: 'com.linvo.cinemeta',
    name: 'Cinemeta',
    version: '3.0.13',
    description: 'The official addon for movie and series catalogs and metadata',
    types: ['movie', 'series'],
    resources: ['catalog', 'meta'],
    idPrefixes: ['tt'],
    catalogs: [
      {type: 'movie', id: 'top', name: 'Popular'},
      {type: 'series', id: 'top', name: 'Popular'},
      {type: 'movie', id: 'year', name: 'New Releases'},
      {type: 'series', id: 'year', name: 'New Releases'},
    ],
  },
};

const DEFAULT_PROFILES: UserProfile[] = [
  {
    id: 'primary',
    name: 'Primary',
    avatarColor: '#e53935',
    avatarInitials: 'K',
  },
];

const DEFAULT_PLAYBACK: PlaybackSettings = {
  defaultSpeed: 1,
  autoPlayNext: true,
  prioritizeMp4: true,
  proxyStreamsByDefault: false,
  defaultSubtitleLang: 'eng',
  subtitleSize: 'medium',
};

const DEFAULT_APPEARANCE: AppearanceSettings = {
  accentColor: 'crimson',
  oledBlack: true,
  compactCards: false,
  showHeroBanner: true,
  showContinueWatching: true,
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeStorage<T>(key: string, value: T): void {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // ignore storage quota errors
  }
}

export function useAppState() {
  const [addons, setAddons] = useState<InstalledAddon[]>(() =>
    readStorage<InstalledAddon[]>('kino_addons_v1', [DEFAULT_CINEMETA_ADDON]),
  );

  const [profiles, setProfiles] = useState<UserProfile[]>(() =>
    readStorage<UserProfile[]>('kino_profiles_v1', DEFAULT_PROFILES),
  );

  const [activeProfileId, setActiveProfileId] = useState<string>(() =>
    readStorage<string>('kino_active_profile_v1', 'primary'),
  );

  const [playbackSettings, setPlaybackSettings] = useState<PlaybackSettings>(() =>
    readStorage<PlaybackSettings>('kino_playback_v1', DEFAULT_PLAYBACK),
  );

  const [appearanceSettings, setAppearanceSettings] = useState<AppearanceSettings>(() =>
    readStorage<AppearanceSettings>('kino_appearance_v1', DEFAULT_APPEARANCE),
  );

  const [watchHistory, setWatchHistory] = useState<WatchProgressItem[]>(() =>
    readStorage<WatchProgressItem[]>(`kino_history_${activeProfileId}`, []),
  );

  const [library, setLibrary] = useState<LibraryItem[]>(() =>
    readStorage<LibraryItem[]>(`kino_library_${activeProfileId}`, []),
  );

  const [historySeeded, setHistorySeeded] = useState<boolean>(() =>
    readStorage<boolean>(`kino_history_seeded_${activeProfileId}`, false),
  );

  // Sync active profile's history & library when switching profiles
  useEffect(() => {
    setWatchHistory(readStorage<WatchProgressItem[]>(`kino_history_${activeProfileId}`, []));
    setLibrary(readStorage<LibraryItem[]>(`kino_library_${activeProfileId}`, []));
    setHistorySeeded(readStorage<boolean>(`kino_history_seeded_${activeProfileId}`, false));
    writeStorage('kino_active_profile_v1', activeProfileId);
  }, [activeProfileId]);

  useEffect(() => {
    writeStorage('kino_addons_v1', addons);
  }, [addons]);

  useEffect(() => {
    writeStorage('kino_profiles_v1', profiles);
  }, [profiles]);

  useEffect(() => {
    writeStorage('kino_playback_v1', playbackSettings);
  }, [playbackSettings]);

  useEffect(() => {
    writeStorage('kino_appearance_v1', appearanceSettings);
  }, [appearanceSettings]);

  useEffect(() => {
    writeStorage(`kino_history_${activeProfileId}`, watchHistory);
  }, [activeProfileId, watchHistory]);

  useEffect(() => {
    writeStorage(`kino_library_${activeProfileId}`, library);
  }, [activeProfileId, library]);

  // Refresh Cinemeta manifest on boot so full catalog definitions from v3-cinemeta.strem.io are current
  useEffect(() => {
    let cancelled = false;
    const cinemeta = addons.find((a) => a.url === CINEMETA_MANIFEST_URL);
    if (cinemeta && cinemeta.addedAt === 0) {
      fetchManifest(CINEMETA_MANIFEST_URL)
        .then((res) => {
          if (cancelled) return;
          setAddons((prev) =>
            prev.map((a) =>
              a.url === CINEMETA_MANIFEST_URL
                ? {...a, manifest: res.manifest, baseUrl: res.baseUrl, addedAt: Date.now()}
                : a,
            ),
          );
        })
        .catch(() => {
          // Keep default fallback manifest metadata if offline
        });
    }
    return () => {
      cancelled = true;
    };
  }, []);

  const addAddonByUrl = useCallback(async (manifestUrl: string) => {
    const resolved = await fetchManifest(manifestUrl);
    setAddons((prev) => {
      const exists = prev.some(
        (a) => a.url === resolved.url || a.manifest.id === resolved.manifest.id,
      );
      if (exists) {
        return prev.map((a) =>
          a.url === resolved.url || a.manifest.id === resolved.manifest.id
            ? {
                url: resolved.url,
                baseUrl: resolved.baseUrl,
                enabled: true,
                addedAt: Date.now(),
                manifest: resolved.manifest,
              }
            : a,
        );
      }
      return [
        ...prev,
        {
          url: resolved.url,
          baseUrl: resolved.baseUrl,
          enabled: true,
          addedAt: Date.now(),
          manifest: resolved.manifest,
        },
      ];
    });
    return resolved.manifest;
  }, []);

  const toggleAddon = useCallback((url: string) => {
    setAddons((prev) => prev.map((a) => (a.url === url ? {...a, enabled: !a.enabled} : a)));
  }, []);

  const removeAddon = useCallback((url: string) => {
    setAddons((prev) => prev.filter((a) => a.url !== url));
  }, []);

  const refreshAddon = useCallback(async (url: string) => {
    const resolved = await fetchManifest(url);
    setAddons((prev) =>
      prev.map((a) =>
        a.url === url
          ? {...a, baseUrl: resolved.baseUrl, manifest: resolved.manifest, addedAt: Date.now()}
          : a,
      ),
    );
    return resolved.manifest;
  }, []);

  const updateWatchProgress = useCallback(
    (entry: Omit<WatchProgressItem, 'updatedAt' | 'isStarter'>) => {
      setWatchHistory((prev) => {
        const filtered = prev.filter((item) => item.id !== entry.id);
        return [{...entry, updatedAt: Date.now(), isStarter: false}, ...filtered].slice(0, 30);
      });
    },
    [],
  );

  const removeWatchProgress = useCallback((id: string) => {
    setWatchHistory((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearWatchHistory = useCallback(() => {
    setWatchHistory([]);
    setHistorySeeded(true);
    writeStorage(`kino_history_seeded_${activeProfileId}`, true);
  }, [activeProfileId]);

  const seedStarterContinueWatchingFromCatalog = useCallback(
    (items: StremioMeta[]) => {
      if (historySeeded || watchHistory.length > 0 || items.length < 2) return;
      const picks = items.slice(0, 4);
      const seeded: WatchProgressItem[] = picks.map((m, idx) => {
        const durations = [7980, 6720, 5880, 7200];
        const progressRatio = [0.18, 0.72, 0.44, 0.31][idx % 4];
        const duration = durations[idx % durations.length];
        return {
          id: m.id,
          type: m.type,
          name: m.name,
          poster: m.poster,
          background: m.background || m.poster,
          logo: m.logo,
          currentTime: Math.round(duration * progressRatio),
          duration,
          updatedAt: Date.now() - idx * 600000,
          isStarter: true,
        };
      });
      setWatchHistory(seeded);
      setHistorySeeded(true);
      writeStorage(`kino_history_seeded_${activeProfileId}`, true);
    },
    [activeProfileId, historySeeded, watchHistory.length],
  );

  const isInLibrary = useCallback(
    (id: string) => library.some((item) => item.id === id),
    [library],
  );

  const toggleLibraryItem = useCallback((meta: StremioMeta) => {
    setLibrary((prev) => {
      if (prev.some((item) => item.id === meta.id)) {
        return prev.filter((item) => item.id !== meta.id);
      }
      const next: LibraryItem = {
        id: meta.id,
        type: meta.type,
        name: meta.name,
        poster: meta.poster,
        background: meta.background,
        releaseInfo: meta.releaseInfo || (meta.year ? String(meta.year) : undefined),
        imdbRating: meta.imdbRating,
        addedAt: Date.now(),
      };
      return [next, ...prev];
    });
  }, []);

  const addProfile = useCallback((name: string, avatarColor: string) => {
    const clean = name.trim();
    if (!clean) return;
    const id = `profile_${Date.now()}`;
    const initials = clean
      .split(/\s+/)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('');
    const next: UserProfile = {
      id,
      name: clean,
      avatarColor,
      avatarInitials: initials || 'K',
    };
    setProfiles((prev) => [...prev, next]);
    setActiveProfileId(id);
  }, []);

  const activeProfile = profiles.find((p) => p.id === activeProfileId) || profiles[0];

  return {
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
  };
}
