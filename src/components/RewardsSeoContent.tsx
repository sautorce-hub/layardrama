import React, { useState } from 'react';
import { ChevronDown, Coins, Gem, Gift, ShieldCheck, Ticket, Wallet } from 'lucide-react';
import { PaymentMethodLogo } from './PaymentMethodLogo';

interface RewardsSeoContentProps {
  language: string;
  spinCostPoints?: number;
  minGramWithdraw?: number;
  referralSpinQualifyMinutes?: number;
  telegramChannelUsername?: string;
  firstLoginBonusPoints?: number;
  bindReferralBonusPoints?: number;
  dailyCheckinPoints?: number;
  dailyCheckinDay7Points?: number;
  watchMinutePoints?: number;
  dailyMissionMilestones?: Array<{ minutes: number; bonusPoints: number }>;
  levelTiers?: Array<{
    level: number;
    tierName: string;
    multiplier: number;
    bonusPercent: number;
    watchMinutePoints: number;
    dailyCheckinPoints: number;
  }>;
  referralBonusPoints?: number;
  referralOngoingStepSeconds?: number;
  referralOngoingBonusPoints?: number;
  referralOngoingMaxSteps?: number;
  episodeBonusPoints?: number;
  maxDailyEpisodeBonusCount?: number;
  dailySocialSharePoints?: number;
  maxDailyEarnPoints?: number;
  isSignedIn?: boolean;
  onActionSignIn?: () => void;
}

const GRAM_PAYOUT_SHOWCASE = [
  {
    id: 'telegram_wallet',
    label: 'Telegram Wallet (@wallet)',
    noteId: 'Klaim langsung ke akun @wallet Telegram · Min 5 GRAM',
    noteEn: 'Direct claim to Telegram @wallet · Min 5 GRAM',
  },
  {
    id: 'ton_wallet',
    label: 'TON Wallet (Tonkeeper / MyTonWallet)',
    noteId: 'Alamat jaringan TON (UQ.../EQ...) · Min 5 GRAM',
    noteEn: 'TON network address (UQ.../EQ...) · Min 5 GRAM',
  },
];

