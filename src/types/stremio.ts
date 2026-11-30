export type MediaType = 'movie' | 'series' | 'channel' | 'tv' | string;

export interface StremioCatalogDef {
  type: MediaType;
  id: string;
  name?: string;
  extra?: Array<{
    name: string;
    isRequired?: boolean;
    options?: string[];
  }>;
}

export interface StremioResourceObj {
  name: string;
  types?: MediaType[];
  idPrefixes?: string[];
}

export interface StremioManifest {
  id: string;
  name: string;
  version: string;
  description?: string;
  logo?: string;
  background?: string;
  types?: MediaType[];
  resources: Array<string | StremioResourceObj>;
  catalogs?: StremioCatalogDef[];
  idPrefixes?: string[];
  behaviorHints?: {
    adult?: boolean;
    configurable?: boolean;
  };
}

export interface InstalledAddon {
  url: string;
  baseUrl: string;
  enabled: boolean;
  addedAt: number;
  manifest: StremioManifest;
}

export interface StremioVideo {
  id: string;
  title?: string;
  name?: string;
  season?: number;
  episode?: number;
  released?: string;
  overview?: string;
  thumbnail?: string;
}

export interface StremioMeta {
  id: string;
  type: MediaType;
  name: string;
  poster?: string;
  posterShape?: 'poster' | 'square' | 'landscape';
  background?: string;
  logo?: string;
  description?: string;
  releaseInfo?: string;
  year?: string | number;
  imdbRating?: string;
  runtime?: string;
  genres?: string[];
  cast?: string[];
  director?: string[];
  videos?: StremioVideo[];
  behaviorHints?: {
    defaultVideoId?: string;
  };
}

export interface StremioSubtitleTrack {
  id: string;
  url: string;
  lang: string;
  label?: string;
  sourceAddon?: string;
}

export interface StremioStream {
  url?: string;
  externalUrl?: string;
  ytId?: string;
  infoHash?: string;
  fileIdx?: number;
  name?: string;
  title?: string;
  description?: string;
  subtitles?: StremioSubtitleTrack[];
  behaviorHints?: {
    notWebReady?: boolean;
    bingeGroup?: string;
    filename?: string;
    proxyHeaders?: {
      request?: Record<string, string>;
      response?: Record<string, string>;
    };
  };
  // Enriched client fields
  addonName?: string;
  addonId?: string;
  isMp4?: boolean;
  isMkv?: boolean;
  isHls?: boolean;
  isWebPlayable?: boolean;
  formatLabel?: string;
  qualityLabel?: string;
}

export interface WatchProgressItem {
  id: string;
  type: MediaType;
  name: string;
  poster?: string;
  background?: string;
  logo?: string;
  episodeId?: string;
  episodeTitle?: string;
  season?: number;
  episode?: number;
  currentTime: number; // seconds
  duration: number; // seconds
  updatedAt: number;
  streamUrl?: string;
}

export interface LibraryItem {
  id: string;
  type: MediaType;
  name: string;
  poster?: string;
  background?: string;
  releaseInfo?: string;
  imdbRating?: string;
  addedAt: number;
}

export interface UserProfile {
  id: string;
  name: string;
  avatarColor: string;
  avatarInitials: string;
}

export interface PlaybackSettings {
  defaultSpeed: number;
  autoPlayNext: boolean;
  prioritizeMp4: boolean;
  proxyStreamsByDefault: boolean;
  /** auto: remux only when needed · always: always remux · off: never remux */
  compatibilityMode: 'auto' | 'always' | 'off';
  defaultSubtitleLang: string;
  subtitleSize: 'small' | 'medium' | 'large';
}

export interface AppearanceSettings {
  accentColor: 'crimson' | 'amber' | 'emerald' | 'sky';
  oledBlack: boolean;
  compactCards: boolean;
  showHeroBanner: boolean;
  showContinueWatching: boolean;
}

export interface ProfileData {
  library: LibraryItem[];
  history: WatchProgressItem[];
}

export interface ServerState {
  version: number;
  rev: number;
  initialized: boolean;
  updatedAt: number;
  profiles: UserProfile[];
  addons: InstalledAddon[];
  playbackSettings: Partial<PlaybackSettings> | null;
  appearanceSettings: Partial<AppearanceSettings> | null;
  data: Record<string, ProfileData>;
}

export interface ProbeAudioTrack {
  index: number;
  codec: string;
  channels: number;
  language: string | null;
  title: string | null;
  default: boolean;
}

export interface ProbeResult {
  duration: number | null;
  container: string;
  video: {codec: string; profile: string | null; width: number | null; height: number | null} | null;
  audio: ProbeAudioTrack[];
  subtitles: Array<{index: number; codec: string; language: string | null; title: string | null; forced: boolean; textBased: boolean}>;
  directPlayable: boolean;
  remuxable: boolean;
  reasons: string[];
}
