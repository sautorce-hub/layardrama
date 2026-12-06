import React from 'react';
import { Landmark } from 'lucide-react';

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
}

const BANK_COLORS: Record<string, { bg: string; text: string; short: string }> = {
  BCA: { bg: '#0066AE', text: '#FFFFFF', short: 'BCA' },
  BRI: { bg: '#00529C', text: '#FFFFFF', short: 'BRI' },
  BNI: { bg: '#F15A22', text: '#FFFFFF', short: 'BNI' },
  MANDIRI: { bg: '#003D79', text: '#FACC15', short: 'MDR' },
  BSI: { bg: '#00A39D', text: '#FFFFFF', short: 'BSI' },
  CIMB: { bg: '#790008', text: '#FFFFFF', short: 'CIMB' },
  JAGO: { bg: '#F59E0B', text: '#09090B', short: 'JAGO' },
  SEABANK: { bg: '#EE4D2D', text: '#FFFFFF', short: 'SEA' },
  PERMATA: { bg: '#15803D', text: '#FFFFFF', short: 'PRM' },
  BTN: { bg: '#1D4ED8', text: '#FDE047', short: 'BTN' },
  DANAMON: { bg: '#EA580C', text: '#FFFFFF', short: 'BDN' },
  OCBC: { bg: '#DC2626', text: '#FFFFFF', short: 'OCBC' },
  MEGA: { bg: '#B45309', text: '#FFFFFF', short: 'MEGA' },
  PANIN: { bg: '#0284C7', text: '#FFFFFF', short: 'PAN' },
  MAYBANK: { bg: '#EAB308', text: '#09090B', short: 'MAY' },
};

function resolveVisual(method: string, bankCode?: string, network?: string): BadgeVisual {
  const m = (method || '').trim().toLowerCase();

  if (m === 'dana') {
    return { bg: '#118EEA', text: '#FFFFFF', label: 'DANA', ring: 'border-sky-400/40' };
  }
  if (m === 'gopay') {
    return { bg: '#00AED6', text: '#FFFFFF', label: 'GO', ring: 'border-cyan-400/40' };
  }
  if (m === 'ovo') {
    return { bg: '#4C3494', text: '#FFFFFF', label: 'OVO', ring: 'border-violet-400/40' };
  }
  if (m === 'shopeepay') {
    return { bg: '#EE4D2D', text: '#FFFFFF', label: 'SPay', ring: 'border-orange-400/40' };
  }
  if (m === 'linkaja') {
    return { bg: '#E11D48', text: '#FFFFFF', label: 'Link', ring: 'border-rose-400/40' };
  }
  if (m === 'paypal') {
    return { bg: '#003087', text: '#FFFFFF', label: 'PP', ring: 'border-blue-400/40' };
  }
  if (m === 'wise') {
    return { bg: '#9FE870', text: '#163300', label: 'WISE', ring: 'border-lime-400/50' };
  }
  if (m.startsWith('usdt')) {
    const netTag =
      network ||
      (m === 'usdt_polygon'
        ? 'POL'
        : m === 'usdt_trc20'
          ? 'TRC'
          : m === 'usdt_bep20'
            ? 'BEP'
            : m === 'usdt_erc20'
              ? 'ERC'
              : '');
    return {
      bg: '#26A17B',
      text: '#FFFFFF',
      label: '₮',
      subLabel: netTag ? netTag.slice(0, 3).toUpperCase() : undefined,
      ring: 'border-emerald-400/40',
    };
  }
  if (m === 'bank_transfer') {
    const code = (bankCode || '').trim().toUpperCase();
    const bankTheme = code ? BANK_COLORS[code] : undefined;
    if (bankTheme) {
      return {
        bg: bankTheme.bg,
        text: bankTheme.text,
        label: bankTheme.short,
        ring: 'border-white/25',
      };
    }
    if (code) {
      return {
        bg: '#1E293B',
        text: '#F8FAFC',
        label: code.slice(0, 4),
        ring: 'border-white/25',
      };
    }
    return {
      bg: '#1E293B',
      text: '#D4AF37',
      label: 'BANK',
      ring: 'border-[#D4AF37]/40',
    };
  }

  const fallback = (method || 'PAY').replace(/[^a-zA-Z0-9]/g, '').slice(0, 4).toUpperCase() || 'PAY';
  return {
    bg: '#27272A',
    text: '#FAFAFA',
    label: fallback,
    ring: 'border-white/20',
  };
}

export const PaymentMethodLogo: React.FC<PaymentMethodLogoProps> = ({
  method,
  bankCode,
  network,
  size = 'md',
  className = '',
}) => {
  const visual = resolveVisual(method, bankCode, network);
  const isBankIconOnly = method.trim().toLowerCase() === 'bank_transfer' && !bankCode;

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
      {isBankIconOnly ? (
        <Landmark className={iconClass} />
      ) : (
        <span className="leading-none truncate px-0.5">{visual.label}</span>
      )}
      {visual.subLabel && (
        <span className="absolute -bottom-1 -right-1 px-1 py-[1px] rounded bg-[#09090B] border border-white/25 text-[7px] font-extrabold text-white leading-none">
          {visual.subLabel}
        </span>
      )}
    </span>
  );
};