export const RewardsSeoContent: React.FC<RewardsSeoContentProps> = ({
  language,
  spinCostPoints = 1000,
  minGramWithdraw = 5,
  referralSpinQualifyMinutes = 15,
  telegramChannelUsername = 'LayarDramaChannel',
  firstLoginBonusPoints = 10000,
  bindReferralBonusPoints = 200,
  dailyCheckinPoints = 500,
  dailyCheckinDay7Points = 2000,
  watchMinutePoints = 40,
  dailyMissionMilestones = [
    { minutes: 15, bonusPoints: 300 },
    { minutes: 30, bonusPoints: 600 },
    { minutes: 60, bonusPoints: 1200 },
  ],
  levelTiers = [],
  referralBonusPoints = 5000,
  referralOngoingStepSeconds = 3600,
  referralOngoingBonusPoints = 500,
  referralOngoingMaxSteps = 10,
  episodeBonusPoints = 500,
  maxDailyEpisodeBonusCount = 3,
  dailySocialSharePoints = 500,
  maxDailyEarnPoints = 25000,
  isSignedIn = false,
  onActionSignIn,
}) => {
  const isId = language === 'id';
  const [openFaqIdx, setOpenFaqIdx] = useState<number>(0);

  const ongoingStepMinutes = Math.max(1, Math.round(referralOngoingStepSeconds / 60));
  const ongoingMaxTotalPoints = referralOngoingBonusPoints * referralOngoingMaxSteps;
  const milestoneSummaryText = dailyMissionMilestones
    .map((ms) => `${ms.minutes}m (+${ms.bonusPoints.toLocaleString()})`)
    .join(' · ');
  const tierSummaryText =
    levelTiers.length > 0
      ? levelTiers.map((t) => `${t.tierName} ${t.multiplier}x`).join(' → ')
      : 'Bronze 1.0x → Silver 1.2x → Gold 1.4x → Platinum 1.6x';

  const cleanChannel = (telegramChannelUsername || 'LayarDramaChannel').replace(/^@+/, '');

  const faqs = isId
    ? [
        {
          q: 'Bagaimana cara mengumpulkan poin & menukarnya menjadi tiket Spin?',
          a: `Login pertama langsung memberi +${firstLoginBonusPoints.toLocaleString()} poin. Tambah poin lewat check-in harian (+${dailyCheckinPoints.toLocaleString()} poin/hari, H-7 +${dailyCheckinDay7Points.toLocaleString()} poin), share harian (+${dailySocialSharePoints.toLocaleString()} poin/hari), selesai episode (+${episodeBonusPoints.toLocaleString()} poin, maks. ${maxDailyEpisodeBonusCount}/hari), dan nonton aktif 1x (+${watchMinutePoints} poin/menit hingga 60 menit/hari plus milestone), batas harian ${maxDailyEarnPoints.toLocaleString()} poin. Setiap ${spinCostPoints.toLocaleString()} poin dapat ditukar menjadi 1x Tiket Spin berhadiah Token GRAM.`,
        },
        {
          q: `Berapa minimum penarikan Token GRAM dan apa syarat klaimnya?`,
          a: `Penarikan hadiah dilakukan eksklusif dalam Token GRAM Telegram melalui Telegram Wallet atau alamat TON Wallet dengan minimal ${minGramWithdraw} GRAM. Sebelum mengajukan klaim GRAM, pastikan akun Anda sudah bergabung di channel Telegram resmi (@${cleanChannel}) dan lolos verifikasi otomatis bot.`,
        },
        {
          q: `Bagaimana aturan Referral Valid (${referralSpinQualifyMinutes} menit = +1 Spin) & bind kode (+${bindReferralBonusPoints.toLocaleString()} poin)?`,
          a: `Teman yang daftar lewat tautan ?ref= atau bind kode 1x langsung dapat +${bindReferralBonusPoints.toLocaleString()} poin. Begitu teman mencapai durasi tontonan aktif minimal ${referralSpinQualifyMinutes} menit, Anda otomatis menerima +1 Tiket Spin. Saat teman mencapai 1 jam (60 menit), Anda juga menerima +${referralBonusPoints.toLocaleString()} poin dan +${referralOngoingBonusPoints.toLocaleString()} poin tiap +${ongoingStepMinutes} menit lanjutan (maks. ${referralOngoingMaxSteps} tahap / +${ongoingMaxTotalPoints.toLocaleString()} poin).`,
        },
        {
          q: 'Kapan check-in dan misi harian direset?',
          a: 'Check-in harian, misi nonton, klaim milestone, tugas share harian, dan batas poin harian direset otomatis setiap pukul 00.00 WIB.',
        },
      ]
    : [
        {
          q: 'How do I earn points and swap them for GRAM Spin tickets?',
          a: `Your first sign-in grants +${firstLoginBonusPoints.toLocaleString()} pts. Keep earning via daily check-ins (+${dailyCheckinPoints.toLocaleString()} pts/day, Day 7 +${dailyCheckinDay7Points.toLocaleString()} pts), daily social share (+${dailySocialSharePoints.toLocaleString()} pts/day), finishing episodes (+${episodeBonusPoints.toLocaleString()} pts up to ${maxDailyEpisodeBonusCount}/day), and active 1x-speed watching (+${watchMinutePoints} pts/min up to 60 min/day plus milestones), capped at ${maxDailyEarnPoints.toLocaleString()} pts/day. Swap every ${spinCostPoints.toLocaleString()} pts into 1x Spin Ticket for GRAM rewards.`,
        },
        {
          q: 'What is the minimum GRAM token withdrawal and claim requirement?',
          a: `All withdrawals are issued strictly in Telegram GRAM tokens via Telegram Wallet or a TON Wallet address starting at ${minGramWithdraw} GRAM. You must join and verify membership in our official Telegram channel (@${cleanChannel}) before submitting a GRAM claim.`,
        },
        {
          q: `How do Valid Referrals (${referralSpinQualifyMinutes}m = +1 Spin) and Bind (+${bindReferralBonusPoints.toLocaleString()} pts) work?`,
          a: `Friends receive +${bindReferralBonusPoints.toLocaleString()} pts when signing up via your ?ref= link or binding your code once. Once they reach ${referralSpinQualifyMinutes} minutes of verified active watching, you automatically earn +1 Spin Ticket. At 1 hour (60 min), you also unlock +${referralBonusPoints.toLocaleString()} pts plus +${referralOngoingBonusPoints.toLocaleString()} pts for every extra ${ongoingStepMinutes} min (up to ${referralOngoingMaxSteps} steps / +${ongoingMaxTotalPoints.toLocaleString()} pts).`,
        },
        {
          q: 'When do daily missions and check-ins reset?',
          a: 'Daily check-ins, watch missions, milestone claims, social share tasks, and daily caps reset automatically at 17:00 UTC.',
        },
      ];

  return (
    <section
      aria-labelledby="layardrama-rewards-guide-heading"
      className="rounded-2xl bg-[#121117] border border-white/10 divide-y divide-white/10"
    >
      {/* Guide Header */}
      <div className="p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5 max-w-3xl">
          <p className="text-xs font-semibold uppercase tracking-wider text-violet-300">
            {isId ? 'Panduan Poin, Spin & Token GRAM' : 'Points, Spin & GRAM Token Guide'}
          </p>
          <h2
            id="layardrama-rewards-guide-heading"
            className="text-lg sm:text-xl font-bold text-white tracking-tight"
          >
            {isId
              ? 'Nonton Drama, Tukar Poin ke Spin & Klaim Token GRAM Telegram'
              : 'Watch Dramas, Swap Points to Spin & Claim Telegram GRAM Tokens'}
          </h2>
          <p className="text-xs sm:text-sm text-[#A1A1AA] leading-relaxed">
            {isId
              ? `Kumpulkan poin dari check-in WIB, nonton aktif, tugas share, dan referral. Tukar poin ke tiket Spin atau raih +1 Spin per referral valid (${referralSpinQualifyMinutes} menit), lalu klaim minimal ${minGramWithdraw} GRAM ke Telegram Wallet.`
              : `Earn points from UTC check-ins, active watch time, sharing, and referrals. Swap points for Spin tickets or earn +1 Spin per valid referral (${referralSpinQualifyMinutes} min), then claim from ${minGramWithdraw} GRAM to Telegram Wallet.`}
          </p>
        </div>

        {!isSignedIn && onActionSignIn && (
          <button
            type="button"
            onClick={onActionSignIn}
            className="px-5 py-2.5 min-h-[42px] rounded-xl bg-gradient-to-r from-violet-600 to-fuchsia-600 text-white text-xs sm:text-sm font-extrabold hover:brightness-110 transition-all whitespace-nowrap shrink-0"
          >
            {isId ? 'Masuk & Mulai' : 'Sign In & Start'}
          </button>
        )}
      </div>

      {/* Rate & Rule Summary Table */}
      <div className="p-5 sm:p-6 space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-white">
          <Coins className="w-4 h-4 text-[#D4AF37]" />
          <span>
            {isId
              ? 'Rincian Poin, Spin & Aturan Klaim GRAM'
              : 'Earning Rates, Spin & GRAM Claim Rules'}
          </span>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-white/10 text-[#A1A1AA]">
                <th className="py-2.5 pr-4 font-semibold">
                  {isId ? 'Aktivitas' : 'Activity'}
                </th>
                <th className="py-2.5 pr-4 font-semibold">
                  {isId ? 'Hadiah / Rasio' : 'Reward / Rate'}
                </th>
                <th className="py-2.5 font-semibold">
                  {isId ? 'Catatan' : 'Notes'}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/10 text-[#E4E4E7]">
              <tr>
                <td className="py-2.5 pr-4 font-medium">
                  {isId ? 'Bonus Login Pertama' : 'First Login Bonus'}
                </td>
                <td className="py-2.5 pr-4 font-bold text-[#FDE68A] tabular-nums">
                  +{firstLoginBonusPoints.toLocaleString()} {isId ? 'poin' : 'pts'}
                </td>
                <td className="py-2.5 text-[#A1A1AA]">
                  {isId ? '1x saat pertama masuk' : 'Once on first sign-in'}
                </td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium">
                  {isId ? 'Nonton Aktif' : 'Active Watching'}
                </td>
                <td className="py-2.5 pr-4 font-bold text-[#D4AF37] tabular-nums">
                  +{watchMinutePoints} {isId ? 'poin/mnt (maks 60 mnt)' : 'pts/min (max 60m)'}
                </td>
                <td className="py-2.5 text-[#A1A1AA]">
                  {isId ? 'Kecepatan 1x, tab aktif' : '1x speed, active tab'}
                </td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium">
                  {isId ? 'Milestone Harian' : 'Daily Milestones'}
                </td>
                <td className="py-2.5 pr-4 font-bold text-white tabular-nums">
                  {milestoneSummaryText}
                </td>
                <td className="py-2.5 text-[#A1A1AA]">
                  {isId ? 'Reset 00.00 WIB' : 'Resets 17:00 UTC'}
                </td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium">
                  {isId ? 'Level Akun' : 'Account Levels'}
                </td>
                <td className="py-2.5 pr-4 font-bold text-[#D4AF37] tabular-nums">
                  {tierSummaryText}
                </td>
                <td className="py-2.5 text-[#A1A1AA]">
                  {isId ? 'Naik otomatis dari poin/durasi nonton' : 'Auto-upgrades with points or watch time'}
                </td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium">
                  {isId ? 'Check-in Harian' : 'Daily Check-in'}
                </td>
                <td className="py-2.5 pr-4 font-bold text-[#D4AF37] tabular-nums">
                  +{dailyCheckinPoints.toLocaleString()}{' '}
                  {isId
                    ? `poin/hari (H-7 +${dailyCheckinDay7Points.toLocaleString()})`
                    : `pts/day (Day 7 +${dailyCheckinDay7Points.toLocaleString()})`}
                </td>
                <td className="py-2.5 text-[#A1A1AA]">
                  {isId
                    ? `Maks ${(dailyCheckinPoints * 6 + dailyCheckinDay7Points).toLocaleString()} poin/minggu · 00.00 WIB`
                    : `Up to ${(dailyCheckinPoints * 6 + dailyCheckinDay7Points).toLocaleString()} pts/wk · 17:00 UTC`}
                </td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium">
                  {isId ? 'Share Sosmed Harian' : 'Daily Social Share'}
                </td>
                <td className="py-2.5 pr-4 font-bold text-[#FDE68A] tabular-nums">
                  +{dailySocialSharePoints.toLocaleString()} {isId ? 'poin/hari' : 'pts/day'}
                </td>
                <td className="py-2.5 text-[#A1A1AA]">
                  {isId ? '1x per hari (reset 00.00 WIB)' : 'Once daily (resets 17:00 UTC)'}
                </td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium">
                  {isId ? 'Selesai Episode' : 'Episode Finished'}
                </td>
                <td className="py-2.5 pr-4 font-bold text-[#FDE68A] tabular-nums">
                  +{episodeBonusPoints.toLocaleString()}{' '}
                  {isId ? `poin (maks ${maxDailyEpisodeBonusCount}/hr)` : `pts (max ${maxDailyEpisodeBonusCount}/day)`}
                </td>
                <td className="py-2.5 text-[#A1A1AA]">
                  {isId ? 'Min 20 dtk per episode unik' : 'Min 20s per unique episode'}
                </td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium">
                  {isId ? 'Referral Valid & Bind' : 'Valid Referral & Bind'}
                </td>
                <td className="py-2.5 pr-4 font-bold text-emerald-300 tabular-nums">
                  +1 Spin ({referralSpinQualifyMinutes}m) · +{bindReferralBonusPoints.toLocaleString()} bind · +{referralBonusPoints.toLocaleString()}
                </td>
                <td className="py-2.5 text-[#A1A1AA]">
                  {isId
                    ? `+1 Spin saat teman nonton ${referralSpinQualifyMinutes} mnt; +${referralBonusPoints.toLocaleString()} di 1 jam`
                    : `+1 Spin at ${referralSpinQualifyMinutes}m watch; +${referralBonusPoints.toLocaleString()} at 1h`}
                </td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium">
                  {isId ? 'Swap Poin ke Spin' : 'Swap Points to Spin'}
                </td>
                <td className="py-2.5 pr-4 font-bold text-violet-300 tabular-nums">
                  {spinCostPoints.toLocaleString()} {isId ? 'poin = 1x Spin' : 'pts = 1x Spin'}
                </td>
                <td className="py-2.5 text-[#A1A1AA] flex items-center gap-1.5">
                  <Ticket className="w-3.5 h-3.5 text-violet-400 shrink-0" />
                  <span>
                    {isId
                      ? 'Putar layar Putar/Roda untuk menang Token GRAM, Spin, atau Poin'
                      : 'Spin Putar/Wheel to win GRAM tokens, bonus Spins, or Points'}
                  </span>
                </td>
              </tr>
              <tr>
                <td className="py-2.5 pr-4 font-medium">
                  {isId ? 'Penarikan Token GRAM' : 'GRAM Token Withdrawal'}
                </td>
                <td className="py-2.5 pr-4 font-bold text-emerald-300 tabular-nums flex items-center gap-1.5">
                  <Gem className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                  <span>Min {minGramWithdraw} GRAM</span>
                </td>
                <td className="py-2.5 text-[#A1A1AA]">
                  {isId
                    ? `Wajib verifikasi gabung channel @${cleanChannel}`
                    : `Requires verified @${cleanChannel} channel membership`}
                </td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      {/* Supported GRAM Payout Channels */}
      <div className="p-5 sm:p-6 space-y-4">
        <div className="flex items-center gap-2 text-sm font-bold text-white">
          <Wallet className="w-4 h-4 text-emerald-400" />
          <span>
            {isId
              ? 'Metode Klaim Eksklusif Token GRAM Telegram'
              : 'Exclusive Telegram GRAM Token Withdrawal Methods'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
          {GRAM_PAYOUT_SHOWCASE.map((item) => (
            <div
              key={item.id}
              className="flex items-center gap-3 p-3.5 rounded-xl bg-[#0B0B0F] border border-white/10"
            >
              <PaymentMethodLogo method={item.id} size="md" />
              <div className="min-w-0">
                <p className="text-xs sm:text-sm font-bold text-white truncate">{item.label}</p>
                <p className="text-[11px] text-[#A1A1AA]">
                  {isId ? item.noteId : item.noteEn}
                </p>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Crawlable FAQ Accordion Matching FAQPage JSON-LD */}
      <div className="p-5 sm:p-6 space-y-3">
        <div className="flex items-center gap-2 text-sm font-bold text-white">
          <Gift className="w-4 h-4 text-[#D4AF37]" />
          <span>
            {isId
              ? 'Pertanyaan Umum Poin, Spin & Klaim GRAM LayarDrama'
              : 'LayarDrama Points, Spin & GRAM Claim FAQ'}
          </span>
        </div>

        <div className="divide-y divide-white/10 border border-white/10 rounded-xl bg-[#0B0B0F]">
          {faqs.map((item, idx) => {
            const isOpen = openFaqIdx === idx;
            return (
              <div key={item.q}>
                <button
                  type="button"
                  onClick={() => setOpenFaqIdx(isOpen ? -1 : idx)}
                  aria-expanded={isOpen}
                  className="w-full px-4 py-3 text-left flex items-center justify-between gap-3 text-xs sm:text-sm font-semibold text-white hover:bg-white/[0.03] transition-colors"
                >
                  <span>{item.q}</span>
                  <ChevronDown
                    className={`w-4 h-4 text-[#A1A1AA] shrink-0 transition-transform ${
                      isOpen ? 'rotate-180 text-[#D4AF37]' : ''
                    }`}
                  />
                </button>
                {isOpen && (
                  <p className="px-4 pb-3.5 text-xs sm:text-sm text-[#A1A1AA] leading-relaxed">
                    {item.a}
                  </p>
                )}
              </div>
            );
          })}
        </div>

        <p className="text-[11px] text-[#71717A] flex items-center gap-1.5 pt-1">
          <ShieldCheck className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
          <span>
            {isId
              ? 'Semua perolehan poin, swap tiket spin, referral valid 15 menit, dan status klaim GRAM tercatat otomatis.'
              : 'All earned points, spin swaps, 15m referral validations, and GRAM claim updates are logged automatically.'}
          </span>
        </p>
      </div>
    </section>
  );
};
