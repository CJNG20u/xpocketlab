// Persistent app state in /data/state.json: profiles, add-ons, settings and
// per-profile library + watch progress. Writes are debounced and atomic
// (write temp file, fsync, rename) so a crash never leaves a torn file.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';

const CINEMETA_URL = 'https://v3-cinemeta.strem.io/manifest.json';
const MAX_HISTORY = 300;
const MAX_LIBRARY = 5000;
const MAX_ADDONS = 100;
const MAX_PROFILES = 20;

export const DEFAULT_ADDON = {
  url: CINEMETA_URL,
  baseUrl: 'https://v3-cinemeta.strem.io',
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

function defaultState() {
  return {
    version: 1,
    rev: 0,
    initialized: false,
    updatedAt: Date.now(),
    profiles: [{id: 'primary', name: 'Primary', avatarColor: '#e53935', avatarInitials: 'P'}],
    addons: [DEFAULT_ADDON],
    playbackSettings: null,
    appearanceSettings: null,
    data: {primary: {library: [], history: []}},
  };
}

export class ValidationError extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const str = (v, max = 2000) => (typeof v === 'string' ? v.slice(0, max) : undefined);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);

function cleanId(v, label = 'id') {
  if (typeof v !== 'string' || !v.trim() || v.length > 300) throw new ValidationError(`Invalid ${label}`);
  return v.trim();
}

function initialsFor(name) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase() ?? '')
      .join('') || 'K'
  );
}

function sanitizeProfile(p) {
  if (!isObj(p)) throw new ValidationError('Invalid profile');
  const name = str(p.name, 40)?.trim();
  if (!name) throw new ValidationError('Profile name is required');
  return {
    id: cleanId(p.id, 'profile id'),
    name,
    avatarColor: /^#[0-9a-f]{3,8}$/i.test(p.avatarColor || '') ? p.avatarColor : '#e53935',
    avatarInitials: str(p.avatarInitials, 3) || initialsFor(name),
  };
}

