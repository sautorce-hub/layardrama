import type { ProviderName } from '../types/drama';

export const ANIME_ONLY_PROVIDERS: ProviderName[] = [
  'Bstation',
  'Anichin',
  'DonghuaQueen',
  'Samehadaku',
  'AnimeX',
];

export const KOREAN_DRAMA_PROVIDERS: ProviderName[] = [
  'DrakorID',
  'Vigloo',
  'DramaQueen',
];

export const KOREAN_KEYWORDS: string[] = [
  'korea',
  'korean',
  'k-drama',
  'kdrama',
  'drakor',
  'seoul',
  'joseon',
  'busan',
  'chaebol',
];

export const CHINESE_DRAMA_PROVIDERS: ProviderName[] = [
  'DrachinReborn',
  'DramaBoxV2',
  'MeloLoV2',
  'NetShort',
  'WeTV',
  'AnyReel',
  'GoodShort',
  'FreeReels',
  'FlickReels',
  'DramaWave',
  'ShortMaxV2',
  'ReelShortV2',
  'iQIYI',
  'HuangDou',
  'DynastyShorts',
  'PetaDrama',
  'DramaOra',
  'MeloShort',
  'RadReels',
  'DramaVerse',
  'KalosTV',
  'StardustTV',
  'StarShort',
  'DramaBite',
  'LoveShots',
  'MyDrama',
  'ShotShort',
  'MoboReels',
  'BlinkDrama',
  'CubeTV',
  'FlareFlow',
  'FunDrama',
  'FreeShort',
  'ToonShort',
  'HappyShort',
  'DramaDash',
  'StoryReelV2',
  'VibeShortV2',
  'FlexTV',
  'DotDrama',
  'iDramaV2',
  'JoyReels',
  'SodaReels',
  'BonusTV',
  'AudioToon',
  'Playlet',
  'MomeShort',
  'StoReel',
  'MyMuse',
  'MoreShort',
  'DramaRush',
  'Shortswave',
  'Relala',
  'SixthShort',
  'SnackShort',
  'Soreel',
  'StarReel',
  'StoryGo',
  'MiniShort',
  'Shorten',
  'Velolo',
  'ReelPine',
  'DramaShorts',
  'TallFlix',
  'Qlax',
  'ZebraShort',
  'ReelLife',
  'WinkNovel',
];

export const SHORT_FILM_PROVIDERS: ProviderName[] = [
  'iQIYI',
  'JoyReels',
  'LupaCine',
  'LuziCine',
  'Ansflix',
  'Shortical',
  'MicroDrama',
  'MiniShort',
  'DramaShorts',
  'TallFlix',
  'Playlet',
  'DramaBite',
  'ReelLife',
  'DramaBoxV2',
  'NetShort',
  'FreeShort',
];

export type LandingSpecialFeedKind =
  | 'korean'
  | 'chinese'
  | 'film'
  | 'synopsis'
  | 'drama';

export interface ProgrammaticFaqItem {
  q: string;
  a: string;
}

export interface ProgrammaticLandingConfig {
  slug: string;
  label: string;
  basePath: 'genre' | 'tag' | 'category' | 'sub-menu';
  canonicalPath: string;
  routeKindLabel: string;
  h1: string;
  title: string;
  description: string;
  keywords: string;
  intro: string;
  longDescription: string;
  filter: {
    genre?: string;
    status?: 'all' | 'Ongoing' | 'Completed';
    sort?: 'popular' | 'rating' | 'newest';
    q?: string;
    providers?: ProviderName[];
    excludeProviders?: ProviderName[];
    keywordsAny?: string[];
    specialFeedKind?: LandingSpecialFeedKind;
    requireSynopsis?: boolean;
  };
  searchFallbackQuery: string;
  relatedSlugs: Array<{ path: string; label: string }>;
  faqs: ProgrammaticFaqItem[];
}

export interface ProviderSeoLandingConfig {
  provider: string;
  displayName: string;
  h1: string;
  intro: string;
  longDescription: string;
  faqs: ProgrammaticFaqItem[];
  relatedGenres: Array<{ path: string; label: string }>;
}

export interface CuratedLandingPreset {
  slug: string;
  label: string;
  preferredBasePath?: 'genre' | 'category' | 'sub-menu';
  h1: string;
  h1Id?: string;
  title: string;
  titleId?: string;
  genreTitle?: string;
  description: string;
  descriptionId?: string;
  intro: string;
  introId?: string;
  genre?: string;
  status?: 'all' | 'Ongoing' | 'Completed';
  sort?: 'popular' | 'rating' | 'newest';
  q?: string;
  providers?: ProviderName[];
  excludeProviders?: ProviderName[];
  keywordsAny?: string[];
  specialFeedKind?: LandingSpecialFeedKind;
  requireSynopsis?: boolean;
  searchFallbackQuery: string;
  keywords: string[];
}

