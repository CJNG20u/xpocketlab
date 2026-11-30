import React from 'react';
import {Archive, Home, Search} from 'lucide-react';
import type {UserProfile} from '../types/stremio';

export type NavTab = 'home' | 'search' | 'library' | 'profile';

interface BottomNavProps {
  activeTab: NavTab;
  onChange: (tab: NavTab) => void;
  profile: UserProfile;
  accentColor: 'crimson' | 'amber' | 'emerald' | 'sky';
}

const ACCENT_MAP: Record<
  BottomNavProps['accentColor'],
  {pill: string; text: string; ring: string}
> = {
  crimson: {
    pill: 'bg-[#3a1618]/90',
    text: 'text-[#ef4444]',
    ring: 'border-[#ef4444]',
  },
  amber: {
    pill: 'bg-amber-950/85',
    text: 'text-amber-400',
    ring: 'border-amber-400',
  },
  emerald: {
    pill: 'bg-emerald-950/85',
    text: 'text-emerald-400',
    ring: 'border-emerald-400',
  },
  sky: {
    pill: 'bg-sky-950/85',
    text: 'text-sky-400',
    ring: 'border-sky-400',
  },
};

export const BottomNav: React.FC<BottomNavProps> = ({
  activeTab,
  onChange,
  profile,
  accentColor,
}) => {
  const accent = ACCENT_MAP[accentColor];

  const tabs: Array<{id: NavTab; label: string}> = [
    {id: 'home', label: 'Home'},
    {id: 'search', label: 'Search'},
    {id: 'library', label: 'Library'},
    {id: 'profile', label: 'Profile'},
  ];

  return (
    <nav
      aria-label="Primary navigation"
      className="fixed bottom-4 left-1/2 -translate-x-1/2 z-40 w-[calc(100%-2rem)] max-w-[360px] rounded-full bg-[#18181b]/80 backdrop-blur-2xl border border-white/[0.12] shadow-[0_14px_40px_rgba(0,0,0,0.8)] p-1.5"
    >
      <div className="grid grid-cols-4 items-center gap-1">
        {tabs.map((tab) => {
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => onChange(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`min-h-[46px] rounded-full flex flex-col items-center justify-center gap-0.5 px-2 py-1 transition-all duration-200 ${
                isActive
                  ? `${accent.pill} ${accent.text}`
                  : 'text-zinc-300/85 hover:text-white hover:bg-white/[0.05]'
              }`}
            >
              {tab.id === 'home' && <Home className="w-[20px] h-[20px]" strokeWidth={isActive ? 2.4 : 2} />}
              {tab.id === 'search' && <Search className="w-[20px] h-[20px]" strokeWidth={isActive ? 2.4 : 2} />}
              {tab.id === 'library' && <Archive className="w-[20px] h-[20px]" strokeWidth={isActive ? 2.4 : 2} />}
              {tab.id === 'profile' && (
                <span
                  className={`w-[22px] h-[22px] rounded-full flex items-center justify-center text-[10px] font-bold text-white border-[1.5px] ${
                    isActive ? accent.ring : 'border-zinc-400/60'
                  }`}
                  style={{backgroundColor: profile.avatarColor}}
                >
                  {profile.avatarInitials}
                </span>
              )}
              <span className="text-[10px] font-medium tracking-tight leading-none mt-0.5 whitespace-nowrap">
                {tab.label}
              </span>
            </button>
          );
        })}
      </div>
    </nav>
  );
};