function sanitizeAddon(a) {
  if (!isObj(a) || !isObj(a.manifest)) throw new ValidationError('Invalid add-on');
  const url = str(a.url, 4000);
  const baseUrl = str(a.baseUrl, 4000);
  if (!url || !/^https?:\/\//i.test(url) || !baseUrl) throw new ValidationError('Invalid add-on URL');
  if (!a.manifest.id || !a.manifest.name || !Array.isArray(a.manifest.resources)) {
    throw new ValidationError('Invalid add-on manifest');
  }
  const manifestJson = JSON.stringify(a.manifest);
  if (manifestJson.length > 512 * 1024) throw new ValidationError('Add-on manifest too large');
  return {
    url,
    baseUrl,
    enabled: a.enabled !== false,
    addedAt: num(a.addedAt) ?? Date.now(),
    manifest: JSON.parse(manifestJson),
  };
}

function sanitizeMediaRef(item) {
  if (!isObj(item)) throw new ValidationError('Invalid item');
  return {
    id: cleanId(item.id, 'item id'),
    type: str(item.type, 40) || 'movie',
    name: str(item.name, 500) || 'Untitled',
    poster: str(item.poster),
    background: str(item.background),
    logo: str(item.logo),
  };
}

function sanitizeLibraryItem(item) {
  return {
    ...sanitizeMediaRef(item),
    releaseInfo: str(item.releaseInfo, 40),
    imdbRating: str(item.imdbRating, 10),
    addedAt: num(item.addedAt) ?? Date.now(),
  };
}

function sanitizeProgress(item) {
  const currentTime = num(item?.currentTime);
  const duration = num(item?.duration);
  if (currentTime === undefined || duration === undefined || duration <= 0 || currentTime < 0) {
    throw new ValidationError('Progress needs currentTime and duration in seconds');
  }
  return {
    ...sanitizeMediaRef(item),
    episodeId: str(item.episodeId, 300),
    episodeTitle: str(item.episodeTitle, 500),
    season: num(item.season),
    episode: num(item.episode),
    currentTime: Math.min(currentTime, duration),
    duration,
    streamUrl: str(item.streamUrl, 4000),
    updatedAt: Date.now(),
  };
}

function sanitizeSettings(obj) {
  if (obj === undefined) return undefined;
  if (obj === null) return null;
  if (!isObj(obj)) throw new ValidationError('Settings must be an object');
  const json = JSON.stringify(obj);
  if (json.length > 16 * 1024) throw new ValidationError('Settings too large');
  return JSON.parse(json);
}

export class StateStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.file = path.join(dataDir, 'state.json');
    this.state = defaultState();
    this.saveTimer = null;
    this.writing = Promise.resolve();
  }

  async load() {
    await fsp.mkdir(this.dataDir, {recursive: true});
    try {
      const raw = await fsp.readFile(this.file, 'utf8');
      const parsed = JSON.parse(raw);
      this.state = {...defaultState(), ...parsed};
      if (!Array.isArray(this.state.profiles) || this.state.profiles.length === 0) {
        this.state.profiles = defaultState().profiles;
      }
      if (!isObj(this.state.data)) this.state.data = {};
      for (const p of this.state.profiles) this.ensureProfileData(p.id);
    } catch (err) {
      if (err.code !== 'ENOENT') {
        // Keep the unreadable file for manual recovery instead of overwriting it.
        const backup = `${this.file}.corrupt-${Date.now()}`;
        await fsp.copyFile(this.file, backup).catch(() => {});
        console.error(`[state] Could not parse ${this.file} (${err.message}); saved a copy to ${backup}`);
      }
      this.state = defaultState();
      await this.flush();
    }
    return this;
  }

  ensureProfileData(profileId) {
    if (!isObj(this.state.data[profileId])) this.state.data[profileId] = {library: [], history: []};
    const d = this.state.data[profileId];
    if (!Array.isArray(d.library)) d.library = [];
    if (!Array.isArray(d.history)) d.history = [];
    return d;
  }

  requireProfile(profileId) {
    const profile = this.state.profiles.find((p) => p.id === profileId);
    if (!profile) {
      const err = new ValidationError('Profile not found');
      err.status = 404;
      throw err;
    }
    return this.ensureProfileData(profileId);
  }

  snapshot() {
    return this.state;
  }

  changed() {
    this.state.rev += 1;
    this.state.updatedAt = Date.now();
    this.state.initialized = true;
    clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => this.flush().catch((e) => console.error('[state] save failed', e)), 250);
    return this.state.rev;
  }

  async flush() {
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    const json = JSON.stringify(this.state, null, 2);
    this.writing = this.writing.then(async () => {
      const tmp = `${this.file}.tmp`;
      const fh = await fsp.open(tmp, 'w');
      try {
        await fh.writeFile(json, 'utf8');
        await fh.sync();
      } finally {
        await fh.close();
      }
      await fsp.rename(tmp, this.file);
    });
    return this.writing;
  }

  flushSync() {
    if (!this.saveTimer) return;
    clearTimeout(this.saveTimer);
    this.saveTimer = null;
    const tmp = `${this.file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2));
    fs.renameSync(tmp, this.file);
  }

  // -- mutations ------------------------------------------------------------

  setAddons(addons) {
    if (!Array.isArray(addons)) throw new ValidationError('addons must be an array');
    const clean = addons.slice(0, MAX_ADDONS).map(sanitizeAddon);
    const seen = new Set();
    this.state.addons = clean.filter((a) => (seen.has(a.url) ? false : seen.add(a.url)));
    return this.changed();
  }

  setSettings({playbackSettings, appearanceSettings}) {
    const pb = sanitizeSettings(playbackSettings);
    const ap = sanitizeSettings(appearanceSettings);
    if (pb !== undefined) this.state.playbackSettings = pb && {...(this.state.playbackSettings || {}), ...pb};
    if (ap !== undefined) this.state.appearanceSettings = ap && {...(this.state.appearanceSettings || {}), ...ap};
    return this.changed();
  }

  addProfile({name, avatarColor, id}) {
    if (this.state.profiles.length >= MAX_PROFILES) throw new ValidationError('Too many profiles');
    const profile = sanitizeProfile({
      id: id && !this.state.profiles.some((p) => p.id === id) ? id : `profile_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
      name,
      avatarColor,
    });
    this.state.profiles.push(profile);
    this.ensureProfileData(profile.id);
    this.changed();
    return profile;
  }

  updateProfile(profileId, patch) {
    const idx = this.state.profiles.findIndex((p) => p.id === profileId);
    if (idx === -1) this.requireProfile(profileId);
    const current = this.state.profiles[idx];
    const name = patch?.name !== undefined ? patch.name : current.name;
    const next = sanitizeProfile({
      ...current,
      ...patch,
      id: current.id,
      name,
      avatarInitials: patch?.name !== undefined ? initialsFor(String(name)) : current.avatarInitials,
    });
    this.state.profiles[idx] = next;
    this.changed();
    return next;
  }

  deleteProfile(profileId) {
    this.requireProfile(profileId);
    if (this.state.profiles.length <= 1) throw new ValidationError('At least one profile is required');
    this.state.profiles = this.state.profiles.filter((p) => p.id !== profileId);
    delete this.state.data[profileId];
    return this.changed();
  }

  putLibraryItem(profileId, item) {
    const d = this.requireProfile(profileId);
    const clean = sanitizeLibraryItem(item);
    d.library = [clean, ...d.library.filter((i) => i.id !== clean.id)].slice(0, MAX_LIBRARY);
    return this.changed();
  }

  deleteLibraryItem(profileId, itemId) {
    const d = this.requireProfile(profileId);
    d.library = d.library.filter((i) => i.id !== itemId);
    return this.changed();
  }

  putProgress(profileId, entry) {
    const d = this.requireProfile(profileId);
    const clean = sanitizeProgress(entry);
    d.history = [clean, ...d.history.filter((i) => i.id !== clean.id)].slice(0, MAX_HISTORY);
    return this.changed();
  }

  deleteProgress(profileId, itemId) {
    const d = this.requireProfile(profileId);
    d.history = d.history.filter((i) => i.id !== itemId);
    return this.changed();
  }

  clearProgress(profileId) {
    const d = this.requireProfile(profileId);
    d.history = [];
    return this.changed();
  }

  /** One-time import of data a device had in localStorage before server sync existed. */
  importLegacy(payload) {
    if (!isObj(payload)) throw new ValidationError('Invalid import payload');
    if (Array.isArray(payload.addons) && payload.addons.length) {
      const existing = new Set(this.state.addons.map((a) => a.url));
      for (const a of payload.addons) {
        try {
          const clean = sanitizeAddon(a);
          if (!existing.has(clean.url)) {
            this.state.addons.push(clean);
            existing.add(clean.url);
          }
        } catch {
          /* skip invalid */
        }
      }
    }
    if (Array.isArray(payload.profiles)) {
      for (const p of payload.profiles.slice(0, MAX_PROFILES)) {
        try {
          const clean = sanitizeProfile(p);
          if (!this.state.profiles.some((x) => x.id === clean.id)) this.state.profiles.push(clean);
        } catch {
          /* skip invalid */
        }
      }
    }
    if (payload.playbackSettings && !this.state.playbackSettings) {
      this.state.playbackSettings = sanitizeSettings(payload.playbackSettings);
    }
    if (payload.appearanceSettings && !this.state.appearanceSettings) {
      this.state.appearanceSettings = sanitizeSettings(payload.appearanceSettings);
    }
    if (isObj(payload.data)) {
      for (const [profileId, d] of Object.entries(payload.data)) {
        if (!this.state.profiles.some((p) => p.id === profileId) || !isObj(d)) continue;
        const target = this.ensureProfileData(profileId);
        for (const item of Array.isArray(d.library) ? d.library : []) {
          try {
            const clean = sanitizeLibraryItem(item);
            if (!target.library.some((i) => i.id === clean.id)) target.library.push(clean);
          } catch {
            /* skip invalid */
          }
        }
        for (const item of Array.isArray(d.history) ? d.history : []) {
          if (item?.isStarter) continue;
          try {
            const clean = {...sanitizeProgress(item), updatedAt: num(item.updatedAt) ?? Date.now()};
            if (!target.history.some((i) => i.id === clean.id)) target.history.push(clean);
          } catch {
            /* skip invalid */
          }
        }
        target.history.sort((a, b) => b.updatedAt - a.updatedAt);
        target.history = target.history.slice(0, MAX_HISTORY);
      }
    }
    return this.changed();
  }
}
