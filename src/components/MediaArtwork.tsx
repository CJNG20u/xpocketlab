import React, {useState} from 'react';
import {Film} from 'lucide-react';

interface MediaArtworkProps {
  src?: string;
  alt: string;
  className?: string;
  fallbackTitle?: string;
  variant?: 'poster' | 'backdrop' | 'logo';
}

export const MediaArtwork: React.FC<MediaArtworkProps> = ({
  src,
  alt,
  className = '',
  fallbackTitle,
  variant = 'poster',
}) => {
  const [failed, setFailed] = useState(false);

  if (!src || failed) {
    if (variant === 'logo') {
      return (
        <span className="font-display text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight text-white text-center drop-shadow-[0_4px_24px_rgba(0,0,0,0.85)] leading-tight text-balance">
          {fallbackTitle || alt}
        </span>
      );
    }

    return (
      <div
        className={`flex flex-col items-center justify-center bg-gradient-to-br from-zinc-900 via-zinc-950 to-black text-zinc-400 p-4 select-none ${className}`}
        aria-label={alt}
      >
        <Film className="w-7 h-7 text-zinc-600 mb-2 shrink-0" />
        <span className="text-xs font-medium text-zinc-300 text-center line-clamp-2 leading-snug">
          {fallbackTitle || alt}
        </span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      referrerPolicy="no-referrer"
      loading={variant === 'backdrop' ? 'eager' : 'lazy'}
      onError={() => setFailed(true)}
      className={className}
    />
  );
};
