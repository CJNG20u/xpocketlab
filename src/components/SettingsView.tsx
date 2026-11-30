import React, {useEffect, useState} from 'react';
import {
  ArrowDown,
  ArrowUp,
  Bell,
  Check,
  ChevronLeft,
  ChevronRight,
  Compass,
  LayoutGrid,
  Loader2,
  Pencil,
  Palette,
  Play,
  Plus,
  RefreshCw,
  Server,
  Trash2,
  User,
  Users,
  X,
} from 'lucide-react';
import {
  CINEMETA_MANIFEST_URL,
  OPENSUBTITLES_V3_URL,
} from '../services/stremioClient';
import {getServerInfo, type ServerInfo} from '../services/api';
import type {SyncStatus} from '../hooks/useAppState';
import type {
  AppearanceSettings,
  InstalledAddon,
  PlaybackSettings,
  UserProfile,
} from '../types/stremio';
import {PWAInstallButton} from './PWAStatus';

interface SettingsViewProps {
  addons: InstalledAddon[];
  onAddAddon: (url: string) => Promise<unknown>;
  onToggleAddon: (url: string) => void;
  onRemoveAddon: (url: string) => void;
  onMoveAddon: (url: string, direction: -1 | 1) => void;
  onRefreshAddon: (url: string) => Promise<unknown>;
  profiles: UserProfile[];
  activeProfile: UserProfile;
  onSelectProfile: (id: string) => void;
  onAddProfile: (name: string, color: string) => Promise<void>;
  onRenameProfile: (id: string, name: string) => Promise<void>;
  onDeleteProfile: (id: string) => Promise<void>;
  syncStatus: SyncStatus;
  playbackSettings: PlaybackSettings;
  onChangePlayback: React.Dispatch<React.SetStateAction<PlaybackSettings>>;
  appearanceSettings: AppearanceSettings;
  onChangeAppearance: React.Dispatch<React.SetStateAction<AppearanceSettings>>;
  watchHistoryCount: number;
  libraryCount: number;
  onClearWatchHistory: () => void;
}

type SettingsPanelId =
  | null
  | 'account'
  | 'profiles'
  | 'appearance'
  | 'layout'
  | 'addons'
  | 'playback'
  | 'server'
  | 'tracking'
  | 'notifications';