const BASE_CURATED_PROGRAMMATIC_PAGES: CuratedLandingPreset[] = [
  {
    slug: 'ceo',
    label: 'CEO Dramas',
    h1: 'Best CEO Vertical Short Dramas Online in HD',
    title: 'Genre CEO Dramas — Watch Free Best Short Series HD | LayarDrama',
    description:
      'Explore the CEO genre catalog: trending boss romances, secret tycoons, and office power-couple vertical short dramas in HD on LayarDrama.',
    intro:
      'Discover binge-worthy CEO short dramas featuring dominant tech moguls, contract marriages, hidden identities, and unforgettable boardroom twists across 82+ global platforms.',
    genre: 'CEO',
    sort: 'popular',
    searchFallbackQuery: 'CEO',
    keywords: ['CEO short drama', 'watch free CEO series online', 'dominating boss romance', 'vertical CEO drama'],
  },
  {
    slug: 'romance',
    label: 'Romance',
    h1: 'Top Romance Vertical Short Dramas & Love Stories',
    title: 'Genre Romance — Watch Free Top Love Stories HD | LayarDrama',
    description:
      'Browse the Romance genre directory featuring second-chance love stories, sweet crushes, and flash marriage vertical dramas in HD on LayarDrama.',
    intro:
      'Explore heartwarming first loves, whirlwind flash marriages, and passionate reunion mini-series crafted in crisp 9:16 vertical cinema quality with English and Indonesian subtitles.',
    genre: 'Romance',
    sort: 'popular',
    searchFallbackQuery: 'Romance',
    keywords: ['romance short drama', 'watch free love stories online', 'Asian romance mini series', 'sweet vertical drama'],
  },
  {
    slug: 'billionaire',
    label: 'Billionaire',
    h1: 'Trending Billionaire Short Dramas & Secret Heir Series',
    title: 'Genre Billionaire — Watch Free Secret Heir Dramas HD | LayarDrama',
    description:
      'Explore the Billionaire genre hub for undercover tycoon sagas, luxury heiress twists, and secret empire short dramas in HD on LayarDrama.',
    intro:
      'Watch underdog heroes reveal secret multi-billion empires and humble brides marry into the world’s wealthiest families—updated daily with fast episode streaming.',
    genre: 'Billionaire',
    sort: 'popular',
    searchFallbackQuery: 'Billionaire',
    keywords: ['billionaire short drama', 'secret billionaire series', 'tycoon romance drama', 'wealthy heir mini series'],
  },
  {
    slug: 'revenge',
    label: 'Revenge',
    h1: 'Best Revenge & Rebirth Short Dramas Online',
    title: 'Genre Revenge & Rebirth — Watch Free Short Dramas HD | LayarDrama',
    description:
      'Stream the Revenge genre catalog packed with betrayal payback arcs, reborn heiresses, and high-stakes time-loop thrillers in HD on LayarDrama.',
    intro:
      'Experience gripping payback plots, reborn heiresses reclaiming their destiny, and poetic justice delivered minute-by-minute in sharp HD vertical episodes.',
    genre: 'Revenge',
    sort: 'popular',
    searchFallbackQuery: 'Revenge',
    keywords: ['revenge short drama', 'rebirth drama series', 'betrayal payback drama', 'watch free revenge mini series'],
  },
  {
    slug: 'fantasy',
    label: 'Fantasy',
    h1: 'Fantasy, Cultivation & Supernatural Short Dramas',
    title: 'Genre Fantasy & Cultivation — Watch Free Dramas HD | LayarDrama',
    description:
      'Dive into the Fantasy genre catalog with immortal cultivation, dragon gods, time travel, and supernatural romance mini-series on LayarDrama.',
    intro:
      'Step into worlds of immortal masters, hidden dragon kings, mythical systems, and supernatural romance with seamless multi-provider HD playback.',
    genre: 'Fantasy',
    sort: 'popular',
    searchFallbackQuery: 'Fantasy',
    keywords: ['fantasy short drama', 'immortal cultivation series', 'dragon king drama', 'supernatural vertical drama'],
  },
  {
    slug: 'historical',
    label: 'Historical',
    h1: 'Historical Palace & Royal Dynasty Short Dramas',
    title: 'Genre Historical Palace — Watch Free Costume Dramas | LayarDrama',
    description:
      'Explore the Historical genre collection of royal palace intrigue, emperor romance, and ancient dynasty costume short dramas in HD on LayarDrama.',
    intro:
      'Immerse yourself in royal court rivalries, noble generals, and forbidden palace love stories rendered with rich period costumes and dramatic cliffhangers.',
    genre: 'Historical',
    sort: 'popular',
    searchFallbackQuery: 'Historical',
    keywords: ['historical short drama', 'palace intrigue series', 'ancient costume mini drama', 'empress romance'],
  },
  {
    slug: 'action',
    label: 'Action',
    h1: 'Action, Martial Arts & Undercover Agent Short Dramas',
    title: 'Genre Action & Martial Arts — Watch Free Series HD | LayarDrama',
    description:
      'Watch the Action genre lineup of martial arts masters, special forces heroes, and undercover bodyguard vertical short dramas in HD on LayarDrama.',
    intro:
      'High-impact choreography, fearless lone warriors, and covert protectors defending those they love across explosive short-form episodes.',
    genre: 'Action',
    sort: 'popular',
    searchFallbackQuery: 'Action',
    keywords: ['action short drama', 'martial arts mini series', 'undercover hero drama', 'bodyguard short drama'],
  },
  {
    slug: 'dubbed',
    label: 'Dubbed Series',
    h1: 'English & Multi-Language Dubbed Short Dramas',
    title: 'Genre Dubbed Series — Watch Free Voiceover Dramas HD | LayarDrama',
    description:
      'Browse the Dubbed genre catalog featuring clear voiceovers and synchronized subtitles across top Asian short-drama platforms on LayarDrama.',
    intro:
      'Prefer hands-free bingeing? Browse full-season dubbed short dramas ready for instant vertical playback without missing a single line of dialogue.',
    genre: 'Dubbed',
    sort: 'popular',
    searchFallbackQuery: 'Dubbed',
    keywords: ['dubbed short drama', 'English dubbed mini series', 'voiceover vertical drama'],
  },
  {
    slug: 'ceo-romance',
    label: 'CEO Romance',
    h1: 'Best CEO Romance Short Dramas & Contract Marriage Hits',
    title: 'Genre CEO Romance — Watch Free Boss Love Series HD | LayarDrama',
    description:
      'Watch top-rated CEO Romance genre vertical short dramas, cold boss falls first tropes, and secret office love stories in HD on LayarDrama.',
    intro:
      'From icy billionaires falling head-over-heels to whirlwind contract marriages turned real love, stream the most popular CEO romance short dramas in one curated hub.',
    genre: 'CEO',
    q: 'Romance',
    sort: 'popular',
    searchFallbackQuery: 'CEO Romance',
    keywords: ['CEO romance drama', 'cold boss love story', 'contract marriage short drama'],
  },
  {
    slug: 'billionaire-revenge',
    label: 'Billionaire Revenge',
    h1: 'Billionaire Revenge & Hidden Identity Payback Dramas',
    title: 'Genre Billionaire Revenge — Watch Free Payback Hits | LayarDrama',
    description:
      'Watch explosive Billionaire Revenge genre short dramas where underestimated heirs expose traitors and reclaim their empire in HD on LayarDrama.',
    intro:
      'Nothing beats the moment a disguised tycoon drops the mask. Explore top billionaire revenge mini-series packed with high-society karma and fast-paced cliffhangers.',
    genre: 'Revenge',
    q: 'Billionaire',
    sort: 'popular',
    searchFallbackQuery: 'Billionaire Revenge',
    keywords: ['billionaire revenge drama', 'hidden identity tycoon', 'payback short series'],
  },
  {
    slug: 'hidden-identity-ceo',
    label: 'Hidden Identity CEO',
    h1: 'Hidden Identity CEO & Undercover Tycoon Short Dramas',
    title: 'Genre Hidden Identity CEO — Undercover Tycoon HD | LayarDrama',
    description:
      'Watch undercover billionaire and Hidden Identity CEO genre vertical short dramas in HD with instant episode streaming on LayarDrama.',
    intro:
      'Disguised as delivery drivers, interns, or humble spouses—discover fan-favorite hidden identity CEO dramas that deliver unforgettable reveal scenes.',
    genre: 'CEO',
    q: 'Secret',
    sort: 'popular',
    searchFallbackQuery: 'Secret CEO',
    keywords: ['hidden identity CEO', 'undercover billionaire drama', 'secret boss short series'],
  },
  {
    slug: 'flash-marriage-romance',
    label: 'Flash Marriage Romance',
    h1: 'Flash Marriage & Instant Husband Romance Short Dramas',
    title: 'Genre Flash Marriage — Instant Husband Romance HD | LayarDrama',
    description:
      'Watch trending Flash Marriage Romance genre short dramas where strangers wed overnight and discover unexpected love and wealth on LayarDrama.',
    intro:
      'Spontaneous courthouse weddings, secret billionaire grooms, and heartwarming slow-burn affection—binge complete flash marriage short dramas in HD.',
    genre: 'Romance',
    q: 'Marriage',
    sort: 'popular',
    searchFallbackQuery: 'Marriage',
    keywords: ['flash marriage drama', 'contract wife romance', 'secret husband short drama'],
  },
  {
    slug: 'completed-ceo-romance',
    label: 'Completed CEO Romance',
    h1: 'Completed CEO Romance Short Dramas (Full Seasons)',
    title: 'Genre Completed CEO Romance — Watch Full Seasons | LayarDrama',
    description:
      'Watch completed CEO Romance genre short dramas from Episode 1 to the finale with zero waiting on LayarDrama.',
    intro:
      'Binge finished CEO romance seasons start-to-finish without cliffhanger delays. Every series here includes full completed episode arcs ready to stream.',
    genre: 'CEO',
    status: 'Completed',
    sort: 'rating',
    searchFallbackQuery: 'CEO',
    keywords: ['completed CEO drama', 'finished romance mini series', 'binge full short drama'],
  },
  {
    slug: 'completed-short-dramas',
    label: 'Completed Full Series',
    h1: 'Completed Vertical Short Dramas — Watch Free Full Seasons',
    title: 'Genre Completed Series — Watch Free Full Seasons | LayarDrama',
    description:
      'Watch 100% completed vertical short drama series from premiere to finale in crisp HD across 82+ platforms on LayarDrama.',
    intro:
      'Skip the wait for weekly updates. Browse full-length completed short drama seasons sorted by top viewer ratings and ready for marathon streaming.',
    status: 'Completed',
    sort: 'popular',
    searchFallbackQuery: 'Complete',
    keywords: ['completed short dramas', 'full season vertical series', 'watch free finished mini drama'],
  },
  {
    slug: 'top-rated-romance',
    label: 'Top Rated Romance',
    h1: 'Highest Rated Romance Short Dramas of 2026',
    title: 'Genre Top Rated Romance — Best Love Mini-Series | LayarDrama',
    description:
      'Watch the highest-rated Romance genre short dramas loved by global viewers—handpicked emotional hits in crisp HD on LayarDrama.',
    intro:
      'Curated by viewer ratings and repeat replays, these top-rated romance short dramas deliver unforgettable chemistry, sharp pacing, and high production value.',
    genre: 'Romance',
    sort: 'rating',
    searchFallbackQuery: 'Love',
    keywords: ['top rated romance drama', 'best love mini series', 'highest rated short drama'],
  },
  {
    slug: 'rebirth-revenge',
    label: 'Rebirth & Time-Loop',
    h1: 'Rebirth & Second-Chance Revenge Short Dramas',
    title: 'Genre Rebirth & Time-Loop — Second-Chance Dramas | LayarDrama',
    description:
      'Watch reborn heiress and second-chance time-travel Rebirth genre short dramas where heroes rewrite fate in HD on LayarDrama.',
    intro:
      'Sent back in time after a tragic betrayal, watch fierce protagonists outsmart schemers, protect loved ones, and rise to the top.',
    genre: 'Revenge',
    q: 'Rebirth',
    sort: 'popular',
    searchFallbackQuery: 'Rebirth',
    keywords: ['rebirth short drama', 'reborn heiress revenge', 'time travel payback series'],
  },
  {
    slug: 'royal-palace-drama',
    label: 'Royal Palace & Empress',
    h1: 'Royal Palace, Empress & Court Intrigue Short Dramas',
    title: 'Genre Royal Palace & Empress — Watch Free Dramas HD | LayarDrama',
    description:
      'Watch imperial palace intrigue, strong empress comebacks, and royal romance vertical short dramas in HD on LayarDrama.',
    intro:
      'Enter opulent imperial courts filled with strategic alliances, forbidden royal love, and dramatic throne room reversals.',
    genre: 'Historical',
    q: 'Royal',
    sort: 'popular',
    searchFallbackQuery: 'Queen',
    keywords: ['royal palace drama', 'empress short drama', 'imperial court mini series'],
  },
  {
    slug: 'best-vertical-short-dramas',
    label: 'Best Vertical Dramas',
    h1: 'Best Vertical Short Dramas & Viral Mini-Series Worldwide',
    title: 'Genre Best Vertical Dramas — Viral Short Series HD | LayarDrama',
    description:
      'Watch the most-watched vertical 9:16 short dramas trending globally across DramaBox V2, NetShort, ReelShort V2, and 79+ platforms on LayarDrama.',
    intro:
      'Your global gateway to the top vertical micro-dramas taking over mobile screens—ranked by real-time views, completion rates, and audience ratings.',
    sort: 'popular',
    searchFallbackQuery: 'Love',
    keywords: ['best vertical dramas', 'viral short dramas', 'micro drama streaming', 'top mini series'],
  },
];

