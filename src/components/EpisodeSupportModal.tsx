import React, { useEffect, useState } from 'react';
import {
  Check,
  Clapperboard,
  Clock,
  ExternalLink,
  Gift,
  Loader2,
  Play,
  Sparkles,
  Unlock,
  X,
} from 'lucide-react';
import { useDramaContext } from '../context/DramaContext';
import { formatCanonicalTime } from '../i18n/helpers';
import { getEpisodeAdBlockRange, MANDATORY_AD_URLS } from '../utils/adMonetization';
import type { DramaItem, LanguageCode } from '../types/drama';

interface EpisodeSupportModalProps {
  open: boolean;
  drama: DramaItem | null;
  targetEpisode: number;
  totalEpisodes?: number;
  adUrl: string;
  adStep?: 1 | 2;
  unlocking?: boolean;
  unlockError?: string | null;
  onConfirmContinue: (adUrl: string, adStep: 1 | 2) => void | Promise<void>;
  onCancel: () => void;
}

interface SupportModalCopy {
  brandTag: string;
  freeBlockBadge: (start: number, end: number) => string;
  headingPrefix: (start: number, end: number) => string;
  episodeLabel: string;
  ofEpisodes: (total: number) => string;
  stepProgress: (step: 1 | 2) => string;
  stepDotLabel: (step: 1 | 2) => string;
  messageStep1: (start: number, end: number) => string;
  messageStep2: (start: number, end: number) => string;
  requirementHintStep1: string;
  requirementHintStep2: string;
  subNote: string;
  continueBtnStep1: string;
  continueBtnStep2: (start: number, end: number) => string;
  verifyingStep: (step: 1 | 2) => string;
  cancelBtn: string;
  closeLabel: string;
  orDivider: string;
  telegramTitle: string;
  telegramDesc: string;
  telegramClaimBtn: string;
  telegramJoinChannel: string;
}

