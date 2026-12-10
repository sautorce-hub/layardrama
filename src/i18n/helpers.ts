import { TRANSLATIONS, type Translations } from './translations.ts';
import type {
  DramaItem,
  LanguageCode,
  LanguagePreference,
  NavTab,
} from '../types/drama.ts';

export const DEFAULT_SITE_ORIGIN = 'https://layar-drama.xyz';
export const LANG_COOKIE_NAME = 'ld_lang';
export const LANG_PREF_COOKIE_NAME = 'ld_lang_pref';

export interface LanguageOptionMeta {
  code: LanguageCode;
  htmlLang: string;
  ogLocale: string;
  flag: string;
  label: string;
  shortLabel: string;
}

export const SUPPORTED_LANGUAGES: LanguageOptionMeta[] = [
  {
    code: 'en',
    htmlLang: 'en',
    ogLocale: 'en_US',
    flag: '🇺🇸',
    label: 'English',
    shortLabel: 'EN',
  },
  {
    code: 'id',
    htmlLang: 'id',
    ogLocale: 'id_ID',
    flag: '🇮🇩',
    label: 'Bahasa Indonesia',
    shortLabel: 'ID',
  },
  {
    code: 'cn',
    htmlLang: 'zh-CN',
    ogLocale: 'zh_CN',
    flag: '🇨🇳',
    label: '简体中文',
    shortLabel: 'CN',
  },
  {
    code: 'vi',
    htmlLang: 'vi',
    ogLocale: 'vi_VN',
    flag: '🇻🇳',
    label: 'Tiếng Việt',
    shortLabel: 'VI',
  },
  {
    code: 'es',
    htmlLang: 'es',
    ogLocale: 'es_ES',
    flag: '🇪🇸',
    label: 'Español',
    shortLabel: 'ES',
  },
  {
    code: 'pt',
    htmlLang: 'pt-BR',
    ogLocale: 'pt_BR',
    flag: '🇧🇷',
    label: 'Português',
    shortLabel: 'PT',
  },
  {
    code: 'ko',
    htmlLang: 'ko',
    ogLocale: 'ko_KR',
    flag: '🇰🇷',
    label: '한국어',
    shortLabel: 'KR',
  },
  {
    code: 'ja',
    htmlLang: 'ja',
    ogLocale: 'ja_JP',
    flag: '🇯🇵',
    label: '日本語',
    shortLabel: 'JP',
  },
  {
    code: 'th',
    htmlLang: 'th',
    ogLocale: 'th_TH',
    flag: '🇹🇭',
    label: 'ภาษาไทย',
    shortLabel: 'TH',
  },
  {
    code: 'ar',
    htmlLang: 'ar',
    ogLocale: 'ar_AR',
    flag: '🇸🇦',
    label: 'العربية',
    shortLabel: 'AR',
  },
  {
    code: 'ms',
    htmlLang: 'ms',
    ogLocale: 'ms_MY',
    flag: '🇲🇾',
    label: 'Bahasa Melayu',
    shortLabel: 'MY',
  },
  {
    code: 'tl',
    htmlLang: 'tl',
    ogLocale: 'tl_PH',
    flag: '🇵🇭',
    label: 'Tagalog',
    shortLabel: 'TL',
  },
];

export function normalizeLanguageCode(
  raw?: string | null
): LanguageCode | null {
  if (!raw) return null;
  const clean = raw.trim().toLowerCase();
  if (!clean) return null;
  if (
    clean === 'id' ||
    clean === 'in' ||
    clean.startsWith('id-') ||
    clean.startsWith('id_')
  ) {
    return 'id';
  }
  if (
    clean === 'cn' ||
    clean === 'zh' ||
    clean.startsWith('zh-') ||
    clean.startsWith('zh_')
  ) {
    return 'cn';
  }
  if (
    clean === 'vi' ||
    clean === 'vn' ||
    clean.startsWith('vi-') ||
    clean.startsWith('vi_')
  ) {
    return 'vi';
  }
  if (
    clean === 'es' ||
    clean === 'spa' ||
    clean.startsWith('es-') ||
    clean.startsWith('es_')
  ) {
    return 'es';
  }
  if (
    clean === 'pt' ||
    clean === 'por' ||
    clean.startsWith('pt-') ||
    clean.startsWith('pt_')
  ) {
    return 'pt';
  }
  if (
    clean === 'ko' ||
    clean === 'kr' ||
    clean === 'kor' ||
    clean.startsWith('ko-') ||
    clean.startsWith('ko_')
  ) {
    return 'ko';
  }
  if (
    clean === 'ja' ||
    clean === 'jp' ||
    clean === 'jpn' ||
    clean.startsWith('ja-') ||
    clean.startsWith('ja_')
  ) {
    return 'ja';
  }
  if (
    clean === 'th' ||
    clean === 'tha' ||
    clean.startsWith('th-') ||
    clean.startsWith('th_')
  ) {
    return 'th';
  }
  if (
    clean === 'ar' ||
    clean === 'ara' ||
    clean.startsWith('ar-') ||
    clean.startsWith('ar_')
  ) {
    return 'ar';
  }
  if (
    clean === 'ms' ||
    clean === 'my' ||
    clean === 'may' ||
    clean === 'msa' ||
    clean.startsWith('ms-') ||
    clean.startsWith('ms_')
  ) {
    return 'ms';
  }
  if (
    clean === 'tl' ||
    clean === 'fil' ||
    clean === 'ph' ||
    clean === 'tgl' ||
    clean.startsWith('tl-') ||
    clean.startsWith('tl_') ||
    clean.startsWith('fil-') ||
    clean.startsWith('fil_')
  ) {
    return 'tl';
  }
  if (
    clean === 'en' ||
    clean.startsWith('en-') ||
    clean.startsWith('en_')
  ) {
    return 'en';
  }
  return null;
}

export function normalizeLanguagePreference(
  raw?: string | null
): LanguagePreference | null {
  if (!raw) return null;
  const clean = raw.trim().toLowerCase();
  if (clean === 'auto') return 'auto';
  return normalizeLanguageCode(clean);
}

export function getLanguageMeta(lang: LanguageCode): LanguageOptionMeta {
  return (
    SUPPORTED_LANGUAGES.find((l) => l.code === lang) ?? SUPPORTED_LANGUAGES[0]
  );
}

export function getHtmlLangTag(lang: LanguageCode): string {
  return getLanguageMeta(lang).htmlLang;
}

export function getOgLocaleTag(lang: LanguageCode): string {
  return getLanguageMeta(lang).ogLocale;
}

export function getHtmlDirTag(lang: LanguageCode): 'rtl' | 'ltr' {
  // Arabic is the only right-to-left language shipped so far.
  return lang === 'ar' ? 'rtl' : 'ltr';
}

// Phase 1 i18n: English and Spanish live under their own URL prefixes
// (/en/... and /es/...), Phase 2 adds Portuguese (/pt/...), Thai (/th/...), Arabic (/ar/...) and Tagalog (/tl/...), so Google can
// index them separately from the Indonesian pages. Indonesian URLs never
// change: they have no prefix.
export function stripLanguageUrlPrefix(
  rawPathname?: string | null
): { lang: 'en' | 'es' | 'pt' | 'th' | 'ar' | 'tl' | null; path: string } {
  const raw = String(rawPathname || '/');
  const match = raw.match(/^\/(en|es|pt|th|ar|tl)(?=\/|$)/i);
  if (!match) return { lang: null, path: raw || '/' };
  const lang = match[1].toLowerCase() as 'en' | 'es' | 'pt' | 'th' | 'ar' | 'tl';
  const stripped = raw.slice(match[0].length) || '/';
  return { lang, path: stripped.startsWith('/') ? stripped : `/${stripped}` };
}

export function withLanguageUrlPrefix(
  rawPathname?: string | null,
  lang?: LanguageCode | null
): string {
  const raw = String(rawPathname || '/');
  const { path } = stripLanguageUrlPrefix(raw);
  if (lang === 'en' || lang === 'es' || lang === 'pt' || lang === 'th' || lang === 'ar' || lang === 'tl') {
    // Prefixed homepage canonical is '/en' / '/es' / '/pt' / '/th' / '/ar' / '/tl' (no trailing
    // slash): the site's canonical-redirect middleware 301s '/en/' -> '/en'
    // (and the same for '/es/', '/pt/', '/th/', '/ar/' and '/tl/'), and generateMetadata strips
    // trailing slashes the same way.
    if (path === '/') return `/${lang}`;
    return `/${lang}${path.startsWith('/') ? path : `/${path}`}`;
  }
  return path;
}

export function buildLanguageAlternateUrls(canonicalUrl: string): {
  id: string;
  en: string;
  es: string;
  pt: string;
  th: string;
  ar: string;
  tl: string;
  'x-default': string;
} {
  let idUrl = canonicalUrl;
  let enUrl = canonicalUrl;
  let esUrl = canonicalUrl;
  let ptUrl = canonicalUrl;
  let thUrl = canonicalUrl;
  let arUrl = canonicalUrl;
  let tlUrl = canonicalUrl;
  try {
    const parsed = new URL(canonicalUrl, DEFAULT_SITE_ORIGIN);
    const idPath = withLanguageUrlPrefix(parsed.pathname, 'id');
    const enPath = withLanguageUrlPrefix(parsed.pathname, 'en');
    const esPath = withLanguageUrlPrefix(parsed.pathname, 'es');
    const ptPath = withLanguageUrlPrefix(parsed.pathname, 'pt');
    const thPath = withLanguageUrlPrefix(parsed.pathname, 'th');
    const arPath = withLanguageUrlPrefix(parsed.pathname, 'ar');
    const tlPath = withLanguageUrlPrefix(parsed.pathname, 'tl');
    idUrl = `${parsed.origin}${idPath}${parsed.search}`;
    enUrl = `${parsed.origin}${enPath}${parsed.search}`;
    esUrl = `${parsed.origin}${esPath}${parsed.search}`;
    ptUrl = `${parsed.origin}${ptPath}${parsed.search}`;
    thUrl = `${parsed.origin}${thPath}${parsed.search}`;
    arUrl = `${parsed.origin}${arPath}${parsed.search}`;
    tlUrl = `${parsed.origin}${tlPath}${parsed.search}`;
  } catch {
    idUrl = withLanguageUrlPrefix(canonicalUrl, 'id');
    enUrl = withLanguageUrlPrefix(canonicalUrl, 'en');
    esUrl = withLanguageUrlPrefix(canonicalUrl, 'es');
    ptUrl = withLanguageUrlPrefix(canonicalUrl, 'pt');
    thUrl = withLanguageUrlPrefix(canonicalUrl, 'th');
    arUrl = withLanguageUrlPrefix(canonicalUrl, 'ar');
    tlUrl = withLanguageUrlPrefix(canonicalUrl, 'tl');
  }
  return { id: idUrl, en: enUrl, es: esUrl, pt: ptUrl, th: thUrl, ar: arUrl, tl: tlUrl, 'x-default': idUrl };
}

export function getLanguageIntlLocale(lang: LanguageCode = 'id'): string {
  switch (lang) {
    case 'id':
      return 'id-ID';
    case 'cn':
      return 'zh-CN';
    case 'vi':
      return 'vi-VN';
    case 'es':
      return 'es-ES';
    case 'pt':
      return 'pt-BR';
    case 'ko':
      return 'ko-KR';
    case 'ja':
      return 'ja-JP';
    case 'th':
      return 'th-TH';
    case 'ar':
      return 'ar-SA';
    case 'ms':
      return 'ms-MY';
    case 'tl':
      return 'fil-PH';
    default:
      return 'en-US';
  }
}

export function getCanonicalTimeZone(lang: LanguageCode = 'id'): 'Asia/Jakarta' | 'UTC' {
  return lang === 'id' ? 'Asia/Jakarta' : 'UTC';
}

export function formatCanonicalTime(
  input: string | number | Date,
  lang: LanguageCode = 'id',
  includeZoneSuffix = true
): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '';
  const timeZone = getCanonicalTimeZone(lang);
  const locale = getLanguageIntlLocale(lang);
  const formatted = date.toLocaleTimeString(locale, {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
    timeZone,
  });
  if (!includeZoneSuffix) return formatted;
  return `${formatted} ${lang === 'id' ? 'WIB' : 'UTC'}`;
}

export function formatCanonicalDate(
  input: string | number | Date,
  lang: LanguageCode = 'id'
): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return '';
  const timeZone = getCanonicalTimeZone(lang);
  const locale = getLanguageIntlLocale(lang);
  const formatted = date.toLocaleDateString(locale, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    timeZone,
  });
  return `${formatted} · ${lang === 'id' ? 'WIB' : 'UTC'}`;
}

function resolveWithEnglishFallback(
  target: unknown,
  fallback: unknown
): unknown {
  if (target === undefined || target === null) return fallback;
  if (typeof target === 'string') {
    return target.trim().length > 0 ? target : fallback;
  }
  if (Array.isArray(target)) {
    return target.length > 0 ? target : fallback;
  }
  if (
    typeof target === 'object' &&
    fallback &&
    typeof fallback === 'object' &&
    !Array.isArray(fallback)
  ) {
    const out: Record<string, unknown> = {
      ...(fallback as Record<string, unknown>),
    };
    for (const key of Object.keys(target as Record<string, unknown>)) {
      out[key] = resolveWithEnglishFallback(
        (target as Record<string, unknown>)[key],
        (fallback as Record<string, unknown>)[key]
      );
    }
    return out;
  }
  return target;
}

const resolvedDictionaryCache = new Map<LanguageCode, Translations>();

/**
 * Helper to fetch the active translation dictionary for any supported language,
 * safely falling back to English for any missing or empty leaf keys.
 */
export function getDictionary(lang: LanguageCode = 'id'): Translations {
  const safeLang: LanguageCode = lang in TRANSLATIONS ? lang : 'id';
  if (safeLang === 'en') return TRANSLATIONS.en;
  const cached = resolvedDictionaryCache.get(safeLang);
  if (cached) return cached;
  const merged = resolveWithEnglishFallback(
    TRANSLATIONS[safeLang],
    TRANSLATIONS.en
  ) as Translations;
  resolvedDictionaryCache.set(safeLang, merged);
  return merged;
}

function lookupTranslationPath(dictObj: unknown, parts: string[]): string | null {
  let curr: unknown = dictObj;
  for (const part of parts) {
    if (
      curr &&
      typeof curr === 'object' &&
      part in (curr as Record<string, unknown>)
    ) {
      curr = (curr as Record<string, unknown>)[part];
    } else {
      return null;
    }
  }
  return typeof curr === 'string' && curr.trim().length > 0 ? curr : null;
}

/**
 * Simple path-based translator helper (e.g. translate('id', 'hero.playNow')).
 * Safely falls back to English before returning the keyPath.
 */
export function translate(lang: LanguageCode, keyPath: string): string {
  const parts = keyPath.split('.');
  const active = lookupTranslationPath(getDictionary(lang), parts);
  if (active !== null) return active;
  const enFallback = lookupTranslationPath(TRANSLATIONS.en, parts);
  return enFallback ?? keyPath;
}

const INDONESIAN_STRONG_PHRASE_RE =
  /\b(sub\s?indo|sub\s?indonesia|subtitle\s+indonesia|dub\s?indo|sulih\s?suara|bahasa\s+indonesia|indo\s?sub|balas\s+dendam|nonton\s+gratis|mohon\s+kembali|dituduh\s+matre)\b/i;

const INDONESIAN_HINT_RE =
  /\b(nonton|gratis|episode|sinopsis|bagikan|sub\s?indo|sub\s?indonesia|sulih\s?suara|dub\s?indo|balas\s?dendam|nikah|pernikahan|menikah|menikahi|dinikahi|cerai|bercerai|miliarder|konglomerat|presdir|bos|direktur|istri|suami|keluarga|cinta|mencintai|dicintai|takdir|jodoh|rahasia|terlarang|tersembunyi|kerajaan|yang|dan|untuk|dengan|tidak|bukan|jangan|adalah|dari|dalam|kisah|seorang|menjadi|kembali|terbaru|tamat|dia|aku|kamu|kami|mereka|karena|demi|setelah|saat|ketika|sudah|telah|akan|masih|lagi|hanya|bisa|harus|mau|ingin|ternyata|akhirnya|dituduh|matre|dikhianati|dibuang|terbuang|diusir|diremehkan|dihina|terhina|tersakiti|terjebak|dipaksa|terpaksa|menyesal|mengemis|berbalik|mohon|maaf|ampun|pengawal|pelayan|tunangan|pengantin|janda|duda|palsu|sejati|kejam|cantik|tampan|tabib|putri|pangeran|ratu|raja|kaisar|permaisuri|selir|mahkota|istana|tahta|jenderal|panglima|pendekar|sakti|naga|iblis|dewa|langit|bumi|hati|jiwa|rindu|sayang|kasih|benci|membenci|luka|janji|sumpah|malam|senja|fajar|bintang|kontrak|pewaris|mantu|mertua|sultan|kaya|miskin|selingkuh|pelakor|mantan|sahabat|karma|derita|bahagia|menyamar|pengusaha|wanita|pria|gadis|bocah|anak|ayah|ibu|kakak|adik|kakek|nenek)\b/i;

const MALAY_HINT_RE =
  /\b(tonton|episod|baharu|pengarah|pelakon|jutawan|perkahwinan|perkongsian|terkini|kerana|seorang|dalam|yang|untuk|tidak|siri|percuma|sari\s+kata)\b/i;

