import React, { useState } from 'react';

interface LogoProps {
  className?: string;
}

const ATTACHED_LOGO_SRC = '/assets/aistudio/file_000000005f5c8211a045408b6e18878f_54544583.png';
const FALLBACK_ICON_SRC = '/pwa-ld-512.png';

export const LayarDramaLogo: React.FC<LogoProps> = ({ className = '' }) => {
  const [srcIndex, setSrcIndex] = useState<0 | 1 | 2>(0);

  return (
    <div className={`inline-flex items-center gap-2 sm:gap-2.5 select-none shrink-0 ${className}`}>
      {srcIndex === 2 ? (
        <svg
          width="34"
          height="34"
          viewBox="0 0 64 64"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
          className="w-7 h-7 sm:w-8 sm:h-8 shrink-0 drop-shadow-[0_2px_8px_rgba(220,38,38,0.45)]"
        >
          <defs>
            <linearGradient id="ld-nav-red" x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FF2A32" />
              <stop offset="55%" stopColor="#D90B1C" />
              <stop offset="100%" stopColor="#A80410" />
            </linearGradient>
          </defs>
          <rect width="64" height="64" rx="16" fill="url(#ld-nav-red)" />
          <path d="M19 16H26.5V39.5H40.5C39.2 43.2 35.8 45.5 31.2 45.5H19V16Z" fill="#FFFFFF" />
          <path
            d="M28.5 16H36C45.2 16 50 22.3 50 31.2C50 40.4 44.5 46.5 35.2 46.5H28.5V40.2H35C40.5 40.2 43.5 36.8 43.5 31.2C43.5 25.8 40.5 22.4 35 22.4H28.5V16Z"
            fill="#FFFFFF"
          />
          <path
            d="M31.5 26.2C31.5 25.2 32.6 24.6 33.4 25.1L40.8 29.8C41.6 30.3 41.6 31.5 40.8 32L33.4 36.7C32.6 37.2 31.5 36.6 31.5 35.6V26.2Z"
            fill="#FFF5F5"
          />
        </svg>
      ) : (
        <span className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg overflow-hidden shrink-0 inline-flex items-center justify-center shadow-[0_2px_10px_rgba(220,38,38,0.45)] ring-1 ring-red-400/35 bg-[#D90B1C]">
          <img
            src={srcIndex === 0 ? ATTACHED_LOGO_SRC : FALLBACK_ICON_SRC}
            alt="LayarDrama"
            width={512}
            height={512}
            decoding="async"
            onError={() => setSrcIndex((prev) => (prev === 0 ? 1 : 2))}
            className={
              srcIndex === 0
                ? 'w-full h-full object-cover scale-[1.13]'
                : 'w-full h-full object-cover'
            }
          />
        </span>
      )}
      <span className="font-brand inline-flex items-baseline text-[15px] sm:text-[19px] leading-none tracking-[-0.03em] whitespace-nowrap shrink-0">
        <span className="font-extrabold text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]">
          Layar
        </span>
        <span className="font-extrabold bg-gradient-to-r from-[#FF6B6B] via-[#FF3B3F] to-[#E11D48] bg-clip-text text-transparent">
          Drama
        </span>
      </span>
    </div>
  );
};