const SUPPORT_COPY: Record<LanguageCode, SupportModalCopy> = {
  id: {
    brandTag: 'Akses Gratis LayarDrama',
    freeBlockBadge: (start, end) => `Gratis 4 Episode (Ep ${start}–${end})`,
    headingPrefix: (start, end) => `Buka Episode ${start}–${end}`,
    episodeLabel: 'Episode',
    ofEpisodes: (total) => `${total} Eps`,
    stepProgress: (step) => `Iklan ${step} dari 2`,
    stepDotLabel: (step) => `Iklan ${step}`,
    messageStep1: (start, end) =>
      `Buka 2 iklan sponsor berurutan untuk membuka 4 episode gratis (Episode ${start} hingga ${end}). Mulai dengan Iklan 1 terlebih dahulu.`,
    messageStep2: (start, end) =>
      `Satu langkah lagi! Buka Iklan 2 untuk langsung menonton Episode ${start} hingga ${end} tanpa gangguan.`,
    requirementHintStep1:
      'Kamu harus membuka 2 iklan untuk membuka 4 episode ini.',
    requirementHintStep2:
      'Kamu harus membuka 2 iklan untuk membuka 4 episode ini. Iklan 1 selesai, lanjut ke Iklan 2.',
    subNote:
      'Iklan terbuka di tab baru melalui klik langsung dan progres tersimpan aman di server.',
    continueBtnStep1: 'Buka Iklan 1 & Lanjut',
    continueBtnStep2: (start, end) => `Buka Iklan 2 & Tonton Ep ${start}–${end}`,
    verifyingStep: (step) => `Memverifikasi Iklan ${step}...`,
    cancelBtn: 'Tutup',
    closeLabel: 'Tutup',
    orDivider: 'atau',
    telegramTitle: 'Bebas Iklan 24 Jam via Telegram',
    telegramDesc: 'Join channel Telegram @layardramaapp, klaim di Mini App, dan nonton semua episode tanpa iklan selama 24 jam.',
    telegramClaimBtn: 'Klaim Bebas Iklan 24 Jam di Telegram',
    telegramJoinChannel: 'Join channel @layardramaapp dulu',
  },
  en: {
    brandTag: 'LayarDrama Free Pass',
    freeBlockBadge: (start, end) => `4 Free Episodes (Ep ${start}–${end})`,
    headingPrefix: (start, end) => `Unlock Episodes ${start}–${end}`,
    episodeLabel: 'Episode',
    ofEpisodes: (total) => `${total} Eps`,
    stepProgress: (step) => `Ad ${step} of 2`,
    stepDotLabel: (step) => `Ad ${step}`,
    messageStep1: (start, end) =>
      `Open 2 sponsor ads in sequence to unlock 4 consecutive episodes for free (Episodes ${start} to ${end}). Start with Ad 1 first.`,
    messageStep2: (start, end) =>
      `One step left! Open Ad 2 now to unlock and watch Episodes ${start} to ${end}.`,
    requirementHintStep1:
      'You must open 2 ads to unlock these 4 episodes.',
    requirementHintStep2:
      'You must open 2 ads to unlock these 4 episodes. Ad 1 completed, continue to Ad 2.',
    subNote:
      'Each ad opens safely in a new tab on your click, and your progress is saved on the server.',
    continueBtnStep1: 'Open Ad 1 & Continue',
    continueBtnStep2: (start, end) => `Open Ad 2 & Watch Ep ${start}–${end}`,
    verifyingStep: (step) => `Verifying Ad ${step}...`,
    cancelBtn: 'Cancel',
    closeLabel: 'Close',
    orDivider: 'or',
    telegramTitle: 'Ad-Free for 24 Hours via Telegram',
    telegramDesc: 'Join the Telegram channel @layardramaapp, claim in the Mini App, and watch every episode ad-free for 24 hours.',
    telegramClaimBtn: 'Claim Ad-Free 24 Hours on Telegram',
    telegramJoinChannel: 'Join channel @layardramaapp first',
  },
  ms: {
    brandTag: 'Pas Percuma LayarDrama',
    freeBlockBadge: (start, end) => `Percuma 4 Episod (Ep ${start}–${end})`,
    headingPrefix: (start, end) => `Buka Episod ${start}–${end}`,
    episodeLabel: 'Episod',
    ofEpisodes: (total) => `${total} Eps`,
    stepProgress: (step) => `Iklan ${step} daripada 2`,
    stepDotLabel: (step) => `Iklan ${step}`,
    messageStep1: (start, end) =>
      `Buka 2 iklan penaja berturut-turut untuk membuka 4 episod percuma (Episod ${start} hingga ${end}). Mulakan dengan Iklan 1.`,
    messageStep2: (start, end) =>
      `Satu langkah lagi! Buka Iklan 2 untuk terus menonton Episod ${start} hingga ${end}.`,
    requirementHintStep1:
      'Anda mesti membuka 2 iklan untuk membuka 4 episod ini.',
    requirementHintStep2:
      'Anda mesti membuka 2 iklan untuk membuka 4 episod ini. Iklan 1 selesai, teruskan ke Iklan 2.',
    subNote:
      'Iklan dibuka pada tab baharu melalui klik anda dan kemajuan disimpan di pelayan.',
    continueBtnStep1: 'Buka Iklan 1 & Teruskan',
    continueBtnStep2: (start, end) => `Buka Iklan 2 & Tonton Ep ${start}–${end}`,
    verifyingStep: (step) => `Mengesahkan Iklan ${step}...`,
    cancelBtn: 'Batal',
    closeLabel: 'Tutup',
    orDivider: 'atau',
    telegramTitle: 'Tanpa Iklan 24 Jam melalui Telegram',
    telegramDesc: 'Sertai saluran Telegram @layardramaapp, tuntut di Mini App, dan tonton semua episod tanpa iklan selama 24 jam.',
    telegramClaimBtn: 'Tuntut Tanpa Iklan 24 Jam di Telegram',
    telegramJoinChannel: 'Sertai saluran @layardramaapp dahulu',
  },
  cn: {
    brandTag: 'LayarDrama 免费观影',
    freeBlockBadge: (start, end) => `免费解锁 4 集 (第 ${start}–${end} 集)`,
    headingPrefix: (start, end) => `解锁第 ${start}–${end} 集`,
    episodeLabel: '第',
    ofEpisodes: (total) => `共 ${total} 集`,
    stepProgress: (step) => `第 ${step} 个广告（共 2 个）`,
    stepDotLabel: (step) => `广告 ${step}`,
    messageStep1: (start, end) =>
      `依次打开 2 个赞助广告，即可免费连续解锁 4 集（第 ${start} 至 ${end} 集）。请先打开第 1 个广告。`,
    messageStep2: (start, end) =>
      `还差最后一步！打开第 2 个广告即可立即观看第 ${start} 至 ${end} 集。`,
    requirementHintStep1: '您必须打开 2 个广告才能解锁这 4 集。',
    requirementHintStep2: '您必须打开 2 个广告才能解锁这 4 集。广告 1 已完成，请继续广告 2。',
    subNote: '点击后将在新标签页安全打开广告，进度会同步保存至服务器。',
    continueBtnStep1: '打开广告 1 并继续',
    continueBtnStep2: (start, end) => `打开广告 2 并观看第 ${start}–${end} 集`,
    verifyingStep: (step) => `正在验证广告 ${step}...`,
    cancelBtn: '取消',
    closeLabel: '关闭',
    orDivider: '或者',
    telegramTitle: '通过 Telegram 畅享 24 小时无广告',
    telegramDesc: '加入 Telegram 频道 @layardramaapp，在 Mini App 中领取，24 小时内观看全部剧集，无广告。',
    telegramClaimBtn: '在 Telegram 领取 24 小时无广告',
    telegramJoinChannel: '先加入频道 @layardramaapp',
  },
  vi: {
    brandTag: 'Vé Miễn Phí LayarDrama',
    freeBlockBadge: (start, end) => `Miễn phí 4 Tập (Tập ${start}–${end})`,
    headingPrefix: (start, end) => `Mở khóa Tập ${start}–${end}`,
    episodeLabel: 'Tập',
    ofEpisodes: (total) => `${total} Tập`,
    stepProgress: (step) => `Quảng cáo ${step} trên 2`,
    stepDotLabel: (step) => `QC ${step}`,
    messageStep1: (start, end) =>
      `Mở lần lượt 2 quảng cáo tài trợ để mở khóa miễn phí 4 tập liên tiếp (Tập ${start} đến ${end}). Bắt đầu với Quảng cáo 1.`,
    messageStep2: (start, end) =>
      `Chỉ còn 1 bước nữa! Mở Quảng cáo 2 để xem ngay Tập ${start} đến ${end}.`,
    requirementHintStep1: 'Bạn phải mở 2 quảng cáo để mở khóa 4 tập này.',
    requirementHintStep2:
      'Bạn phải mở 2 quảng cáo để mở khóa 4 tập này. Quảng cáo 1 đã xong, tiếp tục sang Quảng cáo 2.',
    subNote:
      'Quảng cáo mở ở tab mới khi bạn nhấn và tiến trình được lưu an toàn trên máy chủ.',
    continueBtnStep1: 'Mở Quảng Cáo 1 & Tiếp Tục',
    continueBtnStep2: (start, end) => `Mở Quảng Cáo 2 & Xem Tập ${start}–${end}`,
    verifyingStep: (step) => `Đang xác minh Quảng cáo ${step}...`,
    cancelBtn: 'Hủy',
    closeLabel: 'Đóng',
    orDivider: 'hoặc',
    telegramTitle: 'Không Quảng Cáo 24 Giờ qua Telegram',
    telegramDesc: 'Tham gia kênh Telegram @layardramaapp, nhận trong Mini App và xem mọi tập không quảng cáo trong 24 giờ.',
    telegramClaimBtn: 'Nhận 24 Giờ Không Quảng Cáo trên Telegram',
    telegramJoinChannel: 'Tham gia kênh @layardramaapp trước',
  },
  es: {
    brandTag: 'Pase Gratis LayarDrama',
    freeBlockBadge: (start, end) => `4 Episodios Gratis (Ep ${start}–${end})`,
    headingPrefix: (start, end) => `Desbloquear Episodios ${start}–${end}`,
    episodeLabel: 'Episodio',
    ofEpisodes: (total) => `${total} Eps`,
    stepProgress: (step) => `Anuncio ${step} de 2`,
    stepDotLabel: (step) => `Anuncio ${step}`,
    messageStep1: (start, end) =>
      `Abre 2 anuncios patrocinados seguidos para desbloquear gratis 4 episodios (Episodios ${start} al ${end}). Comienza con el Anuncio 1.`,
    messageStep2: (start, end) =>
      `¡Un paso más! Abre el Anuncio 2 para ver de inmediato los Episodios ${start} al ${end}.`,
    requirementHintStep1:
      'Debes abrir 2 anuncios para desbloquear estos 4 episodios.',
    requirementHintStep2:
      'Debes abrir 2 anuncios para desbloquear estos 4 episodios. Anuncio 1 listo, continúa con el Anuncio 2.',
    subNote:
      'Cada anuncio se abre en una nueva pestaña y tu progreso se guarda en el servidor.',
    continueBtnStep1: 'Abrir Anuncio 1 y Continuar',
    continueBtnStep2: (start, end) => `Abrir Anuncio 2 y Ver Ep ${start}–${end}`,
    verifyingStep: (step) => `Verificando Anuncio ${step}...`,
    cancelBtn: 'Cancelar',
    closeLabel: 'Cerrar',
    orDivider: 'o',
    telegramTitle: 'Sin Anuncios por 24 Horas por Telegram',
    telegramDesc: 'Únete al canal de Telegram @layardramaapp, reclama en la Mini App y mira todos los episodios sin anuncios durante 24 horas.',
    telegramClaimBtn: 'Reclamar 24 Horas Sin Anuncios en Telegram',
    telegramJoinChannel: 'Únete al canal @layardramaapp primero',
  },
  pt: {
    brandTag: 'Passe Grátis LayarDrama',
    freeBlockBadge: (start, end) => `4 Episódios Grátis (Ep ${start}–${end})`,
    headingPrefix: (start, end) => `Desbloquear Episódios ${start}–${end}`,
    episodeLabel: 'Episódio',
    ofEpisodes: (total) => `${total} Eps`,
    stepProgress: (step) => `Anúncio ${step} de 2`,
    stepDotLabel: (step) => `Anúncio ${step}`,
    messageStep1: (start, end) =>
      `Abra 2 anúncios patrocinados em sequência para desbloquear grátis 4 episódios (Episódios ${start} ao ${end}). Comece com o Anúncio 1.`,
    messageStep2: (start, end) =>
      `Só mais um passo! Abra o Anúncio 2 para assistir imediatamente aos Episódios ${start} ao ${end}.`,
    requirementHintStep1:
      'Você precisa abrir 2 anúncios para desbloquear estes 4 episódios.',
    requirementHintStep2:
      'Você precisa abrir 2 anúncios para desbloquear estes 4 episódios. Anúncio 1 concluído, continue com o Anúncio 2.',
    subNote:
      'Cada anúncio abre em uma nova guia e seu progresso é salvo no servidor.',
    continueBtnStep1: 'Abrir Anúncio 1 e Continuar',
    continueBtnStep2: (start, end) => `Abrir Anúncio 2 e Assistir Ep ${start}–${end}`,
    verifyingStep: (step) => `Verificando Anúncio ${step}...`,
    cancelBtn: 'Cancelar',
    closeLabel: 'Fechar',
    orDivider: 'ou',
    telegramTitle: 'Sem Anúncios por 24 Horas via Telegram',
    telegramDesc: 'Entre no canal do Telegram @layardramaapp, resgate na Mini App e assista a todos os episódios sem anúncios por 24 horas.',
    telegramClaimBtn: 'Resgatar 24 Horas Sem Anúncios no Telegram',
    telegramJoinChannel: 'Entre no canal @layardramaapp primeiro',
  },

  ko: {
    brandTag: 'LayarDrama 무료 패스',
    freeBlockBadge: (start, end) => `4화 무료 잠금 해제 (${start}–${end}화)`,
    headingPrefix: (start, end) => `${start}–${end}화 잠금 해제`,
    episodeLabel: '에피소드',
    ofEpisodes: (total) => `총 ${total}화`,
    stepProgress: (step) => `광고 ${step} / 2`,
    stepDotLabel: (step) => `광고 ${step}`,
    messageStep1: (start, end) =>
      `연속 4화(${start}화~${end}화)를 무료로 열려면 스폰서 광고 2개를 순서대로 여세요. 먼저 광고 1을 클릭하세요.`,
    messageStep2: (start, end) =>
      `마지막 단계입니다! 광고 2를 열어 ${start}화~${end}화를 바로 시청하세요.`,
    requirementHintStep1: '이 4화를 잠금 해제하려면 광고 2개를 열어야 합니다.',
    requirementHintStep2:
      '이 4화를 잠금 해제하려면 광고 2개를 열어야 합니다. 광고 1 완료, 광고 2로 계속하세요.',
    subNote:
      '클릭 시 새 탭에서 광고가 열리며 진행 상태가 서버에 안전하게 저장됩니다.',
    continueBtnStep1: '광고 1 열고 계속',
    continueBtnStep2: (start, end) => `광고 2 열고 ${start}–${end}화 시청`,
    verifyingStep: (step) => `광고 ${step} 확인 중...`,
    cancelBtn: '취소',
    closeLabel: '닫기',
    orDivider: '또는',
    telegramTitle: '텔레그램으로 24시간 광고 없이',
    telegramDesc: '텔레그램 채널 @layardramaapp에 가입하고 미니 앱에서 받아서 모든 에피소드를 24시간 동안 광고 없이 시청하세요.',
    telegramClaimBtn: '텔레그램에서 24시간 광고 없이 받기',
    telegramJoinChannel: '먼저 @layardramaapp 채널에 가입하세요',
  },
  ja: {
    brandTag: 'LayarDrama 無料パス',
    freeBlockBadge: (start, end) => `4話無料アンロック (第${start}–${end}話)`,
    headingPrefix: (start, end) => `第${start}–${end}話をアンロック`,
    episodeLabel: 'エピソード',
    ofEpisodes: (total) => `全${total}話`,
    stepProgress: (step) => `広告 ${step} / 2`,
    stepDotLabel: (step) => `広告 ${step}`,
    messageStep1: (start, end) =>
      `連続4話（第${start}〜${end}話）を無料で視聴するには、スポンサー広告を順番に2つ開いてください。まず広告1から始めます。`,
    messageStep2: (start, end) =>
      `あと1つです！広告2を開いて第${start}〜${end}話をすぐに再生しましょう。`,
    requirementHintStep1: 'この4話を解放するには広告を2つ開く必要があります。',
    requirementHintStep2:
      'この4話を解放するには広告を2つ開く必要があります。広告1が完了しました。広告2へ進んでください。',
    subNote:
      'クリックすると新しいタブで広告が開き、進行状況はサーバーに保存されます。',
    continueBtnStep1: '広告1を開いて続行',
    continueBtnStep2: (start, end) => `広告2を開いて第${start}–${end}話を視聴`,
    verifyingStep: (step) => `広告${step}を確認中...`,
    cancelBtn: 'キャンセル',
    closeLabel: '閉じる',
    orDivider: 'または',
    telegramTitle: 'Telegramで24時間広告なし',
    telegramDesc: 'Telegramチャンネル @layardramaapp に参加し、Mini Appで受け取ると、すべてのエピソードを24時間広告なしで視聴できます。',
    telegramClaimBtn: 'Telegramで24時間広告なしを受け取る',
    telegramJoinChannel: 'まずチャンネル @layardramaapp に参加',
  },
  th: {
    brandTag: 'สิทธิ์ชมฟรี LayarDrama',
    freeBlockBadge: (start, end) => `ฟรี 4 ตอน (ตอนที่ ${start}–${end})`,
    headingPrefix: (start, end) => `ปลดล็อกตอนที่ ${start}–${end}`,
    episodeLabel: 'ตอนที่',
    ofEpisodes: (total) => `${total} ตอน`,
    stepProgress: (step) => `โฆษณา ${step} จาก 2`,
    stepDotLabel: (step) => `โฆษณา ${step}`,
    messageStep1: (start, end) =>
      `เปิดโฆษณาผู้สนับสนุนตามลำดับ 2 รายการเพื่อปลดล็อกฟรี 4 ตอน (ตอนที่ ${start} ถึง ${end}) เริ่มจากโฆษณา 1`,
    messageStep2: (start, end) =>
      `อีกเพียงขั้นตอนเดียว! เปิดโฆษณา 2 เพื่อดูตอนที่ ${start} ถึง ${end} ได้ทันที`,
    requirementHintStep1: 'คุณต้องเปิดโฆษณา 2 รายการเพื่อปลดล็อก 4 ตอนนี้',
    requirementHintStep2:
      'คุณต้องเปิดโฆษณา 2 รายการเพื่อปลดล็อก 4 ตอนนี้ โฆษณา 1 เสร็จแล้ว ไปต่อที่โฆษณา 2',
    subNote:
      'โฆษณาจะเปิดในแท็บใหม่เมื่อคุณคลิก และความคืบหน้าจะถูกบันทึกบนเซิร์ฟเวอร์',
    continueBtnStep1: 'เปิดโฆษณา 1 แล้วไปต่อ',
    continueBtnStep2: (start, end) => `เปิดโฆษณา 2 และดูตอน ${start}–${end}`,
    verifyingStep: (step) => `กำลังตรวจสอบโฆษณา ${step}...`,
    cancelBtn: 'ยกเลิก',
    closeLabel: 'ปิด',
    orDivider: 'หรือ',
    telegramTitle: 'ไม่มีโฆษณา 24 ชั่วโมงผ่าน Telegram',
    telegramDesc: 'เข้าร่วมช่อง Telegram @layardramaapp รับสิทธิ์ใน Mini App แล้วดูทุกตอนโดยไม่มีโฆษณา 24 ชั่วโมง',
    telegramClaimBtn: 'รับสิทธิ์ไม่มีโฆษณา 24 ชั่วโมงทาง Telegram',
    telegramJoinChannel: 'เข้าร่วมช่อง @layardramaapp ก่อน',
  },
  ar: {
    brandTag: 'التصريح المجاني LayarDrama',
    freeBlockBadge: (start, end) => `4 حلقات مجانية (الحلقات ${start}–${end})`,
    headingPrefix: (start, end) => `افتح الحلقات ${start}–${end}`,
    episodeLabel: 'الحلقة',
    ofEpisodes: (total) => `${total} حلقة`,
    stepProgress: (step) => `إعلان ${step} من 2`,
    stepDotLabel: (step) => `إعلان ${step}`,
    messageStep1: (start, end) =>
      `افتح إعلانين متتاليين من الرعاة لفتح 4 حلقات مجانية (الحلقات ${start} إلى ${end}). ابدأ بالإعلان 1 أولًا.`,
    messageStep2: (start, end) =>
      `بقيت خطوة واحدة! افتح الإعلان 2 لمشاهدة الحلقات ${start} إلى ${end} فورًا.`,
    requirementHintStep1: 'يجب أن تفتح إعلانين لفتح هذه الحلقات الأربع.',
    requirementHintStep2:
      'يجب أن تفتح إعلانين لفتح هذه الحلقات الأربع. تم إكمال الإعلان 1، تابع إلى الإعلان 2.',
    subNote:
      'يُفتح الإعلان في تبويب جديد بنقرتك المباشرة، ويُحفظ تقدّمك بأمان على الخادم.',
    continueBtnStep1: 'افتح الإعلان 1 وتابع',
    continueBtnStep2: (start, end) => `افتح الإعلان 2 وشاهد الحلقات ${start}–${end}`,
    verifyingStep: (step) => `جارٍ التحقق من الإعلان ${step}...`,
    cancelBtn: 'إلغاء',
    closeLabel: 'إغلاق',
    orDivider: 'أو',
    telegramTitle: '24 ساعة بدون إعلانات عبر Telegram',
    telegramDesc: 'انضم إلى قناة Telegram @layardramaapp واطلبها من Mini App وشاهد جميع الحلقات بدون إعلانات لمدة 24 ساعة.',
    telegramClaimBtn: 'اطلب 24 ساعة بدون إعلانات على Telegram',
    telegramJoinChannel: 'انضم إلى القناة @layardramaapp أولًا',
  },
  tl: {
    brandTag: 'LayarDrama Free Pass',
    freeBlockBadge: (start, end) => `5 Libreng Episode (Ep ${start}–${end})`,
    headingPrefix: (start, end) => `Buksan ang Episode ${start}–${end}`,
    episodeLabel: 'Episode',
    ofEpisodes: (total) => `${total} Eps`,
    stepProgress: (step) => `Ad ${step} ng 2`,
    stepDotLabel: (step) => `Ad ${step}`,
    messageStep1: (start, end) =>
      `Buksan ang 2 sponsor ad nang sunod-sunod para mabuksan nang libre ang 4 episode (Ep ${start} hanggang ${end}). Magsimula sa Ad 1.`,
    messageStep2: (start, end) =>
      `Isang hakbang na lang! Buksan ang Ad 2 para mapanood agad ang Episode ${start} hanggang ${end}.`,
    requirementHintStep1:
      'Kailangan mong magbukas ng 2 ad para mabuksan ang 4 episode na ito.',
    requirementHintStep2:
      'Kailangan mong magbukas ng 2 ad para mabuksan ang 4 episode na ito. Tapos na ang Ad 1, magpatuloy sa Ad 2.',
    subNote:
      'Magbubukas ang bawat ad sa bagong tab kapag na-click at naka-save sa server ang iyong progreso.',
    continueBtnStep1: 'Buksan ang Ad 1 at Magpatuloy',
    continueBtnStep2: (start, end) => `Buksan ang Ad 2 at Panoorin Ep ${start}–${end}`,
    verifyingStep: (step) => `Sinusuri ang Ad ${step}...`,
    cancelBtn: 'Kanselahin',
    closeLabel: 'Isara',
    orDivider: 'o',
    telegramTitle: 'Walang Ad sa Loob ng 24 Oras via Telegram',
    telegramDesc: 'Sumali sa Telegram channel @layardramaapp, i-claim sa Mini App, at panoorin nang walang ad ang lahat ng episode sa loob ng 24 oras.',
    telegramClaimBtn: 'I-claim ang Walang Ad na 24 Oras sa Telegram',
    telegramJoinChannel: 'Sumali muna sa channel @layardramaapp',
  },
};