export const KEYWORD_SUBMENU_PAGES: CuratedLandingPreset[] = [
  {
    slug: 'drama-china-terbaru',
    label: 'Drama China Terbaru',
    preferredBasePath: 'sub-menu',
    titleId: 'Drama China Terbaru Sub Indo HD — Nonton Online | LayarDrama',
    title: 'Drama China Terbaru — Latest Chinese Short Dramas | LayarDrama',
    genreTitle: 'Koleksi Drama China Terbaru Sub Indo HD | LayarDrama',
    h1Id: 'Drama China Terbaru — Koleksi Short Drama Mandarin Sub Indo HD',
    h1: 'Drama China Terbaru — Latest Chinese Vertical Short Dramas HD',
    descriptionId:
      'Nonton drama china terbaru sub Indo gratis kualitas HD di LayarDrama. Update harian serial pendek Mandarin penuh episode tanpa iklan.',
    description:
      'Watch Drama China Terbaru (latest Chinese short dramas) with Indonesian and English subtitles in crisp vertical HD on LayarDrama.',
    introId:
      'Temukan koleksi drama china terbaru sub Indo dengan alur cerita cepat, romansa CEO, kisah pewaris rahasia, dan rilis harian dari berbagai platform populer.',
    intro:
      'Discover Drama China Terbaru featuring daily Chinese vertical short dramas, contract marriages, and hidden billionaire twists in HD.',
    sort: 'newest',
    providers: CHINESE_DRAMA_PROVIDERS,
    excludeProviders: ['DrakorID', 'Vigloo', 'DramaQueen', ...ANIME_ONLY_PROVIDERS],
    specialFeedKind: 'chinese',
    searchFallbackQuery: 'CEO',
    keywords: [
      'drama china terbaru',
      'nonton drama china terbaru sub indo',
      'short drama mandarin terbaru',
      'streaming drama china hd',
    ],
  },
  {
    slug: 'drama-korea-terbaru',
    label: 'Drama Korea Terbaru',
    preferredBasePath: 'sub-menu',
    titleId: 'Drama Korea Terbaru Sub Indo HD — Streaming Gratis | LayarDrama',
    title: 'Drama Korea Terbaru — Latest Korean Short Dramas | LayarDrama',
    genreTitle: 'Koleksi Drama Korea Terbaru Sub Indo HD | LayarDrama',
    h1Id: 'Drama Korea Terbaru — Serial Pendek & K-Drama Pilihan Sub Indo',
    h1: 'Drama Korea Terbaru — Trending Korean Short Dramas & Mini-Series',
    descriptionId:
      'Streaming drama korea terbaru sub Indo HD gratis di LayarDrama. Temukan K-drama pendek romantis, balas dendam, dan cerita seru setiap hari.',
    description:
      'Stream Drama Korea Terbaru (latest Korean short dramas) with crisp HD video and multi-language subtitles ad-free on LayarDrama.',
    introId:
      'Nikmati pilihan drama korea terbaru sub Indo dengan episode ringkas penuh emosi, akting memikat, dan kualitas streaming HD yang lancar.',
    intro:
      'Watch Drama Korea Terbaru with crisp vertical framing, fast-paced romance, and emotional K-drama mini-series updated daily.',
    sort: 'newest',
    providers: KOREAN_DRAMA_PROVIDERS,
    excludeProviders: ['DramaBoxV2', 'DrachinReborn', ...ANIME_ONLY_PROVIDERS],
    keywordsAny: KOREAN_KEYWORDS,
    specialFeedKind: 'korean',
    searchFallbackQuery: 'Korea',
    keywords: [
      'drama korea terbaru',
      'streaming drama korea terbaru sub indo',
      'k-drama pendek hd',
      'nonton drama korea online',
    ],
  },
  {
    slug: 'nonton-film-pendek-online',
    label: 'Nonton Film Pendek Online',
    preferredBasePath: 'sub-menu',
    titleId: 'Nonton Film Pendek Online Gratis HD Sub Indo | LayarDrama',
    title: 'Nonton Film Pendek Online — Stream Short Films HD | LayarDrama',
    genreTitle: 'Katalog Nonton Film Pendek Online HD | LayarDrama',
    h1Id: 'Nonton Film Pendek Online — Streaming Vertikal HD Sub Indo',
    h1: 'Nonton Film Pendek Online — Free HD Vertical Short Films',
    descriptionId:
      'Nonton film pendek online gratis tanpa iklan di LayarDrama. Koleksi micro-drama dan film pendek sub Indo kualitas HD siap tonton di ponsel maupun desktop.',
    description:
      'Nonton Film Pendek Online free in Full HD on LayarDrama—instant streaming of vertical mini-movies and short dramas with subtitles.',
    introId:
      'Akses katalog lengkap untuk nonton film pendek online secara instan dengan pemutar adaptif 9:16, dukungan subtitle Indonesia, dan progres tontonan tersimpan.',
    intro:
      'Stream Nonton Film Pendek Online instantly in crisp vertical theater or full-screen cinema mode with multi-language subtitles.',
    sort: 'popular',
    providers: SHORT_FILM_PROVIDERS,
    excludeProviders: ANIME_ONLY_PROVIDERS,
    keywordsAny: ['film', 'movie', 'short film', 'film pendek', 'mini-movie', 'cinema'],
    specialFeedKind: 'film',
    searchFallbackQuery: 'Love',
    keywords: [
      'nonton film pendek online',
      'film pendek sub indo gratis',
      'streaming film pendek hd',
      'micro drama online',
    ],
  },
  {
    slug: 'sinopsis-drama-pendek',
    label: 'Sinopsis Drama Pendek',
    preferredBasePath: 'sub-menu',
    titleId: 'Sinopsis Drama Pendek Lengkap & Daftar Episode | LayarDrama',
    title: 'Sinopsis Drama Pendek — Story Summaries & Guides | LayarDrama',
    genreTitle: 'Panduan Sinopsis Drama Pendek Lengkap | LayarDrama',
    h1Id: 'Sinopsis Drama Pendek — Ringkasan Cerita & Panduan Episode',
    h1: 'Sinopsis Drama Pendek — Complete Story Synopses & Episodes',
    descriptionId:
      'Baca sinopsis drama pendek lengkap sebelum menonton di LayarDrama. Tersedia ringkasan alur cerita, jumlah episode, dan tautan streaming sub Indo HD.',
    description:
      'Read complete Sinopsis Drama Pendek story summaries, character previews, and full episode guides before streaming on LayarDrama.',
    introId:
      'Jelajahi halaman sinopsis drama pendek yang merangkum konflik utama, daftar episode, dan detail pemeran sebelum Anda mulai menonton episode pertama.',
    intro:
      'Explore Sinopsis Drama Pendek with concise story overviews, verified episode counts, and direct links to every episode.',
    sort: 'popular',
    excludeProviders: ANIME_ONLY_PROVIDERS,
    requireSynopsis: true,
    specialFeedKind: 'synopsis',
    searchFallbackQuery: 'Romance',
    keywords: [
      'sinopsis drama pendek',
      'ringkasan cerita drama pendek',
      'daftar episode drama sub indo',
      'alur cerita short drama',
    ],
  },
  {
    slug: 'drama-romantis-pendek',
    label: 'Drama Romantis Pendek',
    preferredBasePath: 'sub-menu',
    titleId: 'Drama Romantis Pendek Sub Indo HD — Kisah Cinta | LayarDrama',
    title: 'Drama Romantis Pendek — Best Romance Mini-Series | LayarDrama',
    genreTitle: 'Koleksi Drama Romantis Pendek Sub Indo | LayarDrama',
    h1Id: 'Drama Romantis Pendek — Serial Cinta & Pernikahan Kontrak',
    h1: 'Drama Romantis Pendek — Contract Marriage & Love Stories',
    descriptionId:
      'Nonton drama romantis pendek sub Indo HD paling bikin baper di LayarDrama. Pilihan cinta pertama, pernikahan kontrak, dan CEO romantis full episode.',
    description:
      'Watch Drama Romantis Pendek featuring heartwarming love stories, flash marriages, and sweet CEO romances in HD on LayarDrama.',
    introId:
      'Kumpulan drama romantis pendek pilihan dengan kisah cinta manis, pernikahan mendadak, dan chemistry kuat yang seru ditonton maraton.',
    intro:
      'Browse Drama Romantis Pendek packed with heartfelt reunions, contract marriages, and sweet romance mini-series in HD.',
    genre: 'Romance',
    excludeProviders: ANIME_ONLY_PROVIDERS,
    keywordsAny: ['romance', 'romantis', 'love', 'cinta', 'marriage', 'nikah', 'bride', 'husband', 'wife', 'sweet', 'kiss', 'crush'],
    sort: 'popular',
    searchFallbackQuery: 'Romance',
    keywords: [
      'drama romantis pendek',
      'drama cinta sub indo',
      'pernikahan kontrak romantis',
      'short drama romance hd',
    ],
  },
  {
    slug: 'drama-balas-dendam-pendek',
    label: 'Drama Balas Dendam Pendek',
    preferredBasePath: 'sub-menu',
    titleId: 'Drama Balas Dendam Pendek Sub Indo HD — Karma | LayarDrama',
    title: 'Drama Balas Dendam Pendek — Payback Short Series | LayarDrama',
    genreTitle: 'Koleksi Drama Balas Dendam Pendek HD | LayarDrama',
    h1Id: 'Drama Balas Dendam Pendek — Kisah Reborn & Pengkhianatan',
    h1: 'Drama Balas Dendam Pendek — Rebirth & Payback Short Dramas',
    descriptionId:
      'Streaming drama balas dendam pendek sub Indo HD di LayarDrama. Saksikan pembalikan nasib pewaris tersembunyi, kisah reborn, dan karma penuh ketegangan.',
    description:
      'Stream Drama Balas Dendam Pendek packed with rebirth comebacks, secret heirs, and thrilling payback arcs in HD on LayarDrama.',
    introId:
      'Saksikan drama balas dendam pendek paling menegangkan, mulai dari tokoh utama yang terlahir kembali hingga pewaris rahasia yang membongkar pengkhianatan.',
    intro:
      'Experience Drama Balas Dendam Pendek filled with rebirth second chances, poetic justice, and high-stakes family rivalries.',
    genre: 'Revenge',
    excludeProviders: ANIME_ONLY_PROVIDERS,
    keywordsAny: ['revenge', 'dendam', 'rebirth', 'reborn', 'betrayal', 'pengkhianatan', 'karma', 'payback', 'heiress', 'divorce', 'secret', 'tycoon'],
    sort: 'popular',
    searchFallbackQuery: 'Revenge',
    keywords: [
      'drama balas dendam pendek',
      'drama reborn sub indo',
      'drama pengkhianatan karma',
      'revenge short drama hd',
    ],
  },
  {
    slug: 'nonton-drama-tanpa-iklan',
    label: 'Nonton Drama Tanpa Iklan',
    preferredBasePath: 'sub-menu',
    titleId: 'Nonton Drama Tanpa Iklan Gratis Full Episode HD | LayarDrama',
    title: 'Nonton Drama Tanpa Iklan — Ad-Free Short Dramas | LayarDrama',
    genreTitle: 'Portal Nonton Drama Tanpa Iklan HD | LayarDrama',
    h1Id: 'Nonton Drama Tanpa Iklan — Streaming Cepat & Jernih Full HD',
    h1: 'Nonton Drama Tanpa Iklan — Ad-Free HD Short Drama Streaming',
    descriptionId:
      'Nikmati nonton drama tanpa iklan yang mengganggu di LayarDrama. Pemutaran cepat, episode lengkap sub Indo HD, dan bebas gangguan pop-up.',
    description:
      'Enjoy Nonton Drama Tanpa Iklan on LayarDrama with fast, uninterrupted ad-free HD vertical short drama streaming.',
    introId:
      'Rasakan kenyamanan nonton drama tanpa iklan dengan transisi episode otomatis, pemuatan video cepat, dan kualitas gambar tajam hingga episode terakhir.',
    intro:
      'Stream Nonton Drama Tanpa Iklan with seamless auto-next episodes, fast CDN playback, and crisp HD picture quality.',
    status: 'Completed',
    excludeProviders: ANIME_ONLY_PROVIDERS,
    sort: 'popular',
    searchFallbackQuery: 'Complete',
    keywords: [
      'nonton drama tanpa iklan',
      'streaming drama bebas iklan',
      'nonton short drama gratis hd',
      'drama tamat full episode',
    ],
  },
  {
    slug: 'daftar-drama-terbaru',
    label: 'Daftar Drama Terbaru',
    preferredBasePath: 'sub-menu',
    titleId: 'Daftar Drama Terbaru Hari Ini — Rilis Sub Indo | LayarDrama',
    title: 'Daftar Drama Terbaru — Fresh Short Drama Index | LayarDrama',
    genreTitle: 'Indeks Daftar Drama Terbaru Sub Indo | LayarDrama',
    h1Id: 'Daftar Drama Terbaru — Update Serial Pendek Asia Terkini',
    h1: 'Daftar Drama Terbaru — Newest Short Drama Releases Index',
    descriptionId:
      'Cek daftar drama terbaru yang baru rilis hari ini di LayarDrama. Katalog lengkap serial pendek China, Korea, dan Asia sub Indo kualitas HD.',
    description:
      'Browse Daftar Drama Terbaru on LayarDrama featuring daily newly released Chinese, Korean, and Asian short dramas in HD.',
    introId:
      'Pantau daftar drama terbaru yang diperbarui setiap hari dari puluhan penyedia resmi—lengkap dengan jumlah episode, genre, dan akses tonton instan.',
    intro:
      'Stay updated with Daftar Drama Terbaru indexing fresh vertical series arrivals, episode counts, and instant HD playback.',
    sort: 'newest',
    excludeProviders: ANIME_ONLY_PROVIDERS,
    specialFeedKind: 'drama',
    searchFallbackQuery: 'Love',
    keywords: [
      'daftar drama terbaru',
      'update drama pendek hari ini',
      'rilis drama asia terbaru',
      'katalog drama sub indo baru',
    ],
  },
  {
    slug: 'layardrama',
    label: 'LayarDrama',
    preferredBasePath: 'sub-menu',
    titleId: 'LayarDrama — Nonton Drama Pendek & Serial Asia Sub Indo HD',
    title: 'LayarDrama — Free Vertical Short Dramas & Asian Series HD',
    genreTitle: 'Katalog Resmi LayarDrama — Drama Pendek Sub Indo HD',
    h1Id: 'LayarDrama — Portal Resmi Drama Pendek & Streaming Asia HD',
    h1: 'LayarDrama — Official Short Drama & Asian Series Hub in HD',
    descriptionId:
      'LayarDrama adalah platform streaming drama pendek vertikal, serial China, Korea, dan film Asia sub Indo gratis tanpa iklan dengan kualitas HD.',
    description:
      'LayarDrama is your streaming destination for free ad-free vertical short dramas, Asian mini-series, and HD movies with subtitles.',
    introId:
      'Selamat datang di halaman resmi LayarDrama—jelajahi ribuan judul drama pendek vertikal, serial Asia terpopuler, dan tayangan episode HD dalam satu tempat.',
    intro:
      'Welcome to LayarDrama—explore curated vertical short dramas, trending Asian series, and multi-provider HD streaming in one hub.',
    sort: 'popular',
    excludeProviders: ANIME_ONLY_PROVIDERS,
    searchFallbackQuery: 'CEO',
    keywords: [
      'layardrama',
      'layar drama xyz',
      'nonton drama pendek layardrama',
      'streaming drama asia sub indo',
    ],
  },
  {
    slug: 'watch-short-dramas-online',
    label: 'Watch Short Dramas Online',
    preferredBasePath: 'sub-menu',
    titleId: 'Watch Short Dramas Online Sub Indo & English HD | LayarDrama',
    title: 'Watch Short Dramas Online Free in Full HD | LayarDrama',
    genreTitle: 'Watch Short Dramas Online — Vertical Series | LayarDrama',
    h1Id: 'Watch Short Dramas Online — Streaming Drama Pendek HD Gratis',
    h1: 'Watch Short Dramas Online — Free Vertical Mini-Series in HD',
    descriptionId:
      'Watch short dramas online gratis di LayarDrama dengan subtitle Indonesia dan Inggris. Ribuan episode drama vertikal HD siap tonton instan.',
    description:
      'Watch short dramas online free in Full HD on LayarDrama with English and Indonesian subtitles across 82+ vertical drama catalogs.',
    introId:
      'Watch short dramas online dengan kualitas HD tajam, episode 1–2 menit yang seru, serta pilihan subtitle Inggris dan Bahasa Indonesia langsung di browser.',
    intro:
      'Watch short dramas online with instant 9:16 mobile-first streaming, completed bingeable seasons, and clean multi-language subtitles.',
    sort: 'popular',
    excludeProviders: ANIME_ONLY_PROVIDERS,
    searchFallbackQuery: 'Love',
    keywords: [
      'watch short dramas online',
      'free vertical mini series',
      'watch chinese short dramas hd',
      'stream short drama episodes',
    ],
  },
  {
    slug: 'asian-short-drama-sub-indo',
    label: 'Asian Short Drama Sub Indo',
    preferredBasePath: 'sub-menu',
    titleId: 'Asian Short Drama Sub Indo HD — Streaming Gratis | LayarDrama',
    title: 'Asian Short Drama Sub Indo — Chinese & Korean Series | LayarDrama',
    genreTitle: 'Katalog Asian Short Drama Sub Indo HD | LayarDrama',
    h1Id: 'Asian Short Drama Sub Indo — Pilihan Serial China & Korea',
    h1: 'Asian Short Drama Sub Indo — Curated Asian Mini-Series HD',
    descriptionId:
      'Streaming asian short drama sub Indo HD di LayarDrama. Koleksi lengkap drama pendek China, Korea, dan Asia dengan terjemahan Bahasa Indonesia.',
    description:
      'Stream Asian Short Drama Sub Indo in HD on LayarDrama—curated Chinese, Korean, and Asian mini-series with Indonesian & English subtitles.',
    introId:
      'Kurasi Asian short drama sub Indo terbaik lintas negara dan penyedia—mulai dari kisah modern perkotaan hingga drama istana kolosal.',
    intro:
      'Explore Asian Short Drama Sub Indo bringing together popular Chinese, Korean, and regional vertical dramas with crisp Indonesian subtitles.',
    sort: 'popular',
    excludeProviders: ANIME_ONLY_PROVIDERS,
    specialFeedKind: 'drama',
    searchFallbackQuery: 'Romance',
    keywords: [
      'asian short drama sub indo',
      'streaming drama asia sub indo',
      'drama pendek asia hd',
      'asian mini series subtitles',
    ],
  },
];

