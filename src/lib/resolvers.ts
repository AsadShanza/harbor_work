import {
  getDownloaderTarget,
  parseMediaLink,
  shortenDisplayUrl,
  type MediaKindLabel,
  type MediaPlatform,
  type ParsedMediaLink,
} from './linkParse';

export type FormatKind = 'video' | 'audio';

export interface DownloadFormatOption {
  id: string;
  label: string;
  sublabel: string;
  kind: FormatKind;
  downloaderUrl: string;
  downloaderName: string;
}

export interface MediaMetadata {
  platform: MediaPlatform;
  mediaKindLabel: MediaKindLabel;
  originalUrl: string;
  normalizedUrl: string;
  shortUrl: string;
  downloaderUrl: string;
  downloaderName: string;
  shortcode: string;
  title: string;
  author: string;
  isMultiMediaPost: boolean;
}

export interface ResolvedMediaResult {
  meta: MediaMetadata;
  videoFormats: DownloadFormatOption[];
  audioFormats: DownloadFormatOption[];
  resolvedAt: number;
}

export type ResolverErrorCode = 'INVALID_LINK' | 'RESOLVE_FAILED';

export class MediaResolveError extends Error {
  code: ResolverErrorCode;
  platform?: MediaPlatform;

  constructor(
    message: string,
    code: ResolverErrorCode,
    platform?: MediaPlatform
  ) {
    super(message);
    this.name = 'MediaResolveError';
    this.code = code;
    this.platform = platform;
  }
}

const TEN_MIN_MS = 10 * 60 * 1000;
const resolveCache = new Map<string, ResolvedMediaResult>();

function defaultTitleFor(parsed: ParsedMediaLink): string {
  if (parsed.platform === 'youtube') {
    return parsed.mediaKindLabel === 'Short'
      ? 'YouTube Short'
      : 'YouTube Video';
  }
  if (parsed.platform === 'tiktok') {
    return parsed.mediaKindLabel === 'Photo'
      ? 'TikTok Photo Post'
      : 'TikTok Video';
  }
  if (parsed.instagramType === 'p') return 'Instagram Post';
  if (parsed.instagramType === 'tv') return 'Instagram Video';
  if (parsed.isStory) return 'Instagram Story';
  return 'Instagram Reel';
}

function defaultAuthorFor(parsed: ParsedMediaLink): string {
  if (parsed.platform === 'youtube') return 'YouTube';
  if (parsed.platform === 'tiktok') return 'TikTok';
  return 'Instagram';
}

function buildFormats(
  downloaderUrl: string,
  downloaderName: string
): {
  videoFormats: DownloadFormatOption[];
  audioFormats: DownloadFormatOption[];
} {
  return {
    videoFormats: [
      {
        id: 'vid_1080',
        label: '1080p Full HD',
        sublabel: 'MP4 · Best clarity',
        kind: 'video',
        downloaderUrl,
        downloaderName,
      },
      {
        id: 'vid_720',
        label: '720p HD',
        sublabel: 'MP4 · Balanced size',
        kind: 'video',
        downloaderUrl,
        downloaderName,
      },
      {
        id: 'vid_480',
        label: '480p',
        sublabel: 'MP4 · Standard',
        kind: 'video',
        downloaderUrl,
        downloaderName,
      },
      {
        id: 'vid_360',
        label: '360p',
        sublabel: 'MP4 · Data saver',
        kind: 'video',
        downloaderUrl,
        downloaderName,
      },
    ],
    audioFormats: [
      {
        id: 'aud_mp3',
        label: 'MP3 128kbps',
        sublabel: 'Universal audio file',
        kind: 'audio',
        downloaderUrl,
        downloaderName,
      },
      {
        id: 'aud_best',
        label: 'Best Audio',
        sublabel: 'Highest available quality',
        kind: 'audio',
        downloaderUrl,
        downloaderName,
      },
    ],
  };
}

export function clearResolveCache(rawUrl?: string): void {
  if (!rawUrl) {
    resolveCache.clear();
    return;
  }
  const parsed = parseMediaLink(rawUrl);
  const key = parsed.valid ? parsed.originalUrl : rawUrl.trim();
  resolveCache.delete(key);
}

export async function resolveMediaFormats(
  rawUrl: string
): Promise<ResolvedMediaResult> {
  const parsed = parseMediaLink(rawUrl);
  if (!parsed.valid) {
    throw new MediaResolveError(parsed.error, 'INVALID_LINK');
  }

  const cached = resolveCache.get(parsed.originalUrl);
  if (cached && Date.now() - cached.resolvedAt < TEN_MIN_MS) {
    return cached;
  }

  const target = getDownloaderTarget(parsed.platform);
  const { videoFormats, audioFormats } = buildFormats(target.url, target.name);

  const result: ResolvedMediaResult = {
    meta: {
      platform: parsed.platform,
      mediaKindLabel: parsed.mediaKindLabel,
      originalUrl: parsed.originalUrl,
      normalizedUrl: parsed.normalizedUrl,
      shortUrl: shortenDisplayUrl(parsed.originalUrl),
      downloaderUrl: target.url,
      downloaderName: target.name,
      shortcode: parsed.shortcode,
      title: defaultTitleFor(parsed),
      author: defaultAuthorFor(parsed),
      isMultiMediaPost: Boolean(parsed.isMultiMediaPost),
    },
    videoFormats,
    audioFormats,
    resolvedAt: Date.now(),
  };

  resolveCache.set(parsed.originalUrl, result);
  if (resolveCache.size > 40) {
    const oldest = resolveCache.keys().next().value;
    if (oldest) resolveCache.delete(oldest);
  }

  return result;
}