export const EpisodeSupportModal: React.FC<EpisodeSupportModalProps> = ({
  open,
  drama,
  targetEpisode,
  totalEpisodes = 0,
  adUrl,
  adStep = 1,
  unlocking = false,
  unlockError = null,
  onConfirmContinue,
  onCancel,
}) => {
  const { language } = useDramaContext();
  const [thumbBroken, setThumbBroken] = useState(false);

  useEffect(() => {
    setThumbBroken(false);
  }, [drama?.bookId, drama?.cover]);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        onCancel();
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [open, onCancel]);

  if (!open || !drama) return null;

  const copy = SUPPORT_COPY[language] || SUPPORT_COPY.en;
  const effectiveTotal = totalEpisodes > 0 ? totalEpisodes : drama.chapterCount;
  const { start, end } = getEpisodeAdBlockRange(targetEpisode, effectiveTotal);
  const resolvedAdUrl = adUrl || MANDATORY_AD_URLS[0];
  const canonicalClock = formatCanonicalTime(Date.now(), language);
  const activeStep: 1 | 2 = adStep === 2 ? 2 : 1;
  const stepTitle =
    activeStep === 1 ? copy.continueBtnStep1 : copy.continueBtnStep2(start, end);
  const stepMessage =
    activeStep === 1 ? copy.messageStep1(start, end) : copy.messageStep2(start, end);
  const requirementText =
    activeStep === 1 ? copy.requirementHintStep1 : copy.requirementHintStep2;
  const progressPercent = activeStep === 1 ? 50 : 100;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="kd-episode-support-title"
      aria-describedby="kd-episode-support-desc"
      data-hud-control="true"
      onClick={(e) => {
        e.stopPropagation();
        onCancel();
      }}
      className="fixed inset-0 z-[90] flex items-end sm:items-center justify-center sm:p-6 bg-[#06020E]/85 backdrop-blur-md animate-in fade-in duration-150 font-['Plus_Jakarta_Sans',sans-serif]"
    >
      <div
        data-hud-control="true"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl bg-gradient-to-b from-[#1A0E33] via-[#120B24] to-[#0B0618] border-t sm:border border-violet-500/35 shadow-[0_24px_70px_rgba(0,0,0,0.92)] overflow-hidden"
      >
        <div
          aria-hidden="true"
          className="h-[2px] w-full bg-gradient-to-r from-violet-500 via-amber-300 to-fuchsia-500 opacity-90"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-48 bg-[radial-gradient(ellipse_at_top,rgba(139,92,246,0.28)_0%,transparent_72%)]"
        />

        <div
          aria-hidden="true"
          className="sm:hidden w-10 h-1 rounded-full bg-white/25 mx-auto mt-3"
        />

        <div className="relative z-10 p-5 sm:p-6 space-y-5">
          {/* Header Row: Poster + Title + Block Metadata + Close */}
          <div className="flex items-start gap-3.5">
            <div className="w-14 aspect-[2/3] rounded-xl overflow-hidden bg-[#1A1033] ring-1 ring-violet-400/25 shadow-lg shrink-0">
              {drama.cover && !thumbBroken ? (
                <img
                  src={drama.cover}
                  alt={drama.title}
                  draggable={false}
                  referrerPolicy="no-referrer"
                  onError={() => setThumbBroken(true)}
                  className="w-full h-full object-cover object-top select-none"
                />
              ) : (
                <div className="w-full h-full flex items-center justify-center bg-gradient-to-br from-[#2B154C] to-[#120B24]">
                  <Clapperboard className="w-5 h-5 text-violet-300 opacity-80" />
                </div>
              )}
            </div>

            <div className="min-w-0 flex-1 pt-0.5 space-y-1 select-none">
              <div className="flex items-center gap-1.5 text-xs font-bold text-amber-200">
                <Sparkles className="w-3.5 h-3.5 text-amber-300 shrink-0" />
                <span className="truncate">{copy.brandTag}</span>
              </div>

              <p className="text-sm sm:text-base font-bold text-white line-clamp-2 leading-snug">
                {drama.title}
              </p>

              <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs text-violet-200/75 tabular-nums">
                <span className="px-2 py-0.5 rounded bg-violet-500/20 border border-violet-400/35 text-[11px] font-bold text-violet-100">
                  {copy.freeBlockBadge(start, end)}
                </span>
                {effectiveTotal > 1 && (
                  <span>{copy.ofEpisodes(effectiveTotal)}</span>
                )}
              </div>
            </div>

            <button
              type="button"
              onClick={onCancel}
              aria-label={copy.closeLabel}
              className="inline-flex items-center justify-center w-11 h-11 -mt-1.5 -mr-1.5 rounded-full text-violet-200/70 hover:text-white hover:bg-white/10 transition-colors duration-150 shrink-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Copy + Canonical Time */}
          <div className="space-y-2.5 border-t border-violet-500/20 pt-4 select-none">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="kd-episode-support-title"
                className="text-lg sm:text-xl font-extrabold text-white tracking-tight leading-snug tabular-nums"
                style={{ textWrap: 'balance' }}
              >
                {stepTitle}
              </h2>
              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-[#0B0618] border border-violet-500/25 text-[10px] font-semibold text-violet-200/80 tabular-nums">
                <Clock className="w-3 h-3 text-amber-300" />
                <span>{canonicalClock}</span>
              </span>
            </div>

            <p
              id="kd-episode-support-desc"
              className="text-sm text-violet-100/90 leading-relaxed"
            >
              {stepMessage}
            </p>
            <p
              data-ad-requirement-note="true"
              className={`text-xs font-medium leading-relaxed rounded-xl px-3 py-2 border ${
                activeStep === 2
                  ? 'text-emerald-200 bg-emerald-500/10 border-emerald-400/30'
                  : 'text-amber-100/90 bg-amber-500/10 border-amber-400/25'
              }`}
            >
              {requirementText}
            </p>
            <p className="text-[11px] text-violet-200/65 leading-relaxed">
              {copy.subNote}
            </p>

            {unlockError && (
              <p className="text-xs font-semibold text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-xl px-3 py-2">
                {unlockError}
              </p>
            )}
          </div>

          {/* Step Progress Indicator (Dots + Progress Bar) right above CTA */}
          <div
            data-ad-progress="true"
            data-ad-step={activeStep}
            className="rounded-2xl bg-[#0D071D]/90 border border-violet-500/25 px-3.5 py-3 space-y-2.5 select-none"
          >
            <div className="flex items-center justify-between text-xs font-bold tabular-nums">
              <span className="text-amber-200" data-ad-step-badge="true">
                {copy.stepProgress(activeStep)}
              </span>
              <div className="flex items-center gap-3">
                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[10px] font-extrabold transition-colors ${
                      activeStep === 2
                        ? 'bg-emerald-500 text-[#06110B] shadow-[0_0_12px_rgba(16,185,129,0.5)]'
                        : 'bg-amber-400 text-[#1A0E33] ring-2 ring-amber-300/40'
                    }`}
                  >
                    {activeStep === 2 ? <Check className="w-3 h-3 stroke-[3]" /> : '1'}
                  </span>
                  <span
                    className={
                      activeStep === 2 ? 'text-emerald-300 text-[11px]' : 'text-white text-[11px]'
                    }
                  >
                    {copy.stepDotLabel(1)}
                  </span>
                </span>

                <span className="inline-flex items-center gap-1.5">
                  <span
                    className={`w-5 h-5 rounded-full inline-flex items-center justify-center text-[10px] font-extrabold transition-colors ${
                      activeStep === 2
                        ? 'bg-amber-400 text-[#1A0E33] ring-2 ring-amber-300/40'
                        : 'bg-white/10 text-violet-200/60 border border-violet-400/25'
                    }`}
                  >
                    2
                  </span>
                  <span
                    className={
                      activeStep === 2 ? 'text-white text-[11px]' : 'text-violet-200/60 text-[11px]'
                    }
                  >
                    {copy.stepDotLabel(2)}
                  </span>
                </span>
              </div>
            </div>

            <div
              role="progressbar"
              aria-valuemin={1}
              aria-valuemax={2}
              aria-valuenow={activeStep}
              aria-label={copy.stepProgress(activeStep)}
              className="h-2 w-full rounded-full bg-white/10 overflow-hidden"
            >
              <div
                className="h-full rounded-full bg-gradient-to-r from-violet-500 via-fuchsia-500 to-amber-400 transition-all duration-300"
                style={{ width: `${progressPercent}%` }}
              />
            </div>
          </div>

          {/* Primary Native Anchor Ad CTA (Zero window.open) & Cancel */}
          <div className="space-y-2.5 pt-0.5">
            <a
              href={resolvedAdUrl}
              target="_blank"
              rel="noopener noreferrer"
              data-support-continue="true"
              data-ad-step={activeStep}
              onClick={(e) => {
                if (unlocking) {
                  e.preventDefault();
                  return;
                }
                void onConfirmContinue(resolvedAdUrl, activeStep);
              }}
              className="w-full min-h-[48px] px-6 py-3 rounded-2xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-amber-500 text-white font-extrabold text-sm shadow-[0_12px_32px_rgba(168,85,247,0.4)] hover:brightness-110 active:scale-[0.98] transition-all duration-150 flex items-center justify-center gap-2 whitespace-nowrap tabular-nums focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-300"
            >
              {unlocking ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                  <span>{copy.verifyingStep(activeStep)}</span>
                </>
              ) : (
                <>
                  <Unlock className="w-4 h-4 shrink-0" />
                  <span>{stepTitle}</span>
                  <ExternalLink className="w-3.5 h-3.5 opacity-90 shrink-0" />
                </>
              )}
            </a>

            {/* Telegram alternative: Ad-Free 24 Hours (claim in Mini App) */}
            <div className="space-y-2 pt-1">
              <div className="flex items-center gap-3 text-[11px] font-bold text-violet-200/60 select-none">
                <span aria-hidden="true" className="h-px flex-1 bg-violet-500/25" />
                <span>{copy.orDivider}</span>
                <span aria-hidden="true" className="h-px flex-1 bg-violet-500/25" />
              </div>
              <div className="rounded-2xl border border-amber-400/40 bg-gradient-to-br from-[#1A0E33] via-[#120B24] to-[#0B0618] p-4 space-y-2.5">
                <p className="flex items-center gap-2 text-sm font-extrabold text-amber-200">
                  <Gift className="w-4 h-4 text-amber-300 shrink-0" />
                  <span>{copy.telegramTitle}</span>
                </p>
                <p className="text-xs text-violet-100/85 leading-relaxed">
                  {copy.telegramDesc}
                </p>
                <a
                  href="https://t.me/LayarDramaBot?startapp=freepass"
                  target="_blank"
                  rel="noopener noreferrer"
                  data-telegram-freepass="true"
                  className="w-full min-h-[46px] px-5 py-3 rounded-2xl bg-gradient-to-r from-violet-600 via-fuchsia-600 to-amber-500 text-white font-extrabold text-sm shadow-[0_12px_32px_rgba(168,85,247,0.4)] hover:brightness-110 active:scale-[0.98] transition-all flex items-center justify-center gap-2"
                >
                  <Gift className="w-4 h-4 shrink-0" />
                  <span>{copy.telegramClaimBtn}</span>
                  <ExternalLink className="w-3.5 h-3.5 opacity-90 shrink-0" />
                </a>
                <a
                  href="https://t.me/layardramaapp"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block text-center text-[11px] font-semibold text-violet-200/75 hover:text-white underline underline-offset-2"
                >
                  {copy.telegramJoinChannel}
                </a>
              </div>
            </div>

            <button
              type="button"
              data-support-cancel="true"
              onClick={onCancel}
              className="w-full min-h-[44px] px-5 py-2.5 rounded-2xl bg-white/8 hover:bg-white/14 border border-violet-400/20 text-xs sm:text-sm font-semibold text-violet-100 transition-colors duration-150 whitespace-nowrap focus:outline-none focus-visible:ring-2 focus-visible:ring-violet-400 flex items-center justify-center gap-1.5"
            >
              <Play className="w-3.5 h-3.5 opacity-75" />
              <span>{copy.cancelBtn}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