export const CURATED_PROGRAMMATIC_PAGES: CuratedLandingPreset[] = [
  ...BASE_CURATED_PROGRAMMATIC_PAGES,
  ...KEYWORD_SUBMENU_PAGES,
];

export const KEYWORD_SUBMENU_SLUG_SET = new Set<string>(
  KEYWORD_SUBMENU_PAGES.map((p) => p.slug)
);

export const PRIMARY_SUBMENU_SLUGS = [
  'drama-china-terbaru',
  'drama-korea-terbaru',
  'drama-romantis-pendek',
  'drama-balas-dendam-pendek',
  'nonton-film-pendek-online',
  'sinopsis-drama-pendek',
] as const;

export const PRIMARY_SUBMENU_SLUG_SET = new Set<string>(PRIMARY_SUBMENU_SLUGS);

export const PRIMARY_SUBMENU_PAGES: CuratedLandingPreset[] =
  KEYWORD_SUBMENU_PAGES.filter((p) => PRIMARY_SUBMENU_SLUG_SET.has(p.slug));

const CURATED_MAP = new Map<string, CuratedLandingPreset>(
  CURATED_PROGRAMMATIC_PAGES.map((p) => [p.slug, p])
);

const KNOWN_GENRES = [
  'CEO',
  'Romance',
  'Billionaire',
  'Revenge',
  'Fantasy',
  'Historical',
  'Action',
  'Dubbed',
  'Comedy',
  'Thriller',
  'Mystery',
  'Family',
  'Campus',
  'Medical',
];

