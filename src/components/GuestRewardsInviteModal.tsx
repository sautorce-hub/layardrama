import React, { useEffect } from 'react';
import {
  ArrowRight,
  CalendarCheck2,
  Clock,
  Coins,
  Gem,
  Gift,
  Play,
  Sparkles,
  Users,
  X,
} from 'lucide-react';
import { useDramaContext } from '../context/DramaContext';
import type { LanguageCode } from '../types/drama';

interface GuestInviteCopy {
  dialogLabel: string;
  badge: string;
  title: string;
  subtitleDefault: string;
  subtitleWatch: string;
  subtitleEpisode: string;
  subtitleRewards: string;
  welcomePillLabel: string;
  watchTitle: string;
  watchValue: string;
  watchDesc: string;
  checkinTitle: string;
  checkinValue: string;
  checkinDesc: string;
  referralTitle: string;
  referralValue: string;
  referralDesc: string;
  conversionLabel: string;
  conversionValue: string;
  minPayoutLabel: string;
  minPayoutValue: string;
  timezoneLabel: string;
  timezoneValue: string;
  ctaPrimary: string;
  ctaContinueWatch: string;
  ctaClose: string;
  closeAria: string;
}

const GUEST_INVITE_COPY: Record<LanguageCode, GuestInviteCopy> = {
  id: {
    dialogLabel: 'Masuk untuk Mengumpulkan Poin, Tiket Spin & Token GRAM di LayarDrama',
    badge: 'Hadiah Member Baru',
    title: 'Login & Kumpulkan Poin Nonton',
    subtitleDefault:
      'Masuk dengan Google atau Email untuk mengumpulkan poin, tukar tiket Spin, dan tarik token GRAM Telegram.',
    subtitleWatch:
      'Kamu sudah mulai menonton! Masuk sekarang agar menit nontonmu otomatis terhitung menjadi poin.',
    subtitleEpisode:
      'Lanjut episode berikutnya sambil kumpulkan poin nonton aktif & bonus selesai episode.',
    subtitleRewards:
      'Masuk terlebih dahulu untuk klaim check-in harian, tukar poin ke Spin, dan klaim token GRAM.',
    welcomePillLabel: 'Bonus Login Pertama Akun Baru',
    watchTitle: 'Nonton Aktif & Episode',
    watchValue: '+40 poin/menit',
    watchDesc: 'Milestone 15m/30m/60m (+300/+600/+1.200) & selesai episode +500 poin',
    checkinTitle: 'Check-in & Share Harian',
    checkinValue: '+500 s.d. +2.000 poin',
    checkinDesc: 'Check-in H-1 s.d. H-6 (+500), H-7 (+2.000) & share link +500/hari',
    referralTitle: 'Program Referral Valid',
    referralValue: '+1 Spin / 15 menit',
    referralDesc: 'Bind kode +200 poin, referral nonton ≥15 menit = +1 Spin, 60 menit +5.000 poin',
    conversionLabel: 'Rasio Swap Spin',
    conversionValue: '1.000 poin = 1x Tiket Spin GRAM',
    minPayoutLabel: 'Minimum Tarik GRAM',
    minPayoutValue: '5 GRAM (Telegram / TON Wallet)',
    timezoneLabel: 'Zona Reset Harian',
    timezoneValue: 'Dikunci ke WIB (Reset 00:00 WIB)',
    ctaPrimary: 'Masuk & Klaim +10.000 Poin',
    ctaContinueWatch: 'Lanjutkan Nonton',
    ctaClose: 'Tutup',
    closeAria: 'Tutup popup ajakan login',
  },
  en: {
    dialogLabel: 'Sign In to Earn Points, Spin Tickets & GRAM Tokens on LayarDrama',
    badge: 'New Member Rewards',
    title: 'Sign In & Earn While Watching',
    subtitleDefault:
      'Sign in with Google or Email to earn watch points, swap for Spin tickets, and withdraw Telegram GRAM tokens.',
    subtitleWatch:
      'You are actively watching! Sign in now so your watch minutes start earning points automatically.',
    subtitleEpisode:
      'Keep watching episodes while unlocking per-minute watch points & episode completion bonuses.',
    subtitleRewards:
      'Sign in to unlock daily check-ins, Swap to Spin, valid referral spins, and GRAM token claims.',
    welcomePillLabel: 'First Sign-In Bonus (New Account)',
    watchTitle: 'Active Watch & Episodes',
    watchValue: '+40 pts/min',
    watchDesc: '15m/30m/60m milestones (+300/+600/+1,200) & episode finish +500 pts',
    checkinTitle: 'Daily Check-in & Share',
    checkinValue: '+500 to +2,000 pts',
    checkinDesc: 'Day 1–6 check-in (+500), Day 7 (+2,000) & daily link share +500 pts',
    referralTitle: 'Valid Referral Spins',
    referralValue: '+1 Spin / 15 min',
    referralDesc: '+200 pts bind bonus, +1 Spin at 15m watch, +5,000 pts at 60m watch',
    conversionLabel: 'Spin Swap Rate',
    conversionValue: '1,000 pts = 1x GRAM Spin Ticket',
    minPayoutLabel: 'Minimum GRAM Claim',
    minPayoutValue: '5 GRAM (Telegram / TON Wallet)',
    timezoneLabel: 'Canonical Daily Reset',
    timezoneValue: 'Locked to UTC (Resets 17:00 UTC)',
    ctaPrimary: 'Sign In & Claim +10,000 Pts',
    ctaContinueWatch: 'Continue Watching',
    ctaClose: 'Close',
    closeAria: 'Close login rewards popup',
  },
  cn: {
    dialogLabel: '登录 LayarDrama 赚取积分、Spin 次数与 GRAM 代币',
    badge: '新用户奖励',
    title: '登录即可边看剧边赚积分',
    subtitleDefault: '使用 Google 或邮箱登录，每分钟观剧累积积分，兑换 Spin 并提取 Telegram GRAM 代币。',
    subtitleWatch: '您正在观看精彩剧集！立即登录即可自动累计观剧积分。',
    subtitleEpisode: '继续追下一集的同时解锁每分钟积分与完播奖励。',
    subtitleRewards: '登录后即可领取每日签到、观剧里程碑、积分兑换 Spin 与 GRAM 提取。',
    welcomePillLabel: '新账号首次登录奖励',
    watchTitle: '活跃观剧与剧集奖励',
    watchValue: '+40 积分/分钟',
    watchDesc: '15/30/60分钟里程碑 (+300/+600/+1,200) 及单集完播 +500 积分',
    checkinTitle: '每日签到与分享',
    checkinValue: '+500 至 +2,000 积分',
    checkinDesc: '第1–6天签到 (+500)、第7天 (+2,000) 及每日分享 +500 积分',
    referralTitle: '有效好友邀请',
    referralValue: '+1 Spin / 15分钟',
    referralDesc: '绑定邀请码 +200 积分，观看满15分钟获 +1 Spin，满60分钟 +5,000 积分',
    conversionLabel: '兑换 Spin 比例',
    conversionValue: '1,000 积分 = 1x GRAM Spin 次数',
    minPayoutLabel: '最低提取 GRAM',
    minPayoutValue: '5 GRAM (Telegram / TON Wallet)',
    timezoneLabel: '每日重置时区',
    timezoneValue: '锁定为 UTC（每日 17:00 UTC 重置）',
    ctaPrimary: '登录并领取 +10,000 积分',
    ctaContinueWatch: '继续观看',
    ctaClose: '关闭',
    closeAria: '关闭登录奖励弹窗',
  },
  vi: {
    dialogLabel: 'Đăng nhập để tích điểm, vé Spin & nhận token GRAM trên LayarDrama',
    badge: 'Ưu đãi thành viên mới',
    title: 'Đăng nhập để tích điểm xem phim',
    subtitleDefault:
      'Đăng nhập bằng Google hoặc Email để tích điểm xem phim, đổi vé Spin và rút token GRAM Telegram.',
    subtitleWatch:
      'Bạn đang xem phim! Đăng nhập ngay để số phút xem của bạn được cộng điểm tự động.',
    subtitleEpisode:
      'Tiếp tục xem tập tiếp theo và mở khóa thưởng từng phút cùng thưởng hoàn thành tập.',
    subtitleRewards:
      'Đăng nhập để điểm danh mỗi ngày, đổi điểm lấy vé Spin và rút token GRAM.',
    welcomePillLabel: 'Thưởng đăng nhập lần đầu (Tài khoản mới)',
    watchTitle: 'Xem phim & Hoàn thành tập',
    watchValue: '+40 điểm/phút',
    watchDesc: 'Mốc 15/30/60 phút (+300/+600/+1.200) & xong tập +500 điểm',
    checkinTitle: 'Điểm danh & Chia sẻ ngày',
    checkinValue: '+500 đến +2.000 điểm',
    checkinDesc: 'Ngày 1–6 (+500), Ngày 7 (+2.000) & chia sẻ +500 điểm/ngày',
    referralTitle: 'Giới thiệu hợp lệ',
    referralValue: '+1 Spin / 15 phút',
    referralDesc: 'Gắn mã +200 điểm, xem đủ 15 phút nhận +1 Spin, 60 phút nhận +5.000 điểm',
    conversionLabel: 'Tỷ lệ đổi Spin',
    conversionValue: '1.000 điểm = 1x Vé Spin GRAM',
    minPayoutLabel: 'Rút GRAM tối thiểu',
    minPayoutValue: '5 GRAM (Telegram / TON Wallet)',
    timezoneLabel: 'Múi giờ đặt lại hằng ngày',
    timezoneValue: 'Khóa theo UTC (Đặt lại 17:00 UTC)',
    ctaPrimary: 'Đăng nhập & Nhận +10.000 Điểm',
    ctaContinueWatch: 'Tiếp tục xem',
    ctaClose: 'Đóng',
    closeAria: 'Đóng thông báo đăng nhập nhận thưởng',
  },
  es: {
    dialogLabel: 'Inicia sesión para ganar puntos, giros y tokens GRAM en LayarDrama',
    badge: 'Recompensas de bienvenida',
    title: 'Inicia sesión y gana puntos viendo',
    subtitleDefault:
      'Entra con Google o correo para ganar puntos, canjear giros y retirar tokens GRAM de Telegram.',
    subtitleWatch:
      '¡Ya estás viendo! Inicia sesión ahora para que tus minutos activos sumen puntos.',
    subtitleEpisode:
      'Sigue viendo episodios mientras desbloqueas puntos por minuto y bonos por episodio.',
    subtitleRewards:
      'Inicia sesión para reclamar tu check-in diario, canjear giros y retirar tokens GRAM.',
    welcomePillLabel: 'Bono de primer inicio (Cuenta nueva)',
    watchTitle: 'Visualización activa y episodios',
    watchValue: '+40 pts/min',
    watchDesc: 'Hitos 15/30/60m (+300/+600/+1,200) y episodio completado +500 pts',
    checkinTitle: 'Check-in y compartir diario',
    checkinValue: '+500 a +2,000 pts',
    checkinDesc: 'Día 1–6 (+500), Día 7 (+2,000) y compartir diario +500 pts',
    referralTitle: 'Referidos válidos',
    referralValue: '+1 Giro / 15 min',
    referralDesc: '+200 pts al vincular, +1 Giro tras 15m y +5,000 pts tras 60m',
    conversionLabel: 'Tasa de canje Spin',
    conversionValue: '1,000 pts = 1x Ticket Spin GRAM',
    minPayoutLabel: 'Retiro mínimo GRAM',
    minPayoutValue: '5 GRAM (Telegram / TON Wallet)',
    timezoneLabel: 'Reinicio diario canónico',
    timezoneValue: 'Bloqueado en UTC (Reinicio 17:00 UTC)',
    ctaPrimary: 'Entrar y reclamar +10,000 pts',
    ctaContinueWatch: 'Seguir viendo',
    ctaClose: 'Cerrar',
    closeAria: 'Cerrar ventana de recompensas',
  },
  ko: {
    dialogLabel: '로그인하고 LayarDrama 포인트, 스핀 티켓 & GRAM 토큰 받기',
    badge: '신규 회원 혜택',
    title: '로그인하고 시청 포인트 받기',
    subtitleDefault: 'Google 또는 이메일로 로그인해 시청 포인트를 모으고 스핀 교환 및 GRAM 토큰을 출금하세요.',
    subtitleWatch: '지금 시청 중이시네요! 로그인하면 시청 분당 포인트가 바로 적립됩니다.',
    subtitleEpisode: '다음 에피소드를 보면서 분당 포인트와 에피소드 완료 보너스를 받아보세요.',
    subtitleRewards: '출석 체크, 스핀 교환, 유효 초대 스핀 및 GRAM 출금을 이용하려면 로그인하세요.',
    welcomePillLabel: '신규 계정 첫 로그인 보너스',
    watchTitle: '활성 시청 & 에피소드',
    watchValue: '+40 포인트/분',
    watchDesc: '15/30/60분 달성 (+300/+600/+1,200) 및 에피소드 완료 +500 포인트',
    checkinTitle: '일일 출석 & 공유',
    checkinValue: '+500 ~ +2,000 포인트',
    checkinDesc: '1~6일차 (+500), 7일차 (+2,000) 및 일일 공유 +500 포인트',
    referralTitle: '유효 친구 초대',
    referralValue: '+1 스핀 / 15분',
    referralDesc: '코드 등록 +200, 15분 시청 시 +1 스핀, 60분 달성 시 +5,000 포인트',
    conversionLabel: '스핀 교환 비율',
    conversionValue: '1,000 pts = 1x GRAM 스핀 티켓',
    minPayoutLabel: '최소 출금 GRAM',
    minPayoutValue: '5 GRAM (Telegram / TON Wallet)',
    timezoneLabel: '일일 초기화 기준 시간',
    timezoneValue: 'UTC 고정 (매일 17:00 UTC 초기화)',
    ctaPrimary: '로그인하고 +10,000 P 받기',
    ctaContinueWatch: '계속 시청하기',
    ctaClose: '닫기',
    closeAria: '로그인 리워드 팝업 닫기',
  },
  ja: {
    dialogLabel: 'ログインして LayarDrama ポイント＆スピン・GRAM トークンを獲得',
    badge: '新規会員特典',
    title: 'ログインして視聴ポイントを貯めよう',
    subtitleDefault: 'Google またはメールでログインし、ポイント獲得・スピン交換・GRAM トークン出金を利用できます。',
    subtitleWatch: '視聴中です！今すぐログインすると視聴時間に応じて自動的にポイントが加算されます。',
    subtitleEpisode: '次のエピソードを見ながら、毎分の視聴ポイントと完了ボーナスを獲得できます。',
    subtitleRewards: '毎日チェックイン、スピン交換、紹介スピン、GRAM 出金を利用するにはログインしてください。',
    welcomePillLabel: '新規アカウント初回ログイン特典',
    watchTitle: 'アクティブ視聴＆エピソード',
    watchValue: '+40 pt/分',
    watchDesc: '15/30/60分マイルストーン (+300/+600/+1,200)＆話数完了 +500 pt',
    checkinTitle: '毎日チェックイン＆シェア',
    checkinValue: '+500 〜 +2,000 pt',
    checkinDesc: '1〜6日目 (+500)、7日目 (+2,000)＆毎日のSNSシェア +500 pt',
    referralTitle: '有効紹介スピン',
    referralValue: '+1 スピン / 15分',
    referralDesc: '紐付け +200 pt、15分視聴で +1 スピン、60分達成で +5,000 pt',
    conversionLabel: 'スピン交換レート',
    conversionValue: '1,000 pt = 1x GRAM スピン券',
    minPayoutLabel: '最低出金 GRAM',
    minPayoutValue: '5 GRAM (Telegram / TON Wallet)',
    timezoneLabel: '日次リセット基準時刻',
    timezoneValue: 'UTC 固定（毎日 17:00 UTC リセット）',
    ctaPrimary: 'ログインして +10,000 pt 獲得',
    ctaContinueWatch: '視聴を続ける',
    ctaClose: '閉じる',
    closeAria: 'ログイン特典ポップアップを閉じる',
  },
  th: {
    dialogLabel: 'เข้าสู่ระบบเพื่อสะสมแต้ม ตั๋วสปิน และโทเคน GRAM บน LayarDrama',
    badge: 'สิทธิพิเศษสมาชิกใหม่',
    title: 'เข้าสู่ระบบและรับแต้มขณะรับชม',
    subtitleDefault:
      'เข้าสู่ระบบด้วย Google หรืออีเมล เพื่อรับแต้ม แลกตั๋วสปิน และถอนโทเคน GRAM บน Telegram',
    subtitleWatch:
      'คุณกำลังรับชมอยู่! เข้าสู่ระบบตอนนี้เพื่อให้ทุกนาทีที่ดูได้รับแต้มอัตโนมัติ',
    subtitleEpisode:
      'ดูตอนถัดไปต่อพร้อมปลดล็อกแต้มรายนาทีและโบนัสดูจบตอน',
    subtitleRewards:
      'เข้าสู่ระบบเพื่อเช็คอินรายวัน แลกตั๋วสปิน และถอนโทเคน GRAM',
    welcomePillLabel: 'โบนัสเข้าสู่ระบบครั้งแรก (บัญชีใหม่)',
    watchTitle: 'ดูซีรีส์และจบตอน',
    watchValue: '+40 แต้ม/นาที',
    watchDesc: 'เป้าหมาย 15/30/60 นาที (+300/+600/+1,200) และจบตอน +500 แต้ม',
    checkinTitle: 'เช็คอินและแชร์รายวัน',
    checkinValue: '+500 ถึง +2,000 แต้ม',
    checkinDesc: 'วันที่ 1–6 (+500), วันที่ 7 (+2,000) และแชร์รายวัน +500 แต้ม',
    referralTitle: 'ชวนเพื่อนรับสปิน',
    referralValue: '+1 สปิน / 15 นาที',
    referralDesc: 'ผูกโค้ด +200, เพื่อนดู 15 นาทีรับ +1 สปิน, ครบ 60 นาทีรับ +5,000 แต้ม',
    conversionLabel: 'อัตราแลกตั๋วสปิน',
    conversionValue: '1,000 แต้ม = 1x ตั๋วสปิน GRAM',
    minPayoutLabel: 'ถอน GRAM ขั้นต่ำ',
    minPayoutValue: '5 GRAM (Telegram / TON Wallet)',
    timezoneLabel: 'เขตรอบรีเซ็ตประจำวัน',
    timezoneValue: 'ล็อกเวลา UTC (รีเซ็ต 17:00 UTC)',
    ctaPrimary: 'เข้าสู่ระบบ & รับ +10,000 แต้ม',
    ctaContinueWatch: 'ดูต่อ',
    ctaClose: 'ปิด',
    closeAria: 'ปิดหน้าต่างชวนเข้าสู่ระบบรับรางวัล',
  },
  ms: {
    dialogLabel: 'Log Masuk untuk Kumpul Mata, Tiket Spin & Token GRAM di LayarDrama',
    badge: 'Ganjaran Ahli Baharu',
    title: 'Log Masuk & Kumpul Mata Tontonan',
    subtitleDefault:
      'Log masuk dengan Google atau E-mel untuk mengumpul mata, tukar tiket Spin dan keluar token GRAM Telegram.',
    subtitleWatch:
      'Anda sedang menonton! Log masuk sekarang supaya minit tontonan anda terus menjana mata.',
    subtitleEpisode:
      'Teruskan ke episod seterusnya sambil membuka mata per minit & bonus tamat episod.',
    subtitleRewards:
      'Log masuk untuk daftar masuk harian, tukar mata ke Spin dan tuntut token GRAM.',
    welcomePillLabel: 'Bonus Log Masuk Pertama (Akaun Baharu)',
    watchTitle: 'Tontonan Aktif & Episod',
    watchValue: '+40 mata/min',
    watchDesc: 'Pencapaian 15/30/60m (+300/+600/+1,200) & tamat episod +500 mata',
    checkinTitle: 'Daftar Masuk & Kongsi Harian',
    checkinValue: '+500 hingga +2,000 mata',
    checkinDesc: 'Hari 1–6 (+500), Hari 7 (+2,000) & kongsi sosial +500 mata/hari',
    referralTitle: 'Rujukan Sah Spin',
    referralValue: '+1 Spin / 15 min',
    referralDesc: 'Pautan kod +200, tontonan 15m +1 Spin, tontonan 60m +5,000 mata',
    conversionLabel: 'Kadar Tukar Spin',
    conversionValue: '1,000 mata = 1x Tiket Spin GRAM',
    minPayoutLabel: 'Tuntutan Minimum GRAM',
    minPayoutValue: '5 GRAM (Telegram / TON Wallet)',
    timezoneLabel: 'Zon Waktu Tetapan Semula',
    timezoneValue: 'Dikunci ke UTC (Tetap semula 17:00 UTC)',
    ctaPrimary: 'Log Masuk & Tuntut +10,000 Mata',
    ctaContinueWatch: 'Teruskan Menonton',
    ctaClose: 'Tutup',
    closeAria: 'Tutup tetingkap ganjaran log masuk',
  },
  tl: {
    dialogLabel: 'Mag-sign In para Kumita ng Puntos, Spin Tickets & GRAM Tokens sa LayarDrama',
    badge: 'Bagong Miyembro Bonus',
    title: 'Mag-sign In at Kumita Habang Nanonood',
    subtitleDefault:
      'Mag-sign in gamit ang Google o Email para kumita ng points, mag-swap sa Spin, at mag-withdraw ng GRAM tokens.',
    subtitleWatch:
      'Kasalukuyan kang nanonood! Mag-sign in ngayon para automatikong kumita ng puntos bawat minuto.',
    subtitleEpisode:
      'Magpatuloy sa susunod na episode habang kumikita ng per-minute points at episode bonus.',
    subtitleRewards:
      'Mag-sign in para makuha ang daily check-in, Swap to Spin, at GRAM token claims.',
    welcomePillLabel: 'Unang Sign-In Bonus (Bagong Account)',
    watchTitle: 'Aktibong Panonood at Episode',
    watchValue: '+40 pts/min',
    watchDesc: '15/30/60m milestones (+300/+600/+1,200) at tapos na episode +500 pts',
    checkinTitle: 'Araw-araw na Check-in at Share',
    checkinValue: '+500 hanggang +2,000 pts',
    checkinDesc: 'Araw 1–6 (+500), Araw 7 (+2,000) at daily share +500 pts',
    referralTitle: 'Valid Referral Spins',
    referralValue: '+1 Spin / 15 min',
    referralDesc: '+200 pts bind bonus, +1 Spin sa 15m watch, +5,000 pts sa 60m watch',
    conversionLabel: 'Spin Swap Rate',
    conversionValue: '1,000 pts = 1x GRAM Spin Ticket',
    minPayoutLabel: 'Minimum GRAM Claim',
    minPayoutValue: '5 GRAM (Telegram / TON Wallet)',
    timezoneLabel: 'Canonical Daily Reset',
    timezoneValue: 'Naka-lock sa UTC (Reset 17:00 UTC)',
    ctaPrimary: 'Mag-sign In & Kunin ang +10,000 Pts',
    ctaContinueWatch: 'Magpatuloy sa Panonood',
    ctaClose: 'Isara',
    closeAria: 'Isara ang popup ng login rewards',
  },
};