const TAGALOG_HINT_RE =
  /\b(panoorin|pelikula|kwento|paghihiganti|pag-ibig|bilyonaryo|kasal|pamilya|kabanata|ngayon|bagong|naman|para|sila|siya|ang|mga)\b/i;

const SPANISH_HINT_RE =
  /\b(ver|episodio|película|sinopsis|venganza|multimillonario|matrimonio|familia|amor|historia|secreto|donde|para|con|una|los|las|por|que|del)\b/i;

const PORTUGUESE_HINT_RE =
  /\b(você|não|também|muito|mais|como|assistir|episódio|grátis|agora|hoje|vocês|meu|minha|seu|sua|isso|então|quando|porque|filme|série|dublado|legendado|história|vingança|bilionário|casamento|família|onde|pela|pelo|uma|uns|umas)\b/i;

const ENGLISH_HINT_RE =
  /\b(the|and|for|with|from|into|her|his|she|he|they|who|when|after|before|love|revenge|billionaire|secret|wife|husband|bride|marriage|bodyguard|veteran|returns|return|episode|episodes|watch|free|story|family|king|queen|princess|prince|alpha|mafia|heir|heiress|contract|hidden|identity|doctor|divorce|pregnant|twins|ceo)\b/i;

const VIETNAMESE_CHAR_RE =
  /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i;

const HANGUL_CHAR_RE = /[\uac00-\ud7af\u1100-\u11ff]/;
const JAPANESE_KANA_RE = /[\u3040-\u30ff]/;
const THAI_CHAR_RE = /[\u0e00-\u0e7f]/;
const CJK_CHAR_RE = /[\u4e00-\u9fff]/;

const GENERIC_BRAND_BOILERPLATE_RE =
  /\b(?:watch|stream|nonton|tonton)\b[^.!?]{0,140}\b(?:layar\s*drama|layardrama)\b[.!?]?/gi;

export interface ContentLanguageSignal {
  title?: string;
  description?: string;
  tags?: string[];
  corner?: string;
  area?: string;
  provider?: string;
  lang?: string;
}

function detectLanguageFromText(text: string): LanguageCode | null {
  if (!text) return null;
  if (HANGUL_CHAR_RE.test(text)) return 'ko';
  if (JAPANESE_KANA_RE.test(text)) return 'ja';
  if (THAI_CHAR_RE.test(text)) return 'th';
  if (CJK_CHAR_RE.test(text)) return 'cn';
  if (VIETNAMESE_CHAR_RE.test(text)) return 'vi';

  if (INDONESIAN_STRONG_PHRASE_RE.test(text)) return 'id';

  const idMatches = text.match(new RegExp(INDONESIAN_HINT_RE.source, 'gi'));
  if (idMatches && idMatches.length >= 2) return 'id';

  const msMatches = text.match(new RegExp(MALAY_HINT_RE.source, 'gi'));
  if (msMatches && msMatches.length >= 3) return 'ms';

  const tlMatches = text.match(new RegExp(TAGALOG_HINT_RE.source, 'gi'));
  if (tlMatches && tlMatches.length >= 2) return 'tl';

  const ptMatches = text.match(new RegExp(PORTUGUESE_HINT_RE.source, 'gi'));
  if (/[ãõ]/i.test(text) || (ptMatches && ptMatches.length >= 3)) return 'pt';

  const esMatches = text.match(new RegExp(SPANISH_HINT_RE.source, 'gi'));
  if (/[ñ¿¡]/i.test(text) || (esMatches && esMatches.length >= 3)) return 'es';

  const enMatches = text.match(new RegExp(ENGLISH_HINT_RE.source, 'gi'));
  if (enMatches && enMatches.length >= 2) return 'en';
  if (idMatches && idMatches.length === 1 && (!enMatches || enMatches.length === 0)) {
    return 'id';
  }

  return null;
}

/**
 * Detects language from an active API drama/movie payload or text snippet
 * (supporting ID, EN, CN, VI, ES, PT, KO, JA, TH, MS, and TL).
 */
