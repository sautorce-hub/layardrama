import React from 'react';
import { Gem, Send, Wallet } from 'lucide-react';

export interface PaymentMethodLogoProps {
  method: string;
  bankCode?: string;
  network?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

interface BadgeVisual {
  bg: string;
  text: string;
  label: string;
  subLabel?: string;
  ring?: string;
  icon?: 'telegram' | 'ton' | 'gram';
}

function resolveVisual(method: string, network?: string): BadgeVisual {
  const m = (method || '').trim().toLowerCase();

  if (m === 'telegram_wallet' || m === 'telegram') {
    return {
      bg: '#229ED9',
      text: '#FFFFFF',
      label: 'TG',
      subLabel: 'GRAM',
      ring: 'border-sky-300/50',
      icon: 'telegram',
    };
  }
  if (m === 'ton_wallet' || m === 'ton') {
    return {
      bg: '#0098EA',
      text: '#FFFFFF',
      label: 'TON',
      subLabel: network ? network.slice(0, 3).toUpperCase() : 'GRAM',
      ring: 'border-cyan-300/50',
      icon: 'ton',
    };
  }
  if (m === 'gram' || m === 'gram_token') {
    return {
      bg: '#7C3AED',
      text: '#FFFFFF',
      label: 'GRAM',
      ring: 'border-violet-300/50',
      icon: 'gram',
    };
  }

  const fallback =
    (method || 'GRAM').replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase() || 'GRAM';
  return {
    bg: '#3B0764',
    text: '#F5F3FF',
    label: fallback,
    ring: 'border-violet-400/35',
  };
}

export const PaymentMethodLogo: React.FC<PaymentMethodLogoProps> = ({
  method,
  network,
  size = 'md',
  className = '',
}) => {
  const visual = resolveVisual(method, network);

  const boxClass =
    size === 'sm'
      ? 'w-7 h-7 rounded-lg text-[9px]'
      : size === 'lg'
        ? 'w-11 h-11 rounded-xl text-[11px]'
        : 'w-9 h-9 rounded-xl text-[10px]';

  const iconClass =
    size === 'sm' ? 'w-3.5 h-3.5' : size === 'lg' ? 'w-5 h-5' : 'w-4 h-4';

  return (
    <span
      className={`relative inline-flex items-center justify-center shrink-0 font-extrabold tracking-tight select-none border shadow-sm ${boxClass} ${
        visual.ring || 'border-white/15'
      } ${className}`}
      style={{ backgroundColor: visual.bg, color: visual.text }}
      aria-hidden="true"
    >
      {visual.icon === 'telegram' ? (
        <Send className={iconClass} />
      ) : visual.icon === 'ton' ? (
        <Wallet className={iconClass} />
      ) : visual.icon === 'gram' ? (
        <Gem className={iconClass} />
      ) : (
        <span className="leading-none truncate px-0.5">{visual.label}</span>
      )}
      {visual.subLabel && (
        <span className="absolute -bottom-1 -right-1 px-1 py-[1px] rounded bg-[#080412] border border-violet-400/35 text-[7px] font-extrabold text-white leading-none">
          {visual.subLabel}
        </span>
      )}
    </span>
  );
};