export const GuestRewardsInviteModal: React.FC = () => {
  const {
    user,
    authLoading,
    language,
    guestInviteModalOpen,
    guestInviteTriggerSource,
    guestInviteContextLabel,
    closeGuestInviteModal,
    openAuthModal,
  } = useDramaContext();

  const isId = language === 'id';
  const copy = GUEST_INVITE_COPY[language] ?? GUEST_INVITE_COPY.en;

  useEffect(() => {
    if (!guestInviteModalOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        closeGuestInviteModal(true);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [guestInviteModalOpen, closeGuestInviteModal]);

  if (!guestInviteModalOpen || user || authLoading) return null;

  const isWatchTrigger =
    guestInviteTriggerSource === 'watch_duration' ||
    guestInviteTriggerSource === 'episode_milestone';
  const subtitle =
    guestInviteContextLabel ||
    (guestInviteTriggerSource === 'watch_duration'
      ? copy.subtitleWatch
      : guestInviteTriggerSource === 'episode_milestone'
      ? copy.subtitleEpisode
      : guestInviteTriggerSource === 'rewards_action'
      ? copy.subtitleRewards
      : copy.subtitleDefault);

  const handleProceedToSignIn = () => {
    closeGuestInviteModal(false);
    openAuthModal(subtitle);
  };

  return (
    <div
      onClick={() => closeGuestInviteModal(true)}
      className="fixed inset-0 z-[84] flex items-end sm:items-center justify-center sm:p-4 bg-black/75 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label={copy.dialogLabel}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="spotlight-card-enter relative w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl bg-[#0E0D12]/98 border-t sm:border border-amber-400/30 shadow-[0_24px_80px_rgba(0,0,0,0.9)]"
      >
        <div
          aria-hidden="true"
          className="absolute inset-x-0 top-0 h-32 pointer-events-none"
          style={{
            background:
              'radial-gradient(ellipse at 50% 0%, rgba(212,175,55,0.18) 0%, rgba(239,68,68,0.06) 55%, transparent 82%)',
          }}
        />

        <button
          type="button"
          onClick={() => closeGuestInviteModal(true)}
          aria-label={copy.closeAria}
          className="absolute top-3.5 right-3.5 z-10 min-w-[40px] min-h-[40px] rounded-full bg-white/5 hover:bg-white/12 text-[#D4D4D8] hover:text-white flex items-center justify-center transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="relative px-5 pt-6 pb-[max(20px,env(safe-area-inset-bottom))] space-y-4">
          {/* Header & First-Login Bonus */}
          <div className="space-y-2 pr-8">
            <span className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[#D4AF37]/15 border border-[#D4AF37]/35 text-[11px] font-bold text-[#FDE68A]">
              <Sparkles className="w-3.5 h-3.5 text-[#D4AF37]" />
              <span>{copy.badge}</span>
            </span>

            <h2 className="text-lg sm:text-xl font-extrabold text-white tracking-tight leading-snug">
              {copy.title}
            </h2>

            <p className="text-xs text-[#D4D4D8] leading-relaxed">
              {subtitle}
            </p>
          </div>

          <div className="p-3.5 rounded-2xl bg-gradient-to-r from-[#D4AF37]/18 via-[#D4AF37]/10 to-transparent border border-[#D4AF37]/35 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-9 h-9 rounded-xl bg-[#D4AF37]/20 border border-[#D4AF37]/40 flex items-center justify-center shrink-0">
                <Gift className="w-4 h-4 text-[#FDE68A]" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] text-[#FDE68A] font-semibold truncate">
                  {copy.welcomePillLabel}
                </p>
                <p className="text-base sm:text-lg font-extrabold text-white tabular-nums leading-tight">
                  {isId ? '+10.000 Poin' : '+10,000 Pts'}
                </p>
              </div>
            </div>
            <Coins className="w-5 h-5 text-[#D4AF37] shrink-0" />
          </div>

          {/* Earning Summary */}
          <div className="rounded-2xl bg-[#141319] border border-white/10 divide-y divide-white/8">
            <div className="p-3 flex items-start gap-2.5">
              <Play className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-white">{copy.watchTitle}</span>
                  <span className="font-bold text-emerald-300 tabular-nums shrink-0">
                    {copy.watchValue}
                  </span>
                </div>
                <p className="text-[11px] text-[#A1A1AA] mt-0.5 leading-relaxed">
                  {copy.watchDesc}
                </p>
              </div>
            </div>

            <div className="p-3 flex items-start gap-2.5">
              <CalendarCheck2 className="w-4 h-4 text-amber-300 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-white">{copy.checkinTitle}</span>
                  <span className="font-bold text-amber-200 tabular-nums shrink-0">
                    {copy.checkinValue}
                  </span>
                </div>
                <p className="text-[11px] text-[#A1A1AA] mt-0.5 leading-relaxed">
                  {copy.checkinDesc}
                </p>
              </div>
            </div>

            <div className="p-3 flex items-start gap-2.5">
              <Users className="w-4 h-4 text-sky-300 shrink-0 mt-0.5" />
              <div className="flex-1 min-w-0">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-bold text-white">{copy.referralTitle}</span>
                  <span className="font-bold text-sky-200 tabular-nums shrink-0">
                    {copy.referralValue}
                  </span>
                </div>
                <p className="text-[11px] text-[#A1A1AA] mt-0.5 leading-relaxed">
                  {copy.referralDesc}
                </p>
              </div>
            </div>
          </div>

          {/* Spin Swap, Minimum GRAM & Canonical Timezone Info */}
          <div className="rounded-xl bg-[#0B0A0F] border border-white/10 px-3.5 py-2.5 space-y-1.5 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[#A1A1AA]">
                <Sparkles className="w-3.5 h-3.5 text-fuchsia-300 shrink-0" />
                <span>{copy.conversionLabel}</span>
              </span>
              <span className="font-semibold text-white tabular-nums text-right">
                {copy.conversionValue}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[#A1A1AA]">
                <Gem className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                <span>{copy.minPayoutLabel}</span>
              </span>
              <span className="font-semibold text-emerald-300 tabular-nums text-right">
                {copy.minPayoutValue}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-[#A1A1AA]">
                <Clock className="w-3.5 h-3.5 text-sky-300 shrink-0" />
                <span>{copy.timezoneLabel}</span>
              </span>
              <span className="font-semibold text-[#E4E4E7] tabular-nums text-right">
                {copy.timezoneValue}
              </span>
            </div>
          </div>

          {/* Actions */}
          <div className="space-y-2 pt-0.5">
            <button
              type="button"
              onClick={handleProceedToSignIn}
              className="w-full min-h-[44px] px-4 py-2.5 rounded-xl bg-gradient-to-r from-[#F59E0B] to-[#D97706] hover:brightness-110 text-[#09090B] text-sm font-extrabold flex items-center justify-center gap-2 shadow-[0_12px_28px_rgba(245,158,11,0.28)] transition-all active:scale-[0.98]"
            >
              <span>{copy.ctaPrimary}</span>
              <ArrowRight className="w-4 h-4 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => closeGuestInviteModal(true)}
              className="w-full min-h-[40px] px-4 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-[#E4E4E7] transition-colors"
            >
              {isWatchTrigger ? copy.ctaContinueWatch : copy.ctaClose}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
