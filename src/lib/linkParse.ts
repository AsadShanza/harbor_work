export type MediaPlatform = 'youtube' | 'instagram' | 'tiktok';

export type MediaKindLabel =
  | 'Video'
  | 'Short'
  | 'Reel'
  | 'Post'
  | 'IGTV'
  | 'Story'
  | 'TikTok'
  | 'Photo';

export interface ParsedMediaLink {
  valid: true;
  platform: MediaPlatform;
  originalUrl: string;
  normalizedUrl: string;
  shortcode: string;
  mediaKindLabel: MediaKindLabel;
  videoId?: string;
  instagramType?: 'p' | 'reel' | 'tv' | 'stories';
  storyUser?: string;
  isStory?: boolean;
  isMultiMediaPost?: boolean;
}

export interface InvalidMediaLink {
  valid: false;
  error: string;
}

export type ParseMediaLinkResult = ParsedMediaLink | InvalidMediaLink;

export const INVALID_LINK_MESSAGE =
  'Please paste a valid YouTube, Instagram, or TikTok link (video, reel, post, or short).';

export const PROFILE_ONLY_MESSAGE =
  'That looks like a channel or profile page. Paste a specific video, reel, post, or Short link.';

const YOUTUBE_HOSTS = new Set([
  'youtube.com',
  'www.youtube.com',
  'm.youtube.com',
  'youtu.be',
  'youtube-nocookie.com',
  'music.youtube.com',
]);

const INSTAGRAM_HOSTS = new Set([
  'instagram.com',
  'www.instagram.com',
  'm.instagram.com',
  'instagr.am',
  'www.instagr.am',
]);

const TIKTOK_HOSTS = new Set([
  'tiktok.com',
  'www.tiktok.com',
  'm.tiktok.com',
  'vm.tiktok.com',
  'vt.tiktok.com',
]);

function coerceToUrl(rawInput: string): URL | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  const hasScheme = /^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed);
  const candidate = hasScheme ? trimmed : `https://${trimmed}`;

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

export function extractYouTubeVideoId(url: URL): {
  videoId: string;
  mediaKindLabel: MediaKindLabel;
} | null {
  const host = url.hostname.toLowerCase();
  if (!YOUTUBE_HOSTS.has(host)) return null;

  const cleanId = (raw: string | null | undefined): string | null => {
    if (!raw) return null;
    const trimmed = raw.trim().replace(/[^a-zA-Z0-9_-].*$/, '');
    return /^[a-zA-Z0-9_-]{6,20}$/.test(trimmed) ? trimmed : null;
  };

  if (host === 'youtu.be') {
    const seg = url.pathname.split('/').filter(Boolean)[0];
    const id = cleanId(seg);
    return id ? { videoId: id, mediaKindLabel: 'Video' } : null;
  }

  const vParam = cleanId(url.searchParams.get('v'));
  if (vParam) {
    return { videoId: vParam, mediaKindLabel: 'Video' };
  }

  const shortsMatch = url.pathname.match(
    /^\/shorts\/([a-zA-Z0-9_-]{6,20})(?:\/|$)/i
  );
  if (shortsMatch?.[1]) {
    const id = cleanId(shortsMatch[1]);
    return id ? { videoId: id, mediaKindLabel: 'Short' } : null;
  }

  const pathMatch = url.pathname.match(
    /^\/(?:embed|live|v)\/([a-zA-Z0-9_-]{6,20})(?:\/|$)/i
  );
  if (pathMatch?.[1]) {
    const id = cleanId(pathMatch[1]);
    return id ? { videoId: id, mediaKindLabel: 'Video' } : null;
  }

  return null;
}

