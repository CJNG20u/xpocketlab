import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {ApiError, stateApi, type MutationResult} from '../services/api';
import {CINEMETA_MANIFEST_URL, fetchManifest, getAddonBaseUrl} from '../services/stremioClient';
import type {
  AppearanceSettings,
  InstalledAddon,
  LibraryItem,
  PlaybackSettings,
  ProfileData,
  ServerState,
  StremioMeta,
  UserProfile,
  WatchProgressItem,
} from '../types/stremio';

export type SyncStatus = 'connecting' | 'online' | 'offline';

const CACHE_KEY = 'xmobile_state_cache_v1';
const ACTIVE_PROFILE_KEY = 'xmobile_active_profile';
const LEGACY_MIGRATED_KEY = 'xmobile_legacy_migrated';
const MAX_HISTORY = 300;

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

export const DEFAULT_PLAYBACK: PlaybackSettings = {
  defaultSpeed: 1,
  autoPlayNext: true,
  prioritizeMp4: true,
  proxyStreamsByDefault: false,
  compatibilityMode: 'auto',
  defaultSubtitleLang: 'eng',
  subtitleSize: 'medium',
};

export const DEFAULT_APPEARANCE: AppearanceSettings = {
  accentColor: 'crimson',
  oledBlack: true,
  compactCards: false,
  showHeroBanner: true,
  showContinueWatching: true,
};

const EMPTY_PROFILE_DATA: ProfileData = {library: [], history: []};

function localDefaultState(): ServerState {
  return {
    version: 1,
    rev: -1,
    initialized: false,
    updatedAt: 0,
    profiles: [{id: 'primary', name: 'Primary', avatarColor: '#e53935', avatarInitials: 'P'}],
    addons: [DEFAULT_CINEMETA_ADDON],
    playbackSettings: null,
    appearanceSettings: null,
    data: {primary: {library: [], history: []}},
  };
}

function readJson<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function writeJson(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // storage full or unavailable (private mode) — the server is the source of truth anyway
  }
}

/** Collects data written by the pre-sync (localStorage-only) version of the app. */
function collectLegacyData() {
  if (localStorage.getItem(LEGACY_MIGRATED_KEY)) return null;
  const addons = readJson<InstalledAddon[]>('kino_addons_v1');
  const profiles = readJson<UserProfile[]>('kino_profiles_v1');
  const playbackSettings = readJson<PlaybackSettings>('kino_playback_v1');
  const appearanceSettings = readJson<AppearanceSettings>('kino_appearance_v1');
  const data: Record<string, ProfileData> = {};
  for (const p of profiles || [{id: 'primary'} as UserProfile]) {
    const library = readJson<LibraryItem[]>(`kino_library_${p.id}`) || [];
    const history = (readJson<Array<WatchProgressItem & {isStarter?: boolean}>>(`kino_history_${p.id}`) || []).filter(
      (h) => !h.isStarter,
    );
    if (library.length || history.length) data[p.id] = {library, history};
  }
  const hasAnything =
    (addons && addons.some((a) => a.url !== CINEMETA_MANIFEST_URL)) ||
    (profiles && profiles.length > 1) ||
    playbackSettings ||
    appearanceSettings ||
    Object.keys(data).length > 0;
  return hasAnything ? {addons, profiles, playbackSettings, appearanceSettings, data} : null;
}

function upsertHistory(history: WatchProgressItem[], entry: WatchProgressItem) {
  return [entry, ...history.filter((h) => h.id !== entry.id)].slice(0, MAX_HISTORY);
}

