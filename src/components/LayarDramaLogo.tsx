import React, { useState } from 'react';

interface LogoProps {
  className?: string;
}

export const LayarDramaLogo: React.FC<LogoProps> = ({ className = '' }) => {
  const [imgFailed, setImgFailed] = useState(false);

  return (
    <div className={`inline-flex items-center gap-1.5 sm:gap-2.5 select-none shrink-0 ${className}`}>
      {imgFailed ? (
        <svg
          width="32"
          height="32"
          viewBox="0 0 64 64"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
          aria-hidden="true"
          className="w-7 h-7 sm:w-8 sm:h-8 shrink-0"
        >
          <rect width="64" height="64" rx="16" fill="#E11D48" />
          <path
            d="M19 14H27.5V41.5H46.5V50H19V14Z"
            fill="#FAF7F0"
          />
          <path d="M35 19L48 27L35 35V19Z" fill="#F2C767" />
        </svg>
      ) : (
        <img
          src="/layardrama-icon.png"
          alt="LayarDrama"
          width={512}
          height={512}
          decoding="async"
          onError={() => setImgFailed(true)}
          className="w-7 h-7 sm:w-8 sm:h-8 rounded-lg object-cover shrink-0 shadow-sm ring-1 ring-white/15"
        />
      )}
      <span className="font-brand inline-flex items-baseline text-[15px] sm:text-[19px] leading-none tracking-[-0.03em] whitespace-nowrap shrink-0">
        <span className="font-extrabold text-[#FAF7F0]">Layar</span>
        <span className="font-bold bg-gradient-to-r from-[#FDE7B0] via-[#F2C767] to-[#DBA23A] bg-clip-text text-transparent">
          Drama
        </span>
      </span>
    </div>
  );
};
