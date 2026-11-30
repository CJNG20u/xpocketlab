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
  };
  // Enriched client fields
  addonName?: string;
  addonId?: string;
  isMp4?: boolean;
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
  isStarter?: boolean;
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