export const SettingsView: React.FC<SettingsViewProps> = ({
  addons,
  onAddAddon,
  onToggleAddon,
  onRemoveAddon,
  onMoveAddon,
  onRefreshAddon,
  profiles,
  activeProfile,
  onSelectProfile,
  onAddProfile,
  onRenameProfile,
  onDeleteProfile,
  syncStatus,
  playbackSettings,
  onChangePlayback,
  appearanceSettings,
  onChangeAppearance,
  watchHistoryCount,
  libraryCount,
  onClearWatchHistory,
}) => {
  const [activePanel, setActivePanel] = useState<SettingsPanelId>(null);

  const enabledAddonsCount = addons.filter((a) => a.enabled).length;

  return (
    <div className="min-h-screen px-4 sm:px-6 lg:px-8 pt-safe pb-28 max-w-3xl mx-auto">
      <header className="pt-4 pb-5 flex items-center justify-between gap-4">
        <h1 className="font-display text-[32px] font-extrabold tracking-tight text-white">
          Settings
        </h1>
        <PWAInstallButton compact />
      </header>

      <div className="space-y-4">
        {/* Group 1: Account, Switch Profile, Watch party */}
        <SettingsGroup>
          <SettingsRow
            icon={<User className="w-[18px] h-[18px]" />}
            title="Account"
            subtitle={`Watching as ${activeProfile.name} · ${
              syncStatus === 'online' ? 'Synced to server' : syncStatus === 'offline' ? 'Offline — changes will sync later' : 'Connecting…'
            }`}
            onClick={() => setActivePanel('account')}
          />
          <SettingsRow
            icon={<Users className="w-[18px] h-[18px]" />}
            title="Switch Profile"
            subtitle="Change to a different profile."
            onClick={() => setActivePanel('profiles')}
          />
        </SettingsGroup>

        {/* Group 2: Appearance, Layout */}
        <SettingsGroup>
          <SettingsRow
            icon={<Palette className="w-[18px] h-[18px]" />}
            title="Appearance"
            subtitle="Themes, app icon, and language"
            onClick={() => setActivePanel('appearance')}
          />
          <SettingsRow
            icon={<LayoutGrid className="w-[18px] h-[18px]" />}
            title="Layout"
            subtitle="Home, cards, details, streams, and navigation"
            onClick={() => setActivePanel('layout')}
          />
        </SettingsGroup>

        {/* Group 3: Content & Discovery (Stremio Add-ons), Playback */}
        <SettingsGroup>
          <SettingsRow
            icon={<Compass className="w-[18px] h-[18px]" />}
            title="Content & Discovery"
            subtitle={`Manage addons and discovery sources (${enabledAddonsCount} active).`}
            onClick={() => setActivePanel('addons')}
          />
          <SettingsRow
            icon={<Play className="w-[18px] h-[18px]" fill="currentColor" />}
            title="Playback"
            subtitle="Compatibility mode, subtitles, and auto-play"
            onClick={() => setActivePanel('playback')}
          />
        </SettingsGroup>

        {/* Group 4: Integrations, Tracking */}
        <SettingsGroup>
          <SettingsRow
            icon={<Server className="w-[18px] h-[18px]" />}
            title="Server"
            subtitle="Backend status, FFmpeg and sync"
            onClick={() => setActivePanel('server')}
          />
          <SettingsRow
            icon={<RefreshCw className="w-[18px] h-[18px]" />}
            title="Watch History"
            subtitle="Progress and Continue Watching, synced across your devices."
            onClick={() => setActivePanel('tracking')}
          />
        </SettingsGroup>

        {/* Group 5: Notifications */}
        <SettingsGroup>
          <SettingsRow
            icon={<Bell className="w-[18px] h-[18px]" />}
            title="Notifications"
            subtitle="Allow notifications on this device and send a test."
            onClick={() => setActivePanel('notifications')}
          />
        </SettingsGroup>
      </div>

      {/* Sub-panel Drawer / Modal */}
      {activePanel && (
        <SettingsModal
          panel={activePanel}
          onClose={() => setActivePanel(null)}
          addons={addons}
          onAddAddon={onAddAddon}
          onToggleAddon={onToggleAddon}
          onRemoveAddon={onRemoveAddon}
          onMoveAddon={onMoveAddon}
          onRefreshAddon={onRefreshAddon}
          profiles={profiles}
          activeProfile={activeProfile}
          onSelectProfile={onSelectProfile}
          onAddProfile={onAddProfile}
          onRenameProfile={onRenameProfile}
          onDeleteProfile={onDeleteProfile}
          syncStatus={syncStatus}
          playbackSettings={playbackSettings}
          onChangePlayback={onChangePlayback}
          appearanceSettings={appearanceSettings}
          onChangeAppearance={onChangeAppearance}
          watchHistoryCount={watchHistoryCount}
          libraryCount={libraryCount}
          onClearWatchHistory={onClearWatchHistory}
        />
      )}
    </div>
  );
};

const SettingsGroup: React.FC<{children: React.ReactNode}> = ({children}) => (
  <div className="rounded-3xl bg-[#141416] border border-white/[0.06] divide-y divide-white/[0.06] overflow-hidden">
    {children}
  </div>
);

const SettingsRow: React.FC<{
  icon: React.ReactNode;
  title: string;
  subtitle: string;
  onClick: () => void;
}> = ({icon, title, subtitle, onClick}) => (
  <button
    type="button"
    onClick={onClick}
    className="w-full flex items-center gap-3.5 px-4 py-3.5 min-h-[64px] text-left hover:bg-white/[0.03] active:bg-white/[0.05] transition"
  >
    <div className="w-9 h-9 rounded-full bg-[#2a1215] text-[#ef4444] flex items-center justify-center shrink-0">
      {icon}
    </div>
    <div className="min-w-0 flex-1">
      <p className="text-[15px] font-semibold text-white leading-snug">{title}</p>
      <p className="text-[13px] text-zinc-400 leading-snug mt-0.5 line-clamp-2">{subtitle}</p>
    </div>
    <ChevronRight className="w-4 h-4 text-zinc-600 shrink-0" />
  </button>
);