function parseInstagramDetails(url: URL): {
  type: 'p' | 'reel' | 'tv' | 'stories';
  shortcode: string;
  normalizedUrl: string;
  mediaKindLabel: MediaKindLabel;
  storyUser?: string;
  isStory?: boolean;
} | null {
  const host = url.hostname.toLowerCase();
  if (!INSTAGRAM_HOSTS.has(host)) return null;

  const mapType = (raw: string): 'p' | 'reel' | 'tv' => {
    const lower = raw.toLowerCase();
    if (lower === 'reels' || lower === 'reel') return 'reel';
    if (lower === 'tv') return 'tv';
    return 'p';
  };

  const labelForType = (type: 'p' | 'reel' | 'tv'): MediaKindLabel => {
    if (type === 'reel') return 'Reel';
    if (type === 'tv') return 'IGTV';
    return 'Post';
  };

  const shareMatch = url.pathname.match(
    /^\/share\/(reel|reels|p|tv)\/([A-Za-z0-9_-]{4,80})(?:\/|$)/i
  );
  if (shareMatch?.[1] && shareMatch?.[2]) {
    const type = mapType(shareMatch[1]);
    const shortcode = shareMatch[2];
    return {
      type,
      shortcode,
      mediaKindLabel: labelForType(type),
      normalizedUrl: `https://www.instagram.com/${type}/${shortcode}/`,
    };
  }

  const directShareMatch = url.pathname.match(
    /^\/share\/([A-Za-z0-9_-]{4,80})(?:\/|$)/i
  );
  if (directShareMatch?.[1]) {
    const shortcode = directShareMatch[1];
    return {
      type: 'reel',
      shortcode,
      mediaKindLabel: 'Reel',
      normalizedUrl: `https://www.instagram.com/share/${shortcode}/`,
    };
  }

  const storyMatch = url.pathname.match(
    /^\/stories\/([A-Za-z0-9._-]{1,64})\/([A-Za-z0-9_-]{4,64})(?:\/|$)/i
  );
  if (storyMatch?.[1] && storyMatch?.[2]) {
    const storyUser = storyMatch[1];
    const storyId = storyMatch[2];
    return {
      type: 'stories',
      shortcode: storyId,
      storyUser,
      isStory: true,
      mediaKindLabel: 'Story',
      normalizedUrl: `https://www.instagram.com/stories/${storyUser}/${storyId}/`,
    };
  }

  const stdMatch = url.pathname.match(
    /^\/(?:[^/]+\/)?(reel|reels|p|tv)\/([A-Za-z0-9_-]{4,80})(?:\/|$)/i
  );
  if (stdMatch?.[1] && stdMatch?.[2]) {
    const type = mapType(stdMatch[1]);
    const shortcode = stdMatch[2];
    return {
      type,
      shortcode,
      mediaKindLabel: labelForType(type),
      normalizedUrl: `https://www.instagram.com/${type}/${shortcode}/`,
    };
  }

  return null;
}

function parseTikTokDetails(url: URL): {
  shortcode: string;
  normalizedUrl: string;
  mediaKindLabel: MediaKindLabel;
} | null {
  const host = url.hostname.toLowerCase();
  if (!TIKTOK_HOSTS.has(host)) return null;

  // Shortened links: vm.tiktok.com/{code} or vt.tiktok.com/{code} or tiktok.com/t/{code}
  if (host === 'vm.tiktok.com' || host === 'vt.tiktok.com') {
    const seg = url.pathname.split('/').filter(Boolean)[0];
    if (seg && /^[A-Za-z0-9_-]{4,40}$/.test(seg)) {
      return {
        shortcode: seg,
        mediaKindLabel: 'TikTok',
        normalizedUrl: `https://${host}/${seg}`,
      };
    }
    return null;
  }

  const shortTMatch = url.pathname.match(/^\/t\/([A-Za-z0-9_-]{4,40})(?:\/|$)/i);
  if (shortTMatch?.[1]) {
    return {
      shortcode: shortTMatch[1],
      mediaKindLabel: 'TikTok',
      normalizedUrl: `https://www.tiktok.com/t/${shortTMatch[1]}/`,
    };
  }

  // Standard /@username/video/{id} or /@username/photo/{id}
  const userMediaMatch = url.pathname.match(
    /^\/(@[A-Za-z0-9._-]+)\/(video|photo)\/([0-9]{6,30})(?:\/|$)/i
  );
  if (userMediaMatch?.[1] && userMediaMatch?.[2] && userMediaMatch?.[3]) {
    const user = userMediaMatch[1];
    const kind = userMediaMatch[2].toLowerCase();
    const id = userMediaMatch[3];
    return {
      shortcode: id,
      mediaKindLabel: kind === 'photo' ? 'Photo' : 'TikTok',
      normalizedUrl: `https://www.tiktok.com/${user}/${kind}/${id}`,
    };
  }

  // Direct /video/{id} or /v/{id}.html
  const directMatch = url.pathname.match(
    /^\/(?:video|v)\/([0-9]{6,30})(?:\.html|\/|$)/i
  );
  if (directMatch?.[1]) {
    return {
      shortcode: directMatch[1],
      mediaKindLabel: 'TikTok',
      normalizedUrl: `https://www.tiktok.com/video/${directMatch[1]}`,
    };
  }

  return null;
}

export function detectPlatformHint(rawInput: string): MediaPlatform | null {
  const url = coerceToUrl(rawInput);
  if (!url) return null;
  const host = url.hostname.toLowerCase();
  if (YOUTUBE_HOSTS.has(host)) return 'youtube';
  if (INSTAGRAM_HOSTS.has(host)) return 'instagram';
  if (TIKTOK_HOSTS.has(host)) return 'tiktok';
  return null;
}

export function isYouTube(rawInput: string): boolean {
  const url = coerceToUrl(rawInput);
  if (!url) return false;
  return extractYouTubeVideoId(url) !== null;
}

export function isInstagram(rawInput: string): boolean {
  const url = coerceToUrl(rawInput);
  if (!url) return false;
  return parseInstagramDetails(url) !== null;
}

export function isTikTok(rawInput: string): boolean {
  const url = coerceToUrl(rawInput);
  if (!url) return false;
  return parseTikTokDetails(url) !== null;
}