export function detectLanguageFromContent(
  input: Partial<DramaItem> | ContentLanguageSignal | string | null | undefined,
  fallback: LanguageCode = 'id'
): LanguageCode {
  if (!input) return fallback;

  if (typeof input === 'string') {
    const text = input.trim();
    return detectLanguageFromText(text) ?? fallback;
  }

  const explicitApiLang = normalizeLanguageCode(
    'lang' in input ? input.lang : undefined
  );
  if (explicitApiLang) return explicitApiLang;

  const cornerStr = 'corner' in input && input.corner ? input.corner : '';
  const areaStr = 'area' in input && input.area ? input.area : '';
  const tagsStr = Array.isArray(input.tags) ? input.tags.join(' ') : '';

  if (
    INDONESIAN_STRONG_PHRASE_RE.test(cornerStr) ||
    INDONESIAN_STRONG_PHRASE_RE.test(tagsStr)
  ) {
    return 'id';
  }

  const cleanDesc = (input.description || '')
    .replace(GENERIC_BRAND_BOILERPLATE_RE, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const primaryText = [input.title || '', cleanDesc, cornerStr, areaStr]
    .join(' ')
    .trim();

  const primaryDetected = detectLanguageFromText(primaryText);
  if (primaryDetected) return primaryDetected;

  const combinedText = [primaryText, tagsStr].join(' ').trim();
  const detected = detectLanguageFromText(combinedText);
  if (detected) return detected;

  if (input.provider === 'LK21' || input.provider === 'LookSeries') {
    return 'id';
  }

  return fallback;
}

export function parseCookieHeaderLanguage(
  cookieHeader: string | undefined
): { lang: LanguageCode | null; pref: LanguagePreference | null } {
  if (!cookieHeader) return { lang: null, pref: null };
  let lang: LanguageCode | null = null;
  let pref: LanguagePreference | null = null;

  for (const part of cookieHeader.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const key = part.slice(0, eq).trim();
    const val = decodeURIComponent(part.slice(eq + 1).trim());
    if (key === LANG_COOKIE_NAME || key === 'hd_lang') {
      lang = normalizeLanguageCode(val);
    } else if (key === LANG_PREF_COOKIE_NAME || key === 'hd_lang_pref') {
      pref = normalizeLanguagePreference(val);
    }
  }
  return { lang, pref };
}

export function readLanguageFromClientCookies(): {
  lang: LanguageCode | null;
  pref: LanguagePreference | null;
} {
  if (typeof document === 'undefined') return { lang: null, pref: null };
  return parseCookieHeaderLanguage(document.cookie);
}

export function writeLanguageCookies(
  lang: LanguageCode,
  pref: LanguagePreference
): void {
  if (typeof document === 'undefined') return;
  const maxAge = 60 * 60 * 24 * 365;
  document.cookie = `${LANG_COOKIE_NAME}=${encodeURIComponent(lang)}; path=/; max-age=${maxAge}; SameSite=Lax`;
  document.cookie = `${LANG_PREF_COOKIE_NAME}=${encodeURIComponent(pref)}; path=/; max-age=${maxAge}; SameSite=Lax`;
}

export function formatProviderDisplayName(raw?: string | null): string {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  return clean.replace(/([a-zA-Z])V2$/g, '$1 V2');
}

export interface LocalizedMetadataInput {
  page:
    | 'home'
    | 'movies'
    | 'explore'
    | 'providers'
    | 'provider'
    | 'trending'
    | 'latest'
    | 'vip'
    | 'watchlist'
    | 'dashboard'
    | 'account'
    | 'anime'
    | 'dubbing'
    | 'drama'
    | 'movie'
    | 'tag';
  lang?: LanguageCode;
  origin?: string;
  pathname?: string;
  title?: string;
  description?: string;
  providerName?: string;
  episodeCount?: number;
  episodeNumber?: number;
  episodeTitle?: string;
  tag?: string;
  tags?: string[];
  keywords?: string[];
  image?: string;
  imageAlt?: string;
  directImageUrl?: boolean;
  seoSummaryId?: string;
  status?: string;
  hasVerifiedSubIndo?: boolean;
  protagonist?: string;
  actors?: string[];
  director?: string;
  year?: string | number;
  area?: string;
}

export interface OpenGraphImageMeta {
  url: string;
  secureUrl: string;
  width?: number;
  height?: number;
  type: 'image/jpeg';
  alt: string;
}

export function buildOgImageEndpointUrl(
  rawImage: string | undefined,
  origin: string,
  _title?: string
): string {
  const rawCleanOrigin = (origin || DEFAULT_SITE_ORIGIN).trim().replace(/\/+$/, '');
  const isLocalOrigin = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(
    rawCleanOrigin
  );
  const cleanOrigin = !isLocalOrigin
    ? rawCleanOrigin.replace(/^http:\/\//i, 'https://')
    : rawCleanOrigin;

  const unwrapTarget = (inputUrl: string): string => {
    let current = (inputUrl || '').trim();
    for (let depth = 0; depth < 3; depth += 1) {
      if (!current) return '';
      if (current.startsWith('//')) {
        current = `https:${current}`;
        continue;
      }
      if (current.startsWith('/api/proxy?') || current.startsWith('/api/og?')) {
        try {
          const parsed = new URL(current, cleanOrigin);
          const inner = parsed.searchParams.get('url');
          if (inner) {
            current = inner.trim();
            continue;
          }
        } catch {
          return current;
        }
      }
      if (current.startsWith('http://') || current.startsWith('https://')) {
        try {
          const parsed = new URL(current);
          if (
            (parsed.pathname === '/api/proxy' || parsed.pathname === '/api/og') &&
            parsed.searchParams.get('url')
          ) {
            current = parsed.searchParams.get('url')!.trim();
            continue;
          }
          if (
            (parsed.origin === cleanOrigin ||
              parsed.origin === rawCleanOrigin ||
              parsed.hostname === 'layar-drama.xyz' ||
              parsed.hostname === 'www.layar-drama.xyz') &&
            (parsed.pathname.startsWith('/assets/') ||
              parsed.pathname.startsWith('/pwa-') ||
              parsed.pathname === '/og-image.jpg' ||
              parsed.pathname === '/layardrama-icon.png' ||
              parsed.pathname === '/apple-touch-icon.png')
          ) {
            return parsed.pathname;
          }
        } catch {
          return current;
        }
      }
      break;
    }
    return current;
  };

  const trimmed = (rawImage || '').trim();
  if (
    !trimmed ||
    trimmed === `${cleanOrigin}/og-image.jpg` ||
    trimmed === `${rawCleanOrigin}/og-image.jpg` ||
    trimmed === '/og-image.jpg' ||
    trimmed === `${cleanOrigin}/api/og` ||
    trimmed === `${rawCleanOrigin}/api/og` ||
    trimmed === '/api/og'
  ) {
    return `${cleanOrigin}/og-image.jpg`;
  }

  let resolvedTarget = unwrapTarget(trimmed);
  if (
    resolvedTarget &&
    !resolvedTarget.startsWith('http://') &&
    !resolvedTarget.startsWith('https://')
  ) {
    resolvedTarget = resolvedTarget.startsWith('/')
      ? resolvedTarget
      : `/${resolvedTarget}`;
  }

  if (
    !resolvedTarget ||
    resolvedTarget === '/og-image.jpg'
  ) {
    return `${cleanOrigin}/og-image.jpg`;
  }

  const params = new URLSearchParams();
  params.set('url', resolvedTarget);
  return `${cleanOrigin}/api/og?${params.toString()}`;
}

export interface GeneratedSeoMetadata {
  title: string;
  description: string;
  keywords: string;
  htmlLang: string;
  ogLocale: string;
  inLanguage: string;
  canonicalUrl: string;
  image: string;
  alternates: Record<string, string>;
  openGraph: {
    siteName: string;
    locale: string;
    type: 'website' | 'video.other' | 'video.tv_show' | 'video.movie' | 'video.episode';
    title: string;
    description: string;
    url: string;
    image: string;
    images: OpenGraphImageMeta[];
  };
  twitter: {
    card: 'summary_large_image';
    title: string;
    description: string;
    image: string;
  };
}

const SECTION_SEO_COPY: Record<
  LanguageCode,
  Record<
    'home' | 'movies' | 'explore' | 'providers' | 'trending' | 'latest' | 'vip' | 'watchlist' | 'dashboard' | 'anime' | 'dubbing',
    { path: string; title: string; description: string }
  >
> = {
  en: {
    home: {
      path: '/',
      title: 'Watch Short Dramas & Asian Series HD | LayarDrama',
      description:
        'Watch vertical short dramas, Asian mini-series, and HD movies ad-free on LayarDrama with multi-language subtitles and daily episode updates.',
    },
    movies: {
      path: '/movies',
      title: 'Watch Free HD Movies & Asian Cinema | LayarDrama',
      description:
        'Watch Full HD movies online, Korean & Asian cinema, and box office hits free without ads with Indonesian & English subtitles on LayarDrama.',
    },
    explore: {
      path: '/explore',
      title: 'Explore Short Dramas by Genre & Rating | LayarDrama',
      description:
        'Filter 82+ short drama catalogs by CEO Romance, Revenge, Fantasy & top ratings. Watch Chinese & Korean full episodes online ad-free on LayarDrama.',
    },
    providers: {
      path: '/providers',
      title: '82+ Short Drama Providers & Hubs HD | LayarDrama',
      description:
        'Browse 82+ official short drama hubs including DramaBox V2, MeloLo V2, NetShort & ReelShort V2. Stream full episodes ad-free on LayarDrama.',
    },
    trending: {
      path: '/trending',
      title: 'Trending Short Dramas & Mini-Series | LayarDrama',
      description:
        'Watch today’s #1 viral Chinese & Korean short dramas and top-ranked full episodes online free without ads in HD with subtitles on LayarDrama.',
    },
    latest: {
      path: '/latest',
      title: 'Latest Short Drama Episodes Daily | LayarDrama',
      description:
        'Watch newly released short drama full episodes and premiering Chinese & Asian series updated daily across 82+ platforms on LayarDrama.',
    },
    vip: {
      path: '/vip',
      title: 'VIP Exclusive Short Dramas in HD | LayarDrama',
      description:
        'Unlock VIP-exclusive billionaire romance, intense revenge sagas, and Asian short dramas to watch online free without ads in Full HD on LayarDrama.',
    },
    anime: {
      path: '/explore',
      title: 'Watch Anime & Donghua Series HD | LayarDrama',
      description:
        'Stream popular animated short series and Chinese donghua episodes free without ads in crisp HD with subtitles on LayarDrama.',
    },
    dubbing: {
      path: '/explore',
      title: 'Dubbed Short Dramas & Series HD | LayarDrama',
      description:
        'Enjoy multi-language dubbed vertical short dramas and Asian mini-series free without ads in Full HD on LayarDrama.',
    },
    watchlist: {
      path: '/account',
      title: 'My Watchlist & Saved Dramas | LayarDrama',
      description:
        'Organize your saved short dramas, Chinese & Korean series, and HD movies with custom folders and episode progress sync on LayarDrama.',
    },
    dashboard: {
      path: '/account',
      title: 'My Account & Watch History | LayarDrama',
      description:
        'Manage your LayarDrama profile, synced watch history, saved watchlist folders, and episode comments & reactions in one personal hub.',
    },
  },
  id: {
    home: {
      path: '/',
      title: 'Nonton Drama Pendek Sub Indo & Drama Asia | LayarDrama',
      description:
        'Nonton drama pendek sub Indo di LayarDrama. Streaming drama Asia pilihan dengan subtitle Bahasa Indonesia, update episode terbaru setiap hari.',
    },
    movies: {
      path: '/movies',
      title: 'Nonton Film Sub Indo HD Gratis | LayarDrama',
      description:
        'Nonton & streaming film HD, film Korea, Asia & serial sub Indo episode lengkap gratis tanpa iklan plus sinopsis di LayarDrama.',
    },
    explore: {
      path: '/explore',
      title: 'Jelajahi Drama Pendek per Genre HD | LayarDrama',
      description:
        'Jelajahi & nonton drama pendek sub Indo per genre CEO, Romansa, Balas Dendam, baca sinopsis & episode lengkap streaming drama HD di LayarDrama.',
    },
    providers: {
      path: '/providers',
      title: '82+ Provider Drama Pendek Sub Indo | LayarDrama',
      description:
        'Jelajahi 82+ platform resmi seperti DramaBox V2, MeloLo V2 & NetShort. Nonton drama sub Indo episode lengkap & streaming HD di LayarDrama.',
    },
    trending: {
      path: '/trending',
      title: 'Drama Pendek Trending Sub Indo HD | LayarDrama',
      description:
        'Nonton drama pendek viral hari ini. Streaming drama China & Korea sub Indo episode lengkap HD gratis tanpa iklan plus sinopsis di LayarDrama.',
    },
    latest: {
      path: '/latest',
      title: 'Drama Pendek Terbaru Sub Indo HD | LayarDrama',
      description:
        'Streaming drama pendek & serial Asia rilis terbaru. Nonton drama sub Indo episode lengkap harian HD gratis plus sinopsis di LayarDrama.',
    },
    vip: {
      path: '/vip',
      title: 'Koleksi Drama Pendek VIP Sub Indo | LayarDrama',
      description:
        'Streaming drama pendek eksklusif VIP tema CEO, romansa & balas dendam sub Indo episode lengkap HD gratis plus sinopsis di LayarDrama.',
    },
    anime: {
      path: '/explore',
      title: 'Nonton Anime & Donghua Sub Indo HD | LayarDrama',
      description:
        'Streaming serial pendek anime Jepang dan donghua China terbaru sub Indo gratis tanpa iklan kualitas HD jernih di LayarDrama.',
    },
    dubbing: {
      path: '/explore',
      title: 'Drama Pendek Dubbing Indonesia HD | LayarDrama',
      description:
        'Nikmati drama pendek vertikal dan serial Asia dengan sulih suara bahasa Indonesia gratis tanpa iklan dalam kualitas HD jernih di LayarDrama.',
    },
    watchlist: {
      path: '/account',
      title: 'Watchlist & Drama Tersimpan | LayarDrama',
      description:
        'Kelola daftar drama pendek, drama China/Korea, dan film favorit tersimpan beserta status tontonan dan folder pribadi Anda di LayarDrama.',
    },
    dashboard: {
      path: '/account',
      title: 'Akun Saya & Riwayat Tontonan | LayarDrama',
      description:
        'Kelola profil LayarDrama, riwayat tontonan tersinkronisasi, daftar favorit/watchlist, serta komentar & reaksi episode dalam satu dasbor pribadi.',
    },
  },
  cn: {
    home: {
      path: '/',
      title: 'LayarDrama — 在线高清观看热门竖屏短剧与亚洲剧集',
      description:
        '在 LayarDrama 免费畅看来自 82+ 平台的超清竖屏短剧、霸总甜宠、豪门复仇与亚洲热门剧集。',
    },
    movies: {
      path: '/movies',
      title: '免费高清电影在线观看 — 院线大片与亚洲影院 | LayarDrama',
      description:
        '在 LayarDrama 影院免费在线观看数千部高清电影、华语佳片、韩国电影与热门剧集。',
    },
    explore: {
      path: '/explore',
      title: '按题材与评分探索全部短剧 | LayarDrama',
      description:
        '在 82+ 短剧片源中按霸总、言情、复仇、玄幻、完结状态与评分快速筛选。',
    },
    providers: {
      path: '/providers',
      title: '短剧片源平台大全 — 82+ 热门平台 | LayarDrama',
      description:
        '浏览 LayarDrama 收录的 DramaBox V2、MeloLo V2、NetShort、ReelShort V2 等 82+ 竖屏短剧片源中心。',
    },
    trending: {
      path: '/trending',
      title: '今日热播短剧排行榜 | LayarDrama',
      description:
        '观看今日最火的病毒式短剧与全网人气榜首迷你剧，超清流畅播放。',
    },
    latest: {
      path: '/latest',
      title: '最新上线 — 每日更新热门短剧 | LayarDrama',
      description:
        '每日同步更新来自 82+ 平台的全新短剧集数与首播剧目。',
    },
    vip: {
      path: '/vip',
      title: 'VIP 尊享竖屏短剧专区 | LayarDrama',
      description:
        '尊享高清霸总爱恋、重生复仇大戏与精选微短剧全集。',
    },
    anime: {
      path: '/explore',
      title: '动漫与国漫短剧专区 | LayarDrama',
      description: '在 LayarDrama 高清畅看热门动漫短片与国漫剧集。',
    },
    dubbing: {
      path: '/explore',
      title: '多语种配音短剧专区 | LayarDrama',
      description: '高清观看支持多语言配音的精选竖屏短剧。',
    },
    watchlist: {
      path: '/account',
      title: '我的追剧片单与收藏 | LayarDrama',
      description: '管理您收藏的电影、剧集分组、观看进度与已看完列表。',
    },
    dashboard: {
      path: '/account',
      title: '个人中心、观看记录与片单 | LayarDrama',
      description: '管理个人资料、云端观看历史、追剧清单与剧集评论。',
    },
  },
  vi: {
    home: {
      path: '/',
      title: 'LayarDrama — Xem Phim Ngắn Dọc HD & Phim Bộ Châu Á Trực Tuyến',
      description:
        'Xem miễn phí phim ngắn dọc HD, ngôn tình tổng tài, báo thù và series châu Á từ hơn 82 nền tảng trên LayarDrama.',
    },
    movies: {
      path: '/movies',
      title: 'Xem Phim Lẻ HD Miễn Phí — Chiếu Rạp & Điện Ảnh Châu Á | LayarDrama',
      description:
        'Thưởng thức hàng nghìn phim chiếu rạp Full HD, phim Hàn Quốc, châu Á và bom tấn mới nhất miễn phí tại LayarDrama.',
    },
    explore: {
      path: '/explore',
      title: 'Khám Phá Phim Ngắn Theo Thể Loại & Bộ Lọc | LayarDrama',
      description:
        'Lọc phim từ 82+ nền tảng theo Tổng tài, Ngôn tình, Báo thù, Huyền huyễn, trạng thái và đánh giá.',
    },
    providers: {
      path: '/providers',
      title: 'Danh Bạ Nhà Cung Cấp Phim Ngắn — 82+ Nền Tảng | LayarDrama',
      description:
        'Khám phá 82+ nền tảng phim ngắn như DramaBox V2, MeloLo V2, NetShort, ReelShort V2, GoodShort trên LayarDrama.',
    },
    trending: {
      path: '/trending',
      title: 'Phim Ngắn Thịnh Hành Hôm Nay — Bảng Xếp Hạng | LayarDrama',
      description:
        'Xem ngay những bộ phim ngắn hot nhất và xếp hạng cao nhất toàn cầu với chất lượng HD.',
    },
    latest: {
      path: '/latest',
      title: 'Phim Mới Phát Hành — Cập Nhật Hàng Ngày | LayarDrama',
      description:
        'Đón xem các tập mới nhất và series mới ra mắt được cập nhật mỗi ngày từ 82+ nguồn phim.',
    },
    vip: {
      path: '/vip',
      title: 'Phim Ngắn Độc Quyền VIP HD | LayarDrama',
      description:
        'Khám phá kho phim VIP ngôn tình tổng tài, báo thù kịch tính chất lượng Full HD.',
    },
    anime: {
      path: '/explore',
      title: 'Hoạt Hình & Donghua Ngắn HD | LayarDrama',
      description: 'Xem loạt phim hoạt hình ngắn và donghua nổi bật chuẩn HD.',
    },
    dubbing: {
      path: '/explore',
      title: 'Phim Ngắn Lồng Tiếng Đa Ngôn Ngữ | LayarDrama',
      description: 'Xem phim ngắn dọc lồng tiếng sắc nét chuẩn HD trên LayarDrama.',
    },
    watchlist: {
      path: '/account',
      title: 'Danh Sách Xem & Phim Đã Lưu | LayarDrama',
      description: 'Quản lý phim đã lưu, thư mục và tiến độ xem của bạn.',
    },
    dashboard: {
      path: '/account',
      title: 'Tài Khoản, Lịch Sử Xem & Danh Sách | LayarDrama',
      description: 'Quản lý hồ sơ, lịch sử xem đồng bộ và bình luận trên LayarDrama.',
    },
  },
  es: {
    home: {
      path: '/',
      title: 'LayarDrama — Ver Dramas Cortos Verticales HD y Series Asiáticas Online',
      description:
        'Disfruta gratis de dramas cortos verticales HD, romance de CEO, historias de venganza y series asiáticas de 82+ plataformas en LayarDrama.',
    },
    movies: {
      path: '/movies',
      title: 'Ver Películas HD Gratis Online — Cine Asiático y Estrenos | LayarDrama',
      description:
        'Disfruta miles de películas completas en Full HD, cine asiático, estrenos coreanos y éxitos de taquilla gratis en LayarDrama.',
    },
    explore: {
      path: '/explore',
      title: 'Explorar Dramas Cortos por Género y Filtro | LayarDrama',
      description:
        'Filtra más de 82 plataformas de dramas cortos por CEO, Romance, Venganza, Fantasía, estado y valoración.',
    },
    providers: {
      path: '/providers',
      title: 'Directorio de Proveedores de Dramas Cortos — 82+ Plataformas | LayarDrama',
      description:
        'Explora más de 82 plataformas de dramas cortos verticales como DramaBox V2, MeloLo V2, NetShort y ReelShort V2 en LayarDrama.',
    },
    trending: {
      path: '/trending',
      title: 'Dramas Cortos en Tendencia Hoy — Top Ranking | LayarDrama',
      description: 'Mira los dramas cortos virales #1 de hoy en HD nítido en LayarDrama.',
    },
    latest: {
      path: '/latest',
      title: 'Últimos Estrenos — Nuevos Dramas Cortos Diarios | LayarDrama',
      description: 'Descubre episodios recién estrenados y series actualizadas todos los días.',
    },
    vip: {
      path: '/vip',
      title: 'Dramas Cortos Exclusivos VIP HD | LayarDrama',
      description: 'Accede a dramas cortos exclusivos VIP de romance millonario y venganza en Full HD.',
    },
    anime: {
      path: '/explore',
      title: 'Anime y Donghua en HD | LayarDrama',
      description: 'Disfruta series cortas de anime y donghua en calidad HD.',
    },
    dubbing: {
      path: '/explore',
      title: 'Dramas Cortos Doblados | LayarDrama',
      description: 'Mira dramas cortos verticales doblados en múltiples idiomas en HD.',
    },
    watchlist: {
      path: '/account',
      title: 'Mi Lista y Series Guardadas | LayarDrama',
      description: 'Administra tus películas guardadas, carpetas y series completadas.',
    },
    dashboard: {
      path: '/account',
      title: 'Mi Cuenta, Historial y Lista Personal | LayarDrama',
      description: 'Administra tu perfil, historial sincronizado y comentarios en LayarDrama.',
    },
  },
  pt: {
    home: {
      path: '/',
      title: 'LayarDrama — Assistir Dramas Curtos Verticais em HD e Séries Asiáticas Online',
      description:
        'Assista grátis a dramas curtos verticais em HD, romance com CEO, histórias de vingança e séries asiáticas de mais de 82 plataformas no LayarDrama.',
    },
    movies: {
      path: '/movies',
      title: 'Assistir Filmes em HD Grátis Online — Cinema Asiático e Estreias | LayarDrama',
      description:
        'Assista a milhares de filmes completos em Full HD, cinema asiático, estreias coreanas e sucessos de bilheteria grátis no LayarDrama.',
    },
    explore: {
      path: '/explore',
      title: 'Explorar Dramas Curtos por Gênero e Filtro | LayarDrama',
      description:
        'Filtre mais de 82 plataformas de dramas curtos por CEO, Romance, Vingança, Fantasia, status e avaliação.',
    },
    providers: {
      path: '/providers',
      title: 'Diretório de Provedores de Dramas Curtos — Mais de 82 Plataformas | LayarDrama',
      description:
        'Explore mais de 82 plataformas de dramas curtos verticais como DramaBox V2, MeloLo V2, NetShort e ReelShort V2 no LayarDrama.',
    },
    trending: {
      path: '/trending',
      title: 'Dramas Curtos em Alta Hoje — Top Ranking | LayarDrama',
      description: 'Assista aos dramas curtos virais nº 1 de hoje em HD nítido no LayarDrama.',
    },
    latest: {
      path: '/latest',
      title: 'Últimos Lançamentos — Novos Dramas Curtos Diários | LayarDrama',
      description: 'Descubra episódios recém-lançados e séries atualizadas todos os dias.',
    },
    vip: {
      path: '/vip',
      title: 'Dramas Curtos Exclusivos VIP em HD | LayarDrama',
      description: 'Acesse dramas curtos exclusivos VIP de romance bilionário e vingança em Full HD.',
    },
    anime: {
      path: '/explore',
      title: 'Anime e Donghua em HD | LayarDrama',
      description: 'Assista a séries curtas de anime e donghua em qualidade HD.',
    },
    dubbing: {
      path: '/explore',
      title: 'Dramas Curtos Dublados | LayarDrama',
      description: 'Assista a dramas curtos verticais dublados em vários idiomas em HD.',
    },
    watchlist: {
      path: '/account',
      title: 'Minha Lista e Séries Salvas | LayarDrama',
      description: 'Gerencie seus filmes salvos, pastas e séries concluídas.',
    },
    dashboard: {
      path: '/account',
      title: 'Minha Conta, Histórico e Lista Pessoal | LayarDrama',
      description: 'Gerencie seu perfil, histórico sincronizado e comentários no LayarDrama.',
    },
  },
  ko: {
    home: {
      path: '/',
      title: 'LayarDrama — HD 세로형 숏드라마 & 아시아 시리즈 무료 감상',
      description: '82개 이상 플랫폼의 인기 세로형 숏드라마, 재벌 로맨스, 복수극을 HD로 무료 시청하세요.',
    },
    movies: {
      path: '/movies',
      title: '무료 HD 영화 다시보기 — 박스오피스 & 아시아 영화 | LayarDrama',
      description: '수천 편의 Full HD 영화, 한국·아시아 시네마, 최신 개봉작을 LayarDrama에서 무료로 감상하세요.',
    },
    explore: {
      path: '/explore',
      title: '장르별 숏드라마 탐색 및 필터 | LayarDrama',
      description: 'CEO, 로맨스, 복수, 판타지, 완결 여부 및 평점으로 숏드라마를 빠르게 찾아보세요.',
    },
    providers: {
      path: '/providers',
      title: '전체 숏드라마 플랫폼 디렉터리 — 82+ 제공사 | LayarDrama',
      description: 'DramaBox V2, MeloLo V2, NetShort, ReelShort V2 등 82개 이상의 숏드라마 플랫폼을 한곳에서 탐색하세요.',
    },
    trending: {
      path: '/trending',
      title: '실시간 인기 숏드라마 TOP 랭킹 | LayarDrama',
      description: '오늘 가장 인기 있는 화제의 숏드라마를 선명한 HD 화질로 감상하세요.',
    },
    latest: {
      path: '/latest',
      title: '최신 공개 숏드라마 — 매일 업데이트 | LayarDrama',
      description: '82개 이상 플랫폼에서 매일 업데이트되는 최신 에피소드와 신작을 만나보세요.',
    },
    vip: {
      path: '/vip',
      title: 'VIP 독점 숏드라마 컬렉션 | LayarDrama',
      description: 'VIP 전용 재벌 로맨스와 짜릿한 복수 숏드라마를 Full HD로 감상하세요.',
    },
    anime: {
      path: '/explore',
      title: '애니메이션 & 동화 숏시리즈 | LayarDrama',
      description: '인기 애니메이션과 동화 숏시리즈를 HD 화질로 스트리밍하세요.',
    },
    dubbing: {
      path: '/explore',
      title: '더빙 숏드라마 시리즈 | LayarDrama',
      description: '다국어 더빙 세로형 숏드라마를 선명한 HD로 시청하세요.',
    },
    watchlist: {
      path: '/account',
      title: '내 찜 목록 & 저장한 작품 | LayarDrama',
      description: '저장한 영화, 드라마 폴더 및 시청 상태를 손쉽게 관리하세요.',
    },
    dashboard: {
      path: '/account',
      title: '내 계정, 시청 기록 & 찜 목록 | LayarDrama',
      description: '프로필, 클라우드 시청 기록, 찜 목록 및 댓글을 한눈에 관리하세요.',
    },
  },
  ja: {
    home: {
      path: '/',
      title: 'LayarDrama — 高画質HD 縦型ショートドラマ＆アジア作品オンライン視聴',
      description: '82以上の配信プラットフォームからCEOロマンス、復讐劇、アジアショートドラマをHD画質で無料視聴。',
    },
    movies: {
      path: '/movies',
      title: '無料HD映画オンライン視聴 — 話題作・アジア映画 | LayarDrama',
      description: 'Full HD映画、アジア名作、韓国映画、最新作品をLayarDramaで無料ストリーミング。',
    },
    explore: {
      path: '/explore',
      title: 'ジャンル＆条件でショートドラマを探す | LayarDrama',
      description: 'CEO、恋愛、復讐、ファンタジー、完結状況、評価で82以上の配信元から検索。',
    },
    providers: {
      path: '/providers',
      title: 'ショートドラマ配信プラットフォーム一覧 — 82+ 対応 | LayarDrama',
      description: 'DramaBox V2、MeloLo V2、NetShort、ReelShort V2 など82以上の縦型ショートドラマ配信元を LayarDrama でまとめて探索。',
    },
    trending: {
      path: '/trending',
      title: '人気急上昇ショートドラマランキング | LayarDrama',
      description: '今話題の縦型ショートドラマTOPランキングを高画質HDで視聴できます。',
    },
    latest: {
      path: '/latest',
      title: '新着ショートドラマ — 毎日更新 | LayarDrama',
      description: '毎日更新される最新エピソードと新着ショートドラマをいち早くチェック。',
    },
    vip: {
      path: '/vip',
      title: 'VIP限定縦型ショートドラマ | LayarDrama',
      description: 'VIP限定の大富豪ロマンスや痛快復讐劇をFull HDでお届けします。',
    },
    anime: {
      path: '/explore',
      title: 'アニメ＆中国アニメショート作品 | LayarDrama',
      description: '人気のショートアニメや中国アニメを高画質HDで楽しめます。',
    },
    dubbing: {
      path: '/explore',
      title: '吹替版ショートドラマ特集 | LayarDrama',
      description: '多言語吹替対応の縦型ショートドラマをHD画質で視聴。',
    },
    watchlist: {
      path: '/account',
      title: 'マイリスト＆保存済み作品 | LayarDrama',
      description: 'お気に入りの映画やドラマ、視聴ステータスを整理できます。',
    },
    dashboard: {
      path: '/account',
      title: 'マイアカウント・視聴履歴・マイリスト | LayarDrama',
      description: 'プロフィールやクラウド視聴履歴、コメントを管理できます。',
    },
  },
  th: {
    home: {
      path: '/',
      title: 'LayarDrama — ดูมินิซีรีส์แนวตั้ง HD และซีรีส์เอเชียออนไลน์ฟรี',
      description: 'รับชมมินิซีรีส์แนวตั้ง HD ซีรีส์ท่านประธาน ล้างแค้น และซีรีส์เอเชียฟรีกว่า 82 แพลตฟอร์มบน LayarDrama',
    },
    movies: {
      path: '/movies',
      title: 'ดูหนัง HD ออนไลน์ฟรี — หนังดัง หนังเอเชีย และซีรีส์ | LayarDrama',
      description: 'สตรีมภาพยนตร์ Full HD หนังเอเชีย หนังเกาหลี และเรื่องใหม่ล่าสุดฟรีที่ LayarDrama',
    },
    explore: {
      path: '/explore',
      title: 'สำรวจมินิซีรีส์ตามแนวเรื่องและตัวกรอง | LayarDrama',
      description: 'คัดกรองกว่า 82 แพลตฟอร์มตามแนวท่านประธาน โรแมนติก แก้แค้น แฟนตาซี และคะแนนรีวิว',
    },
    providers: {
      path: '/providers',
      title: 'รวมผู้ให้บริการมินิซีรีส์ทั้งหมด — 82+ แพลตฟอร์ม | LayarDrama',
      description: 'สำรวจกว่า 82 แพลตฟอร์มมินิซีรีส์แนวตั้ง เช่น DramaBox V2, MeloLo V2, NetShort และ ReelShort V2 บน LayarDrama',
    },
    trending: {
      path: '/trending',
      title: 'มินิซีรีส์มาแรงวันนี้ — อันดับยอดนิยม | LayarDrama',
      description: 'รับชมมินิซีรีส์ไวรัลอันดับ 1 ประจำวันในความคมชัดระดับ HD',
    },
    latest: {
      path: '/latest',
      title: 'อัปเดตใหม่ล่าสุด — มินิซีรีส์รายวัน | LayarDrama',
      description: 'ติดตามตอนใหม่ล่าสุดและซีรีส์เปิดตัวใหม่อัปเดตทุกวัน',
    },
    vip: {
      path: '/vip',
      title: 'มินิซีรีส์เอ็กซ์คลูซีฟ VIP HD | LayarDrama',
      description: 'เพลิดเพลินกับมินิซีรีส์ VIP มหาเศรษฐีและดราม่าแก้แค้นคมชัด Full HD',
    },
    anime: {
      path: '/explore',
      title: 'อนิเมะและตงฮวาสั้น HD | LayarDrama',
      description: 'รับชมอนิเมะและตงฮวาตอนสั้นยอดนิยมระดับ HD',
    },
    dubbing: {
      path: '/explore',
      title: 'มินิซีรีส์พากย์เสียงหลายภาษา | LayarDrama',
      description: 'ดูมินิซีรีส์แนวตั้งพากย์เสียงคมชัดระดับ HD ที่ LayarDrama',
    },
    watchlist: {
      path: '/account',
      title: 'รายการโปรดและเรื่องที่บันทึกไว้ | LayarDrama',
      description: 'จัดการหนังและซีรีส์ที่บันทึกไว้ โฟลเดอร์ และสถานะการรับชม',
    },
    dashboard: {
      path: '/account',
      title: 'บัญชีของฉัน ประวัติการรับชม และรายการโปรด | LayarDrama',
      description: 'จัดการโปรไฟล์ ประวัติการดูที่ซิงค์ข้ามอุปกรณ์ และความคิดเห็นของคุณ',
    },
  },
  ar: {
    home: {
      path: '/',
      title: 'LayarDrama — شاهد الدراما القصيرة العمودية HD والمسلسلات الآسيوية أونلاين مجانًا',
      description: 'شاهد الدرامات القصيرة العمودية HD ودراما الرئيس التنفيذي والانتقام والمسلسلات الآسيوية مجانًا من أكثر من 82 منصة على LayarDrama',
    },
    movies: {
      path: '/movies',
      title: 'شاهد أفلام HD أونلاين مجانًا — أفلام رائجة وآسيوية ومسلسلات | LayarDrama',
      description: 'شاهد أفلام Full HD والأفلام الآسيوية والكورية وأحدث الإصدارات مجانًا على LayarDrama',
    },
    explore: {
      path: '/explore',
      title: 'استكشف الدراما القصيرة حسب النوع وعوامل التصفية | LayarDrama',
      description: 'صفِّ أكثر من 82 منصة حسب نوع الرئيس التنفيذي والرومانسية والانتقام والفانتازيا وتقييمات المشاهدين',
    },
    providers: {
      path: '/providers',
      title: 'كل منصات الدراما القصيرة — أكثر من 82 منصة | LayarDrama',
      description: 'استكشف أكثر من 82 منصة للدراما القصيرة العمودية مثل DramaBox V2 وMeloLo V2 وNetShort وReelShort V2 على LayarDrama',
    },
    trending: {
      path: '/trending',
      title: 'الدراما القصيرة الرائجة اليوم — تصنيف الأكثر رواجًا | LayarDrama',
      description: 'شاهد الدراما القصيرة الأكثر رواجًا اليوم بجودة HD',
    },
    latest: {
      path: '/latest',
      title: 'أحدث التحديثات — دراما قصيرة يومية | LayarDrama',
      description: 'تابع أحدث الحلقات والمسلسلات الجديدة التي تُحدَّث يوميًا',
    },
    vip: {
      path: '/vip',
      title: 'دراما قصيرة حصرية VIP بجودة HD | LayarDrama',
      description: 'استمتع بدراما VIP عن الملياردير والانتقام بجودة Full HD',
    },
    anime: {
      path: '/explore',
      title: 'أنمي ودونغهوا قصيرة HD | LayarDrama',
      description: 'شاهد أشهر حلقات الأنمي والدونغهوا القصيرة بجودة HD',
    },
    dubbing: {
      path: '/explore',
      title: 'دراما قصيرة مدبلجة بعدة لغات | LayarDrama',
      description: 'شاهد الدراما القصيرة العمودية المدبلجة بجودة HD على LayarDrama',
    },
    watchlist: {
      path: '/account',
      title: 'قائمتك والعناوين المحفوظة | LayarDrama',
      description: 'أدر الأفلام والمسلسلات المحفوظة والمجلدات وحالة المشاهدة',
    },
    dashboard: {
      path: '/account',
      title: 'حسابي وسجل المشاهدة وقائمتي | LayarDrama',
      description: 'أدر ملفك الشخصي وسجل المشاهدة المتزامن عبر الأجهزة وتعليقاتك',
    },
  },
  ms: {
    home: {
      path: '/',
      title: 'LayarDrama — Tonton Drama Pendek Menegak HD & Siri Asia Dalam Talian',
      description: 'Strim drama pendek menegak HD, romantik CEO, balas dendam dan siri Asia percuma daripada 82+ platform di LayarDrama.',
    },
    movies: {
      path: '/movies',
      title: 'Tonton Filem HD Percuma — Pawagam Asia & Terkini | LayarDrama',
      description: 'Tonton ribuan filem Full HD, filem Korea, Asia dan keluaran baharu percuma dengan sari kata di LayarDrama.',
    },
    explore: {
      path: '/explore',
      title: 'Teroka Semua Drama Pendek Mengikut Genre & Penapis | LayarDrama',
      description: 'Tapis 82+ platform drama pendek mengikut CEO, Romantik, Balas Dendam, Fantasi, status tamat dan rating.',
    },
    providers: {
      path: '/providers',
      title: 'Direktori Penyedia Drama Pendek — 82+ Platform | LayarDrama',
      description: 'Teroka 82+ platform drama pendek menegak seperti DramaBox V2, MeloLo V2, NetShort dan ReelShort V2 di LayarDrama.',
    },
    trending: {
      path: '/trending',
      title: 'Drama Pendek Trending Hari Ini — Carta Teratas | LayarDrama',
      description: 'Tonton drama pendek viral #1 hari ini dalam kualiti HD jernih di LayarDrama.',
    },
    latest: {
      path: '/latest',
      title: 'Keluaran Terkini — Drama Pendek Dikemas Kini Setiap Hari | LayarDrama',
      description: 'Ikuti episod baharu dan siri drama pendek terkini yang dikemas kini setiap hari.',
    },
    vip: {
      path: '/vip',
      title: 'Koleksi Drama Pendek Eksklusif VIP | LayarDrama',
      description: 'Temui romantik jutawan eksklusif VIP, kisah balas dendam dan siri mini Full HD.',
    },
    anime: {
      path: '/explore',
      title: 'Siri Pendek Anime & Donghua HD | LayarDrama',
      description: 'Tonton siri animasi pendek dan donghua popular dalam kualiti HD.',
    },
    dubbing: {
      path: '/explore',
      title: 'Siri Drama Pendek Alih Suara | LayarDrama',
      description: 'Nikmati drama pendek menegak dengan alih suara pelbagai bahasa dalam HD.',
    },
    watchlist: {
      path: '/account',
      title: 'Senarai Tontonan & Filem Disimpan Saya | LayarDrama',
      description: 'Urus filem dan drama yang disimpan, folder koleksi serta status tamat.',
    },
    dashboard: {
      path: '/account',
      title: 'Akaun Saya, Sejarah & Senarai Tontonan | LayarDrama',
      description: 'Urus profil, sejarah tontonan merentas peranti, senarai kegemaran dan komen anda.',
    },
  },
  tl: {
    home: {
      path: '/',
      title: 'LayarDrama — Manood ng HD Vertical Short Dramas at Asian Series Online',
      description: 'Mag-stream ng trending HD vertical short dramas, CEO romance, paghihiganti at Asian mini-series nang libre mula 82+ platform sa LayarDrama.',
    },
    movies: {
      path: '/movies',
      title: 'Manood ng Libreng HD Movies Online — Asian Cinema at Bagong Labas | LayarDrama',
      description: 'Panoorin ang libu-libong Full HD na pelikula, Korean movies, at bagong palabas nang libre sa LayarDrama.',
    },
    explore: {
      path: '/explore',
      title: 'Mag-explore ng Short Dramas ayon sa Genre at Filter | LayarDrama',
      description: 'I-filter ang 82+ short drama platforms ayon sa CEO, Romance, Revenge, Fantasy, status at rating.',
    },
    providers: {
      path: '/providers',
      title: 'Direktoryo ng Mga Short Drama Provider — 82+ Platforms | LayarDrama',
      description: 'Tuklasin ang 82+ vertical short drama platforms tulad ng DramaBox V2, MeloLo V2, NetShort at ReelShort V2 sa LayarDrama.',
    },
    trending: {
      path: '/trending',
      title: 'Trending Short Dramas Ngayon — Nangungunang Serye | LayarDrama',
      description: 'Panoorin ang #1 viral short dramas ngayong araw sa malinaw na HD sa LayarDrama.',
    },
    latest: {
      path: '/latest',
      title: 'Pinakabagong Labas — Araw-araw na Update sa Short Drama | LayarDrama',
      description: 'Abangan ang mga bagong episode at bagong serye na ina-update araw-araw.',
    },
    vip: {
      path: '/vip',
      title: 'Eksklusibong VIP Vertical Short Dramas | LayarDrama',
      description: 'Tuklasin ang mga VIP billionaire romance at revenge mini-series sa Full HD.',
    },
    anime: {
      path: '/explore',
      title: 'Anime at Donghua Short Series HD | LayarDrama',
      description: 'Mag-stream ng mga sikat na maikling anime at donghua sa HD.',
    },
    dubbing: {
      path: '/explore',
      title: 'Mga Dubbed Short Drama Series | LayarDrama',
      description: 'Manood ng mga vertical short dramas na may dubbing sa malinaw na HD.',
    },
    watchlist: {
      path: '/account',
      title: 'Aking Watchlist at Mga Na-save na Palabas | LayarDrama',
      description: 'Pamahalaan ang iyong mga na-save na pelikula, folder ng drama, at tapos nang serye.',
    },
    dashboard: {
      path: '/account',
      title: 'Aking Account, History at Watchlist | LayarDrama',
      description: 'Pamahalaan ang iyong profile, synced watch history, watchlist at mga komento.',
    },
  },
};

export function mapNavTabToMetadataPage(
  tab: NavTab
): keyof (typeof SECTION_SEO_COPY)['en'] {
  switch (tab) {
    case 'movies':
      return 'movies';
    case 'explore':
      return 'explore';
    case 'providers':
      return 'providers';
    case 'ranking':
      return 'trending';
    case 'terbaru':
      return 'latest';
    case 'vip':
      return 'vip';
    case 'anime':
      return 'anime';
    case 'dubbing':
      return 'dubbing';
    case 'mylist':
      return 'watchlist';
    case 'dashboard':
      return 'dashboard';
    default:
      return 'home';
  }
}

export type DirtyTextReason =
  | 'external_promotion'
  | 'technical_wrapper'
  | 'explicit_irrelevant'
  | 'legacy_brand'
  | 'contact_instruction';

export interface DirtyTextDetectionResult {
  dirty: boolean;
  reasons: DirtyTextReason[];
  promo: boolean;
  wrapper: boolean;
  explicit: boolean;
  legacyBrand: boolean;
  contact: boolean;
}

const EXPLICIT_NSFW_SENTENCE_RE =
  /\b(?:bokep|bokepindo|indo18\+|porno(?:grafi)?|porn(?:ography)?|xxx|nsfw|hentai|jav|hardcore\s+sex|explicit\s+sex|anal\s+sex|oral\s+sex|blowjob|handjob|masturbat(?:e|ion|ing)|open\s*bo|vcs|colmek|ngentot|memek|kontol|toket|bugil|telanjang\s+bulat|adegan\s+(?:seks|porno|ranjang|vulgar)\s+eksplisit|18\+\s*(?:porn|xxx|adult|dewasa))\b/i;

const EXTERNAL_PROMO_DETECT_RE =
  /(?:https?:\/\/|www\.[^\s/$.?#].\S*|\bt\.me(?:\/\S*)?|\btelegram\.me(?:\/\S*)?|\bwa\.me(?:\/\S*)?|chat\.whatsapp\.com|discord\.gg|\b(?:bit\.ly|tinyurl\.com|linktr\.ee|s\.id)\/\S*|\b(?:telegram|whatsapp)\b|\b(?:join|ikuti|gabung|follow|subscribe|kunjungi)\s+(?:us\s+on\s+|kami\s+di\s+|our\s+|di\s+)?(?:channel|grup|group|discord|instagram|ig|tiktok|admin|bio)\b)/i;

const _lc = (...codes: number[]) => String.fromCharCode(...codes);
const _lgMo = _lc(109, 111, 108, 97, 116, 118);
const _lgMoSp = `${_lc(109, 111, 108, 97)}\\s+${_lc(116, 118)}`;
const _lgKa = _lc(107, 97, 110, 111, 100, 114, 97, 109, 97);
const _lgKaOpt = `${_lc(107, 97, 110, 111)}[-\\s]?${_lc(100, 114, 97, 109, 97)}`;
const _lgKaDashOpt = `${_lc(107, 97, 110, 111)}-?${_lc(100, 114, 97, 109, 97)}`;
const _lgHo = _lc(104, 111, 117, 115, 101, 100, 114, 97, 109, 97);
const _lgHoOpt = `${_lc(104, 111, 117, 115, 101)}[-\\s]?${_lc(100, 114, 97, 109, 97)}`;
const _lgHoDashOpt = `${_lc(104, 111, 117, 115, 101)}-?${_lc(100, 114, 97, 109, 97)}`;
const _lgMoApi = `api\\.?${_lgMo}\\.id`;
const _lgAllDomainTerms = `\\b${_lgMo}\\b|\\b${_lgMoSp}\\b|${_lgMoApi}|\\b${_lgKa}\\b|\\b${_lgKaDashOpt}(?:\\.live)?\\b|\\b${_lgHo}\\b|\\b${_lgHoDashOpt}(?:\\.xyz)?\\b`;
const _lgAllBrandTerms = `\\b(?:${_lgMo}|${_lgKa}|${_lgHo})\\b|\\b${_lgMoSp}\\b|\\b${_lgKaOpt}(?:\\.live)?\\b|\\b${_lgHoOpt}(?:\\.xyz)?\\b`;

const TECHNICAL_WRAPPER_DETECT_RE = new RegExp(
  `(?:${_lgAllDomainTerms}|wrapped\\s+by|wrapper\\s*note|debug\\s*note|third[-\\s]?party\\s*api|upstream\\s*(?:api|note|feed)|api\\s*endpoint|response\\s*code|http\\s*(?:status|code)|status\\s*code(?:\\s*[:=]?\\s*\\d{3})?|json\\s*payload|synced\\s*from|scraped\\s*(?:from|by)|fetched\\s*from|re-?upload(?:\\s+by)?|uploaded\\s*by|auto[- ]?translated|machine[- ]?translated|terjemahan\\s+otomatis|\\$(?:provider|title|genre|tag|episode)\\b|\\b(?:api|feed|data|wrapper)\\s*source\\s*[:\\-–—]|\\b(?:provider|upstream|wrapper|debug)\\s*note\\s*[:\\-–—])`,
  'i'
);

const LEGACY_BRAND_DETECT_RE = new RegExp(_lgAllBrandTerms, 'i');

const CONTACT_INSTRUCTION_DETECT_RE =
  /(?:(?:^|[\s(,;:/[\-])@[a-z0-9_.]{3,}\b|\b[\w.+-]+@[\w-]+\.[\w.-]+\b|\b(?:klik\s*link|click\s*link|link\s+in\s+bio|dm\s+(?:admin|kami|us)|chat\s+(?:admin|wa|whatsapp)|hubungi\s+(?:kami|admin)|contact\s+(?:admin|us)|wa\.me|t\.me)\b|\b(?:telegram|whatsapp|wa|ig|instagram|tiktok|discord|line|telp|cp)\b\s*(?:[:=\-]\s*(?:\+?\d[\d\s\-().]{6,}|[@#]?\S+)|\s+(?:\+?\d[\d\s\-().]{6,}|@[\w.]+))|\+62[\d\s\-]{7,}|\b08\d{8,12}\b)/i;

export function detectExternalPromotion(raw?: string | null): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  return EXTERNAL_PROMO_DETECT_RE.test(raw);
}

export function detectTechnicalWrapperText(raw?: string | null): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  return TECHNICAL_WRAPPER_DETECT_RE.test(raw);
}

export function detectExplicitIrrelevantText(raw?: string | null): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  return EXPLICIT_NSFW_SENTENCE_RE.test(raw);
}

export function detectLegacyBrand(raw?: string | null): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  return LEGACY_BRAND_DETECT_RE.test(raw);
}

export function detectContactInstruction(raw?: string | null): boolean {
  if (typeof raw !== 'string' || !raw.trim()) return false;
  return CONTACT_INSTRUCTION_DETECT_RE.test(raw);
}

export function detectDirtyText(raw?: string | null): DirtyTextDetectionResult {
  const input = typeof raw === 'string' ? raw.trim() : '';
  if (!input) {
    return {
      dirty: false,
      reasons: [],
      promo: false,
      wrapper: false,
      explicit: false,
      legacyBrand: false,
      contact: false,
    };
  }
  const promo = detectExternalPromotion(input);
  const wrapper = detectTechnicalWrapperText(input);
  const explicit = detectExplicitIrrelevantText(input);
  const legacyBrand = detectLegacyBrand(input);
  const contact = detectContactInstruction(input);
  const reasons: DirtyTextReason[] = [];
  if (promo) reasons.push('external_promotion');
  if (wrapper) reasons.push('technical_wrapper');
  if (explicit) reasons.push('explicit_irrelevant');
  if (legacyBrand) reasons.push('legacy_brand');
  if (contact) reasons.push('contact_instruction');
  return {
    dirty: reasons.length > 0,
    reasons,
    promo,
    wrapper,
    explicit,
    legacyBrand,
    contact,
  };
}

const SOURCE_NOTE_CLAUSE_RE =
  /(?:^|[\s(|;•—-])(?:source|sumber|api\s*source|feed\s*source|data\s*source|provider\s*note|upstream\s*note|wrapper\s*note|debug\s*note|catatan\s*(?:admin|api|feed|sumber|teknis)?|uploaded\s*by|re-?upload(?:\s+by)?|credit\s*(?:to|by)?|scraped\s*(?:from|by)|fetched\s*from|synced\s*from|wrapped\s*by|third[-\s]?party\s*api|api\s*endpoint|response\s*code|http\s*(?:status|code)|status\s*code)(?:\s*[:\-–—=]\s*|\s+)[^.!?\n]+[.!?]?/gi;

const PROMO_CONTACT_CLAUSE_RE =
  /(?:^|[\s(|;•—-])(?:(?:join|ikuti|gabung|follow|subscribe|hubungi|chat|dm|kontak|contact|order|promo|iklan|kunjungi|update|info|selengkapnya|tonton|nonton|klik\s+link|click\s+link|link\s+in\s+bio)\b[^.!?\n]*\b(?:telegram|t\.me|whatsapp|wa\.me|wa|discord|instagram|ig|tiktok|channel|grup|group|admin|bio|link)\b[^.!?\n]*[.!?]?|(?:klik\s*link|click\s*link|link\s+in\s+bio)\b[^.!?\n]*[.!?]?)/gi;

function decodeBasicHtmlEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#0*39;|&apos;|&rsquo;|&lsquo;/gi, "'")
    .replace(/&ldquo;|&rdquo;/gi, '"')
    .replace(/&mdash;/gi, '—')
    .replace(/&ndash;/gi, '–')
    .replace(/&hellip;/gi, '...')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ' ';
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code >= 32 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : ' ';
    });
}

const DIRTY_TOKEN_IN_FRAGMENT_RE = new RegExp(
  `(?:https?:\\/\\/|\\bt\\.me\\b|telegram|\\bwhatsapp\\b|\\bwa\\.me\\b|${_lgAllDomainTerms}|wrapper\\s*note|debug\\s*note|wrapped\\s+by|synced\\s+from|scraped\\s+(?:from|by)|fetched\\s+from|third[-\\s]?party\\s*api|api\\s*endpoint|response\\s*code|http\\s*(?:status|code)|status\\s*code|klik\\s*link|click\\s*link|link\\s+in\\s+bio|bokep|porno|porn|\\bxxx\\b|nsfw|indo18\\+|\\+62[\\d\\s\\-]{7,}|\\b08\\d{8,12}\\b)`,
  'i'
);

const DIRTY_LEAD_CLAUSE_RE = new RegExp(
  `^(?:join|ikuti|gabung|follow|subscribe|hubungi|chat|dm|kontak|contact|promo|iklan|kunjungi|klik\\s*link|click\\s*link|link\\s+in\\s+bio|channel|grup|telegram|whatsapp|wrapper|debug|source|sumber|synced|wrapped|uploaded|credit|scraped|fetched|third[-\\s]?party|api\\s*endpoint|response\\s*code|http\\s*(?:status|code)|status\\s*code|${_lgMo}|${_lgMoSp}|${_lgKa}|${_lgKaDashOpt}|${_lgHo}|${_lgHoDashOpt})\\b`,
  'i'
);

function splitAndCleanDirtyClauseSegments(text: string): string {
  const dirtyTokenInFragmentRe = DIRTY_TOKEN_IN_FRAGMENT_RE;
  const dirtyLeadClauseRe = DIRTY_LEAD_CLAUSE_RE;

  const rawClauses = text
    .split(/(?:\r?\n+|\s*[|•]\s*|\s*[—–]\s+|;\s+)/)
    .map((c) => c.trim())
    .filter(Boolean);

  if (rawClauses.length === 0) return '';

  let modified = false;
  const cleanedClauses: string[] = [];
  for (const c of rawClauses) {
    if (EXPLICIT_NSFW_SENTENCE_RE.test(c) || dirtyLeadClauseRe.test(c)) {
      modified = true;
      continue;
    }
    if (!dirtyTokenInFragmentRe.test(c)) {
      cleanedClauses.push(c);
      continue;
    }
    modified = true;
    const subParts = c.split(/\s*,\s*/);
    if (subParts.length > 1) {
      const cleanParts = subParts.filter((part) => !dirtyTokenInFragmentRe.test(part));
      if (cleanParts.length > 0) {
        cleanedClauses.push(cleanParts.join(', '));
      }
    }
  }

  if (!modified) return text;
  return cleanedClauses.join('. ').replace(/\.{2,}/g, '.');
}

export function sanitizeMetaText(raw?: string | null): string {
  if (typeof raw !== 'string') return '';
  let text = decodeBasicHtmlEntities(raw)
    .replace(/<\/?(?:script|style|iframe|noscript)\b[^>]*>[\s\S]*?<\/(?:script|style|iframe|noscript)>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\$(?:provider|title|genre|tag|episode)\b/gi, '')
    .replace(/(?:\(|\[)\s*(?:auto[- ]?translated|machine[- ]?translated|terjemahan\s+otomatis|spoiler|raw\s+feed|test\s+data|debug[^)\]]*|wrapper[^)\]]*|synced[^)\]]*|wrapped[^)\]]*|via\s+(?:api|feed|wrapper|molatv|dramabox|netshort|reelshort|melolo|velolo)[^)\]]*|source\s*:[^)\]]*|sumber\s*:[^)\]]*|api\s*:[^)\]]*|telegram[^)\]]*|whatsapp[^)\]]*|@[^)\]]+)\s*(?:\)|\])/gi, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\bwww\.[^\s/$.?#].\S*/gi, ' ')
    .replace(/\b(?:t\.me|telegram\.me|wa\.me|chat\.whatsapp\.com|discord\.gg|line\.me|bit\.ly|tinyurl\.com|linktr\.ee|s\.id)(?:\/\S*)?\b/gi, ' ')
    .replace(SOURCE_NOTE_CLAUSE_RE, ' ')
    .replace(PROMO_CONTACT_CLAUSE_RE, ' ')
    .replace(new RegExp(`\\b(?:via|from|powered\\s+by|wrapped\\s+by|synced\\s+from|scraped\\s+(?:from|by)|fetched\\s+from)\\s+(?:${_lgMoApi}|${_lgMo}(?:\\s+api)?|${_lgMoSp}|${_lgKa}|${_lgKaOpt}(?:\\.live)?|${_lgHo}|${_lgHoOpt}(?:\\.xyz)?|upstream\\s+(?:api|feed)|third[-\\s]?party\\s*api|wrapper)\\b[^.!?\\n]*[.!?]?`, 'gi'), ' ')
    .replace(/\b(?:telegram|whatsapp|wa|ig|instagram|tiktok|discord|line|telp|cp)\b\s*(?:[:=\-]\s*(?:\+?\d[\d\s\-().]{6,}|[@#]?[^\s,;]+(?:\s+[@#]?[^\s,;]+){0,2})|\s+(?:\+?\d[\d\s\-().]{6,}|@[a-zA-Z0-9_.]{2,}))/gi, ' ')
    .replace(/\+62[\d\s\-]{7,}|\b08\d{8,12}\b/g, ' ')
    .replace(/\b[\w.+-]+@[\w-]+\.[\w.-]+\b/g, ' ')
    .replace(/(?:^|[\s(,;:/[\-])@[a-zA-Z0-9_.]{2,}\b/g, ' ')
    .replace(new RegExp(`\\b(?:${_lgMo}|${_lgMoSp}|${_lgMoApi}|${_lgKa}|${_lgKaOpt}(?:\\.live)?|${_lgHo}|${_lgHoOpt}(?:\\.xyz)?)\\b`, 'gi'), ' ')
    .replace(/\b(?:third[-\s]?party\s*api|api\s*endpoint|response\s*code(?:\s*[:=]?\s*\d+)?|http\s*(?:status|code)(?:\s*[:=]?\s*\d+)?|status\s*code(?:\s*[:=]?\s*\d+)?|json\s*payload|wrapper\s+note|debug\s+note|wrapped\s+by|synced\s+from|auto[- ]?translated|machine[- ]?translated|terjemahan\s+otomatis)\b/gi, ' ')
    .replace(/\b(?:telegram|whatsapp)\b/gi, ' ')
    .replace(/\b(?:klik\s*link|click\s*link|link\s+in\s+bio)\b/gi, ' ')
    .replace(/\b(?:rating|skor|penilaian)\s*[:\-]?\s*\d+(?:[.,]\d+)?\s*(?:\/\s*(?:5|10))?\s*★?/gi, ' ')
    .replace(/★+\s*\d+(?:[.,]\d+)?(?:\s*\/\s*(?:5|10))?|\b\d+(?:[.,]\d+)?\s*\/\s*5\s*★/gi, ' ')
    .replace(/(?:[\u{1F300}-\u{1FAFF}\u2600-\u27BF][\uFE0F\u200D]*){2,}/gu, ' ')
    .replace(/\(\s*\)|\[\s*\]/g, ' ');

  // Remove excessive scattered emojis when >2 appear across a single text field
  const emojiMatches = text.match(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF][\uFE0F\u200D]*/gu);
  if (emojiMatches && emojiMatches.length > 2) {
    text = text.replace(/[\u{1F300}-\u{1FAFF}\u2600-\u27BF][\uFE0F\u200D]*/gu, ' ');
  }

  const seenSentences = new Set<string>();
  const sentences = text
    .split(/(?<=[.!?])\s+|\s*[\r\n]+\s*/)
    .map((s) => s.trim())
    .filter(Boolean)
    .filter((s) => !EXPLICIT_NSFW_SENTENCE_RE.test(s))
    .filter(
      (s) =>
        !/^(?:source|sumber|api\s*source|feed\s*source|wrapper|endpoint|debug|credit|catatan|uploaded\s+by|re-?upload|disclaimer|promo|iklan|hubungi|join\s+us|follow\s+us|link\s+in\s+bio|klik\s+link|click\s+link)\b\s*[:\-–—]?/i.test(
          s
        )
    )
    .map((s) => splitAndCleanDirtyClauseSegments(s))
    .filter(Boolean)
    .filter((s) => {
      const norm = s.toLowerCase().replace(/[^a-z0-9\u00c0-\u024f\u4e00-\u9fff\uac00-\ud7af]+/g, ' ').trim();
      if (!norm) return false;
      if (seenSentences.has(norm)) return false;
      seenSentences.add(norm);
      return true;
    });

  text = sentences.join(' ');
  text = text
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;!?])/g, '$1')
    .replace(/^[\s.,;:\-–—|/]+/, '')
    .replace(/[\s\-–—|/]+$/, '')
    .trim();

  if (!text) return '';
  if (EXPLICIT_NSFW_SENTENCE_RE.test(text)) return '';
  if (detectDirtyText(text).dirty) {
    // Second-pass guard: strip any lingering sentence containing dirty signal
    const strictClean = text
      .split(/(?<=[.!?])\s+/)
      .filter((s) => !detectDirtyText(s).dirty)
      .join(' ')
      .replace(/\s+/g, ' ')
      .replace(/^[\s.,;:\-–—|/]+|[\s\-–—|/]+$/g, '')
      .trim();
    return detectDirtyText(strictClean).dirty ? '' : strictClean;
  }
  return text;
}

export function stripLeadingWatchPrefix(rawTitle: string): string {
  let clean = sanitizeMetaText(rawTitle);
  const prefixPatterns = [
    /^(?:watch\s+free|free\s+watch|watch\s+online|nonton\s+gratis|gratis\s+nonton|nonton\s+film|streaming\s+gratis|tonton\s+percuma)\b[\s:—–-]*/i,
    /^(?:watch|nonton|stream|streaming|tonton)\b[\s:—–-]+/i,
  ];
  let changed = true;
  let guard = 0;
  while (changed && guard < 4) {
    changed = false;
    guard += 1;
    for (const pattern of prefixPatterns) {
      const next = clean.replace(pattern, '').trim();
      if (next && next !== clean) {
        clean = next;
        changed = true;
      }
    }
  }
  return clean;
}

function hasSubOrDubIndoLabel(text: string): boolean {
  return /\b(?:sub\s?indo|sub\s?indonesia|subtitle\s+indonesia|dub\s?indo|sulih\s?suara|indo\s?sub)\b/i.test(
    text
  );
}

const INVALID_META_FIELD_RE =
  /^(?:<nil>|nil|null|undefined|n\/a|na|none|unknown|-+)$/i;

const PLACEHOLDER_API_DESC_RE =
  /^(?:<nil>|nil|null|undefined|n\/a|na|none|unknown|no\s+(?:description|synopsis|summary|intro)|belum\s+ada\s+(?:sinopsis|deskripsi)|segera\s+hadir|sinopsis\s+menyusul|deskripsi\s+menyusul|coming\s+soon|tba|tbd|soon|loading|test|testing|\.+|-+)$/i;

const CJK_KANA_HANGUL_THAI_RE =
  /[\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\u0e00-\u0e7f]/;

function cleanMetaPunctuation(raw: string): string {
  return raw
    .replace(/\s+/g, ' ')
    .replace(/\s+([.,;!?])/g, '$1')
    .replace(/\.{2}(?!\.)/g, '.')
    .replace(/\.{4,}/g, '...')
    .replace(/([,;:])(?:\s*[,;:])+/g, '$1')
    .replace(/([,;:])\s*([.!?])/g, '$2')
    .replace(/([!?])\s*([.!?,;:])+/g, '$1')
    .replace(/\(\s*[,;:\s]*\)/g, '')
    .replace(/\[\s*[,;:\s]*\]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function sanitizeVerifiedMetaField(raw: unknown): string {
  if (raw === null || raw === undefined) return '';
  const cleaned = cleanMetaPunctuation(sanitizeMetaText(String(raw)))
    .replace(/^[\s.,;:\-–—|/]+|[\s\-–—|/]+$/g, '')
    .trim();
  const bare = cleaned.replace(/[.!?]+$/, '').trim();
  if (!bare || INVALID_META_FIELD_RE.test(bare)) return '';
  return cleaned;
}

function sanitizeVerifiedMetaList(
  rawList: Array<string | null | undefined> | string | undefined,
  maxItems = 3
): string[] {
  const parts = Array.isArray(rawList)
    ? rawList
    : typeof rawList === 'string'
      ? rawList.split(/[,;/]+/)
      : [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of parts) {
    const clean = sanitizeVerifiedMetaField(item);
    if (!clean) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= maxItems) break;
  }
  return out;
}

function isUsefulApiDescription(clean: string): boolean {
  if (!clean) return false;
  const bare = clean.replace(/[.!?]+$/, '').trim();
  if (!bare || PLACEHOLDER_API_DESC_RE.test(bare)) return false;
  if (
    /^(?:(?:Watch|Stream)(?:\s+free)?\s+.+\s+(?:in\s+(?:Full\s+)?HD\s+)?on\s+(?:LayarDrama|MolaTV)\.?|Nonton\s+streaming\s+.+\s+di\s+(?:LayarDrama|MolaTV)\.?)$/i.test(
      clean
    )
  ) {
    return false;
  }
  if (CJK_KANA_HANGUL_THAI_RE.test(clean)) {
    return bare.length >= 12;
  }
  const wordCount = bare.split(/\s+/).filter(Boolean).length;
  return bare.length >= 20 && wordCount >= 3;
}

function trimCleanApiDescription(raw: string, maxLen = 155): string {
  const clean = cleanMetaPunctuation(raw);
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;

  const slice = clean.slice(0, maxLen);
  const minSentenceCut = Math.min(80, Math.floor(maxLen * 0.5));
  const sentenceEnd = Math.max(
    slice.lastIndexOf('. '),
    slice.lastIndexOf('! '),
    slice.lastIndexOf('? '),
    slice.lastIndexOf('。'),
    slice.lastIndexOf('！'),
    slice.lastIndexOf('？')
  );
  if (sentenceEnd >= minSentenceCut) {
    return cleanMetaPunctuation(slice.slice(0, sentenceEnd + 1));
  }
  if (/[.!?。！？]$/.test(slice)) {
    return cleanMetaPunctuation(slice);
  }

  if (CJK_KANA_HANGUL_THAI_RE.test(clean) && !slice.includes(' ')) {
    const cjkCut = slice.slice(0, maxLen - 3).replace(/[,:;.\-–—\s]+$/, '').trim();
    return cjkCut ? `${cjkCut}...` : slice;
  }

  const wordBudget = maxLen - 3;
  const wordSlice = clean.slice(0, wordBudget);
  const lastSpace = wordSlice.lastIndexOf(' ');
  const boundary =
    lastSpace >= Math.floor(wordBudget * 0.55)
      ? wordSlice.slice(0, lastSpace)
      : wordSlice;
  const trimmed = boundary.replace(/[,:;.\-–—\s]+$/, '').trim();
  if (!trimmed) return clean.slice(0, maxLen).trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}...`;
}

function truncateMetaDescription(raw: string, maxLen = 155): string {
  const clean = cleanMetaPunctuation(sanitizeMetaText(raw));
  if (clean.length <= maxLen) return clean;
  return trimCleanApiDescription(clean, maxLen);
}

function truncateTitleAtWord(raw: string, maxLen = 46): string {
  const clean = sanitizeMetaText(raw);
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, maxLen);
  const lastSpace = slice.lastIndexOf(' ');
  const boundary =
    lastSpace >= Math.floor(maxLen * 0.55) ? slice.slice(0, lastSpace) : slice;
  return boundary.replace(/[,:;.\-–—\s]+$/, '').trim();
}

function pickPrimaryGenresForTitle(
  dramaTitle: string,
  tags: string[]
): string[] {
  const titleLower = dramaTitle.toLowerCase();
  const unique: string[] = [];
  const seen = new Set<string>();
  for (const rawTag of tags) {
    const clean = sanitizeVerifiedMetaField(rawTag);
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    if (titleLower.includes(lower)) continue;
    unique.push(clean);
    if (unique.length >= 3) break;
  }
  if (unique.length === 0 && tags.length > 0) {
    const first = sanitizeVerifiedMetaField(tags[0]);
    if (first) unique.push(first);
  }
  return unique;
}

function stripDramaBrandTitleSuffix(raw: string): string {
  return raw
    .replace(
      /\s*\|\s*(?:Sinopsis dan Episode|Synopsis and Episodes|剧情简介与剧集|Tóm Tắt & Tập Phim|Sinopsis y Episodios|줄거리 및 회차 정보|あらすじ・エピソード|เรื่องย่อและตอน|Sinopsis dan Episod|Buod at Mga Episode)\s*\|\s*Layar\\s?Drama\s*$/i,
      ''
    )
    .replace(/\s*\|\s*Layar\\s?Drama\s*$/i, '')
    .trim();
}

function buildDramaDetailTitle(
  _lang: LanguageCode,
  dramaTitle: string,
  _epCount: number,
  _topGenres: string[],
  _hasSubIndo: boolean,
  _allowDefaultSubIndo = false
): string {
  const cleaned = sanitizeVerifiedMetaField(dramaTitle);
  const baseTitle = stripDramaBrandTitleSuffix(cleaned) || cleaned || 'Drama Pilihan';
  if (/\|\s*Layar\s?Drama\s*$/i.test(baseTitle)) {
    return baseTitle.length <= 60
      ? baseTitle
      : `${truncateTitleAtWord(stripDramaBrandTitleSuffix(baseTitle), 47)} | LayarDrama`;
  }
  const suffix = ' | LayarDrama';
  const clampedBase =
    baseTitle.length + suffix.length <= 60
      ? baseTitle
      : truncateTitleAtWord(baseTitle, 60 - suffix.length) || baseTitle.slice(0, 60 - suffix.length).trim();
  return `${clampedBase}${suffix}`;
}

function trimFactualMetaDescription(raw: string, maxLen = 155): string {
  const clean = cleanMetaPunctuation(sanitizeMetaText(raw));
  if (!clean) return '';
  if (clean.length <= maxLen) return clean;

  const slice = clean.slice(0, maxLen);
  const minSentenceCut = Math.min(90, Math.floor(maxLen * 0.56));
  const sentenceEnd = Math.max(
    slice.lastIndexOf('. '),
    slice.lastIndexOf('! '),
    slice.lastIndexOf('? ')
  );
  if (sentenceEnd >= minSentenceCut) {
    return cleanMetaPunctuation(slice.slice(0, sentenceEnd + 1));
  }

  const wordSlice = clean.slice(0, maxLen - 1);
  const lastSpace = wordSlice.lastIndexOf(' ');
  const boundary =
    lastSpace >= Math.floor((maxLen - 1) * 0.55)
      ? wordSlice.slice(0, lastSpace)
      : wordSlice;
  const trimmed = boundary.replace(/[,:;.\-–—\s]+$/, '').trim();
  if (!trimmed) return clean.slice(0, maxLen).trim();
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

function normalizeVerifiedStatus(
  rawStatus: string | undefined,
  lang: 'id' | 'en'
): string {
  const clean = sanitizeVerifiedMetaField(rawStatus);
  if (!clean) return '';
  const lower = clean.toLowerCase();
  if (lower === 'completed' || lower === 'tamat' || lower === 'complete') {
    return lang === 'id' ? 'Tamat' : 'Completed';
  }
  if (lower === 'ongoing' || lower === 'berlangsung') {
    return 'Ongoing';
  }
  return clean;
}

function buildDramaDetailDescription(
  lang: LanguageCode,
  dramaTitle: string,
  epCount: number,
  topGenres: string[],
  providerLabel: string,
  rawDesc: string | undefined,
  _hasSubIndo: boolean,
  _allowDefaultSubIndo = false,
  _seoSummaryId?: string,
  status?: string,
  verifiedExtras?: {
    protagonist?: string;
    actors?: string[];
    director?: string;
    year?: string | number;
    area?: string;
  }
): string {
  // 1. Prefer original API description/synopsis whenever valid, preserving its original language.
  const sanitizedApiDesc = cleanMetaPunctuation(sanitizeMetaText(rawDesc || ''));
  const bareApiDesc = sanitizedApiDesc.replace(/[.!?]+$/, '').trim();
  if (
    sanitizedApiDesc &&
    !INVALID_META_FIELD_RE.test(bareApiDesc) &&
    isUsefulApiDescription(sanitizedApiDesc)
  ) {
    return trimCleanApiDescription(sanitizedApiDesc, 155);
  }

  // 2. Concise fallback strictly from verified fields only (never inventing plot, characters,
  // episode counts, genres, ratings, subtitles, video quality, or availability).
  const cleanTitle = sanitizeVerifiedMetaField(dramaTitle) || 'Drama Pilihan';
  const rawProvClean = sanitizeVerifiedMetaField(providerLabel);
  const cleanProvider =
    rawProvClean && rawProvClean.toLowerCase() !== 'all providers' ? rawProvClean : '';
  const cleanGenres = sanitizeVerifiedMetaList(topGenres, 3);
  const cleanEpCount =
    typeof epCount === 'number' && Number.isFinite(epCount) && epCount > 0
      ? Math.floor(epCount)
      : 0;
  const castList = sanitizeVerifiedMetaList(
    verifiedExtras?.actors && verifiedExtras.actors.length > 0
      ? verifiedExtras.actors
      : verifiedExtras?.protagonist,
    2
  );
  const cleanDirector = sanitizeVerifiedMetaField(verifiedExtras?.director);
  const cleanYear = sanitizeVerifiedMetaField(verifiedExtras?.year);
  const cleanArea = sanitizeVerifiedMetaField(verifiedExtras?.area);

  // Preserve language inferred from verified drama fields (falling back to explicit lang when neutral).
  const detectedContentLang = detectLanguageFromContent(
    {
      title: cleanTitle,
      description: sanitizedApiDesc,
      tags: cleanGenres,
      area: cleanArea,
    },
    lang
  );
  const fallbackLang: 'id' | 'en' =
    detectedContentLang === 'id'
      ? 'id'
      : detectedContentLang === 'en'
        ? 'en'
        : lang === 'id'
          ? 'id'
          : 'en';

  const cleanStatus = normalizeVerifiedStatus(status, fallbackLang);

  if (fallbackLang === 'en') {
    const primaryParts: string[] = [];
    if (cleanProvider) primaryParts.push(`from ${cleanProvider}`);
    if (cleanEpCount > 0) {
      primaryParts.push(`${cleanEpCount} ${cleanEpCount === 1 ? 'episode' : 'episodes'}`);
    }
    if (cleanStatus) primaryParts.push(cleanStatus);
    if (cleanGenres.length > 0) primaryParts.push(`genres ${cleanGenres.join(', ')}`);
    if (cleanYear) primaryParts.push(cleanYear);
    if (cleanArea) primaryParts.push(cleanArea);

    const creditParts: string[] = [];
    if (castList.length > 0) creditParts.push(`Starring ${castList.join(', ')}`);
    else if (cleanDirector) creditParts.push(`Directed by ${cleanDirector}`);

    const lead =
      primaryParts.length > 0
        ? `${cleanTitle} — ${primaryParts.join(', ')}.`
        : `${cleanTitle} on LayarDrama.`;
    const full =
      creditParts.length > 0 ? `${lead} ${creditParts.join('. ')}.` : lead;
    if (full.length <= 155) return cleanMetaPunctuation(full);
    if (lead.length <= 155) return cleanMetaPunctuation(lead);
    return trimFactualMetaDescription(lead, 155);
  }

  const idParts: string[] = [];
  if (cleanProvider) idParts.push(`tayangan ${cleanProvider}`);
  if (cleanEpCount > 0) idParts.push(`${cleanEpCount} episode`);
  if (cleanStatus) idParts.push(cleanStatus);
  if (cleanGenres.length > 0) idParts.push(`genre ${cleanGenres.join(', ')}`);
  if (cleanYear) idParts.push(cleanYear);
  if (cleanArea) idParts.push(cleanArea);

  const idCreditParts: string[] = [];
  if (castList.length > 0) idCreditParts.push(`Pemeran: ${castList.join(', ')}`);
  else if (cleanDirector) idCreditParts.push(`Sutradara: ${cleanDirector}`);

  const leadId =
    idParts.length > 0
      ? `${cleanTitle} — ${idParts.join(', ')}.`
      : `${cleanTitle} di LayarDrama.`;
  const fullId =
    idCreditParts.length > 0 ? `${leadId} ${idCreditParts.join('. ')}.` : leadId;
  if (fullId.length <= 155) return cleanMetaPunctuation(fullId);
  if (leadId.length <= 155) return cleanMetaPunctuation(leadId);
  return trimFactualMetaDescription(leadId, 155);
}

function composeRichMetaDescription(
  rawDesc: string | undefined,
  fallbackDesc: string,
  watchSuffix: string,
  seoLeadIn?: string
): string {
  const cleanRaw = sanitizeMetaText(rawDesc);
  if (!cleanRaw) {
    return truncateMetaDescription(fallbackDesc, 155);
  }
  const hasBrandHint = /layar\s?drama/i.test(cleanRaw);
  if (!hasBrandHint && cleanRaw.length <= 105 && watchSuffix) {
    const punctuated = /[.!?]$/.test(cleanRaw) ? cleanRaw : `${cleanRaw}.`;
    const combined = `${punctuated} ${watchSuffix}`.trim();
    if (combined.length <= 155) {
      return combined;
    }
  }
  if (!hasBrandHint && seoLeadIn) {
    const cleanLead = sanitizeMetaText(seoLeadIn);
    if (cleanLead && cleanLead.length <= 90) {
      const combinedWithLead = `${cleanLead} — ${cleanRaw}`;
      if (combinedWithLead.length >= 105) {
        return truncateMetaDescription(combinedWithLead, 155);
      }
    }
  }
  return truncateMetaDescription(cleanRaw, 155);
}

/**
 * Derives the SEO section key from a URL path when generateMetadata is
 * called without an explicit `page` (e.g. direct calls / tests). The
 * language prefix is stripped first so /es/trending maps to 'trending'
 * just like /trending does. Falls back to 'home' for unknown paths.
 */
function sectionKeyFromPathname(
  rawPath: string
): keyof (typeof SECTION_SEO_COPY)['en'] {
  const { path } = stripLanguageUrlPrefix(rawPath);
  const first = path.split('/').filter(Boolean)[0]?.toLowerCase() ?? '';
  switch (first) {
    case 'trending':
      return 'trending';
    case 'latest':
      return 'latest';
    case 'movies':
      return 'movies';
    case 'explore':
      return 'explore';
    case 'providers':
      return 'providers';
    case 'vip':
      return 'vip';
    case 'account':
      return 'dashboard';
    case 'anime':
      return 'anime';
    case 'dubbing':
      return 'dubbing';
    default:
      return 'home';
  }
}

/**
 * Unified multi-language metadata generator (`generateMetadata`) for client SEO sync and SSR.
 */
export function generateMetadata(
  input: LocalizedMetadataInput
): GeneratedSeoMetadata {
  const lang: LanguageCode = input.lang ?? 'id';
  const meta = getLanguageMeta(lang);
  const origin = (input.origin || DEFAULT_SITE_ORIGIN).replace(/\/+$/, '');
  const defaultOgImage = `${origin}/og-image.jpg`;
  const image = input.image || defaultOgImage;

  let title = '';
  let description = '';
  let path = input.pathname || '/';
  let ogType: GeneratedSeoMetadata['openGraph']['type'] = 'website';

  const isDetailPage =
    (input.page === 'drama' && !input.episodeNumber) ||
    (input.page === 'movie' &&
      !(
        (input.episodeNumber && input.episodeNumber >= 1 ? input.episodeNumber : 0) > 1 ||
        ((input.episodeCount || 0) > 1 && (input.episodeNumber || 0) >= 1)
      ));

  const providerLabel = formatProviderDisplayName(input.providerName);
  const allowDefaultSubIndo = input.hasVerifiedSubIndo === true;
  const watchSuffixMap: Record<LanguageCode, string> = {
    id: providerLabel
      ? allowDefaultSubIndo
        ? `Streaming ${providerLabel} HD sub Indo gratis tanpa iklan di LayarDrama.`
        : `Streaming ${providerLabel} HD gratis tanpa iklan di LayarDrama.`
      : allowDefaultSubIndo
        ? 'Nonton gratis sub Indo HD tanpa iklan di LayarDrama.'
        : 'Nonton gratis HD tanpa iklan di LayarDrama.',
    en: providerLabel
      ? `Stream ${providerLabel} ad-free in crisp HD with subs on LayarDrama.`
      : 'Watch ad-free in crisp HD with subtitles on LayarDrama.',
    cn: providerLabel
      ? `在 LayarDrama 免费无广告高清观看 ${providerLabel} 剧集。`
      : '在 LayarDrama 高清免费无广告观看。',
    vi: 'Xem miễn phí không quảng cáo chuẩn HD tại LayarDrama.',
    es: 'Ver gratis sin anuncios en calidad HD en LayarDrama.',
    pt: 'Assista grátis sem anúncios em HD no LayarDrama.',
    ko: 'LayarDrama에서 광고 없이 무료 HD 감상.',
    ja: 'LayarDramaで広告なし無料HD視聴。',
    th: 'ดูฟรีไม่มีโฆษณาระดับ HD ที่ LayarDrama',
    ar: 'شاهد مجانًا بدون إعلانات بجودة HD على LayarDrama.',
    ms: 'Tonton percuma tanpa iklan HD di LayarDrama.',
    tl: 'Panoorin nang libre at walang ads sa HD sa LayarDrama.',
  };

  if (input.page === 'drama') {
    const rawDramaTitle = sanitizeMetaText(input.title || '');
    const dramaTitle =
      (input.episodeNumber
        ? stripLeadingWatchPrefix(rawDramaTitle || input.title || '')
        : rawDramaTitle) || 'Drama Pilihan';
    const epCount =
      typeof input.episodeCount === 'number' && Number.isFinite(input.episodeCount) && input.episodeCount > 0
        ? Math.floor(input.episodeCount)
        : 0;
    const hasSubIndo =
      input.hasVerifiedSubIndo === true ||
      (input.hasVerifiedSubIndo !== false && hasSubOrDubIndoLabel(dramaTitle));
    const subIndoTag = hasSubIndo ? ' Sub Indo' : '';
    const epTitleClean = sanitizeMetaText(input.episodeTitle);
    const epTitleTag =
      epTitleClean &&
      !/^(?:ep|eps|episode|episodio|tập|ตอนที่|第)?\s*\d+(?:\s*[话集화])?$/i.test(
        epTitleClean
      ) &&
      epTitleClean.toLowerCase() !== dramaTitle.toLowerCase()
        ? ` — ${epTitleClean}`
        : '';
    const providerPhraseId = providerLabel ? ` di ${providerLabel}` : '';
    const providerPhraseEn = providerLabel ? ` from ${providerLabel}` : '';
    ogType = input.episodeNumber ? 'video.episode' : 'video.other';

    if (input.episodeNumber && input.episodeNumber > 0) {
      const epNum = input.episodeNumber;
      const showTotalCount = epCount > 1 && epCount >= epNum;
      const epCountLabel = showTotalCount ? ` (${epCount} Eps)` : '';
      const epTitleMap: Record<LanguageCode, string> = {
        id: `Nonton ${dramaTitle} Episode ${epNum}${subIndoTag} HD${epCountLabel} | LayarDrama`,
        en: `Watch ${dramaTitle} Episode ${epNum} Ad-Free HD${epCountLabel} | LayarDrama`,
        cn: `免费观看 ${dramaTitle} 第${epNum}集 高清${epCountLabel} | LayarDrama`,
        vi: `Xem Miễn Phí ${dramaTitle} Tập ${epNum} Vietsub HD${epCountLabel} | LayarDrama`,
        es: `Ver Gratis ${dramaTitle} Episodio ${epNum} Online HD${epCountLabel} | LayarDrama`,
        pt: `Assista ${dramaTitle} Episódio ${epNum} Grátis em HD${epCountLabel} | LayarDrama`,
        ko: `무료 감상 ${dramaTitle} ${epNum}화 HD${epCountLabel} | LayarDrama`,
        ja: `無料視聴 ${dramaTitle} 第${epNum}話 HD${epCountLabel} | LayarDrama`,
        th: `ดูฟรี ${dramaTitle} ตอนที่ ${epNum} ซับไทย HD${epCountLabel} | LayarDrama`,
        ar: `شاهد مجانًا ${dramaTitle} الحلقة ${epNum} بجودة HD${epCountLabel} | LayarDrama`,
        ms: `Tonton Percuma ${dramaTitle} Episod ${epNum} Sari Kata Melayu HD${epCountLabel} | LayarDrama`,
        tl: `Panoorin Nang Libre ${dramaTitle} Episode ${epNum} Online HD${epCountLabel} | LayarDrama`,
      };
      const epDescMap: Record<LanguageCode, string> = {
        id: showTotalCount
          ? `Streaming ${dramaTitle} Episode ${epNum}${epTitleTag} dari ${epCount} episode${subIndoTag} HD${providerPhraseId} gratis tanpa iklan di LayarDrama.`
          : `Streaming ${dramaTitle} Episode ${epNum}${epTitleTag}${subIndoTag} HD${providerPhraseId} gratis tanpa iklan di LayarDrama.`,
        en: showTotalCount
          ? `Stream ${dramaTitle} Episode ${epNum} of ${epCount}${epTitleTag} ad-free in crisp HD${providerPhraseEn} with subtitles on LayarDrama.`
          : `Stream ${dramaTitle} Episode ${epNum}${epTitleTag} ad-free in crisp HD${providerPhraseEn} with subtitles on LayarDrama.`,
        cn: showTotalCount
          ? `在 LayarDrama 免费无广告高清观看${providerLabel ? ` ${providerLabel} ` : ''}《${dramaTitle}》第${epNum}集（共${epCount}集）。`
          : `在 LayarDrama 免费无广告高清观看${providerLabel ? ` ${providerLabel} ` : ''}《${dramaTitle}》第${epNum}集。`,
        vi: showTotalCount
          ? `Xem miễn phí ${dramaTitle} Tập ${epNum}/${epCount} chuẩn HD Vietsub mượt mà tại LayarDrama.`
          : `Xem miễn phí ${dramaTitle} Tập ${epNum} chuẩn HD Vietsub mượt mà tại LayarDrama.`,
        es: showTotalCount
          ? `Ver gratis ${dramaTitle} Episodio ${epNum} de ${epCount} en calidad HD sin anuncios en LayarDrama.`
          : `Ver gratis ${dramaTitle} Episodio ${epNum} en calidad HD sin anuncios en LayarDrama.`,
        pt: showTotalCount
          ? `Assista grátis ${dramaTitle} Episódio ${epNum} de ${epCount} em HD sem anúncios no LayarDrama.`
          : `Assista grátis ${dramaTitle} Episódio ${epNum} em HD sem anúncios no LayarDrama.`,
        ko: showTotalCount
          ? `LayarDrama에서 ${dramaTitle} ${epNum}화(총 ${epCount}부작)를 선명한 HD 화질로 무료 감상하세요.`
          : `LayarDrama에서 ${dramaTitle} ${epNum}화를 선명한 HD 화질로 무료 감상하세요.`,
        ja: showTotalCount
          ? `LayarDramaで『${dramaTitle}』第${epNum}話（全${epCount}話）を高画質HDで無料視聴。`
          : `LayarDramaで『${dramaTitle}』第${epNum}話を高画質HDで無料視聴。`,
        th: showTotalCount
          ? `ดูฟรี ${dramaTitle} ตอนที่ ${epNum} จาก ${epCount} ตอน คมชัดระดับ HD ได้ที่ LayarDrama`
          : `ดูฟรี ${dramaTitle} ตอนที่ ${epNum} คมชัดระดับ HD ได้ที่ LayarDrama`,
        ar: showTotalCount
          ? `شاهد مجانًا ${dramaTitle} الحلقة ${epNum} من ${epCount} بجودة HD على LayarDrama`
          : `شاهد مجانًا ${dramaTitle} الحلقة ${epNum} بجودة HD على LayarDrama`,
        ms: showTotalCount
          ? `Tonton percuma ${dramaTitle} Episod ${epNum} daripada ${epCount} dalam kualiti HD jernih di LayarDrama.`
          : `Tonton percuma ${dramaTitle} Episod ${epNum} dalam kualiti HD jernih di LayarDrama.`,
        tl: showTotalCount
          ? `Panoorin nang libre ang ${dramaTitle} Episode ${epNum} ng ${epCount} sa malinaw na HD sa LayarDrama.`
          : `Panoorin nang libre ang ${dramaTitle} Episode ${epNum} sa malinaw na HD sa LayarDrama.`,
      };
      title = epTitleMap[lang];
      description = composeRichMetaDescription(
        input.description,
        epDescMap[lang],
        watchSuffixMap[lang]
      );
    } else {
      const topGenres = pickPrimaryGenresForTitle(dramaTitle, input.tags || []);
      title = buildDramaDetailTitle(
        lang,
        dramaTitle,
        epCount,
        topGenres,
        hasSubIndo,
        false
      );
      description = buildDramaDetailDescription(
        lang,
        dramaTitle,
        epCount,
        topGenres,
        providerLabel,
        input.description,
        hasSubIndo,
        false,
        input.seoSummaryId,
        input.status,
        {
          protagonist: input.protagonist,
          actors: input.actors,
          director: input.director,
          year: input.year,
          area: input.area,
        }
      );
    }
  } else if (input.page === 'movie') {
    const movieTitle =
      stripLeadingWatchPrefix(input.title || '') || 'Film Pilihan';
    const epCount =
      typeof input.episodeCount === 'number' && Number.isFinite(input.episodeCount) && input.episodeCount > 0
        ? Math.floor(input.episodeCount)
        : 0;
    const epNum = input.episodeNumber && input.episodeNumber >= 1 ? input.episodeNumber : 0;
    const isEpisodicWatch = epNum > 1 || (epCount > 1 && epNum >= 1);
    const hasSubIndo =
      input.hasVerifiedSubIndo === true ||
      (input.hasVerifiedSubIndo !== false && hasSubOrDubIndoLabel(movieTitle));
    const subIndoTag = hasSubIndo ? ' Sub Indo' : '';
    const providerPhraseId = providerLabel ? ` (${providerLabel})` : '';
    const providerPhraseEn = providerLabel ? ` via ${providerLabel}` : '';
    ogType = isEpisodicWatch ? 'video.episode' : 'video.other';

    if (isEpisodicWatch) {
      const showTotalCount = epCount > 1 && epCount >= epNum;
      const epCountLabel = showTotalCount ? ` (${epCount} Eps)` : '';
      const movieEpTitleMap: Record<LanguageCode, string> = {
        id: `Nonton ${movieTitle} Episode ${epNum}${subIndoTag} HD${epCountLabel} | LayarDrama`,
        en: `Watch ${movieTitle} Episode ${epNum} Ad-Free HD${epCountLabel} | LayarDrama`,
        cn: `免费观看 ${movieTitle} 第${epNum}集 高清${epCountLabel} | LayarDrama`,
        vi: `Xem Miễn Phí ${movieTitle} Tập ${epNum} HD Vietsub${epCountLabel} | LayarDrama`,
        es: `Ver Gratis ${movieTitle} Episodio ${epNum} Online HD${epCountLabel} | LayarDrama`,
        pt: `Assista ${movieTitle} Episódio ${epNum} Grátis em HD${epCountLabel} | LayarDrama`,
        ko: `무료 감상 ${movieTitle} ${epNum}화 HD${epCountLabel} | LayarDrama`,
        ja: `無料視聴 ${movieTitle} 第${epNum}話 HD${epCountLabel} | LayarDrama`,
        th: `ดูฟรี ${movieTitle} ตอนที่ ${epNum} ซับไทย HD${epCountLabel} | LayarDrama`,
        ar: `شاهد مجانًا ${movieTitle} الحلقة ${epNum} بجودة HD${epCountLabel} | LayarDrama`,
        ms: `Tonton Percuma ${movieTitle} Episod ${epNum} HD${epCountLabel} | LayarDrama`,
        tl: `Panoorin Nang Libre ${movieTitle} Episode ${epNum} HD${epCountLabel} | LayarDrama`,
      };
      const movieEpDescMap: Record<LanguageCode, string> = {
        id: `Streaming ${movieTitle} Episode ${epNum}${subIndoTag} Full HD${providerPhraseId} gratis tanpa iklan di LayarDrama.`,
        en: `Stream ${movieTitle} Episode ${epNum} ad-free in Full HD${providerPhraseEn} with subtitles on LayarDrama.`,
        cn: `在 LayarDrama 免费无广告高清在线观看《${movieTitle}》第${epNum}集。`,
        vi: `Xem miễn phí ${movieTitle} Tập ${epNum} chất lượng Full HD trên LayarDrama.`,
        es: `Ver gratis ${movieTitle} Episodio ${epNum} en Full HD con subtítulos en LayarDrama.`,
        pt: `Assista ${movieTitle} Episódio ${epNum} em Full HD com legendas no LayarDrama.`,
        ko: `LayarDrama에서 ${movieTitle} ${epNum}화를 Full HD 자막과 함께 무료 감상하세요.`,
        ja: `LayarDramaで『${movieTitle}』第${epNum}話をFull HD字幕付きで無料視聴。`,
        th: `ดูฟรี ${movieTitle} ตอนที่ ${epNum} ความคมชัด Full HD ที่ LayarDrama`,
        ar: `شاهد مجانًا ${movieTitle} الحلقة ${epNum} بجودة Full HD على LayarDrama`,
        ms: `Tonton percuma ${movieTitle} Episod ${epNum} dalam kualiti Full HD di LayarDrama.`,
        tl: `Panoorin nang libre ang ${movieTitle} Episode ${epNum} sa Full HD sa LayarDrama.`,
      };
      title = movieEpTitleMap[lang];
      description = composeRichMetaDescription(
        input.description,
        movieEpDescMap[lang],
        watchSuffixMap[lang]
      );
    } else {
      const topGenres = pickPrimaryGenresForTitle(movieTitle, input.tags || []);
      title = buildDramaDetailTitle(
        lang,
        movieTitle,
        epCount,
        topGenres,
        hasSubIndo,
        false
      );
      description = buildDramaDetailDescription(
        lang,
        movieTitle,
        epCount,
        topGenres,
        providerLabel,
        input.description,
        hasSubIndo,
        false,
        input.seoSummaryId,
        input.status,
        {
          protagonist: input.protagonist,
          actors: input.actors,
          director: input.director,
          year: input.year,
          area: input.area,
        }
      );
    }
  } else if (input.page === 'tag') {
    const tag = sanitizeMetaText(input.tag) || 'Drama';
    const tagTitleMap: Record<LanguageCode, string> = {
      id: `Tema #${tag} Drama Pendek | LayarDrama`,
      en: `#${tag} Short Dramas HD | LayarDrama`,
      cn: `#${tag} 标签话题短剧 HD | LayarDrama`,
      vi: `Chủ Đề #${tag} Phim Ngắn HD | LayarDrama`,
      es: `Tema #${tag} Dramas Cortos HD | LayarDrama`,
      pt: `Tema #${tag} Dramas Curtos em HD | LayarDrama`,
      ko: `태그 #${tag} 숏드라마 HD | LayarDrama`,
      ja: `#${tag} ショートドラマ特集 HD | LayarDrama`,
      th: `แท็ก #${tag} มินิซีรีส์ HD | LayarDrama`,
      ar: `موضوع #${tag} دراما قصيرة HD | LayarDrama`,
      ms: `Tag #${tag} Drama Pendek HD | LayarDrama`,
      tl: `Tag #${tag} Short Dramas HD | LayarDrama`,
    };
    const tagDescMap: Record<LanguageCode, string> = {
      id: `Kurasi tema & trope #${tag} lintas genre: nonton online update episode drama pendek sub Indo full episode HD terbaru di LayarDrama.`,
      en: `Curated #${tag} trope & story theme playlist to watch short drama episodes online in crisp HD with English & Sub Indo updates on LayarDrama.`,
      cn: `在 LayarDrama 免费高清浏览 #${tag} 标签话题短剧精选合集。`,
      vi: `Tuyển tập phim ngắn theo chủ đề & thẻ #${tag} cập nhật mới nhất từ 82+ nền tảng chuẩn HD.`,
      es: `Colección por tema y etiqueta #${tag} con estrenos de dramas cortos verticales de 82+ plataformas en HD.`,
      pt: `Coleção por tema e tag #${tag} com estreias de dramas curtos verticais de mais de 82 plataformas em HD.`,
      ko: `82개+ 플랫폼의 #${tag} 태그 토픽 기반 최신 세로형 숏드라마를 HD로 무료 감상하세요.`,
      ja: `82以上の配信元から厳選された#${tag}トピック＆タグ特集のショートドラマをHD画質で無料視聴。`,
      th: `รวมมินิซีรีส์แนวตั้งตามแท็ก #${tag} อัปเดตใหม่จากกว่า 82 แพลตฟอร์มในระดับ HD`,
      ar: `مجموعة مختارة من الدرامات القصيرة العمودية حسب الوسم #${tag} مع تحديثات جديدة من أكثر من 82 منصة بجودة HD`,
      ms: `Senarai main topik & tag #${tag} untuk drama pendek terkini daripada 82+ platform dalam HD.`,
      tl: `Koleksyon ng paksa at tag #${tag} para sa bagong vertical short dramas mula 82+ platforms sa HD.`,
    };
    title = tagTitleMap[lang];
    description = composeRichMetaDescription(
      input.description,
      tagDescMap[lang],
      watchSuffixMap[lang]
    );
  } else if (input.page === 'provider') {
    const rawProviderLabel = formatProviderDisplayName(input.providerName || input.title);
    const providerDisplay = sanitizeMetaText(rawProviderLabel) || 'Drama Provider';
    const providerTitleMap: Record<LanguageCode, string> = {
      id: `Nonton Drama ${providerDisplay} Sub Indo HD | LayarDrama`,
      en: `Watch ${providerDisplay} Short Dramas HD | LayarDrama`,
      cn: `免费观看 ${providerDisplay} 热门短剧在线高清 | LayarDrama`,
      vi: `Xem Miễn Phí Phim Ngắn ${providerDisplay} HD | LayarDrama`,
      es: `Ver Gratis Dramas Cortos de ${providerDisplay} HD | LayarDrama`,
      pt: `Assista Dramas Curtos de ${providerDisplay} em HD | LayarDrama`,
      ko: `무료 감상 ${providerDisplay} 숏드라마 HD 다시보기 | LayarDrama`,
      ja: `無料視聴 ${providerDisplay} ショートドラマ高画質HD | LayarDrama`,
      th: `ดูฟรีมินิซีรีส์ ${providerDisplay} ออนไลน์ HD | LayarDrama`,
      ar: `شاهد درامات ${providerDisplay} القصيرة HD مجانًا | LayarDrama`,
      ms: `Tonton Percuma Drama Pendek ${providerDisplay} HD | LayarDrama`,
      tl: `Panoorin Nang Libre ${providerDisplay} Short Dramas sa HD | LayarDrama`,
    };
    const providerDescMap: Record<LanguageCode, string> = {
      id: `Streaming drama pendek ${providerDisplay} terbaru & terpopuler sub Indo HD gratis tanpa iklan di LayarDrama. Nikmati full episode setiap hari!`,
      en: `Stream trending ${providerDisplay} vertical short dramas, top rankings, and daily full episodes free without ads in crisp HD with subtitles on LayarDrama.`,
      cn: `在 LayarDrama 免费无广告高清观看来自 ${providerDisplay} 的最新热门竖屏短剧与人气榜单剧集。`,
      vi: `Xem miễn phí bộ sưu tập phim ngắn dọc nổi bật, bảng xếp hạng và tập mới từ ${providerDisplay} chuẩn HD tại LayarDrama.`,
      es: `Ver gratis dramas cortos verticales, rankings y estrenos de ${providerDisplay} en HD en LayarDrama.`,
      pt: `Assista grátis dramas curtos verticais, rankings e estreias de ${providerDisplay} em HD no LayarDrama.`,
      ko: `LayarDrama에서 ${providerDisplay}의 최신 인기 세로형 숏드라마와 랭킹 작품을 무료 HD로 감상하세요.`,
      ja: `LayarDramaで ${providerDisplay} の人気ショートドラマ、ランキング、最新作を無料HDで楽しめます。`,
      th: `ดูฟรีคอลเลกชันมินิซีรีส์แนวตั้งยอดนิยมและตอนใหม่จาก ${providerDisplay} ระดับ HD ที่ LayarDrama`,
      ar: `شاهد مجانًا مجموعة الدرامات القصيرة العمودية الرائجة والحلقات الجديدة من ${providerDisplay} بجودة HD على LayarDrama`,
      ms: `Tonton percuma koleksi drama pendek menegak terbaik, carta dan keluaran baharu daripada ${providerDisplay} dalam HD di LayarDrama.`,
      tl: `Panoorin nang libre ang mga sikat na vertical short dramas, rankings, at bagong labas mula ${providerDisplay} sa malinaw na HD sa LayarDrama.`,
    };
    title = sanitizeMetaText(input.title) || providerTitleMap[lang];
    description = composeRichMetaDescription(
      input.description,
      providerDescMap[lang],
      watchSuffixMap[lang]
    );
  } else {
    const sectionKey =
      input.page === 'account'
        ? 'dashboard'
        : input.page ?? sectionKeyFromPathname(path);
    const sectionCopy = SECTION_SEO_COPY[lang][sectionKey] ?? SECTION_SEO_COPY.en.home;
    title = sanitizeMetaText(input.title) || sectionCopy.title;
    description = truncateMetaDescription(
      sanitizeMetaText(input.description) || sectionCopy.description,
      155
    );
    if (!input.pathname) {
      path = sectionCopy.path;
    }
  }

  const trimmedDesc = truncateMetaDescription(description, 155);
  const rawPath = path || '/';
  const [rawPathOnly, rawQuery = ''] = rawPath.split('#')[0].split('?');
  const pathWithoutQuery = rawPathOnly || '/';
  const collapsedSlashes = (
    pathWithoutQuery.startsWith('/') ? pathWithoutQuery : `/${pathWithoutQuery}`
  ).replace(/\/{2,}/g, '/');
  const baseNormalizedPath =
    collapsedSlashes.length > 1
      ? collapsedSlashes.replace(/\/+$/, '') || '/'
      : collapsedSlashes;
  let normalizedPath = baseNormalizedPath;
  if (rawQuery) {
    try {
      const qs = new URLSearchParams(rawQuery);
      if (/\/watch\//i.test(baseNormalizedPath)) {
        const epVal = Number(qs.get('ep'));
        if (Number.isFinite(epVal) && Math.floor(epVal) >= 2) {
          normalizedPath = `${baseNormalizedPath}?ep=${Math.floor(epVal)}`;
        }
      } else {
        const pageVal = Number(qs.get('page'));
        if (Number.isFinite(pageVal) && Math.floor(pageVal) >= 2) {
          normalizedPath = `${baseNormalizedPath}?page=${Math.floor(pageVal)}`;
        }
      }
    } catch {
      // Ignore malformed query string
    }
  }
  const canonicalUrl = `${origin}${normalizedPath}`;

  const langAlternates = buildLanguageAlternateUrls(canonicalUrl);
  const alternates: Record<string, string> = {
    en: langAlternates.en,
    id: langAlternates.id,
    'zh-CN': canonicalUrl,
    vi: canonicalUrl,
    es: langAlternates.es,
    pt: langAlternates.pt,
    ko: canonicalUrl,
    ja: canonicalUrl,
    th: langAlternates.th,
    ar: langAlternates.ar,
    ms: canonicalUrl,
    tl: langAlternates.tl,
    'x-default': langAlternates['x-default'],
  };

  const keywords = (() => {
    if (input.page === 'drama' || input.page === 'movie') {
      const baseTitle =
        stripLeadingWatchPrefix(input.title || '') ||
        sanitizeMetaText(input.title) ||
        (input.page === 'movie' ? 'HD Movie' : 'Short Drama');
      const epCount = Math.max(1, input.episodeCount || 1);
      const epNum =
        input.episodeNumber && input.episodeNumber >= 1
          ? Math.floor(input.episodeNumber)
          : 0;
      const cleanTags = (input.tags || [])
        .map((t) => sanitizeMetaText(t))
        .filter(Boolean)
        .slice(0, 6);

      const localizedCore: Record<LanguageCode, string[]> = {
        id: allowDefaultSubIndo
          ? [
              `${baseTitle} Sub Indo`,
              `Nonton ${baseTitle} Online`,
              `Sinopsis ${baseTitle}`,
              `Daftar Episode ${baseTitle}`,
              `Streaming Drama ${baseTitle}`,
              ...(input.page === 'movie'
                ? [
                    `Nonton Film ${baseTitle} Sub Indo`,
                    'Streaming Film HD Gratis',
                  ]
                : [
                    'Nonton Drama Pendek Sub Indo',
                    'Streaming Drama Sub Indo',
                    'Short Drama Sub Indo',
                    'Watch Short Drama Online',
                  ]),
              'LayarDrama',
            ]
          : [
              `Nonton ${baseTitle} Online`,
              `Sinopsis ${baseTitle}`,
              `Daftar Episode ${baseTitle}`,
              `Streaming Drama ${baseTitle}`,
              ...(input.page === 'movie'
                ? [
                    `Nonton Film ${baseTitle} HD`,
                    'Streaming Film HD Gratis',
                  ]
                : [
                    'Nonton Drama Pendek HD',
                    'Streaming Drama HD',
                    'Watch Short Drama Online',
                  ]),
              'LayarDrama',
            ],
        en: [
          `${baseTitle} Short Drama`,
          `Watch ${baseTitle} Online`,
          `${baseTitle} Episodes`,
          ...(allowDefaultSubIndo ? [`${baseTitle} Sub Indo`] : []),
          `${baseTitle} Synopsis`,
          `${baseTitle} HD`,
          ...(input.page === 'movie'
            ? [
                `Watch ${baseTitle} Full Movie HD`,
                'Free Asian Movies HD',
                ...(allowDefaultSubIndo ? ['Nonton Film Sub Indo HD'] : ['Streaming Film HD']),
              ]
            : [
                'Watch Short Drama Online',
                'Short Drama Full Episode',
                ...(allowDefaultSubIndo ? ['Drama Pendek Sub Indo'] : ['Drama Pendek HD']),
                'Nonton Drama Pendek Online',
                'Chinese Short Drama HD',
                'Asian Mini Series Online',
              ]),
          'Ad-Free HD Streaming',
        ],
        cn: [
          `${baseTitle} 短剧`,
          `免费观看 ${baseTitle}`,
          `${baseTitle} 剧情简介`,
          `${baseTitle} 高清全集`,
          '在线短剧免费看',
          '竖屏短剧高清',
        ],
        vi: [
          `${baseTitle} Vietsub`,
          `Xem ${baseTitle} Vietsub HD`,
          `Tóm tắt ${baseTitle}`,
          `${baseTitle} Trọn Bộ`,
          'Phim Ngắn Trung Quốc',
          'Xem Phim HD Miễn Phí',
        ],
        es: [
          `${baseTitle} Sub Español`,
          `Ver ${baseTitle} Sub Español`,
          `Sinopsis ${baseTitle}`,
          `${baseTitle} Capítulos Completos`,
          'Dramas Cortos HD',
          'Ver Series Asiáticas Gratis',
        ],
        pt: [
          `${baseTitle} Legendado em Português`,
          `Assistir ${baseTitle} Legendado`,
          `Sinopse ${baseTitle}`,
          `${baseTitle} Episódios Completos`,
          'Dramas Curtos em HD',
          'Assistir Séries Asiáticas Grátis',
        ],
        ko: [
          `${baseTitle} 숏드라마`,
          `${baseTitle} 무료 다시보기`,
          `${baseTitle} 줄거리`,
          `${baseTitle} 전편 HD`,
          '숏드라마 무료 감상',
        ],
        ja: [
          `${baseTitle} ショートドラマ`,
          `${baseTitle} 無料視聴`,
          `${baseTitle} あらすじ`,
          `${baseTitle} 全話 HD`,
          'ショートドラマ無料',
        ],
        th: [
          `${baseTitle} ซับไทย`,
          `ดู ${baseTitle} ซับไทย HD`,
          `${baseTitle} ครบทุกตอน`,
          'มินิซีรีส์ออนไลน์ฟรี',
        ],
        ar: [
          `${baseTitle} مترجم عربي`,
          `شاهد ${baseTitle} مترجم HD`,
          `${baseTitle} كامل الحلقات`,
          'دراما قصيرة أونلاين مجانًا',
        ],
        ms: [
          `${baseTitle} Sari Kata Melayu`,
          `Tonton ${baseTitle} Sari Kata Melayu`,
          `${baseTitle} Episod Penuh HD`,
          'Drama Pendek HD',
        ],
        tl: [
          `${baseTitle} Full Episodes`,
          `Panoorin ${baseTitle} Full Episodes`,
          `${baseTitle} Tagalog Sub HD`,
          'Vertical Short Dramas',
        ],
      };

      const rawCandidates: string[] = [
        baseTitle,
        ...(localizedCore[lang] || localizedCore.en),
        ...(epNum > 1 ? [`${baseTitle} Episode ${epNum}`] : []),
        ...(epCount > 1
          ? [
              lang === 'id'
                ? `${baseTitle} ${epCount} Episode`
                : `${baseTitle} ${epCount} Episodes`,
              lang === 'id'
                ? allowDefaultSubIndo
                  ? `${baseTitle} Full ${epCount} Episode Sub Indo`
                  : `${baseTitle} Full ${epCount} Episode HD`
                : `${baseTitle} All ${epCount} Episodes`,
            ]
          : []),
        ...(providerLabel
          ? [
              providerLabel,
              `${baseTitle} ${providerLabel}`,
              lang === 'id'
                ? allowDefaultSubIndo
                  ? `Nonton ${providerLabel} Sub Indo`
                  : `Nonton ${providerLabel} HD`
                : `Watch ${providerLabel} Dramas`,
            ]
          : []),
        ...cleanTags,
        ...cleanTags.slice(0, 3).map((tg) =>
          lang === 'id'
            ? allowDefaultSubIndo
              ? `Drama Pendek ${tg} Sub Indo`
              : `Drama Pendek ${tg} HD`
            : `${tg} Short Drama`
        ),
        ...cleanTags.slice(0, 2).map((tg) => `${baseTitle} ${tg}`),
        ...(input.keywords || []).map((k) => sanitizeMetaText(k)),
        `LayarDrama ${baseTitle}`,
        'LayarDrama',
        'layar-drama.xyz',
      ];

      const seen = new Set<string>();
      const deduped: string[] = [];
      for (const candidate of rawCandidates) {
        if (!candidate) continue;
        const norm = candidate.toLowerCase();
        if (seen.has(norm)) continue;
        seen.add(norm);
        deduped.push(candidate);
        if (deduped.length >= 28) break;
      }
      return deduped.join(', ');
    }

    if (input.page === 'tag') {
      const tagLabel = sanitizeMetaText(input.tag) || 'Drama';
      return (
        input.keywords && input.keywords.length > 0
          ? input.keywords
          : lang === 'id'
          ? [
              `tag #${tagLabel}`,
              `topik drama ${tagLabel}`,
              `trope ${tagLabel} sub Indo`,
              `tema cerita ${tagLabel}`,
              `nonton online drama pendek ${tagLabel}`,
              `${tagLabel} short drama full episode`,
              `update episode ${tagLabel}`,
              'LayarDrama',
              'layar-drama.xyz',
            ]
          : [
              `#${tagLabel} tag`,
              `${tagLabel} drama trope`,
              `${tagLabel} theme playlist`,
              `watch ${tagLabel} short drama online`,
              `drama pendek ${tagLabel} sub Indo`,
              `fresh ${tagLabel} short drama episodes`,
              'LayarDrama',
              'layar-drama.xyz',
            ]
      )
        .filter(Boolean)
        .join(', ');
    }

    return (
      input.keywords && input.keywords.length > 0
        ? input.keywords
        : input.page === 'providers'
        ? [
            'LayarDrama Providers',
            'DramaBox V2',
            'MeloLo V2',
            'NetShort',
            'ReelShort V2',
            lang === 'id'
              ? 'Daftar Platform Drama Pendek Sub Indo'
              : 'Short Drama Streaming Providers',
            'short drama platforms',
            'layar-drama.xyz',
          ]
        : input.page === 'account' ||
          input.page === 'dashboard' ||
          input.page === 'watchlist'
        ? [
            'LayarDrama Account',
            lang === 'id'
              ? 'Riwayat Tontonan LayarDrama'
              : 'Watch History & Watchlist',
            'LayarDrama Watchlist',
            'layar-drama.xyz',
          ]
        : [
            'LayarDrama',
            'layar-drama.xyz',
            lang === 'id' ? 'Nonton Drama Pendek' : 'Watch Short Dramas',
            lang === 'id' ? 'Streaming Drama Sub Indo' : 'Drama Pendek Sub Indo',
            lang === 'id' ? 'Short Drama Sub Indo' : 'Watch Short Drama Online',
            lang === 'id' ? 'Nonton Online Full Episode' : 'Asian Series Full Episodes HD',
            lang === 'id' ? 'Sinopsis & Episode Lengkap' : 'Chinese & Korean Short Dramas',
            lang === 'id' ? 'Drama China & Korea' : 'Ad-Free Streaming',
            'DramaBox V2',
            'NetShort',
            'MeloLo V2',
          ]
    )
      .filter(Boolean)
      .join(', ');
  })();

  const isLocalOrigin = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(
    origin
  );
  const effectiveOrigin = !isLocalOrigin
    ? origin.replace(/^http:\/\//i, 'https://')
    : origin;
  const ogOrigin = isLocalOrigin ? DEFAULT_SITE_ORIGIN : effectiveOrigin;

  const isDetailFallbackOg =
    isDetailPage &&
    (!input.image || /\/og-image\.jpg(?:\?|#|$)/i.test(input.image));

  const ogImageUrl = isDetailFallbackOg
    ? `${effectiveOrigin}/og-image.jpg`
    : input.directImageUrl
    ? String(input.image)
    : buildOgImageEndpointUrl(
        input.image || '/og-image.jpg',
        effectiveOrigin,
        title
      );
  const ogSecureUrl = !ogImageUrl
    ? ''
    : ogImageUrl.startsWith('https://')
    ? ogImageUrl
    : ogImageUrl.startsWith(`${origin}/`) && !ogOrigin.startsWith('http://')
    ? `${ogOrigin}${ogImageUrl.slice(origin.length)}`
    : ogImageUrl.replace(/^http:\/\//i, 'https://');

  const ogImages: OpenGraphImageMeta[] = ogImageUrl
    ? [
        {
          url: ogImageUrl,
          secureUrl: ogSecureUrl,
          ...(isDetailPage && !isDetailFallbackOg ? {} : { width: 1200, height: 630 }),
          type: 'image/jpeg',
          alt: input.imageAlt || title,
        },
      ]
    : [];

  return {
    title,
    description: trimmedDesc,
    keywords,
    htmlLang: meta.htmlLang,
    ogLocale: meta.ogLocale,
    inLanguage: meta.htmlLang,
    canonicalUrl,
    image: ogImageUrl,
    alternates,
    openGraph: {
      siteName: 'LayarDrama',
      locale: meta.ogLocale,
      type: ogType,
      title,
      description: trimmedDesc,
      url: canonicalUrl,
      image: ogImageUrl,
      images: ogImages,
    },
    twitter: {
      card: 'summary_large_image',
      title,
      description: trimmedDesc,
      image: ogImageUrl,
    },
  };
}

export function formatEpisodeNumberLabel(
  episodeNumber: number,
  t: Pick<Translations, 'detail'>,
  language: LanguageCode
): string {
  const safeEp = Math.max(1, Math.floor(Number(episodeNumber) || 1));
  if (language === 'cn') return `第 ${safeEp} ${t.detail.episodeUnit}`;
  if (language === 'ja') return `第${safeEp}${t.detail.episodeUnit}`;
  if (language === 'ko') return `${safeEp}${t.detail.episodeUnit}`;
  return `${t.detail.episodeShort} ${safeEp}`;
}

export function getLocalizedSubMenuLabel(
  slug: string,
  t: Pick<Translations, 'subMenu'>,
  fallback?: string
): string {
  const items = t.subMenu?.items as Record<string, string> | undefined;
  return items?.[slug] || fallback || slug;
}