interface SettingsModalProps extends SettingsViewProps {
  panel: Exclude<SettingsPanelId, null>;
  onClose: () => void;
}

const SettingsModal: React.FC<SettingsModalProps> = ({
  panel,
  onClose,
  addons,
  onAddAddon,
  onToggleAddon,
  onRemoveAddon,
  onMoveAddon,
  onRefreshAddon,
  profiles,
  activeProfile,
  onSelectProfile,
  onAddProfile,
  onRenameProfile,
  onDeleteProfile,
  syncStatus,
  playbackSettings,
  onChangePlayback,
  appearanceSettings,
  onChangeAppearance,
  watchHistoryCount,
  libraryCount,
  onClearWatchHistory,
}) => {
  const [manifestInput, setManifestInput] = useState('');
  const [addonBusy, setAddonBusy] = useState(false);
  const [addonError, setAddonError] = useState<string | null>(null);
  const [addonSuccess, setAddonSuccess] = useState<string | null>(null);
  const [newProfileName, setNewProfileName] = useState('');
  const [profileBusy, setProfileBusy] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const [notifStatus, setNotifStatus] = useState<string | null>(null);
  const [serverInfo, setServerInfo] = useState<ServerInfo | null>(null);
  const [serverError, setServerError] = useState<string | null>(null);

  useEffect(() => {
    if (panel !== 'server') return;
    getServerInfo()
      .then((info) => {
        setServerInfo(info);
        setServerError(null);
      })
      .catch((err) => setServerError(err instanceof Error ? err.message : 'Server unreachable'));
  }, [panel]);

  const runProfileAction = async (fn: () => Promise<void>) => {
    setProfileBusy(true);
    setProfileError(null);
    try {
      await fn();
    } catch (err) {
      setProfileError(err instanceof Error ? err.message : 'Profile update failed');
    } finally {
      setProfileBusy(false);
    }
  };

  const titles: Record<Exclude<SettingsPanelId, null>, string> = {
    account: 'Account',
    profiles: 'Profiles',
    appearance: 'Appearance',
    layout: 'Layout',
    addons: 'Content & Discovery',
    playback: 'Playback',
    server: 'Server',
    tracking: 'Watch History',
    notifications: 'Notifications',
  };

  const handleInstallAddon = async (urlToAdd: string) => {
    setAddonBusy(true);
    setAddonError(null);
    setAddonSuccess(null);
    try {
      await onAddAddon(urlToAdd);
      setManifestInput('');
      setAddonSuccess('Add-on manifest installed and synced.');
    } catch (err) {
      setAddonError(err instanceof Error ? err.message : 'Failed to load add-on manifest');
    } finally {
      setAddonBusy(false);
    }
  };

  const handleTestNotification = async () => {
    if (!('Notification' in window)) {
      setNotifStatus('Browser notifications are not supported in this context.');
      return;
    }
    const perm =
      Notification.permission === 'granted'
        ? 'granted'
        : await Notification.requestPermission();
    if (perm === 'granted') {
      const reg = await navigator.serviceWorker?.getRegistration();
      const options = {body: 'Notifications work on this device.', icon: '/pwa-192x192.png'};
      // Android only shows notifications through the service worker.
      if (reg) await reg.showNotification('xPocketLab', options);
      else new Notification('xPocketLab', options);
      setNotifStatus('Test notification dispatched.');
    } else {
      setNotifStatus('Notification permission was declined by the browser.');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/80 backdrop-blur-md flex items-end sm:items-center justify-center sm:p-6"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-xl max-h-[88vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-[#121215] border border-white/10 shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/[0.06] shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] -ml-2 flex items-center justify-center rounded-full text-zinc-300 hover:text-white hover:bg-white/[0.06]"
            aria-label="Back to settings"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <h2 className="font-display text-base font-bold text-white">{titles[panel]}</h2>
          <button
            type="button"
            onClick={onClose}
            className="min-w-[40px] min-h-[40px] -mr-2 flex items-center justify-center rounded-full text-zinc-400 hover:text-white hover:bg-white/[0.06]"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="overflow-y-auto p-5 space-y-5">
          {panel === 'addons' && (
            <>
              <div>
                <label
                  htmlFor="addon-manifest-url"
                  className="block text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2"
                >
                  Install Stremio Add-on via manifest.json URL
                </label>
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (manifestInput.trim()) handleInstallAddon(manifestInput);
                  }}
                  className="flex flex-col sm:flex-row gap-2.5"
                >
                  <input
                    id="addon-manifest-url"
                    type="url"
                    value={manifestInput}
                    onChange={(e) => setManifestInput(e.target.value)}
                    placeholder="https://example.com/manifest.json"
                    className="flex-1 min-h-[46px] px-4 rounded-xl bg-black border border-white/10 text-sm text-white placeholder:text-zinc-600 focus:outline-none focus:border-white/30"
                  />
                  <button
                    type="submit"
                    disabled={addonBusy || !manifestInput.trim()}
                    className="min-h-[46px] px-5 rounded-xl bg-white text-black font-semibold text-sm hover:bg-zinc-200 disabled:opacity-45 transition inline-flex items-center justify-center gap-2 shrink-0"
                  >
                    {addonBusy ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : (
                      <Plus className="w-4 h-4" />
                    )}
                    Install Add-on
                  </button>
                </form>

                {addonError && (
                  <p className="mt-2.5 text-xs text-red-400 bg-red-950/40 border border-red-500/25 rounded-xl px-3.5 py-2.5">
                    {addonError}
                  </p>
                )}
                {addonSuccess && (
                  <p className="mt-2.5 text-xs text-emerald-400 bg-emerald-950/40 border border-emerald-500/25 rounded-xl px-3.5 py-2.5">
                    {addonSuccess}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={addonBusy}
                    onClick={() => handleInstallAddon(CINEMETA_MANIFEST_URL)}
                    className="text-xs px-3 py-1.5 rounded-lg bg-white/[0.06] text-zinc-200 hover:bg-white/10 transition"
                  >
                    + Cinemeta (Default)
                  </button>
                  <button
                    type="button"
                    disabled={addonBusy}
                    onClick={() => handleInstallAddon(OPENSUBTITLES_V3_URL)}
                    className="text-xs px-3 py-1.5 rounded-lg bg-white/[0.06] text-zinc-200 hover:bg-white/10 transition"
                  >
                    + OpenSubtitles v3
                  </button>
                </div>
              </div>

              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2.5">
                  Installed Add-ons ({addons.length})
                </h3>
                <div className="space-y-2.5">
                  {addons.map((addon) => {
                    const resourceNames = addon.manifest.resources.map((r) =>
                      typeof r === 'string' ? r : r.name,
                    );
                    return (
                      <div
                        key={addon.url}
                        className="rounded-2xl bg-black/70 border border-white/[0.08] p-4 flex flex-col gap-3"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0">
                            <div className="flex items-center gap-2">
                              <h4 className="text-sm font-semibold text-white truncate">
                                {addon.manifest.name}
                              </h4>
                              <span className="text-[11px] font-mono text-zinc-500">
                                v{addon.manifest.version}
                              </span>
                            </div>
                            <p className="text-xs text-zinc-400 mt-1 line-clamp-2">
                              {addon.manifest.description || addon.url}
                            </p>
                            <p className="text-[11px] text-zinc-500 mt-1.5">
                              Resources: {resourceNames.join(' · ')}
                            </p>
                          </div>

                          <button
                            type="button"
                            role="switch"
                            aria-checked={addon.enabled}
                            onClick={() => onToggleAddon(addon.url)}
                            className={`w-12 h-7 rounded-full transition-colors p-1 shrink-0 ${
                              addon.enabled ? 'bg-red-600' : 'bg-zinc-700'
                            }`}
                          >
                            <span
                              className={`block w-5 h-5 rounded-full bg-white transition-transform ${
                                addon.enabled ? 'translate-x-5' : 'translate-x-0'
                              }`}
                            />
                          </button>
                        </div>

                        <div className="flex items-center justify-between pt-2 border-t border-white/[0.06] text-xs">
                          <span className="text-zinc-500 truncate max-w-[160px] font-mono text-[11px]">
                            {addon.url}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              aria-label="Move up"
                              onClick={() => onMoveAddon(addon.url, -1)}
                              className="p-1.5 rounded-lg bg-white/[0.05] text-zinc-300 hover:text-white hover:bg-white/10 transition"
                            >
                              <ArrowUp className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              aria-label="Move down"
                              onClick={() => onMoveAddon(addon.url, 1)}
                              className="p-1.5 rounded-lg bg-white/[0.05] text-zinc-300 hover:text-white hover:bg-white/10 transition"
                            >
                              <ArrowDown className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => void onRefreshAddon(addon.url).catch(() => {})}
                              className="px-2.5 py-1.5 rounded-lg bg-white/[0.05] text-zinc-300 hover:text-white hover:bg-white/10 transition inline-flex items-center gap-1"
                            >
                              <RefreshCw className="w-3 h-3" />
                              Sync
                            </button>
                            <button
                              type="button"
                              onClick={() => onRemoveAddon(addon.url)}
                              className="px-2.5 py-1.5 rounded-lg bg-red-950/40 text-red-400 hover:bg-red-900/50 transition inline-flex items-center gap-1"
                            >
                              <Trash2 className="w-3 h-3" />
                              Remove
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {panel === 'playback' && (
            <div className="space-y-4">
              <ToggleRow
                label="Prioritize .mp4 direct streams"
                description="Ranks native browser-compatible MP4 streams first when selecting sources."
                checked={playbackSettings.prioritizeMp4}
                onChange={(v) => onChangePlayback((p) => ({...p, prioritizeMp4: v}))}
              />
              <div className="rounded-2xl bg-black/60 border border-white/[0.06] p-4 space-y-3">
                <div>
                  <p className="text-sm font-semibold text-white">Compatibility mode</p>
                  <p className="text-xs text-zinc-400 mt-0.5">
                    Remuxes MKV files and converts AC3 / EAC3 / DTS audio to AAC on the server so they play
                    natively. Video is copied, not re-encoded.
                  </p>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      {id: 'auto', label: 'Auto'},
                      {id: 'always', label: 'Always'},
                      {id: 'off', label: 'Off'},
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => onChangePlayback((p) => ({...p, compatibilityMode: opt.id}))}
                      className={`min-h-[40px] rounded-xl text-xs font-semibold transition ${
                        (playbackSettings.compatibilityMode || 'auto') === opt.id
                          ? 'bg-white text-black'
                          : 'bg-black border border-white/10 text-zinc-300'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <ToggleRow
                label="Route direct streams through the server"
                description="Byte-for-byte proxy for links that block browsers or use http:// on an https app."
                checked={playbackSettings.proxyStreamsByDefault}
                onChange={(v) => onChangePlayback((p) => ({...p, proxyStreamsByDefault: v}))}
              />
              <ToggleRow
                label="Auto-play next episode"
                description="Automatically queue the next episode when playback finishes."
                checked={playbackSettings.autoPlayNext}
                onChange={(v) => onChangePlayback((p) => ({...p, autoPlayNext: v}))}
              />

              <div className="pt-2">
                <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
                  Default Playback Speed
                </p>
                <div className="grid grid-cols-5 gap-2">
                  {[0.75, 1, 1.25, 1.5, 2].map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => onChangePlayback((p) => ({...p, defaultSpeed: spd}))}
                      className={`min-h-[42px] rounded-xl text-xs font-semibold tabular-nums transition ${
                        playbackSettings.defaultSpeed === spd
                          ? 'bg-white text-black'
                          : 'bg-black border border-white/10 text-zinc-300'
                      }`}
                    >
                      {spd}x
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
                  Preferred Subtitle Language
                </p>
                <div className="grid grid-cols-4 gap-2">
                  {[
                    {code: 'off', label: 'Off'},
                    {code: 'eng', label: 'English'},
                    {code: 'spa', label: 'Spanish'},
                    {code: 'fre', label: 'French'},
                    {code: 'ger', label: 'German'},
                    {code: 'ita', label: 'Italian'},
                    {code: 'por', label: 'Portuguese'},
                    {code: 'dut', label: 'Dutch'},
                  ].map((lang) => (
                    <button
                      key={lang.code}
                      type="button"
                      onClick={() =>
                        onChangePlayback((p) => ({...p, defaultSubtitleLang: lang.code}))
                      }
                      className={`min-h-[40px] rounded-xl text-xs font-medium transition ${
                        playbackSettings.defaultSubtitleLang === lang.code
                          ? 'bg-white text-black'
                          : 'bg-black border border-white/10 text-zinc-300'
                      }`}
                    >
                      {lang.label}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
                  Subtitle Size
                </p>
                <div className="grid grid-cols-3 gap-2">
                  {(['small', 'medium', 'large'] as const).map((size) => (
                    <button
                      key={size}
                      type="button"
                      onClick={() => onChangePlayback((p) => ({...p, subtitleSize: size}))}
                      className={`min-h-[40px] rounded-xl text-xs font-medium capitalize transition ${
                        playbackSettings.subtitleSize === size
                          ? 'bg-white text-black'
                          : 'bg-black border border-white/10 text-zinc-300'
                      }`}
                    >
                      {size}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          )}

          {panel === 'profiles' && (
            <div className="space-y-4">
              <div className="space-y-2">
                {profiles.map((prof) => {
                  const isCurrent = prof.id === activeProfile.id;
                  const editing = editingProfileId === prof.id;
                  return (
                    <div
                      key={prof.id}
                      className={`flex items-center gap-3 p-3 rounded-2xl border transition ${
                        isCurrent ? 'bg-[#2a1215]/70 border-red-500/40' : 'bg-black/60 border-white/[0.08]'
                      }`}
                    >
                      <span
                        className="w-10 h-10 rounded-full flex items-center justify-center font-bold text-sm text-white shrink-0"
                        style={{backgroundColor: prof.avatarColor}}
                      >
                        {prof.avatarInitials}
                      </span>
                      {editing ? (
                        <form
                          className="flex-1 flex gap-2"
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!editingName.trim()) return;
                            void runProfileAction(async () => {
                              await onRenameProfile(prof.id, editingName);
                              setEditingProfileId(null);
                            });
                          }}
                        >
                          <input
                            autoFocus
                            value={editingName}
                            onChange={(e) => setEditingName(e.target.value)}
                            maxLength={40}
                            className="flex-1 min-w-0 min-h-[40px] px-3 rounded-xl bg-black border border-white/15 text-sm text-white focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={profileBusy}
                            className="min-h-[40px] px-3 rounded-xl bg-white text-black text-xs font-semibold"
                          >
                            Save
                          </button>
                        </form>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            onSelectProfile(prof.id);
                            onClose();
                          }}
                          className="flex-1 min-w-0 text-left min-h-[40px]"
                        >
                          <span className="block text-sm font-semibold text-white truncate">{prof.name}</span>
                          {isCurrent && <span className="text-[11px] text-red-300">Watching now</span>}
                        </button>
                      )}
                      {!editing && (
                        <div className="flex items-center gap-1 shrink-0">
                          {isCurrent && <Check className="w-4 h-4 text-red-400 mr-1" />}
                          <button
                            type="button"
                            aria-label={`Rename ${prof.name}`}
                            onClick={() => {
                              setEditingProfileId(prof.id);
                              setEditingName(prof.name);
                            }}
                            className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-400 hover:text-white hover:bg-white/10"
                          >
                            <Pencil className="w-4 h-4" />
                          </button>
                          {profiles.length > 1 && (
                            <button
                              type="button"
                              aria-label={`Delete ${prof.name}`}
                              disabled={profileBusy}
                              onClick={() => {
                                if (
                                  window.confirm(
                                    `Delete profile "${prof.name}"? Its library and watch history will be removed from the server. This can't be undone.`,
                                  )
                                ) {
                                  void runProfileAction(() => onDeleteProfile(prof.id));
                                }
                              }}
                              className="w-9 h-9 rounded-full flex items-center justify-center text-zinc-500 hover:text-red-400 hover:bg-red-950/40"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!newProfileName.trim()) return;
                  const colors = ['#e53935', '#d97706', '#059669', '#0284c7', '#7c3aed', '#db2777'];
                  void runProfileAction(async () => {
                    await onAddProfile(newProfileName, colors[profiles.length % colors.length]);
                    setNewProfileName('');
                  });
                }}
                className="flex gap-2 pt-2 border-t border-white/[0.06]"
              >
                <input
                  type="text"
                  value={newProfileName}
                  onChange={(e) => setNewProfileName(e.target.value)}
                  placeholder="New profile name"
                  maxLength={40}
                  className="flex-1 min-h-[44px] px-4 rounded-xl bg-black border border-white/10 text-sm text-white placeholder:text-zinc-600 focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={profileBusy || !newProfileName.trim()}
                  className="min-h-[44px] px-4 rounded-xl bg-white text-black font-semibold text-sm hover:bg-zinc-200 transition disabled:opacity-50 inline-flex items-center gap-2"
                >
                  {profileBusy && <Loader2 className="w-4 h-4 animate-spin" />}
                  Create
                </button>
              </form>
              {profileError && (
                <p className="text-xs text-red-400 bg-red-950/40 border border-red-500/25 rounded-xl px-3.5 py-2.5">
                  {profileError}
                </p>
              )}
              <p className="text-[11px] text-zinc-500">
                Profiles, add-ons, library and watch progress are stored on your server and shared by every
                device that opens this app. The active profile is remembered per device.
              </p>
            </div>
          )}

          {panel === 'appearance' && (
            <div className="space-y-4">
              <div>
                <p className="text-xs font-semibold uppercase tracking-wider text-zinc-400 mb-2">
                  Accent Highlight
                </p>
                <div className="grid grid-cols-4 gap-2">
                  {(
                    [
                      {id: 'crimson', label: 'Crimson', dot: 'bg-red-500'},
                      {id: 'amber', label: 'Amber', dot: 'bg-amber-400'},
                      {id: 'emerald', label: 'Emerald', dot: 'bg-emerald-400'},
                      {id: 'sky', label: 'Sky', dot: 'bg-sky-400'},
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() =>
                        onChangeAppearance((a) => ({...a, accentColor: opt.id}))
                      }
                      className={`min-h-[44px] rounded-xl border text-xs font-semibold flex items-center justify-center gap-2 transition ${
                        appearanceSettings.accentColor === opt.id
                          ? 'bg-white text-black border-white'
                          : 'bg-black border-white/10 text-zinc-300'
                      }`}
                    >
                      <span className={`w-2.5 h-2.5 rounded-full ${opt.dot}`} />
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <ToggleRow
                label="Compact poster cards"
                description="Show denser catalog rows on mobile and desktop."
                checked={appearanceSettings.compactCards}
                onChange={(v) => onChangeAppearance((a) => ({...a, compactCards: v}))}
              />
            </div>
          )}

          {panel === 'layout' && (
            <div className="space-y-4">
              <ToggleRow
                label="Featured Hero Banner"
                description="Show full-bleed featured carousel at the top of Home."
                checked={appearanceSettings.showHeroBanner}
                onChange={(v) => onChangeAppearance((a) => ({...a, showHeroBanner: v}))}
              />
              <ToggleRow
                label="Continue Watching Row"
                description="Show horizontal resume cards with progress bars on Home."
                checked={appearanceSettings.showContinueWatching}
                onChange={(v) =>
                  onChangeAppearance((a) => ({...a, showContinueWatching: v}))
                }
              />
            </div>
          )}

          {panel === 'account' && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-black/70 border border-white/[0.08] p-4 space-y-1">
                <p className="text-sm font-semibold text-white">
                  Profile: {activeProfile.name}
                </p>
                <p className="text-xs text-zinc-400">
                  {libraryCount} saved titles · {watchHistoryCount} watched items · {addons.length}{' '}
                  add-ons configured
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <PWAInstallButton />
              </div>
            </div>
          )}

          {panel === 'server' && (
            <div className="space-y-3">
              <div className="rounded-2xl bg-black/70 border border-white/[0.08] p-4 space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-semibold text-white">Backend</p>
                  <span
                    className={`text-[11px] font-semibold px-2 py-0.5 rounded-full ${
                      serverError ? 'bg-red-950/60 text-red-300' : 'bg-emerald-950/60 text-emerald-300'
                    }`}
                  >
                    {serverError ? 'Unreachable' : serverInfo ? 'Online' : 'Checking…'}
                  </span>
                </div>
                {serverError && <p className="text-xs text-red-300">{serverError}</p>}
                {serverInfo && (
                  <dl className="grid grid-cols-2 gap-y-1.5 text-xs">
                    <dt className="text-zinc-500">Version</dt>
                    <dd className="text-zinc-200 font-mono">{serverInfo.version}</dd>
                    <dt className="text-zinc-500">FFmpeg</dt>
                    <dd className={serverInfo.ffmpeg ? 'text-zinc-200 font-mono' : 'text-red-300'}>
                      {serverInfo.ffmpeg ? serverInfo.ffmpegVersion : 'Not installed'}
                    </dd>
                    <dt className="text-zinc-500">Active streams</dt>
                    <dd className="text-zinc-200 tabular-nums">{serverInfo.activeStreams}</dd>
                    <dt className="text-zinc-500">LAN add-ons</dt>
                    <dd className="text-zinc-200">{serverInfo.allowPrivateNetworks ? 'Allowed' : 'Blocked'}</dd>
                    <dt className="text-zinc-500">Sync</dt>
                    <dd className="text-zinc-200 capitalize">{syncStatus}</dd>
                  </dl>
                )}
              </div>
              <p className="text-xs text-zinc-400 leading-relaxed">
                Add-on requests go through <span className="font-mono text-zinc-300">/api/proxy</span>, subtitles are
                converted to WebVTT by <span className="font-mono text-zinc-300">/api/subtitles</span>, and
                compatibility mode streams from <span className="font-mono text-zinc-300">/api/remux</span> (HLS on
                iPhone and iPad).
              </p>
            </div>
          )}

          {panel === 'tracking' && (
            <div className="space-y-4">
              <div className="rounded-2xl bg-black/70 border border-white/[0.08] p-4 flex items-center justify-between gap-4">
                <div>
                  <p className="text-sm font-semibold text-white">Watch Progress</p>
                  <p className="text-xs text-zinc-400 mt-0.5 tabular-nums">
                    {watchHistoryCount} items tracked for {activeProfile.name}, saved every 10 seconds
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (window.confirm(`Clear all watch history for ${activeProfile.name}?`)) onClearWatchHistory();
                  }}
                  className="px-4 py-2 rounded-xl bg-red-950/50 text-red-400 text-xs font-semibold hover:bg-red-900/50 transition"
                >
                  Clear History
                </button>
              </div>
            </div>
          )}

          {panel === 'notifications' && (
            <div className="space-y-4">
              <p className="text-sm text-zinc-300">
                Allow notifications for this app on this device. On iPhone, notifications only work after adding
                the app to your Home Screen.
              </p>
              <button
                type="button"
                onClick={handleTestNotification}
                className="min-h-[44px] px-5 rounded-xl bg-white text-black font-semibold text-sm hover:bg-zinc-200 transition"
              >
                Send Test Notification
              </button>
              {notifStatus && (
                <p className="text-xs text-zinc-300 bg-white/[0.06] rounded-xl px-3.5 py-2.5">
                  {notifStatus}
                </p>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

const ToggleRow: React.FC<{
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}> = ({label, description, checked, onChange}) => (
  <div className="flex items-center justify-between gap-4 rounded-2xl bg-black/60 border border-white/[0.06] p-4">
    <div className="min-w-0">
      <p className="text-sm font-semibold text-white">{label}</p>
      <p className="text-xs text-zinc-400 mt-0.5">{description}</p>
    </div>
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      className={`w-12 h-7 rounded-full transition-colors p-1 shrink-0 ${
        checked ? 'bg-red-600' : 'bg-zinc-700'
      }`}
    >
      <span
        className={`block w-5 h-5 rounded-full bg-white transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-0'
        }`}
      />
    </button>
  </div>
);