export function parseMediaLink(rawInput: string): ParseMediaLinkResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return { valid: false, error: INVALID_LINK_MESSAGE };
  }

  const url = coerceToUrl(trimmed);
  if (!url) {
    return { valid: false, error: INVALID_LINK_MESSAGE };
  }

  const yt = extractYouTubeVideoId(url);
  if (yt) {
    return {
      valid: true,
      platform: 'youtube',
      originalUrl: url.toString(),
      shortcode: yt.videoId,
      videoId: yt.videoId,
      mediaKindLabel: yt.mediaKindLabel,
      normalizedUrl:
        yt.mediaKindLabel === 'Short'
          ? `https://www.youtube.com/shorts/${yt.videoId}`
          : `https://www.youtube.com/watch?v=${yt.videoId}`,
    };
  }

  const ig = parseInstagramDetails(url);
  if (ig) {
    const isMultiMediaPost =
      ig.type === 'p' || url.searchParams.has('img_index');
    return {
      valid: true,
      platform: 'instagram',
      originalUrl: url.toString(),
      shortcode: ig.shortcode,
      instagramType: ig.type,
      storyUser: ig.storyUser,
      isStory: ig.isStory,
      isMultiMediaPost,
      mediaKindLabel: ig.mediaKindLabel,
      normalizedUrl: ig.normalizedUrl,
    };
  }

  const tt = parseTikTokDetails(url);
  if (tt) {
    return {
      valid: true,
      platform: 'tiktok',
      originalUrl: url.toString(),
      shortcode: tt.shortcode,
      isMultiMediaPost: tt.mediaKindLabel === 'Photo',
      mediaKindLabel: tt.mediaKindLabel,
      normalizedUrl: tt.normalizedUrl,
    };
  }

  const hostHint = detectPlatformHint(trimmed);
  if (hostHint) {
    return { valid: false, error: PROFILE_ONLY_MESSAGE };
  }

  return { valid: false, error: INVALID_LINK_MESSAGE };
}

/**
 * Extracts and normalizes the first YouTube, Instagram, or TikTok URL from arbitrary text.
 */
export function extractMediaUrlFromText(rawText: string): string | null {
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const direct = parseMediaLink(trimmed);
  if (direct.valid) {
    return direct.normalizedUrl;
  }

  const urlMatches = trimmed.match(/https?:\/\/[^\s"'<>]+/gi) || [];
  for (const candidate of urlMatches) {
    const cleaned = candidate.replace(/[),.;!?]+$/, '');
    const parsed = parseMediaLink(cleaned);
    if (parsed.valid) {
      return parsed.normalizedUrl;
    }
  }

  return null;
}

export const SAVEFROM_URL = 'https://en.savefrom.net/';
export const FASTDL_URL = 'https://fastdl.app/';
export const SSSTIK_URL = 'https://ssstik.io/';

export interface DownloaderSiteTarget {
  name: string;
  url: string;
}

export function getDownloaderTarget(
  platform?: MediaPlatform | null
): DownloaderSiteTarget {
  if (platform === 'instagram') {
    return { name: 'FastDL', url: FASTDL_URL };
  }
  if (platform === 'tiktok') {
    return { name: 'SSSTik', url: SSSTIK_URL };
  }
  return { name: 'SaveFrom', url: SAVEFROM_URL };
}

export function shortenDisplayUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    const host = u.hostname.replace(/^www\./i, '');
    const pathAndQuery = `${u.pathname}${u.search}`;
    const combined = `${host}${pathAndQuery === '/' ? '' : pathAndQuery}`;
    return combined.length > 46 ? `${combined.slice(0, 43)}...` : combined;
  } catch {
    const clean = rawUrl.trim();
    return clean.length > 46 ? `${clean.slice(0, 43)}...` : clean;
  }
}

function stripUnsafeAndEmojis(input: string): string {
  let cleaned = input
    .replace(/[/\\:*?"<>|\u0000-\u001F\u007F]/g, ' ')
    .replace(/[\u200D\uFE0E\uFE0F]/g, '');

  try {
    cleaned = cleaned.replace(/\p{Extended_Pictographic}/gu, '');
  } catch {
    cleaned = cleaned.replace(/[\uD800-\uDBFF][\uDC00-\uDFFF]/g, '');
  }

  return cleaned.replace(/\s+/g, ' ').trim();
}

export function sanitizeFilename(
  rawAuthor: string,
  rawShortcode: string,
  rawExt: string
): string {
  const cleanAuthor = stripUnsafeAndEmojis(rawAuthor)
    .replace(/^@+/, '')
    .replace(/\s+/g, '_')
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .replace(/^_+|_+$/g, '');

  const cleanCode = stripUnsafeAndEmojis(rawShortcode)
    .replace(/\s+/g, '')
    .replace(/[^a-zA-Z0-9._-]/g, '');

  const cleanExt =
    stripUnsafeAndEmojis(rawExt)
      .replace(/[^a-zA-Z0-9]/g, '')
      .toLowerCase() || 'mp4';

  const combinedBase = `${cleanAuthor || 'media'}-${cleanCode || 'clip'}`;
  const maxBaseLen = Math.max(1, 80 - cleanExt.length - 1);
  const clampedBase = combinedBase.slice(0, maxBaseLen).replace(/-+$/, '');

  return `${clampedBase || 'media'}.${cleanExt}`;
}