function toTitleCase(input: string): string {
  return input
    .split(/[\s-]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
    .join(' ');
}

function cleanSlugSegment(raw: string): string {
  return decodeURIComponent(raw || '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function clampMeta(text: string, maxLen: number): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= maxLen) return clean;
  const slice = clean.slice(0, Math.max(0, maxLen - 3));
  const lastSentenceEnd = Math.max(
    slice.lastIndexOf('. '),
    slice.lastIndexOf('! '),
    slice.lastIndexOf('? ')
  );
  if (lastSentenceEnd >= Math.floor(maxLen * 0.68)) {
    return slice.slice(0, lastSentenceEnd + 1).trim();
  }
  const lastSpace = slice.lastIndexOf(' ');
  const boundary =
    lastSpace >= Math.floor((maxLen - 3) * 0.55)
      ? slice.slice(0, lastSpace)
      : slice;
  return `${boundary.replace(/[,:;.\-–—\s]+$/, '').trim()}...`;
}

function buildGenreKeywords(
  label: string,
  subject: string,
  isId: boolean,
  extraSeed: string[] = []
): string {
  const candidates = isId
    ? [
        `genre ${label}`,
        `katalog utama genre ${label}`,
        `nonton online drama pendek genre ${label}`,
        `short drama ${label} full episode`,
        `watch ${subject} genre drama online`,
        `katalog ${label} sub Indo HD`,
        `serial ${subject} terpopuler`,
        `drama China ${subject} sub Indo`,
        'LayarDrama',
        'layar-drama.xyz',
      ]
    : [
        `${label} genre`,
        `${label} genre directory`,
        `watch ${label} genre short dramas online`,
        `drama pendek genre ${label} sub Indo`,
        `${subject} full episode catalog HD`,
        `best ${subject} vertical dramas`,
        `completed ${subject} mini series`,
        ...extraSeed,
        'LayarDrama',
        'layar-drama.xyz',
      ];
  return Array.from(new Set(candidates.map((c) => c.trim()).filter(Boolean))).join(', ');
}

function buildTagKeywords(
  label: string,
  subject: string,
  isId: boolean
): string {
  const candidates = isId
    ? [
        `tag #${label}`,
        `topik drama ${label}`,
        `trope ${subject} sub Indo`,
        `tema cerita ${label}`,
        `nonton online trope ${label} full episode`,
        `${label} short drama trope playlist`,
        `update episode ${label} terbaru`,
        `kompilasi drama pendek ${subject}`,
        'LayarDrama',
        'layar-drama.xyz',
      ]
    : [
        `#${label} tag`,
        `${label} drama trope`,
        `${subject} story theme playlist`,
        `watch ${label} trope short drama online`,
        `tema drama pendek ${label} sub Indo`,
        `cross-genre ${subject} mini series`,
        `fresh ${label} episode drops`,
        'LayarDrama',
        'layar-drama.xyz',
      ];
  return Array.from(new Set(candidates.map((c) => c.trim()).filter(Boolean))).join(', ');
}

function buildTopicLongDescription(
  topicTitle: string,
  basePath: 'genre' | 'tag' | 'category' | 'sub-menu',
  lang: string = 'id'
): string {
  const isId = lang === 'id';
  if (isId) {
    if (basePath === 'tag') {
      return `Koleksi tema #${topicTitle} di LayarDrama mengumpulkan serial drama pendek vertikal dengan fokus trope dan konflik cerita yang paling dicari penonton Indonesia. Setiap judul disusun rapi bersama informasi penyedia resmi, jumlah episode, status rilis bila tersedia, serta tautan langsung ke halaman detail dan pemutar episode agar Anda mudah memilih tontonan berikutnya. Anda juga dapat membandingkan rilis terbaru dengan serial berperingkat tinggi melalui filter status maupun urutan popularitas. Untuk judul yang mendukung subtitle Indonesia (Sub Indo) atau bahasa lain, opsi subtitle dapat dipilih langsung di pemutar tanpa langkah rumit, sambil menelusuri topik terkait seperti CEO Romance, Flash Marriage, dan Revenge.`;
    }
    if (basePath === 'category' || basePath === 'sub-menu') {
      return `Direktori ${basePath === 'sub-menu' ? 'sub-menu' : 'kategori'} ${topicTitle} di LayarDrama membantu penonton Indonesia menemukan pilihan drama pendek China, Korea, dan Asia vertikal dari beragam penyedia dalam satu halaman terstruktur. Daftar serial di halaman ini mencakup ringkasan cerita, penyedia sumber, serta navigasi episode yang jelas di komputer maupun ponsel. Jika ingin mempersempit pencarian, gunakan filter status Completed untuk serial yang sudah tamat atau Ongoing bagi judul yang masih berjalan, lalu urutkan berdasarkan populer atau terbaru. Ketersediaan subtitle Bahasa Indonesia (Sub Indo) dan kualitas HD mengikuti dukungan masing-masing penyedia pada setiap judul yang ditampilkan.`;
    }
    return `Halaman genre ${topicTitle} di LayarDrama merangkum pilihan drama pendek vertikal bertema ${topicTitle} dari berbagai penyedia populer agar penonton Indonesia tidak perlu berpindah-pindah platform. Setiap kartu serial terhubung langsung ke halaman detail resmi yang memuat ringkasan cerita, penyedia, jumlah episode, serta daftar episode yang mudah diikuti dari awal hingga akhir. Penonton dapat menyaring katalog genre ${topicTitle} berdasarkan status penayangan seperti tamat (Completed) atau masih berlangsung (Ongoing), maupun mengurutkan berdasarkan popularitas, rating penonton, dan rilis terbaru. Ketersediaan subtitle Bahasa Indonesia (Sub Indo) dapat diaktifkan langsung di pemutar pada judul yang menyediakan trek terjemahan tersebut.`;
  }

  const labelKind = basePath === 'sub-menu' ? 'sub-menu' : basePath;
  return `The ${topicTitle} ${labelKind} directory on LayarDrama brings together vertical short dramas and serialized mini-hits from multiple streaming providers into one organized hub. Each listed title links directly to its detail page featuring clean story synopses, provider attribution, episode counts, and playback navigation tailored for both mobile portrait and desktop viewing. You can refine the ${topicTitle} lineup using status filters (Completed or Ongoing where reported by the provider) and sorting options including Most Popular, Highest Rated, and Newest Releases. Available subtitles—including English and Indonesian (Sub Indo) where supplied by the source catalog—load cleanly inside the player alongside quick links to adjacent genres and providers.`;
}

function buildDynamicFaqs(
  topicTitle: string,
  basePath: 'genre' | 'tag' | 'category' | 'sub-menu',
  lang: string = 'id'
): ProgrammaticFaqItem[] {
  const isId = lang === 'id';
  if (basePath === 'tag') {
    return isId
      ? [
          {
            q: `Apa keunggulan koleksi topik & trope #${topicTitle} di LayarDrama?`,
            a: `Halaman tag #${topicTitle} menghimpun serial pendek berfokus alur cerita dan trope spesifik dari berbagai platform di LayarDrama, diurutkan dari update episode terbaru.`,
          },
          {
            q: `Apakah daftar drama pada tema #${topicTitle} tersedia dengan Sub Indo?`,
            a: `Ya. LayarDrama menyediakan subtitle Bahasa Indonesia (Sub Indo) serta pilihan subtitle multibahasa di pemutar HD untuk setiap judul tema #${topicTitle} yang menyertakan trek terjemahan tersebut.`,
          },
          {
            q: `Apa perbedaan halaman Topik / Tag #${topicTitle} dengan halaman Genre?`,
            a: `Halaman Genre mengelompokkan katalog utama berdasarkan kategori besar, sedangkan halaman Topik / Tag #${topicTitle} menyaring trope spesifik dan episode terbaru lintas genre.`,
          },
          {
            q: `Genre apa saja yang berhubungan dengan #${topicTitle}?`,
            a: `Penonton tema #${topicTitle} umumnya juga menyukai genre CEO Romance, Billionaire Revenge, Flash Marriage Romance, Drama Romantis, dan Hidden Identity CEO yang tersedia melalui tautan kategori di halaman ini.`,
          },
        ]
      : [
          {
            q: `What makes the #${topicTitle} trope & tag playlist unique on LayarDrama?`,
            a: `The #${topicTitle} tag hub curates trope-focused vertical short dramas ranked by newest episode drops and cross-genre storylines across LayarDrama's connected platforms.`,
          },
          {
            q: `Do #${topicTitle} tagged mini-series include English and Indonesian subtitles?`,
            a: `Episodes in the #${topicTitle} topic playlist automatically load available subtitles—including English, Indonesian (Sub Indo), and Mandarin—whenever provided by the source feed.`,
          },
          {
            q: `How does this #${topicTitle} tag hub differ from a Genre directory?`,
            a: `Genre directories index flagship catalogs by overall category popularity, whereas Topic & Tag hubs surface fresh updates and cross-genre tropes matching #${topicTitle}.`,
          },
          {
            q: `What genres are related to #${topicTitle}?`,
            a: `Viewers who enjoy #${topicTitle} often browse related hubs including CEO Romance, Billionaire Revenge, Flash Marriage Romance, Hidden Identity CEO, and Rebirth Revenge.`,
          },
        ];
  }

  return isId
    ? [
        {
          q: `Di mana nonton drama pendek genre ${topicTitle} sub Indo HD gratis?`,
          a: `Anda dapat menonton katalog lengkap genre ${topicTitle} secara gratis di LayarDrama dalam mode layar vertikal 9:16 maupun sinema penuh sesuai ketersediaan penyedia.`,
        },
        {
          q: `Apakah serial genre ${topicTitle} dilengkapi subtitle Indonesia?`,
          a: `Ya. LayarDrama menyediakan subtitle Bahasa Indonesia (Sub Indo) serta pilihan subtitle multibahasa di pemutar sesuai ketersediaan trek pada setiap judul genre ${topicTitle}.`,
        },
        {
          q: `Bisakah menyaring genre ${topicTitle} berdasarkan status Tamat atau Rating?`,
          a: `Bisa. Gunakan filter Status (Completed / Ongoing) dan Urutan (Popular / Top Rated / Newest) di bagian atas katalog genre ${topicTitle}.`,
        },
        {
          q: `Genre apa saja yang berhubungan dengan ${topicTitle}?`,
          a: `Selain ${topicTitle}, Anda dapat menjelajahi genre terkait seperti Romance, CEO Romance, Billionaire, Revenge, Flash Marriage Romance, dan Hidden Identity CEO langsung dari daftar tautan terkait di LayarDrama.`,
        },
      ]
    : [
        {
          q: `Where can I watch free ${topicTitle} genre short dramas online in HD?`,
          a: `You can watch the ${topicTitle} genre catalog directly on LayarDrama in crisp 9:16 vertical theater or cinema mode across connected platforms.`,
        },
        {
          q: `Are ${topicTitle} genre series updated with English and Indonesian subtitles?`,
          a: `Yes. LayarDrama supports multi-language subtitles (including English, Indonesian, Mandarin, and Vietnamese) whenever supplied by the source release for ${topicTitle} titles.`,
        },
        {
          q: `Can I filter ${topicTitle} genre titles by completed seasons or top ratings?`,
          a: `Yes. Use the status and sort toggles at the top of this genre hub to filter between Completed full-season binges, Ongoing updates, Most Popular hits, and Highest Rated series.`,
        },
        {
          q: `What genres are related to ${topicTitle}?`,
          a: `Related collections on LayarDrama include CEO Romance, Billionaire Revenge, Flash Marriage Romance, Hidden Identity CEO, Romance, and Rebirth Revenge.`,
        },
      ];
}

export function buildProviderSeoLanding(
  provider: string,
  lang: string = 'id'
): ProviderSeoLandingConfig {
  const cleanName = String(provider || 'DramaBoxV2').trim() || 'DramaBoxV2';
  const displayName =
    cleanName === 'AnimeX'
      ? 'AnimeX (Anime & Donghua)'
      : cleanName.replace(/v2$/i, ' V2').replace(/\s+/g, ' ').trim();
  const isId = lang === 'id';

  const h1 = isId
    ? `${displayName} — Katalog Drama Pendek & Rilis Terbaru di LayarDrama`
    : `${displayName} — Short Drama Catalog & Latest Releases on LayarDrama`;

  const intro = isId
    ? `Telusuri katalog resmi ${displayName} di LayarDrama melalui berbagai tab feed seperti For You, Trending, Terbaru, hingga kategori tematik dalam satu halaman yang mudah dijelajahi.`
    : `Explore the ${displayName} catalog on LayarDrama across curated discovery tabs including For You, Trending, Latest Releases, and themed collections in one fast directory.`;

  const longDescription = isId
    ? `Halaman penyedia ${displayName} di LayarDrama menyajikan daftar serial pendek pilihan yang disinkronkan secara berkala untuk memudahkan penonton Indonesia menemukan tontonan favorit tanpa harus berpindah aplikasi. Setiap tab kategori menampilkan judul dengan poster resmi, jumlah episode, serta tautan langsung ke halaman detail dan pemutar episode. Anda dapat berpindah antara feed populer, peringkat teratas, maupun rilis terbaru dari ${displayName}, lalu melanjutkan tontonan kapan saja melalui riwayat pemutaran. Ketersediaan subtitle Bahasa Indonesia (Sub Indo) atau bahasa lain serta status penayangan tamat atau berlangsung mengikuti data aktual pada masing-masing judul dari ${displayName}.`
    : `The ${displayName} provider hub on LayarDrama organizes short drama and serialized releases into quick discovery tabs so viewers can browse trending hits, curated feeds, and new arrivals without switching apps. Every listed title opens a dedicated detail page with cleaned story synopses, episode counts, and direct episode watch links optimized for vertical portrait and desktop screens. Available subtitles—including Indonesian (Sub Indo) and English—and release status follow the actual metadata provided per title by ${displayName}.`;

  const faqs: ProgrammaticFaqItem[] = isId
    ? [
        {
          q: `Bagaimana cara menonton drama ${displayName} di LayarDrama?`,
          a: `Pilih tab kategori di atas atau klik salah satu poster serial ${displayName} untuk membuka halaman detail, membaca sinopsis, lalu memulai pemutaran dari episode pertama maupun episode pilihan Anda.`,
        },
        {
          q: `Apakah judul dari ${displayName} mendukung subtitle Indonesia (Sub Indo)?`,
          a: `Setiap judul ${displayName} yang menyertakan trek terjemahan Bahasa Indonesia (Sub Indo) atau bahasa lain dapat diaktifkan langsung melalui pengaturan subtitle di pemutar LayarDrama.`,
        },
        {
          q: `Apakah katalog ${displayName} di LayarDrama selalu diperbarui?`,
          a: `Ya. Feed penyedia ${displayName} memuat kategori populer, pilihan editor, dan rilis terbaru secara dinamis, serta dapat dikombinasikan dengan penelusuran genre seperti CEO Romance maupun halaman Terbaru.`,
        },
      ]
    : [
        {
          q: `How can I watch ${displayName} series on LayarDrama?`,
          a: `Select any discovery tab above or open a ${displayName} drama card to read the synopsis, inspect available episodes, and start streaming directly in the LayarDrama player.`,
        },
        {
          q: `Do ${displayName} titles include Indonesian or English subtitles?`,
          a: `Subtitles—including Indonesian (Sub Indo), English, and other supported tracks—are available inside the player whenever supplied by the source release for that ${displayName} title.`,
        },
        {
          q: `How do I find the newest releases from ${displayName}?`,
          a: `Switch across the category tabs at the top of this page or visit the LayarDrama Latest Releases hub to see newly indexed episodes and series.`,
        },
      ];

  const relatedGenres = [
    { path: '/genre/ceo-romance', label: isId ? 'CEO Romance' : 'CEO Romance' },
    { path: '/genre/billionaire-revenge', label: isId ? 'Billionaire Revenge' : 'Billionaire Revenge' },
    { path: '/genre/flash-marriage-romance', label: isId ? 'Flash Marriage' : 'Flash Marriage' },
    { path: '/latest', label: isId ? 'Rilis Terbaru' : 'Latest Releases' },
    { path: '/trending', label: isId ? 'Sedang Trending' : 'Trending' },
  ];

  return {
    provider: cleanName,
    displayName,
    h1,
    intro,
    longDescription,
    faqs,
    relatedGenres,
  };
}

export function resolveProgrammaticLanding(
  rawSlug: string,
  basePath: 'genre' | 'tag' | 'category' | 'sub-menu' = 'genre',
  rawModifier?: string,
  lang: string = 'id'
): ProgrammaticLandingConfig {
  const s1 = cleanSlugSegment(rawSlug) || 'romance';
  const s2 = rawModifier ? cleanSlugSegment(rawModifier) : '';
  const combinedSlug = s2 ? `${s1}-${s2}` : s1;
  const canonicalPath = s2 ? `/${basePath}/${s1}/${s2}` : `/${basePath}/${s1}`;
  const isId = lang === 'id';

  const exactPreset = CURATED_MAP.get(combinedSlug) || (!s2 ? CURATED_MAP.get(s1) : undefined);

  const relatedSource =
    basePath === 'sub-menu' ? KEYWORD_SUBMENU_PAGES : CURATED_PROGRAMMATIC_PAGES;
  const related = relatedSource
    .filter((p) => p.slug !== (exactPreset?.slug || combinedSlug))
    .slice(0, basePath === 'sub-menu' ? 10 : 8)
    .map((p) => ({
      path: `/${basePath}/${p.slug}`,
      label: basePath === 'tag' ? `#${p.label}` : p.label,
    }));

  if (exactPreset) {
    if (basePath === 'tag') {
      const tagSort: 'popular' | 'rating' | 'newest' =
        exactPreset.sort === 'newest' ? 'rating' : 'newest';
      const title = isId
        ? clampMeta(`Tema #${exactPreset.label}: Trope & Episode Terbaru | LayarDrama`, 72)
        : clampMeta(`#${exactPreset.label} Tag: Trope Playlist & Fresh Dramas | LayarDrama`, 72);
      const description = isId
        ? clampMeta(
            `Kurasi tema & trope #${exactPreset.label} lintas genre dengan update episode drama pendek sub Indo & short drama terbaru di LayarDrama.`,
            160
          )
        : clampMeta(
            `Curated #${exactPreset.label} trope & story theme playlist featuring fresh vertical short drama episodes to watch online on LayarDrama.`,
            160
          );
      return {
        slug: combinedSlug,
        label: exactPreset.label,
        basePath,
        canonicalPath,
        routeKindLabel: isId ? 'Tema & Trope Pilihan' : 'Topic & Trope Playlist',
        h1: isId
          ? `Tema & Trope #${exactPreset.label} — Episode Drama Pendek Terbaru`
          : `#${exactPreset.label} Trope & Story Theme Short Dramas`,
        title,
        description,
        keywords: buildTagKeywords(
          exactPreset.label,
          exactPreset.genre || exactPreset.label,
          isId
        ),
        intro: isId
          ? `Jelajahi kurasi tema cerita & trope #${exactPreset.label} lintas genre yang disusun dari update episode terbaru di 82+ platform resmi—lengkap dengan Sub Indo dan sinkronisasi riwayat tontonan.`
          : `Curated specifically around the #${exactPreset.label} tag and cross-genre story tropes, this topic feed prioritizes fresh episode updates and viewer-favorite twists across 82+ platforms.`,
        longDescription: buildTopicLongDescription(exactPreset.label, 'tag', lang),
        filter: {
          genre: exactPreset.genre,
          status: exactPreset.status || 'all',
          sort: tagSort,
          q: exactPreset.q || exactPreset.searchFallbackQuery,
          providers: exactPreset.providers,
          excludeProviders: exactPreset.excludeProviders,
          keywordsAny: exactPreset.keywordsAny,
          specialFeedKind: exactPreset.specialFeedKind,
          requireSynopsis: exactPreset.requireSynopsis,
        },
        searchFallbackQuery: exactPreset.searchFallbackQuery,
        relatedSlugs: related,
        faqs: buildDynamicFaqs(exactPreset.label, 'tag', lang),
      };
    }

    if (basePath === 'category' || basePath === 'sub-menu') {
      const title = exactPreset.titleId
        ? clampMeta(isId ? exactPreset.titleId : exactPreset.title, 72)
        : isId
          ? clampMeta(`Kategori ${exactPreset.label}: Koleksi Serial Pendek HD | LayarDrama`, 72)
          : clampMeta(`Category ${exactPreset.label}: Curated Drama Series HD | LayarDrama`, 72);
      const description = exactPreset.descriptionId
        ? clampMeta(isId ? exactPreset.descriptionId : exactPreset.description, 160)
        : isId
          ? clampMeta(
              `Katalog kategori ${exactPreset.label} sub Indo full episode HD. Streaming drama pendek vertikal gratis lintas 82+ platform hanya di LayarDrama.`,
              160
            )
          : clampMeta(
              `Browse the ${exactPreset.label} category hub with curated full-season short dramas and multi-language subtitles on LayarDrama.`,
              160
            );
      return {
        slug: combinedSlug,
        label: exactPreset.label,
        basePath,
        canonicalPath,
        routeKindLabel:
          basePath === 'sub-menu'
            ? isId
              ? 'Sub-Menu Pilihan'
              : 'Curated Sub-Menu'
            : isId
              ? 'Kategori Pilihan'
              : 'Curated Category',
        h1: exactPreset.h1Id
          ? isId
            ? exactPreset.h1Id
            : exactPreset.h1
          : isId
            ? `Kategori ${exactPreset.label} — Serial Drama Pendek HD`
            : `${exactPreset.label} Category — Vertical Short Dramas`,
        title,
        description,
        keywords: buildGenreKeywords(
          exactPreset.label,
          exactPreset.genre || exactPreset.label,
          isId,
          exactPreset.keywords
        ),
        intro: exactPreset.introId
          ? isId
            ? exactPreset.introId
            : exactPreset.intro
          : isId
            ? `Telusuri koleksi kategori ${exactPreset.label} dengan episode penuh Sub Indo HD, sinkronisasi progres tontonan, dan peringkat popularitas lintas 82+ platform resmi.`
            : exactPreset.intro,
        longDescription: buildTopicLongDescription(exactPreset.label, basePath, lang),
        filter: {
          genre: exactPreset.genre,
          status: exactPreset.status || 'all',
          sort: exactPreset.sort || 'popular',
          q: exactPreset.q,
          providers: exactPreset.providers,
          excludeProviders: exactPreset.excludeProviders,
          keywordsAny: exactPreset.keywordsAny,
          specialFeedKind: exactPreset.specialFeedKind,
          requireSynopsis: exactPreset.requireSynopsis,
        },
        searchFallbackQuery: exactPreset.searchFallbackQuery,
        relatedSlugs: related,
        faqs: buildDynamicFaqs(exactPreset.label, basePath, lang),
      };
    }

    // Default: 'genre'
    const genreTitle = exactPreset.genreTitle
      ? clampMeta(isId ? exactPreset.genreTitle : exactPreset.title, 72)
      : isId
        ? clampMeta(`Genre ${exactPreset.label}: Katalog Drama Pendek Sub Indo HD | LayarDrama`, 72)
        : clampMeta(exactPreset.title, 72);
    const genreDesc = exactPreset.descriptionId
      ? clampMeta(isId ? exactPreset.descriptionId : exactPreset.description, 160)
      : isId
        ? clampMeta(
            `Jelajahi katalog utama genre ${exactPreset.label} terpopuler sub Indo HD. Nonton online full episode & rating tertinggi di LayarDrama.`,
            160
          )
        : clampMeta(exactPreset.description, 160);
    return {
      slug: combinedSlug,
      label: exactPreset.label,
      basePath,
      canonicalPath,
      routeKindLabel: isId ? 'Direktori Genre' : 'Curated Genre Directory',
      h1: exactPreset.h1Id
        ? isId
          ? exactPreset.h1Id
          : exactPreset.h1
        : isId
          ? `Genre ${exactPreset.label} — Katalog Drama Pendek Sub Indo HD`
          : exactPreset.h1,
      title: genreTitle,
      description: genreDesc,
      keywords: buildGenreKeywords(
        exactPreset.label,
        exactPreset.genre || exactPreset.label,
        isId,
        exactPreset.keywords
      ),
      intro: exactPreset.introId
        ? isId
          ? exactPreset.introId
          : exactPreset.intro
        : isId
          ? `Jelajahi katalog utama genre ${exactPreset.label} terpopuler di LayarDrama dalam kualitas HD vertikal 9:16, dilengkapi filter status tamat dan peringkat rating penonton.`
          : exactPreset.intro,
      longDescription: buildTopicLongDescription(exactPreset.label, 'genre', lang),
      filter: {
        genre: exactPreset.genre,
        status: exactPreset.status || 'all',
        sort: exactPreset.sort || 'popular',
        q: exactPreset.q,
        providers: exactPreset.providers,
        excludeProviders: exactPreset.excludeProviders,
        keywordsAny: exactPreset.keywordsAny,
        specialFeedKind: exactPreset.specialFeedKind,
        requireSynopsis: exactPreset.requireSynopsis,
      },
      searchFallbackQuery: exactPreset.searchFallbackQuery,
      relatedSlugs: related,
      faqs: buildDynamicFaqs(exactPreset.label, 'genre', lang),
    };
  }

  // Dynamic programmatic parsing for arbitrary /genre/:genre/:modifier or /tag/:slug
  const tokens = combinedSlug.split('-').filter(Boolean);
  let status: 'all' | 'Ongoing' | 'Completed' = 'all';
  let sort: 'popular' | 'rating' | 'newest' = basePath === 'tag' ? 'newest' : 'popular';
  let matchedGenre: string | undefined;
  const extraQueryTokens: string[] = [];

  for (const tok of tokens) {
    if (tok === 'completed' || tok === 'complete' || tok === 'finished' || tok === 'full') {
      status = 'Completed';
      continue;
    }
    if (tok === 'ongoing' || tok === 'updating') {
      status = 'Ongoing';
      continue;
    }
    if (tok === 'top' || tok === 'rated' || tok === 'best' || tok === 'highest') {
      sort = 'rating';
      continue;
    }
    if (tok === 'new' || tok === 'newest' || tok === 'latest' || tok === 'recent') {
      sort = 'newest';
      continue;
    }
    if (tok === 'popular' || tok === 'trending' || tok === 'hot' || tok === 'series' || tok === 'dramas' || tok === 'drama' || tok === 'short') {
      continue;
    }
    const gMatch = KNOWN_GENRES.find((g) => g.toLowerCase() === tok);
    if (gMatch && !matchedGenre) {
      matchedGenre = gMatch;
    } else {
      extraQueryTokens.push(tok);
    }
  }

  const readableLabel = toTitleCase(combinedSlug.replace(/-/g, ' '));
  const primarySubject =
    matchedGenre || (extraQueryTokens.length > 0 ? toTitleCase(extraQueryTokens.join(' ')) : readableLabel);
  const queryTerm = extraQueryTokens.length > 0 ? toTitleCase(extraQueryTokens.join(' ')) : undefined;

  if (basePath === 'tag') {
    const title = isId
      ? clampMeta(`Tema #${readableLabel} — Trope & Episode Terbaru | LayarDrama`, 72)
      : clampMeta(`#${readableLabel} Tag — Trope Playlist & Short Dramas | LayarDrama`, 72);
    const description = isId
      ? clampMeta(
          `Kurasi tema & trope #${readableLabel} dengan update episode drama pendek sub Indo & short drama terbaru di LayarDrama.`,
          160
        )
      : clampMeta(
          `Curated #${readableLabel} trope & story theme playlist sorted by latest episode updates to watch online in HD on LayarDrama.`,
          160
        );
    return {
      slug: combinedSlug,
      label: readableLabel,
      basePath,
      canonicalPath,
      routeKindLabel: isId ? 'Tema & Trope Pilihan' : 'Topic & Trope Collection',
      h1: isId
        ? `Tema & Trope #${readableLabel} — Episode Drama Pendek Terbaru`
        : `#${readableLabel} Trope & Story Theme Short Dramas`,
      title,
      description,
      keywords: buildTagKeywords(readableLabel, primarySubject, isId),
      intro: isId
        ? `Kumpulan serial pendek bertema & trope #${readableLabel} lintas genre dengan update episode terbaru, alur cerita seru, dan dukungan subtitle Indonesia di LayarDrama.`
        : `Discover vertical mini-series tagged #${readableLabel} featuring recent episode updates, cross-genre trope highlights, and instant HD streaming on LayarDrama.`,
      longDescription: buildTopicLongDescription(readableLabel, 'tag', lang),
      filter: {
        genre: matchedGenre,
        status,
        sort: sort === 'popular' ? 'newest' : sort,
        q: matchedGenre ? queryTerm || primarySubject : queryTerm || readableLabel,
      },
      searchFallbackQuery: queryTerm || matchedGenre || readableLabel,
      relatedSlugs: related,
      faqs: buildDynamicFaqs(readableLabel, 'tag', lang),
    };
  }

  if (basePath === 'category' || basePath === 'sub-menu') {
    const title = isId
      ? clampMeta(`${readableLabel} — Koleksi Drama Pendek HD | LayarDrama`, 72)
      : clampMeta(`${readableLabel} — Vertical Short Dramas HD | LayarDrama`, 72);
    const description = isId
      ? clampMeta(
          `Katalog ${readableLabel} sub Indo HD di LayarDrama. Tonton serial pendek gratis dari 82+ platform resmi tanpa iklan.`,
          160
        )
      : clampMeta(
          `Explore the ${readableLabel} catalog of vertical short dramas and Asian mini-series in HD on LayarDrama.`,
          160
        );
    return {
      slug: combinedSlug,
      label: readableLabel,
      basePath,
      canonicalPath,
      routeKindLabel:
        basePath === 'sub-menu'
          ? isId
            ? 'Sub-Menu Pilihan'
            : 'Curated Sub-Menu'
          : isId
            ? 'Kategori Katalog'
            : 'Curated Category',
      h1: isId
        ? `${readableLabel} — Serial Drama Pendek HD`
        : `${readableLabel} — Vertical Short Dramas HD`,
      title,
      description,
      keywords: buildGenreKeywords(readableLabel, primarySubject, isId),
      intro: isId
        ? `Telusuri katalog ${readableLabel} di LayarDrama dengan pemutaran HD vertikal, dukungan subtitle Indonesia, dan peringkat popularitas langsung.`
        : `Browse our curated ${readableLabel} directory featuring crisp vertical HD playback, episode-by-episode cloud progress sync, and live popularity rankings across top global streaming providers.`,
      longDescription: buildTopicLongDescription(readableLabel, basePath, lang),
      filter: {
        genre: matchedGenre,
        status,
        sort,
        q: matchedGenre ? queryTerm : queryTerm || readableLabel,
      },
      searchFallbackQuery: queryTerm || matchedGenre || readableLabel,
      relatedSlugs: related,
      faqs: buildDynamicFaqs(`${readableLabel}`, basePath, lang),
    };
  }

  const genreTitle = isId
    ? clampMeta(`Genre ${readableLabel} — Katalog Drama Pendek Sub Indo HD | LayarDrama`, 72)
    : clampMeta(`${readableLabel} Genre — Best Vertical Short Dramas HD | LayarDrama`, 72);
  const genreDesc = isId
    ? clampMeta(
        `Nonton online katalog utama genre ${readableLabel} sub Indo full episode HD. Serial lengkap & rating tertinggi di LayarDrama.`,
        160
      )
    : clampMeta(
        `Explore the ${readableLabel} genre catalog featuring top-ranked short dramas, full episodes & completed mini-series in HD on LayarDrama.`,
        160
      );

  return {
    slug: combinedSlug,
    label: readableLabel,
    basePath,
    canonicalPath,
    routeKindLabel: isId ? 'Direktori Genre' : 'Programmatic Genre Directory',
    h1: isId
      ? `Genre ${readableLabel} — Katalog Drama Pendek & Serial Vertikal HD`
      : `${readableLabel} Genre Directory — Short Dramas & Mini-Series`,
    title: genreTitle,
    description: genreDesc,
    keywords: buildGenreKeywords(readableLabel, primarySubject, isId),
    intro: isId
      ? `Jelajahi direktori genre ${readableLabel} terpopuler di LayarDrama dengan pemutaran HD vertikal, sinkronisasi riwayat tontonan, dan peringkat popularitas langsung.`
      : `Browse our curated ${readableLabel} genre catalog featuring crisp vertical HD playback, episode-by-episode cloud progress sync, and live popularity rankings across top global streaming providers.`,
    longDescription: buildTopicLongDescription(readableLabel, 'genre', lang),
    filter: {
      genre: matchedGenre,
      status,
      sort,
      q: matchedGenre ? queryTerm : queryTerm || readableLabel,
    },
    searchFallbackQuery: queryTerm || matchedGenre || readableLabel,
    relatedSlugs: related,
    faqs: buildDynamicFaqs(readableLabel, 'genre', lang),
  };
}

export interface SortableLandingCandidate {
  bookId?: string;
  id?: string;
  title?: string;
  bookName?: string;
  description?: string;
  introduction?: string;
  provider?: string;
  tags?: string[];
  genres?: string[];
  status?: string;
  corner?: string;
  chapterCount?: number;
  episodes?: number;
  rating?: number | string;
  playCount?: string | number;
  popularityScore?: number;
  popularity_score?: number;
  dailyViews?: number;
  totalViews?: number;
  rank?: number;
  isVip?: boolean;
  updatedAt?: number | string;
  updateTime?: number | string;
  publishTime?: number | string;
  releaseTime?: number | string;
}

export function deriveLandingDramaStatus(
  item: SortableLandingCandidate
): 'Completed' | 'Ongoing' {
  const rawStatus = String(item.status || '').trim().toLowerCase();
  if (rawStatus === 'completed') return 'Completed';
  if (rawStatus === 'ongoing') return 'Ongoing';

  const cornerAndTags = `${item.corner || ''} ${
    Array.isArray(item.tags) ? item.tags.join(' ') : ''
  }`.toLowerCase();
  if (/\b(?:completed|tamat|finished|full\s*episode)\b/i.test(cornerAndTags)) {
    return 'Completed';
  }
  if (/\b(?:ongoing|updating)\b/i.test(cornerAndTags)) {
    return 'Ongoing';
  }
  const eps = Number(item.chapterCount ?? item.episodes) || 0;
  return eps >= 20 ? 'Completed' : 'Ongoing';
}

function parsePlayCountScore(raw?: string | number, rank?: number): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw;
  }
  const s = String(raw || '').trim().toUpperCase();
  let score = 0;
  const match = s.match(/([\d.]+)\s*([KMB])?/);
  if (match) {
    const base = parseFloat(match[1]) || 0;
    const suffix = match[2];
    if (suffix === 'B') score = Math.round(base * 1_000_000_000);
    else if (suffix === 'M') score = Math.round(base * 1_000_000);
    else if (suffix === 'K') score = Math.round(base * 1_000);
    else score = Math.round(base);
  }
  if (score <= 0 && typeof rank === 'number' && rank > 0) {
    score = Math.max(10_000, 1_500_000 - rank * 25_000);
  }
  return score;
}

