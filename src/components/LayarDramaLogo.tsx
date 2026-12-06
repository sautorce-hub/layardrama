import React from 'react';

interface LogoProps {
  className?: string;
}

export const LayarDramaLogo: React.FC<LogoProps> = ({ className = '' }) => {
  return (
    <div className={`inline-flex items-center gap-2 sm:gap-2.5 select-none shrink-0 ${className}`}>
      <svg
        width="34"
        height="34"
        viewBox="0 0 64 64"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
        className="w-7 h-7 sm:w-8 sm:h-8 shrink-0 drop-shadow-[0_2px_10px_rgba(139,92,246,0.55)]"
      >
        <defs>
          <linearGradient id="ld-nav-purple" x1="6" y1="6" x2="58" y2="58" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#D946EF" />
            <stop offset="52%" stopColor="#8B5CF6" />
            <stop offset="100%" stopColor="#5B21B6" />
          </linearGradient>
        </defs>
        <rect width="64" height="64" rx="16" fill="url(#ld-nav-purple)" />
        <path d="M19 16H26.5V39.5H40.5C39.2 43.2 35.8 45.5 31.2 45.5H19V16Z" fill="#FFFFFF" />
        <path
          d="M28.5 16H36C45.2 16 50 22.3 50 31.2C50 40.4 44.5 46.5 35.2 46.5H28.5V40.2H35C40.5 40.2 43.5 36.8 43.5 31.2C43.5 25.8 40.5 22.4 35 22.4H28.5V16Z"
          fill="#FFFFFF"
        />
        <path
          d="M31.5 26.2C31.5 25.2 32.6 24.6 33.4 25.1L40.8 29.8C41.6 30.3 41.6 31.5 40.8 32L33.4 36.7C32.6 37.2 31.5 36.6 31.5 35.6V26.2Z"
          fill="#F5F3FF"
        />
      </svg>
      <span className="font-brand inline-flex items-baseline text-[15px] sm:text-[19px] leading-none tracking-[-0.03em] whitespace-nowrap shrink-0">
        <span className="font-extrabold text-white drop-shadow-[0_1px_2px_rgba(0,0,0,0.45)]">
          Layar
        </span>
        <span className="font-extrabold bg-gradient-to-r from-[#DDD6FE] via-[#C084FC] to-[#E879F9] bg-clip-text text-transparent">
          Drama
        </span>
      </span>
    </div>
  );
};