export function useAppState() {
  const [hadCache] = useState(() => Boolean(readJson<ServerState>(CACHE_KEY)));
  const [server, setServer] = useState<ServerState>(() => readJson<ServerState>(CACHE_KEY) || localDefaultState());
  const [syncStatus, setSyncStatus] = useState<SyncStatus>('connecting');
  // True once this session has fetched state from the server (the cache may be stale).
  const [serverLoaded, setServerLoaded] = useState(false);
  const [activeProfileId, setActiveProfileIdRaw] = useState<string>(
    () => localStorage.getItem(ACTIVE_PROFILE_KEY) || 'primary',
  );

  const serverRef = useRef(server);
  serverRef.current = server;
  const refreshTimer = useRef<number | null>(null);
  const refreshing = useRef<Promise<void> | null>(null);
  // Failed writes, retried when the connection comes back. Keyed so only the latest write per target is kept.
  const retryQueue = useRef(new Map<string, () => Promise<MutationResult>>());

  // Cache the latest state for instant (and offline) launches.
  useEffect(() => {
    if (server.rev >= 0) writeJson(CACHE_KEY, server);
  }, [server]);

  const applyServerState = useCallback((next: ServerState) => {
    // Structural sharing: unchanged parts keep their identity so catalogs, details and
    // settings consumers don't refetch or re-render on every sync.
    setServer((prev) => {
      const same = (a: unknown, b: unknown) => a === b || JSON.stringify(a) === JSON.stringify(b);
      const data: ServerState['data'] = {};
      for (const [pid, d] of Object.entries(next.data || {})) {
        data[pid] = prev.data[pid] && same(prev.data[pid], d) ? prev.data[pid] : d;
      }
      return {
        ...next,
        addons: same(prev.addons, next.addons) ? prev.addons : next.addons,
        profiles: same(prev.profiles, next.profiles) ? prev.profiles : next.profiles,
        playbackSettings: same(prev.playbackSettings, next.playbackSettings) ? prev.playbackSettings : next.playbackSettings,
        appearanceSettings: same(prev.appearanceSettings, next.appearanceSettings)
          ? prev.appearanceSettings
          : next.appearanceSettings,
        data,
      };
    });
    setServerLoaded(true);
  }, []);

  const refresh = useCallback(async () => {
    if (refreshing.current) return refreshing.current;
    const run = (async () => {
      try {
        const current = serverRef.current;
        const res = await stateApi.get(current.rev >= 0 ? current.rev : undefined);
        setSyncStatus('online');
        if ('unchanged' in res) {
          setServerLoaded(true);
          return;
        }
        applyServerState(res);
      } catch {
        setSyncStatus('offline');
      } finally {
        refreshing.current = null;
      }
    })();
    refreshing.current = run;
    return run;
  }, [applyServerState]);

  const scheduleRefresh = useCallback(
    (delay = 800) => {
      if (refreshTimer.current) window.clearTimeout(refreshTimer.current);
      refreshTimer.current = window.setTimeout(() => {
        refreshTimer.current = null;
        void refresh();
      }, delay);
    },
    [refresh],
  );

  const flushRetryQueue = useCallback(async () => {
    for (const [key, run] of [...retryQueue.current.entries()]) {
      try {
        await run();
        retryQueue.current.delete(key);
      } catch (err) {
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
          retryQueue.current.delete(key); // rejected by the server, don't retry forever
        } else {
          return;
        }
      }
    }
    scheduleRefresh(200);
  }, [scheduleRefresh]);

  /** Sends a write; on success reconciles the revision, on network failure queues a retry. */
  const send = useCallback(
    async (key: string, run: () => Promise<MutationResult>) => {
      try {
        const res = await run();
        setSyncStatus('online');
        const localRev = serverRef.current.rev;
        if (res.rev > localRev + 1) {
          // Another device changed something in between: pull the full state.
          scheduleRefresh(300);
        }
        setServer((s) => ({...s, rev: Math.max(s.rev, res.rev)}));
        if (retryQueue.current.size) void flushRetryQueue();
        return res;
      } catch (err) {
        if (err instanceof ApiError && err.status >= 400 && err.status < 500) {
          scheduleRefresh(100); // server rejected it: resync to undo the optimistic change
          return null;
        }
        setSyncStatus('offline');
        retryQueue.current.set(key, run);
        return null;
      }
    },
    [flushRetryQueue, scheduleRefresh],
  );

  // Initial load + one-time migration of old localStorage data.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await stateApi.get();
        if (cancelled || 'unchanged' in res) return;
        setSyncStatus('online');
        const legacy = collectLegacyData();
        if (legacy && !res.initialized) {
          await stateApi.importLegacy(legacy);
          localStorage.setItem(LEGACY_MIGRATED_KEY, '1');
          const fresh = await stateApi.get();
          if (!cancelled && !('unchanged' in fresh)) applyServerState(fresh);
        } else {
          if (legacy) localStorage.setItem(LEGACY_MIGRATED_KEY, '1');
          applyServerState(res);
        }
      } catch {
        if (!cancelled) setSyncStatus('offline');
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [applyServerState]);

  // Keep devices in sync: refetch when the app comes back to the foreground, regains network, or periodically.
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void refresh();
        if (retryQueue.current.size) void flushRetryQueue();
      }
    };
    const onOnline = () => {
      void flushRetryQueue();
      void refresh();
    };
    document.addEventListener('visibilitychange', onVisible);
    window.addEventListener('focus', onVisible);
    window.addEventListener('online', onOnline);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refresh();
        if (retryQueue.current.size) void flushRetryQueue();
      }
    }, 45000);
    return () => {
      document.removeEventListener('visibilitychange', onVisible);
      window.removeEventListener('focus', onVisible);
      window.removeEventListener('online', onOnline);
      window.clearInterval(interval);
    };
  }, [flushRetryQueue, refresh]);

  // ------------------------------------------------------------------ derived

  const profiles = server.profiles.length ? server.profiles : localDefaultState().profiles;
  const activeProfile = profiles.find((p) => p.id === activeProfileId) || profiles[0];
  const profileId = activeProfile.id;
  const profileData = server.data[profileId] || EMPTY_PROFILE_DATA;
  const watchHistory = profileData.history;
  const library = profileData.library;
  const addons = server.addons;

  const playbackSettings = useMemo<PlaybackSettings>(
    () => ({...DEFAULT_PLAYBACK, ...(server.playbackSettings || {})}),
    [server.playbackSettings],
  );
  const appearanceSettings = useMemo<AppearanceSettings>(
    () => ({...DEFAULT_APPEARANCE, ...(server.appearanceSettings || {})}),
    [server.appearanceSettings],
  );
  const playbackRef = useRef(playbackSettings);
  playbackRef.current = playbackSettings;
  const appearanceRef = useRef(appearanceSettings);
  appearanceRef.current = appearanceSettings;

  const setActiveProfileId = useCallback((id: string) => {
    setActiveProfileIdRaw(id);
    try {
      localStorage.setItem(ACTIVE_PROFILE_KEY, id);
    } catch {
      // ignore
    }
  }, []);

  const updateProfileData = useCallback((pid: string, fn: (d: ProfileData) => ProfileData) => {
    setServer((s) => ({...s, data: {...s.data, [pid]: fn(s.data[pid] || EMPTY_PROFILE_DATA)}}));
  }, []);

  // ------------------------------------------------------------------ add-ons

  const commitAddons = useCallback(
    (fn: (prev: InstalledAddon[]) => InstalledAddon[]) => {
      const next = fn(serverRef.current.addons);
      setServer((s) => ({...s, addons: next}));
      return send('addons', () => stateApi.setAddons(next));
    },
    [send],
  );

  // Refresh the bundled Cinemeta manifest so its catalog list is current.
  useEffect(() => {
    // Only after the server state is loaded, so a fresh device never overwrites the server's add-on list.
    if (syncStatus !== 'online' || !serverLoaded) return;
    const cinemeta = serverRef.current.addons.find((a) => a.url === CINEMETA_MANIFEST_URL);
    if (!cinemeta || cinemeta.addedAt !== 0) return;
    let cancelled = false;
    fetchManifest(CINEMETA_MANIFEST_URL)
      .then((res) => {
        if (cancelled) return;
        void commitAddons((prev) =>
          prev.map((a) =>
            a.url === CINEMETA_MANIFEST_URL ? {...a, manifest: res.manifest, baseUrl: res.baseUrl, addedAt: Date.now()} : a,
          ),
        );
      })
      .catch(() => {
        // keep the bundled fallback manifest
      });
    return () => {
      cancelled = true;
    };
  }, [syncStatus, serverLoaded, commitAddons]);

  const addAddonByUrl = useCallback(
    async (manifestUrl: string) => {
      const resolved = await fetchManifest(manifestUrl);
      const entry: InstalledAddon = {
        url: resolved.url,
        baseUrl: resolved.baseUrl,
        enabled: true,
        addedAt: Date.now(),
        manifest: resolved.manifest,
      };
      await commitAddons((prev) => {
        const exists = prev.some((a) => a.url === resolved.url || a.manifest.id === resolved.manifest.id);
        return exists
          ? prev.map((a) => (a.url === resolved.url || a.manifest.id === resolved.manifest.id ? entry : a))
          : [...prev, entry];
      });
      return resolved.manifest;
    },
    [commitAddons],
  );

  const toggleAddon = useCallback(
    (url: string) => void commitAddons((prev) => prev.map((a) => (a.url === url ? {...a, enabled: !a.enabled} : a))),
    [commitAddons],
  );

  const removeAddon = useCallback(
    (url: string) => void commitAddons((prev) => prev.filter((a) => a.url !== url)),
    [commitAddons],
  );

  const moveAddon = useCallback(
    (url: string, direction: -1 | 1) =>
      void commitAddons((prev) => {
        const idx = prev.findIndex((a) => a.url === url);
        const target = idx + direction;
        if (idx === -1 || target < 0 || target >= prev.length) return prev;
        const next = [...prev];
        [next[idx], next[target]] = [next[target], next[idx]];
        return next;
      }),
    [commitAddons],
  );

  const refreshAddon = useCallback(
    async (url: string) => {
      const resolved = await fetchManifest(url);
      await commitAddons((prev) =>
        prev.map((a) => (a.url === url ? {...a, baseUrl: resolved.baseUrl, manifest: resolved.manifest, addedAt: Date.now()} : a)),
      );
      return resolved.manifest;
    },
    [commitAddons],
  );

  // ------------------------------------------------------------------ settings

  const setPlaybackSettings = useCallback(
    (action: PlaybackSettings | ((prev: PlaybackSettings) => PlaybackSettings)) => {
      const next = typeof action === 'function' ? action(playbackRef.current) : action;
      setServer((s) => ({...s, playbackSettings: next}));
      void send('settings:playback', () => stateApi.setSettings({playbackSettings: next}));
    },
    [send],
  );

  const setAppearanceSettings = useCallback(
    (action: AppearanceSettings | ((prev: AppearanceSettings) => AppearanceSettings)) => {
      const next = typeof action === 'function' ? action(appearanceRef.current) : action;
      setServer((s) => ({...s, appearanceSettings: next}));
      void send('settings:appearance', () => stateApi.setSettings({appearanceSettings: next}));
    },
    [send],
  );

  // ------------------------------------------------------------------ profiles

  const addProfile = useCallback(
    async (name: string, avatarColor: string) => {
      const clean = name.trim();
      if (!clean) return;
      const res = await stateApi.addProfile(clean, avatarColor);
      setServer((s) => ({
        ...s,
        profiles: [...s.profiles.filter((p) => p.id !== res.profile.id), res.profile],
        data: {...s.data, [res.profile.id]: {library: [], history: []}},
        rev: Math.max(s.rev, res.rev),
      }));
      setActiveProfileId(res.profile.id);
      scheduleRefresh(300);
    },
    [scheduleRefresh, setActiveProfileId],
  );

  const renameProfile = useCallback(
    async (id: string, name: string) => {
      const res = await stateApi.updateProfile(id, {name: name.trim()});
      setServer((s) => ({
        ...s,
        profiles: s.profiles.map((p) => (p.id === id ? res.profile : p)),
        rev: Math.max(s.rev, res.rev),
      }));
    },
    [],
  );

  const deleteProfile = useCallback(
    async (id: string) => {
      await stateApi.deleteProfile(id);
      setServer((s) => {
        const data = {...s.data};
        delete data[id];
        return {...s, profiles: s.profiles.filter((p) => p.id !== id), data};
      });
      if (id === activeProfileId) {
        const fallback = serverRef.current.profiles.find((p) => p.id !== id);
        if (fallback) setActiveProfileId(fallback.id);
      }
      scheduleRefresh(300);
    },
    [activeProfileId, scheduleRefresh, setActiveProfileId],
  );

  // ------------------------------------------------------------------ watch progress

  const updateWatchProgress = useCallback(
    (entry: Omit<WatchProgressItem, 'updatedAt'>) => {
      const full: WatchProgressItem = {...entry, updatedAt: Date.now()};
      updateProfileData(profileId, (d) => ({...d, history: upsertHistory(d.history, full)}));
      void send(`progress:${profileId}:${entry.id}`, () => stateApi.putProgress(profileId, full));
    },
    [profileId, send, updateProfileData],
  );

  const removeWatchProgress = useCallback(
    (id: string) => {
      updateProfileData(profileId, (d) => ({...d, history: d.history.filter((h) => h.id !== id)}));
      retryQueue.current.delete(`progress:${profileId}:${id}`);
      void send(`progress-del:${profileId}:${id}`, () => stateApi.deleteProgress(profileId, id));
    },
    [profileId, send, updateProfileData],
  );

  const clearWatchHistory = useCallback(() => {
    updateProfileData(profileId, (d) => ({...d, history: []}));
    void send(`progress-clear:${profileId}`, () => stateApi.clearProgress(profileId));
  }, [profileId, send, updateProfileData]);

  // ------------------------------------------------------------------ library

  const isInLibrary = useCallback((id: string) => library.some((item) => item.id === id), [library]);

  const toggleLibraryItem = useCallback(
    (meta: StremioMeta | LibraryItem) => {
      const exists = (serverRef.current.data[profileId]?.library || []).some((i) => i.id === meta.id);
      if (exists) {
        updateProfileData(profileId, (d) => ({...d, library: d.library.filter((i) => i.id !== meta.id)}));
        void send(`library:${profileId}:${meta.id}`, () => stateApi.deleteLibraryItem(profileId, meta.id));
        return;
      }
      const m = meta as StremioMeta;
      const item: LibraryItem = {
        id: m.id,
        type: m.type,
        name: m.name,
        poster: m.poster,
        background: m.background,
        releaseInfo: m.releaseInfo || (m.year ? String(m.year) : undefined),
        imdbRating: m.imdbRating,
        addedAt: Date.now(),
      };
      updateProfileData(profileId, (d) => ({...d, library: [item, ...d.library.filter((i) => i.id !== item.id)]}));
      void send(`library:${profileId}:${meta.id}`, () => stateApi.putLibraryItem(profileId, item));
    },
    [profileId, send, updateProfileData],
  );

  return {
    syncStatus,
    // Content can render: from cache (instant/offline) or once the server answered.
    ready: hadCache || serverLoaded || syncStatus === 'offline',
    refresh,
    addons,
    addAddonByUrl,
    toggleAddon,
    removeAddon,
    moveAddon,
    refreshAddon,
    profiles,
    activeProfile,
    setActiveProfileId,
    addProfile,
    renameProfile,
    deleteProfile,
    watchHistory,
    updateWatchProgress,
    removeWatchProgress,
    clearWatchHistory,
    library,
    isInLibrary,
    toggleLibraryItem,
    playbackSettings,
    setPlaybackSettings,
    appearanceSettings,
    setAppearanceSettings,
  };
}