function parseTimestampMs(raw: unknown): number {
  if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
    return raw < 1e11 ? raw * 1000 : raw;
  }
  if (typeof raw === 'string' && raw.trim()) {
    const trimmed = raw.trim();
    if (/^\d{10,13}$/.test(trimmed)) {
      const n = Number(trimmed);
      return n < 1e11 ? n * 1000 : n;
    }
    const parsed = Date.parse(trimmed);
    if (Number.isFinite(parsed) && parsed > 0) {
      return parsed;
    }
  }
  return 0;
}

function isGenericBoilerplateSynopsis(rawDesc: string): boolean {
  const s = rawDesc.trim();
  if (s.length < 28) return true;
  return /^(?:Watch free .+ in vertical HD theater mode|Tonton gratis .+ dalam mode teater HD vertikal|在 LayarDrama 免费观看|Xem miễn phí .+ chất lượng HD)/i.test(
    s
  );
}

export function matchesLandingCategoryItem(
  item: SortableLandingCandidate,
  landing: ProgrammaticLandingConfig,
  strictCategory = false
): boolean {
  const provider = String(item.provider || '').trim();
  const providerLower = provider.toLowerCase();

  const excludeSet = new Set(
    (landing.filter.excludeProviders || []).map((p) => p.toLowerCase())
  );
  if (providerLower && excludeSet.has(providerLower)) {
    return false;
  }

  const title = String(item.title ?? item.bookName ?? '').trim();
  const desc = String(item.description ?? item.introduction ?? '').trim();
  const tagList = [
    ...(Array.isArray(item.tags) ? item.tags : []),
    ...(Array.isArray(item.genres) ? item.genres : []),
  ];
  const hay = `${title} ${desc} ${tagList.join(' ')} ${item.corner || ''}`.toLowerCase();

  const includeProviders = new Set(
    (landing.filter.providers || []).map((p) => p.toLowerCase())
  );
  const kwList = (landing.filter.keywordsAny || []).map((k) => k.toLowerCase());

  if (landing.filter.specialFeedKind === 'korean') {
    const isKoreanProv = includeProviders.has(providerLower);
    const hasKoreanKw = kwList.some((kw) => hay.includes(kw));
    if (!isKoreanProv && !hasKoreanKw) return false;
  } else if (landing.filter.specialFeedKind === 'chinese') {
    if (includeProviders.size > 0 && providerLower && !includeProviders.has(providerLower)) {
      if (kwList.length === 0 || !kwList.some((kw) => hay.includes(kw))) {
        return false;
      }
    }
  } else if (landing.filter.specialFeedKind === 'film') {
    if (strictCategory) {
      const isFilmProv = includeProviders.has(providerLower);
      const hasFilmKw = kwList.some((kw) => hay.includes(kw));
      if (!isFilmProv && !hasFilmKw) return false;
    }
  } else if (landing.filter.requireSynopsis) {
    if (strictCategory && isGenericBoilerplateSynopsis(desc)) {
      return false;
    }
  } else if (includeProviders.size > 0 && strictCategory) {
    if (!includeProviders.has(providerLower)) return false;
  }

  if (landing.filter.genre) {
    const gLower = landing.filter.genre.toLowerCase();
    const matchesGenre =
      hay.includes(gLower) || kwList.some((kw) => hay.includes(kw));
    if (!matchesGenre) return false;
  }

  if (landing.filter.q && strictCategory) {
    const qLower = landing.filter.q.toLowerCase();
    if (!hay.includes(qLower) && !kwList.some((kw) => hay.includes(kw))) {
      return false;
    }
  }

  return true;
}

export function sortLandingItems<T extends SortableLandingCandidate>(
  items: T[],
  sort: 'popular' | 'rating' | 'newest' | string = 'popular',
  landing?: ProgrammaticLandingConfig
): T[] {
  const list = [...items];
  const isFilmFeed = landing?.filter.specialFeedKind === 'film';
  const isSynopsisFeed = landing?.filter.specialFeedKind === 'synopsis';
  const filmKeywords = new Set(['film', 'movie', 'short film', 'film pendek', 'mini-movie']);

  const getPopularity = (d: T): number => {
    const views = (Number(d.totalViews) || 0) + (Number(d.dailyViews) || 0) * 10;
    const score =
      Number(d.popularityScore ?? d.popularity_score) ||
      parsePlayCountScore(d.playCount, d.rank);
    const rankBoost =
      typeof d.rank === 'number' && d.rank > 0 ? Math.max(0, 2000 - d.rank * 20) : 0;
    return views * 100 + score + rankBoost;
  };

  const getRatingSortKey = (d: T): number => {
    const explicitRating = Number(d.rating);
    const validRating =
      Number.isFinite(explicitRating) && explicitRating > 0
        ? Math.min(5, explicitRating)
        : 0;
    const isCompleted = deriveLandingDramaStatus(d) === 'Completed';
    const eps = Math.max(1, Number(d.chapterCount ?? d.episodes) || 1);
    const desc = String(d.description ?? d.introduction ?? '');
    const richDesc = !isGenericBoilerplateSynopsis(desc) ? 1 : 0;
    const popBonus = Math.min(999, Math.floor(getPopularity(d) / 10_000));
    return (
      Math.round(validRating * 10_000_000) +
      (isCompleted ? 1_000_000 : 0) +
      Math.min(eps, 300) * 2_000 +
      richDesc * 15_000 +
      (d.isVip ? 5_000 : 0) +
      popBonus
    );
  };

  const getNewestSortKey = (d: T): number => {
    const ts =
      parseTimestampMs(d.updateTime) ||
      parseTimestampMs(d.publishTime) ||
      parseTimestampMs(d.releaseTime) ||
      parseTimestampMs(d.updatedAt);
    const tagsAndCorner = `${d.corner || ''} ${
      Array.isArray(d.tags) ? d.tags.join(' ') : ''
    }`.toLowerCase();
    const isExplicitNew = /\b(?:new|terbaru|latest|update|baru)\b/i.test(tagsAndCorner)
      ? 1
      : 0;
    const isOngoing = deriveLandingDramaStatus(d) === 'Ongoing' ? 1 : 0;
    const numericId = Number(String(d.bookId ?? d.id ?? '').replace(/\D+/g, '').slice(-9)) || 0;
    return (
      Math.floor(ts / 1000) * 100 +
      isExplicitNew * 50_000 +
      isOngoing * 10_000 +
      Math.min(9_999, numericId % 10_000)
    );
  };

  const getCategoryRelevanceBoost = (d: T): number => {
    if (isFilmFeed) {
      const hay = `${d.title || ''} ${
        Array.isArray(d.tags) ? d.tags.join(' ') : ''
      } ${d.provider || ''}`.toLowerCase();
      let boost = 0;
      for (const kw of filmKeywords) {
        if (hay.includes(kw)) boost += 1;
      }
      if (d.provider === 'iQIYI' || d.provider === 'JoyReels') boost += 1;
      return boost;
    }
    if (isSynopsisFeed) {
      const desc = String(d.description ?? d.introduction ?? '');
      return isGenericBoilerplateSynopsis(desc) ? 0 : Math.min(400, desc.length);
    }
    return 0;
  };

  list.sort((a, b) => {
    if (isFilmFeed || isSynopsisFeed) {
      const relDiff = getCategoryRelevanceBoost(b) - getCategoryRelevanceBoost(a);
      if (isFilmFeed && relDiff !== 0) return relDiff;
    }

    if (sort === 'rating') {
      const diff = getRatingSortKey(b) - getRatingSortKey(a);
      if (diff !== 0) return diff;
    } else if (sort === 'newest') {
      const diff = getNewestSortKey(b) - getNewestSortKey(a);
      if (diff !== 0) return diff;
      const epsDiff =
        (Number(a.chapterCount ?? a.episodes) || 1) -
        (Number(b.chapterCount ?? b.episodes) || 1);
      if (epsDiff !== 0) return epsDiff;
    } else {
      const diff = getPopularity(b) - getPopularity(a);
      if (diff !== 0) return diff;
    }

    return String(a.title ?? a.bookName ?? '').localeCompare(
      String(b.title ?? b.bookName ?? '')
    );
  });

  return list;
}

export function filterAndSortLandingItems<T extends SortableLandingCandidate>(
  items: T[],
  landing: ProgrammaticLandingConfig,
  options: {
    status?: string;
    sort?: string;
    strictCategory?: boolean;
  } = {}
): T[] {
  const statusTarget = String(options.status || landing.filter.status || 'all').toLowerCase();
  const sortTarget = options.sort || landing.filter.sort || 'popular';
  const strictCategory =
    options.strictCategory ??
    Boolean(
      landing.filter.specialFeedKind === 'korean' ||
        landing.filter.specialFeedKind === 'chinese' ||
        landing.filter.genre
    );

  const categoryMatched = items.filter((item) =>
    matchesLandingCategoryItem(item, landing, strictCategory)
  );
  const categoryPool =
    categoryMatched.length > 0 || strictCategory
      ? categoryMatched
      : items.filter((item) => {
          const prov = String(item.provider || '').toLowerCase();
          return !(landing.filter.excludeProviders || []).some(
            (ex) => ex.toLowerCase() === prov
          );
        });

  const statusFiltered =
    statusTarget === 'completed' || statusTarget === 'ongoing'
      ? categoryPool.filter(
          (item) => deriveLandingDramaStatus(item).toLowerCase() === statusTarget
        )
      : categoryPool;

  return sortLandingItems(statusFiltered, sortTarget, landing);
}

