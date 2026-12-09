import 'dotenv/config';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import fs from 'node:fs';
import http from 'node:http';
import net from 'node:net';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';
import { GoogleGenAI, type Content, type Part } from '@google/genai';
import { getApp, getApps, initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

interface FirebaseClientConfig {
  apiKey?: string;
  projectId?: string;
}

function loadFirebaseConfig(): FirebaseClientConfig {
  try {
    const configPath = path.resolve(__dirname, 'firebase-applet-config.json');
    const raw = fs.readFileSync(configPath, 'utf8');
    return JSON.parse(raw) as FirebaseClientConfig;
  } catch {
    return {};
  }
}

const firebaseConfig = loadFirebaseConfig();
const firebaseAdminApp = firebaseConfig.projectId
  ? getApps().length
    ? getApp()
    : initializeApp({ projectId: firebaseConfig.projectId })
  : null;

// Short-lived in-memory cache of verified Firebase ID tokens (hash -> uid + expiry)
const tokenCache = new Map<string, { uid: string; expiresAt: number }>();

async function verifyFirebaseBearerToken(req: Request): Promise<string | null> {
  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    console.warn('[auth] Missing or malformed Authorization Bearer header', {
      path: req.path,
      hasHeader: Boolean(authHeader),
    });
    return null;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken || idToken.length > 4096) {
    console.warn('[auth] Empty or oversized Firebase ID token', { path: req.path });
    return null;
  }

  const tokenHash = crypto.createHash('sha256').update(idToken).digest('hex');
  const cached = tokenCache.get(tokenHash);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.uid;
  }

  if (!firebaseAdminApp) {
    console.error('[auth] Firebase Admin SDK is not initialized (missing projectId in firebase-applet-config.json)');
    return null;
  }

  try {
    const decoded = await getAuth(firebaseAdminApp).verifyIdToken(idToken);
    if (!decoded.uid) {
      return null;
    }

    const tokenExpMs =
      typeof decoded.exp === 'number' ? decoded.exp * 1000 : Date.now() + 5 * 60 * 1000;
    tokenCache.set(tokenHash, {
      uid: decoded.uid,
      expiresAt: Math.min(Date.now() + 5 * 60 * 1000, tokenExpMs),
    });
    if (tokenCache.size > 500) {
      const oldestKey = tokenCache.keys().next().value;
      if (oldestKey) tokenCache.delete(oldestKey);
    }
    return decoded.uid;
  } catch (err) {
    const errCode =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code?: unknown }).code)
        : 'unknown';
    console.warn('[auth] Firebase ID token verification failed', {
      path: req.path,
      projectId: firebaseConfig.projectId || null,
      code: errCode,
    });
    return null;
  }
}

function sanitizeHttpsUrl(raw: string | undefined, fallback = ''): string {
  if (!raw) return fallback;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') {
      return parsed.toString();
    }
    if (parsed.protocol === 'http:') {
      parsed.protocol = 'https:';
      return parsed.toString();
    }
    return fallback;
  } catch {
    return fallback;
  }
}

interface SyncChannelInput {
  id: string;
  handle: string;
  channelUrl: string;
  youtubeChannelId?: string;
  uploadsPlaylistId?: string;
}

interface YouTubeApiChannelItem {
  id: string;
  snippet?: {
    title?: string;
    customUrl?: string;
    thumbnails?: {
      high?: { url?: string };
      medium?: { url?: string };
      default?: { url?: string };
    };
  };
  statistics?: {
    subscriberCount?: string;
    hiddenSubscriberCount?: boolean;
    videoCount?: string;
  };
  contentDetails?: {
    relatedPlaylists?: {
      uploads?: string;
    };
  };
}

class YouTubeApiError extends Error {
  status: number;
  code: string;

  constructor(status: number, code: string, message: string) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

async function callYouTubeApi<T>(
  endpoint: string,
  params: Record<string, string>,
  apiKey: string
): Promise<T> {
  const url = new URL(`https://www.googleapis.com/youtube/v3/${endpoint}`);
  for (const [k, v] of Object.entries(params)) {
    url.searchParams.set(k, v);
  }
  url.searchParams.set('key', apiKey);

  const response = await fetch(url.toString());
  if (!response.ok) {
    let reason = '';
    let message = `YouTube API request failed (${response.status}).`;
    try {
      const errBody = (await response.json()) as {
        error?: {
          message?: string;
          errors?: Array<{ reason?: string; message?: string }>;
        };
      };
      reason = errBody.error?.errors?.[0]?.reason || '';
      if (errBody.error?.message) {
        message = errBody.error.message;
      }
    } catch {
      // Ignore parse failure
    }

    if (
      response.status === 429 ||
      reason === 'quotaExceeded' ||
      reason === 'dailyLimitExceeded' ||
      reason === 'rateLimitExceeded' ||
      message.toLowerCase().includes('quota')
    ) {
      throw new YouTubeApiError(
        429,
        'QUOTA_EXCEEDED',
        'YouTube Data API daily quota exceeded. Cached data remains available, and fresh sync will resume after Google resets the daily quota.'
      );
    }

    if (
      response.status === 400 &&
      (reason === 'keyInvalid' || message.toLowerCase().includes('api key'))
    ) {
      throw new YouTubeApiError(
        400,
        'INVALID_YOUTUBE_API_KEY',
        'The configured YOUTUBE_API_KEY appears invalid. Please double-check your secret value.'
      );
    }

    throw new YouTubeApiError(response.status, reason || 'YOUTUBE_API_ERROR', message);
  }

  return (await response.json()) as T;
}

function parseChannelLookupHint(ch: SyncChannelInput): {
  type: 'id' | 'handle' | 'username' | 'search';
  value: string;
} {
  if (ch.youtubeChannelId && /^UC[a-zA-Z0-9_\-]+$/.test(ch.youtubeChannelId)) {
    return { type: 'id', value: ch.youtubeChannelId };
  }

  const url = ch.channelUrl.trim();
  const channelIdMatch = url.match(/youtube\.com\/channel\/(UC[a-zA-Z0-9_\-]+)/i);
  if (channelIdMatch?.[1]) {
    return { type: 'id', value: channelIdMatch[1] };
  }

  const handleFromUrl = url.match(/youtube\.com\/@([a-zA-Z0-9._\-]+)/i);
  if (handleFromUrl?.[1]) {
    return { type: 'handle', value: handleFromUrl[1] };
  }

  const userFromUrl = url.match(/youtube\.com\/user\/([a-zA-Z0-9._\-]+)/i);
  if (userFromUrl?.[1]) {
    return { type: 'username', value: userFromUrl[1] };
  }

  const customFromUrl = url.match(/youtube\.com\/c\/([a-zA-Z0-9._\-]+)/i);
  if (customFromUrl?.[1]) {
    return { type: 'handle', value: customFromUrl[1] };
  }

  const cleanedHandle = ch.handle.replace(/^@/, '').trim();
  if (cleanedHandle) {
    return { type: 'handle', value: cleanedHandle };
  }

  return { type: 'search', value: url };
}

function extractChannelLogo(item: YouTubeApiChannelItem): string {
  const thumbs = item.snippet?.thumbnails;
  return sanitizeHttpsUrl(
    thumbs?.medium?.url || thumbs?.default?.url || thumbs?.high?.url || ''
  );
}

async function resolveChannelsMetadata(
  inputs: SyncChannelInput[],
  apiKey: string
): Promise<Map<string, YouTubeApiChannelItem>> {
  const resultMap = new Map<string, YouTubeApiChannelItem>();
  const hints = inputs.map((ch) => ({
    input: ch,
    hint: parseChannelLookupHint(ch),
  }));

  // 1. Batch all known UC... channel IDs into a single 1-unit channels.list call
  const idEntries = hints.filter((h) => h.hint.type === 'id');
  if (idEntries.length > 0) {
    for (let i = 0; i < idEntries.length; i += 50) {
      const chunk = idEntries.slice(i, i + 50);
      const idsParam = chunk.map((c) => c.hint.value).join(',');
      const data = await callYouTubeApi<{ items?: YouTubeApiChannelItem[] }>(
        'channels',
        {
          part: 'snippet,statistics,contentDetails',
          id: idsParam,
          maxResults: '50',
        },
        apiKey
      );
      const byYtId = new Map((data.items || []).map((it) => [it.id, it]));
      for (const entry of chunk) {
        const matched = byYtId.get(entry.hint.value);
        if (matched) {
          resultMap.set(entry.input.id, matched);
        }
      }
    }
  }

  // 2. Resolve @handle / username lookups individually (1 unit each)
  const nonIdEntries = hints.filter((h) => !resultMap.has(h.input.id));
  for (const entry of nonIdEntries) {
    let matchedItem: YouTubeApiChannelItem | undefined;

    if (entry.hint.type === 'handle') {
      const handleWithAt = entry.hint.value.startsWith('@')
        ? entry.hint.value
        : `@${entry.hint.value}`;
      const data = await callYouTubeApi<{ items?: YouTubeApiChannelItem[] }>(
        'channels',
        {
          part: 'snippet,statistics,contentDetails',
          forHandle: handleWithAt,
        },
        apiKey
      );
      matchedItem = data.items?.[0];
    } else if (entry.hint.type === 'username') {
      const data = await callYouTubeApi<{ items?: YouTubeApiChannelItem[] }>(
        'channels',
        {
          part: 'snippet,statistics,contentDetails',
          forUsername: entry.hint.value,
        },
        apiKey
      );
      matchedItem = data.items?.[0];
    }

    // Fallback to search only when handle/username did not match
    if (!matchedItem && entry.hint.value) {
      const searchData = await callYouTubeApi<{
        items?: Array<{ id?: { channelId?: string } }>;
      }>(
        'search',
        {
          part: 'snippet',
          type: 'channel',
          q: entry.hint.value,
          maxResults: '1',
        },
        apiKey
      );
      const foundId = searchData.items?.[0]?.id?.channelId;
      if (foundId) {
        const chData = await callYouTubeApi<{ items?: YouTubeApiChannelItem[] }>(
          'channels',
          {
            part: 'snippet,statistics,contentDetails',
            id: foundId,
          },
          apiKey
        );
        matchedItem = chData.items?.[0];
      }
    }

    if (matchedItem) {
      resultMap.set(entry.input.id, matchedItem);
    }
  }

  return resultMap;
}

type GeminiModelGroup = 'flash_lite' | 'pro' | 'other';
type GeminiPurpose = 'chat' | 'voice' | 'images';

interface GeminiModelItem {
  id: string;
  displayName: string;
  description?: string;
  group: GeminiModelGroup;
  purposes: GeminiPurpose[];
  supportedActions: string[];
  inputTokenLimit?: number;
  outputTokenLimit?: number;
}

const MISSING_GEMINI_KEY_MESSAGE =
  'Gemini API key is missing. Add GEMINI_API_KEY in AI Studio Settings > Secrets.';

let cachedStandardClient: { key: string; client: GoogleGenAI } | null = null;
let cachedTtsClient: { key: string; client: GoogleGenAI } | null = null;

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  if (!apiKey) return null;
  if (!cachedStandardClient || cachedStandardClient.key !== apiKey) {
    cachedStandardClient = {
      key: apiKey,
      client: new GoogleGenAI({
        apiKey,
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      }),
    };
  }
  return cachedStandardClient.client;
}

function getGeminiTtsClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim() || '';
  if (!apiKey) return null;
  if (!cachedTtsClient || cachedTtsClient.key !== apiKey) {
    cachedTtsClient = {
      key: apiKey,
      client: new GoogleGenAI({
        apiKey,
        apiVersion: 'v1beta',
        httpOptions: {
          headers: {
            'User-Agent': 'aistudio-build',
          },
        },
      }),
    };
  }
  return cachedTtsClient.client;
}

function classifyGeminiModelGroup(
  id: string,
  displayName: string
): GeminiModelGroup {
  const combined = `${id} ${displayName}`.toLowerCase();
  if (combined.includes('flash') || combined.includes('lite')) {
    return 'flash_lite';
  }
  if (/\bpro\b/.test(combined) || combined.includes('-pro')) {
    return 'pro';
  }
  return 'other';
}

function classifyGeminiModelPurposes(
  id: string,
  displayName: string,
  supportedActions: string[]
): GeminiPurpose[] {
  const lowerId = id.toLowerCase();
  const lowerName = displayName.toLowerCase();
  const actionsLower = supportedActions.map((a) => a.toLowerCase());
  const supportsGenerate = actionsLower.includes('generatecontent');
  const supportsPredict = actionsLower.includes('predict');

  if (
    /(embedding|aqa|lyria|veo|native-audio|live-preview|realtime|transcribe|deep-research|antigravity|genie|gemini-omni|robotics|computer-use)/i.test(
      lowerId
    )
  ) {
    return [];
  }

  if (/(^|[-_])tts($|[-_])/i.test(lowerId) || /\btts\b/i.test(lowerName)) {
    return supportsGenerate ? ['voice'] : [];
  }

  if (
    /^imagen-/i.test(lowerId) ||
    lowerId.includes('nano-banana') ||
    lowerId.includes('-image') ||
    lowerName.includes('imagen') ||
    (supportsPredict && !supportsGenerate)
  ) {
    return supportsGenerate || supportsPredict ? ['images'] : [];
  }

  if (supportsGenerate) {
    return ['chat'];
  }

  return [];
}

function pickDefaultForPurpose(
  models: GeminiModelItem[],
  purpose: GeminiPurpose
): string | null {
  const filtered = models.filter((m) => m.purposes.includes(purpose));
  if (filtered.length === 0) return null;

  if (purpose === 'chat') {
    const nonSpecialtyFlash = filtered.find(
      (m) =>
        m.group === 'flash_lite' &&
        m.id.toLowerCase().includes('flash') &&
        !/(image|tts|audio|live|robotics|customtools)/i.test(m.id)
    );
    if (nonSpecialtyFlash) return nonSpecialtyFlash.id;

    const anyFlashLite = filtered.find((m) => m.group === 'flash_lite');
    if (anyFlashLite) return anyFlashLite.id;

    const anyPro = filtered.find((m) => m.group === 'pro');
    if (anyPro) return anyPro.id;
  }

  if (purpose === 'voice') {
    const flashTts = filtered.find((m) => m.id.toLowerCase().includes('flash'));
    if (flashTts) return flashTts.id;
  }

  if (purpose === 'images') {
    const flashImg = filtered.find(
      (m) =>
        m.id.toLowerCase().includes('flash-image') ||
        m.id.toLowerCase().includes('nano-banana')
    );
    if (flashImg) return flashImg.id;
  }

  return filtered[0].id;
}

function classifyGeminiError(err: unknown): {
  status: number;
  errorCode: string;
  message: string;
} {
  const raw = err instanceof Error ? err.message : String(err ?? '');
  const lower = raw.toLowerCase();
  const statusHint =
    typeof err === 'object' &&
    err !== null &&
    'status' in err &&
    typeof (err as { status?: unknown }).status === 'number'
      ? Number((err as { status: number }).status)
      : undefined;

  if (
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('invalid api key') ||
    statusHint === 401
  ) {
    return {
      status: 401,
      errorCode: 'INVALID_GEMINI_API_KEY',
      message:
        'Your Gemini API key is invalid or expired. Check GEMINI_API_KEY in AI Studio Settings > Secrets and try again.',
    };
  }

  if (
    lower.includes('billing') ||
    lower.includes('paid tier') ||
    lower.includes('payment') ||
    lower.includes('billed user') ||
    lower.includes('free tier') ||
    lower.includes('limit: 0') ||
    statusHint === 402
  ) {
    return {
      status: 402,
      errorCode: 'BILLING_REQUIRED',
      message:
        'This model requires billing enabled on your Gemini API key project (or has a 0 free-tier limit). Enable billing in Google AI Studio or pick a model from the Free section.',
    };
  }

  if (
    statusHint === 429 ||
    lower.includes('resource_exhausted') ||
    lower.includes('quota') ||
    lower.includes('rate limit') ||
    lower.includes('too many requests')
  ) {
    return {
      status: 429,
      errorCode: 'QUOTA_EXCEEDED',
      message:
        'Gemini API quota or rate limit exceeded. Wait a moment, switch to a model in the Free section, or check your API plan.',
    };
  }

  if (
    statusHint === 403 ||
    lower.includes('permission_denied') ||
    lower.includes('not authorized')
  ) {
    return {
      status: 403,
      errorCode: 'MODEL_ACCESS_DENIED',
      message:
        'Your GEMINI_API_KEY does not have permission for this model (billing or plan access may be required).',
    };
  }

  if (
    statusHint === 404 ||
    lower.includes('not_found') ||
    lower.includes('not found') ||
    lower.includes('is not supported for')
  ) {
    return {
      status: 404,
      errorCode: 'MODEL_UNAVAILABLE',
      message:
        'That model is not available on your API key for this feature. Refresh the model list or pick a different model.',
    };
  }

  if (
    lower.includes('safety') ||
    lower.includes('blocked') ||
    lower.includes('prohibited')
  ) {
    return {
      status: 400,
      errorCode: 'SAFETY_BLOCKED',
      message:
        'The response was blocked by Gemini safety filters. Try rephrasing your prompt.',
    };
  }

  if (
    lower.includes('enotfound') ||
    lower.includes('econnreset') ||
    lower.includes('etimedout') ||
    lower.includes('fetch failed') ||
    lower.includes('network')
  ) {
    return {
      status: 502,
      errorCode: 'NETWORK_ERROR',
      message:
        'Could not reach Gemini servers right now. Check your connection and try again.',
    };
  }

  return {
    status: statusHint && statusHint >= 400 && statusHint < 600 ? statusHint : 500,
    errorCode: 'GEMINI_ERROR',
    message: 'Gemini could not complete that request. Try again or pick a different model.',
  };
}

const ALLOWED_GEMINI_IMAGE_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'image/heic',
  'image/heif',
]);

const ALLOWED_TTS_VOICE_NAMES = new Set([
  'Kore',
  'Puck',
  'Charon',
  'Fenrir',
  'Zephyr',
  'Aoede',
  'Leda',
  'Orus',
]);

const ALLOWED_IMAGE_ASPECT_RATIOS = new Set([
  '1:1',
  '16:9',
  '9:16',
  '4:3',
  '3:4',
]);

const COBALT_ERROR_MESSAGES: Record<string, string> = {
  'error.api.link.invalid': 'This link is invalid or unsupported by Cobalt.',
  'error.api.link.unsupported': 'This platform or link type is not supported by Cobalt.',
  'error.api.fetch.fail': 'Cobalt could not fetch media from this link.',
  'error.api.fetch.empty': 'No downloadable media was found at this link.',
  'error.api.fetch.critical': 'Cobalt encountered a critical error fetching this post.',
  'error.api.content.post.unavailable': 'This post is unavailable, private, or deleted.',
  'error.api.content.too_long': 'This media is too long to process.',
  'error.api.rate_exceeded': 'Cobalt rate limit reached. Wait a moment and try again.',
  'error.api.youtube.login': 'YouTube blocked this download request on the Cobalt server.',
  'error.api.auth.jwt.missing': 'Cobalt server authentication token is missing.',
  'error.api.auth.jwt.invalid': 'Cobalt server rejected the API key.',
  'error.api.auth.key.missing': 'Cobalt server requires an API key.',
  'error.api.auth.key.invalid': 'COBALT_API_KEY was rejected by the Cobalt server.',
};

function formatCobaltErrorMessage(
  result: Record<string, unknown> | null,
  fallback: string
): string {
  if (!result) return fallback;
  const errField = result.error;
  if (typeof errField === 'string' && errField.trim()) {
    return COBALT_ERROR_MESSAGES[errField.trim()] || errField.trim();
  }
  if (errField && typeof errField === 'object') {
    const errObj = errField as Record<string, unknown>;
    if (typeof errObj.message === 'string' && errObj.message.trim()) {
      return errObj.message.trim();
    }
    if (typeof errObj.code === 'string' && errObj.code.trim()) {
      const code = errObj.code.trim();
      return COBALT_ERROR_MESSAGES[code] || `Cobalt error: ${code}`;
    }
  }
  if (typeof result.text === 'string' && result.text.trim()) {
    return result.text.trim();
  }
  return fallback;
}

function isPrivateOrReservedIp(ipRaw: string): boolean {
  let ip = ipRaw.trim().toLowerCase();
  if (ip.startsWith('::ffff:')) {
    ip = ip.slice(7);
  }
  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map((n) => Number(n));
    if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    if (ip.startsWith('fc') || ip.startsWith('fd')) return true;
    if (/^fe[89ab][0-9a-f]/i.test(ip) || ip.startsWith('fe80:')) return true;
    if (ip.startsWith('ff')) return true;
    return false;
  }
  return true;
}

function isBlockedHostname(hostnameRaw: string): boolean {
  const host = hostnameRaw.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host.endsWith('.arpa')
  ) {
    return true;
  }
  if (net.isIP(host)) {
    return isPrivateOrReservedIp(host);
  }
  return false;
}

async function validateSafeExternalUrl(
  rawUrl: string,
  allowedOrigin?: string
): Promise<URL> {
  const parsed = new URL(rawUrl);
  if (!['http:', 'https:'].includes(parsed.protocol)) {
    throw new Error('Only HTTP and HTTPS URLs are supported.');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Embedded credentials in URLs are not allowed.');
  }
  if (allowedOrigin && parsed.origin === allowedOrigin) {
    return parsed;
  }
  const host = parsed.hostname.replace(/^\[|\]$/g, '');
  if (isBlockedHostname(host)) {
    throw new Error('Private or local network URLs are not allowed.');
  }
  if (!net.isIP(host)) {
    const resolved = await dns.lookup(host, { all: true }).catch(() => []);
    if (!resolved.length || resolved.some((entry) => isPrivateOrReservedIp(entry.address))) {
      throw new Error('Target host resolved to a restricted or unreachable address.');
    }
  }
  return parsed;
}

async function fetchMediaWithSafeRedirects(
  initialUrl: URL,
  signal: AbortSignal,
  allowedOrigin?: string
): Promise<globalThis.Response> {
  let currentUrl = initialUrl;
  for (let hop = 0; hop < 4; hop += 1) {
    const response = await fetch(currentUrl, {
      redirect: 'manual',
      signal,
    });
    if (
      response.status >= 300 &&
      response.status < 400 &&
      response.headers.get('location')
    ) {
      const nextRaw = new URL(
        response.headers.get('location') as string,
        currentUrl
      ).toString();
      currentUrl = await validateSafeExternalUrl(nextRaw, allowedOrigin);
      continue;
    }
    return response;
  }
  throw new Error('Too many redirects while fetching media file.');
}

function looksLikeHtmlText(raw: string): boolean {
  const sample = raw.slice(0, 1024).trim().toLowerCase();
  if (!sample) return false;
  return (
    sample.startsWith('<!doctype html') ||
    sample.startsWith('<html') ||
    sample.startsWith('<head') ||
    sample.startsWith('<body') ||
    sample.startsWith('<?xml') ||
    sample.includes('please wait while your application starts') ||
    /<html[\s>]/i.test(sample)
  );
}

function inferMimeFromFilename(filename: string): string | null {
  const lower = filename.toLowerCase();
  if (lower.endsWith('.mp4') || lower.endsWith('.m4v')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.ogg') || lower.endsWith('.opus')) return 'audio/ogg';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.flac')) return 'audio/flac';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.webp')) return 'image/webp';
  if (lower.endsWith('.gif')) return 'image/gif';
  return null;
}

function inferExtFromMime(mimeRaw: string, mode: 'video' | 'audio'): string {
  const mime = mimeRaw.split(';')[0].trim().toLowerCase();
  if (mime === 'video/mp4') return 'mp4';
  if (mime === 'video/webm') return 'webm';
  if (mime === 'video/quicktime') return 'mov';
  if (mime === 'video/x-matroska') return 'mkv';
  if (mime === 'audio/mpeg' || mime === 'audio/mp3') return 'mp3';
  if (mime === 'audio/mp4' || mime === 'audio/aac') return 'm4a';
  if (mime === 'audio/ogg' || mime === 'audio/opus') return 'ogg';
  if (mime === 'audio/wav' || mime === 'audio/x-wav') return 'wav';
  if (mime === 'audio/flac') return 'flac';
  if (mime === 'image/jpeg') return 'jpg';
  if (mime === 'image/png') return 'png';
  if (mime === 'image/webp') return 'webp';
  if (mime === 'image/gif') return 'gif';
  return mode === 'audio' ? 'mp3' : 'mp4';
}

function normalizeMediaFilenameAndMime(
  rawFilename: string,
  upstreamContentType: string,
  mode: 'video' | 'audio'
): { filename: string; contentType: string } {
  const baseMime = upstreamContentType.split(';')[0].trim().toLowerCase();
  let cleanName = rawFilename
    .replace(/[\r\n"\\/]/g, '_')
    .replace(/\.html?$/i, '')
    .trim()
    .slice(0, 180);

  if (!cleanName) {
    cleanName = mode === 'audio' ? 'cobalt-audio' : 'cobalt-video';
  }

  let finalContentType = baseMime;
  if (!finalContentType || finalContentType === 'application/octet-stream') {
    finalContentType =
      inferMimeFromFilename(cleanName) ||
      (mode === 'audio' ? 'audio/mpeg' : 'video/mp4');
  }

  if (!/\.[a-z0-9]{2,5}$/i.test(cleanName)) {
    const ext = inferExtFromMime(finalContentType, mode);
    cleanName = `${cleanName}.${ext}`;
  }

  return {
    filename: cleanName,
    contentType: finalContentType,
  };
}

type YtdlpConfigIssue =
  | 'INVALID_URL'
  | 'KEY_MISSING'
  | 'KEY_HAS_WHITESPACE'
  | 'KEY_HAS_CONTROL_CHARS'
  | 'KEY_HAS_QUOTES'
  | 'KEY_HAS_BEARER_PREFIX'
  | 'KEY_PLACEHOLDER';

function inspectYtdlpEnvConfig(): {
  hasUrl: boolean;
  urlValid: boolean;
  backendUrl: URL | null;
  ytdlpBase: string;
  hasKey: boolean;
  keyFormatValid: boolean;
  backendKey: string;
  issues: YtdlpConfigIssue[];
} {
  const rawUrl = (
    process.env.YTDLP_BACKEND_URL || 'https://harbor-ytdlp-backend.onrender.com'
  )
    .trim()
    .replace(/\/+$/, '');
  const rawKey = process.env.YTDLP_API_KEY || '';
  const trimmedKey = rawKey.trim();
  const issues: YtdlpConfigIssue[] = [];

  let backendUrl: URL | null = null;
  let urlValid = false;
  if (rawUrl) {
    try {
      const parsed = new URL(rawUrl);
      if (
        ['https:', 'http:'].includes(parsed.protocol) &&
        !parsed.username &&
        !parsed.password &&
        !isBlockedHostname(parsed.hostname)
      ) {
        backendUrl = parsed;
        urlValid = true;
      }
    } catch {
      urlValid = false;
    }
  }
  if (!urlValid) {
    issues.push('INVALID_URL');
  }

  const hasKey = Boolean(trimmedKey);
  if (!hasKey) {
    issues.push('KEY_MISSING');
  } else {
    if (rawKey !== trimmedKey) {
      issues.push('KEY_HAS_WHITESPACE');
    }
    if (/[\r\n]/.test(trimmedKey)) {
      issues.push('KEY_HAS_CONTROL_CHARS');
    }
    if (
      (trimmedKey.startsWith('"') && trimmedKey.endsWith('"')) ||
      (trimmedKey.startsWith("'") && trimmedKey.endsWith("'"))
    ) {
      issues.push('KEY_HAS_QUOTES');
    }
    if (/^bearer\s+/i.test(trimmedKey)) {
      issues.push('KEY_HAS_BEARER_PREFIX');
    }
    if (/^(change-me|your-|example)/i.test(trimmedKey)) {
      issues.push('KEY_PLACEHOLDER');
    }
  }

  const blockingKeyIssues: YtdlpConfigIssue[] = [
    'KEY_MISSING',
    'KEY_HAS_CONTROL_CHARS',
    'KEY_HAS_QUOTES',
    'KEY_HAS_BEARER_PREFIX',
    'KEY_PLACEHOLDER',
  ];
  const keyFormatValid =
    hasKey && !issues.some((issue) => blockingKeyIssues.includes(issue));

  return {
    hasUrl: Boolean(rawUrl),
    urlValid,
    backendUrl,
    ytdlpBase: backendUrl
      ? `${backendUrl.origin}${backendUrl.pathname.replace(/\/+$/, '')}`
      : '',
    hasKey,
    keyFormatValid,
    backendKey: trimmedKey,
    issues,
  };
}

type YtBackendConfigIssue =
  | 'URL_MISSING'
  | 'INVALID_URL'
  | 'KEY_MISSING'
  | 'KEY_HAS_WHITESPACE'
  | 'KEY_HAS_CONTROL_CHARS'
  | 'KEY_HAS_QUOTES'
  | 'KEY_PLACEHOLDER';

function inspectYtBackendEnvConfig(): {
  hasUrl: boolean;
  urlValid: boolean;
  backendUrl: URL | null;
  ytBase: string;
  hasKey: boolean;
  keyFormatValid: boolean;
  backendKey: string;
  issues: YtBackendConfigIssue[];
} {
  const rawUrl = (process.env.YT_BACKEND_URL || '').trim().replace(/\/+$/, '');
  const rawKey = process.env.YT_API_KEY || '';
  const trimmedKey = rawKey.trim();
  const issues: YtBackendConfigIssue[] = [];

  let backendUrl: URL | null = null;
  let urlValid = false;
  if (!rawUrl) {
    issues.push('URL_MISSING');
  } else {
    try {
      const parsed = new URL(rawUrl);
      if (
        ['https:', 'http:'].includes(parsed.protocol) &&
        !parsed.username &&
        !parsed.password &&
        !isBlockedHostname(parsed.hostname)
      ) {
        backendUrl = parsed;
        urlValid = true;
      }
    } catch {
      urlValid = false;
    }
    if (!urlValid) {
      issues.push('INVALID_URL');
    }
  }

  const hasKey = Boolean(trimmedKey);
  if (!hasKey) {
    issues.push('KEY_MISSING');
  } else {
    if (rawKey !== trimmedKey) {
      issues.push('KEY_HAS_WHITESPACE');
    }
    if (/[\r\n]/.test(trimmedKey)) {
      issues.push('KEY_HAS_CONTROL_CHARS');
    }
    if (
      (trimmedKey.startsWith('"') && trimmedKey.endsWith('"')) ||
      (trimmedKey.startsWith("'") && trimmedKey.endsWith("'"))
    ) {
      issues.push('KEY_HAS_QUOTES');
    }
    if (/^(change-me|your-|example)/i.test(trimmedKey)) {
      issues.push('KEY_PLACEHOLDER');
    }
  }

  const blockingKeyIssues: YtBackendConfigIssue[] = [
    'KEY_MISSING',
    'KEY_HAS_CONTROL_CHARS',
    'KEY_HAS_QUOTES',
    'KEY_PLACEHOLDER',
  ];
  const keyFormatValid =
    hasKey && !issues.some((issue) => blockingKeyIssues.includes(issue));

  return {
    hasUrl: Boolean(rawUrl),
    urlValid,
    backendUrl,
    ytBase: backendUrl
      ? `${backendUrl.origin}${backendUrl.pathname.replace(/\/+$/, '')}`
      : '',
    hasKey,
    keyFormatValid,
    backendKey: trimmedKey,
    issues,
  };
}

function validateYouTubeQueryUrl(rawUrl: unknown): URL | null {
  const mediaUrl = typeof rawUrl === 'string' ? rawUrl.trim() : '';
  if (!mediaUrl || mediaUrl.length > 2048) {
    return null;
  }
  let parsedMediaUrl: URL;
  try {
    parsedMediaUrl = new URL(mediaUrl);
  } catch {
    return null;
  }
  const youtubeHosts = new Set([
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'youtu.be',
    'youtube-nocookie.com',
    'music.youtube.com',
  ]);
  if (
    !['http:', 'https:'].includes(parsedMediaUrl.protocol) ||
    !youtubeHosts.has(parsedMediaUrl.hostname.toLowerCase()) ||
    parsedMediaUrl.username ||
    parsedMediaUrl.password
  ) {
    return null;
  }
  return parsedMediaUrl;
}

function extractReadableUpstreamError(
  rawText: string,
  status: number,
  fallbackAction: string
): string {
  const trimmed = rawText.trim();
  if (trimmed) {
    try {
      const parsed = JSON.parse(trimmed) as Record<string, unknown>;
      const candidate =
        (typeof parsed.message === 'string' && parsed.message.trim()) ||
        (typeof parsed.detail === 'string' && parsed.detail.trim()) ||
        (typeof parsed.error === 'string' && parsed.error.trim());
      if (candidate) return candidate.slice(0, 500);
    } catch {
      // Not JSON; fall through to HTML / plain text check
    }
    if (looksLikeHtmlText(trimmed)) {
      return 'The YouTube backend is waking up or returned an HTML error page. Wait a few seconds and retry.';
    }
    return trimmed.slice(0, 500);
  }
  return `${fallbackAction} (HTTP ${status}).`;
}

async function resolveYtBackendContext(
  req: Request,
  res: Response
): Promise<{
  uid: string;
  ytBase: string;
  backendKey: string;
  backendUrl: URL;
} | null> {
  const uid = await verifyFirebaseBearerToken(req);
  if (!uid) {
    res.status(401).json({
      error: 'AUTH_REQUIRED',
      message: 'Please sign in to use the YouTube downloader.',
    });
    return null;
  }

  const cfg = inspectYtBackendEnvConfig();
  if (!cfg.hasUrl || !cfg.hasKey) {
    res.status(424).json({
      error: 'YT_BACKEND_NOT_CONFIGURED',
      message:
        'YouTube downloader is not configured. Add YT_BACKEND_URL and YT_API_KEY to server secrets.',
    });
    return null;
  }

  if (!cfg.urlValid || !cfg.backendUrl) {
    res.status(500).json({
      error: 'INVALID_YT_BACKEND_CONFIG',
      message: 'YT_BACKEND_URL must be a valid public HTTP or HTTPS URL.',
    });
    return null;
  }

  if (!cfg.keyFormatValid) {
    const hintParts: string[] = [];
    if (cfg.issues.includes('KEY_HAS_QUOTES')) {
      hintParts.push('remove surrounding quotation marks');
    }
    if (cfg.issues.includes('KEY_HAS_CONTROL_CHARS')) {
      hintParts.push('remove line breaks');
    }
    if (cfg.issues.includes('KEY_PLACEHOLDER')) {
      hintParts.push('replace the example placeholder with your real secret');
    }
    res.status(424).json({
      error: 'YT_API_KEY_MISCONFIGURED',
      message: `YT_API_KEY in server secrets appears misconfigured (${hintParts.join('; ') || 'invalid format'}).`,
    });
    return null;
  }

  try {
    await validateSafeExternalUrl(cfg.ytBase);
  } catch (err) {
    res.status(500).json({
      error: 'INVALID_YT_BACKEND_CONFIG',
      message:
        err instanceof Error
          ? err.message
          : 'YT_BACKEND_URL target is not allowed.',
    });
    return null;
  }

  return {
    uid,
    ytBase: cfg.ytBase,
    backendKey: cfg.backendKey,
    backendUrl: cfg.backendUrl,
  };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '20mb' }));

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true, service: 'harbor-work' });
  });

  app.get('/api/cobalt/status', (_req: Request, res: Response) => {
    const cobaltBaseRaw = (process.env.COBALT_API_URL || '').trim();
    const cobaltKey = (process.env.COBALT_API_KEY || '').trim();
    res.json({
      configured: Boolean(cobaltBaseRaw && cobaltKey),
      hasUrl: Boolean(cobaltBaseRaw),
      hasKey: Boolean(cobaltKey),
    });
  });

  app.get('/api/yt-downloader/status', (_req: Request, res: Response) => {
    const cfg = inspectYtBackendEnvConfig();
    res.json({
      configured: Boolean(cfg.urlValid && cfg.hasKey && cfg.keyFormatValid),
      hasUrl: cfg.hasUrl,
      hasKey: cfg.hasKey,
      urlValid: cfg.urlValid,
      keyFormatValid: cfg.keyFormatValid,
      issues: cfg.issues,
    });
  });

  app.get('/api/yt-downloader/formats', async (req: Request, res: Response) => {
    const ctx = await resolveYtBackendContext(req, res);
    if (!ctx) return;

    const parsedMediaUrl = validateYouTubeQueryUrl(req.query?.url);
    if (!parsedMediaUrl) {
      res.status(400).json({
        error: 'INVALID_URL',
        message: 'Enter a valid YouTube URL.',
      });
      return;
    }

    const controller = new AbortController();
    let timedOut = false;
    let clientDisconnected = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 120 * 1000);
    const onClose = () => {
      if (!res.writableFinished) {
        clientDisconnected = true;
        controller.abort();
      }
    };
    res.on('close', onClose);

    try {
      const targetUrl = `${ctx.ytBase}/api/formats?url=${encodeURIComponent(
        parsedMediaUrl.toString()
      )}`;
      const upstream = await fetch(targetUrl, {
        method: 'GET',
        headers: {
          'X-Api-Key': ctx.backendKey,
          Accept: 'application/json',
        },
        redirect: 'manual',
        signal: controller.signal,
      });

      if (upstream.status >= 300 && upstream.status < 400) {
        res.status(424).json({
          error: 'YT_BACKEND_REDIRECT',
          message: 'The YouTube backend returned an unexpected redirect.',
        });
        return;
      }

      const rawText = await upstream.text().catch(() => '');
      if (!upstream.ok) {
        const readableMessage = extractReadableUpstreamError(
          rawText,
          upstream.status,
          'Could not fetch video qualities'
        );
        const safeStatus =
          !upstream.status ||
          upstream.status === 401 ||
          upstream.status === 403 ||
          upstream.status >= 500
            ? 424
            : upstream.status;
        res.status(safeStatus).json({
          error:
            upstream.status === 401 || upstream.status === 403
              ? 'YT_API_KEY_REJECTED'
              : 'YT_FORMATS_FAILED',
          message: readableMessage,
        });
        return;
      }

      let payload: unknown = null;
      try {
        payload = JSON.parse(rawText);
      } catch {
        payload = null;
      }
      if (!payload || typeof payload !== 'object') {
        res.status(424).json({
          error: 'YT_UNEXPECTED_RESPONSE',
          message: looksLikeHtmlText(rawText)
            ? 'The YouTube backend is still starting up. Wait a moment and retry.'
            : 'The YouTube backend returned an invalid formats response.',
        });
        return;
      }

      res.setHeader('Cache-Control', 'no-store');
      res.status(200).json(payload);
    } catch (error) {
      if (clientDisconnected) return;
      if (timedOut || controller.signal.aborted) {
        if (!res.headersSent) {
          res.status(424).json({
            error: 'YT_BACKEND_TIMEOUT',
            message: 'Fetching video qualities timed out. Please try again.',
          });
        }
        return;
      }
      console.error('[yt-downloader] formats proxy failed', error);
      if (!res.headersSent) {
        res.status(424).json({
          error: 'YT_BACKEND_UNREACHABLE',
          message: 'Could not reach the YouTube backend. Please retry shortly.',
        });
      }
    } finally {
      clearTimeout(timeout);
      res.off('close', onClose);
    }
  });

  async function proxyYtBackendMediaStream(
    req: Request,
    res: Response,
    endpointPath: '/api/download' | '/api/audio',
    mode: 'video' | 'audio'
  ) {
    const ctx = await resolveYtBackendContext(req, res);
    if (!ctx) return;

    const parsedMediaUrl = validateYouTubeQueryUrl(req.query?.url);
    if (!parsedMediaUrl) {
      res.status(400).json({
        error: 'INVALID_URL',
        message: 'Enter a valid YouTube URL.',
      });
      return;
    }

    const queryParams = new URLSearchParams({
      url: parsedMediaUrl.toString(),
    });

    if (endpointPath === '/api/download') {
      const formatId =
        typeof req.query?.format_id === 'string' ? req.query.format_id.trim() : '';
      if (!formatId || !/^[a-zA-Z0-9._+\-/]{1,64}$/.test(formatId)) {
        res.status(400).json({
          error: 'INVALID_FORMAT_ID',
          message: 'Select a valid video quality format before downloading.',
        });
        return;
      }
      queryParams.set('format_id', formatId);
    }

    const controller = new AbortController();
    let timedOut = false;
    let clientDisconnected = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 15 * 60 * 1000);
    const onClose = () => {
      if (!res.writableFinished) {
        clientDisconnected = true;
        controller.abort();
      }
    };
    res.on('close', onClose);

    try {
      const targetUrl = `${ctx.ytBase}${endpointPath}?${queryParams.toString()}`;
      const upstream = await fetch(targetUrl, {
        method: 'GET',
        headers: {
          'X-Api-Key': ctx.backendKey,
          Accept: '*/*',
        },
        redirect: 'manual',
        signal: controller.signal,
      });

      if (upstream.status >= 300 && upstream.status < 400) {
        res.status(424).json({
          error: 'YT_BACKEND_REDIRECT',
          message: 'The YouTube backend returned an unexpected redirect.',
        });
        return;
      }

      if (!upstream.ok || !upstream.body) {
        const rawErrText = await upstream.text().catch(() => '');
        const readableMessage = extractReadableUpstreamError(
          rawErrText,
          upstream.status,
          mode === 'audio' ? 'MP3 download failed' : 'Video download failed'
        );
        const safeStatus =
          !upstream.status ||
          upstream.status === 401 ||
          upstream.status === 403 ||
          upstream.status >= 500
            ? 424
            : upstream.status;
        res.status(safeStatus).json({
          error:
            upstream.status === 401 || upstream.status === 403
              ? 'YT_API_KEY_REJECTED'
              : 'YT_DOWNLOAD_FAILED',
          message: readableMessage,
        });
        return;
      }

      const upstreamContentType = (
        upstream.headers.get('content-type') || ''
      ).trim();
      const lowerContentType = upstreamContentType.toLowerCase();

      if (
        lowerContentType.includes('application/json') ||
        lowerContentType.includes('text/html') ||
        lowerContentType.includes('application/xhtml') ||
        lowerContentType.startsWith('text/') ||
        lowerContentType.includes('xml')
      ) {
        const bodyText = await upstream.text().catch(() => '');
        const readableMessage = extractReadableUpstreamError(
          bodyText,
          upstream.status,
          'The YouTube service returned unexpected non-media content'
        );
        res.status(424).json({
          error: 'YT_UNEXPECTED_RESPONSE',
          message: readableMessage,
        });
        return;
      }

      const reader = upstream.body.getReader();
      const firstRead = await reader.read();
      if (firstRead.done || !firstRead.value || firstRead.value.length === 0) {
        await reader.cancel().catch(() => {});
        res.status(424).json({
          error: 'EMPTY_YT_STREAM',
          message: 'The YouTube backend returned an empty media stream.',
        });
        return;
      }

      const firstChunk = firstRead.value;
      const headPreview = new TextDecoder('utf-8', { fatal: false }).decode(
        firstChunk.subarray(0, Math.min(firstChunk.length, 1024))
      );
      if (looksLikeHtmlText(headPreview)) {
        await reader.cancel().catch(() => {});
        res.status(424).json({
          error: 'YT_HTML_ERROR',
          message:
            'The YouTube backend returned an HTML page instead of media bytes. Wait a moment and retry.',
        });
        return;
      }

      const upstreamDisp = upstream.headers.get('content-disposition') || '';
      const dispMatch = upstreamDisp.match(/filename="?([^";\r\n]+)"?/i);
      const fallbackName =
        mode === 'audio' ? 'youtube-audio.mp3' : 'youtube-video.mp4';
      const { filename: safeFilename, contentType: finalContentType } =
        normalizeMediaFilenameAndMime(
          dispMatch?.[1] || fallbackName,
          upstreamContentType,
          mode
        );

      res.status(200);
      res.setHeader('Content-Type', finalContentType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(safeFilename)}`
      );
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const contentLength = upstream.headers.get('content-length');
      if (contentLength) {
        res.setHeader('Content-Length', contentLength);
      }

      async function* streamChunks() {
        try {
          yield firstChunk;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.length > 0) {
              yield value;
            }
          }
        } finally {
          reader.releaseLock();
        }
      }

      await pipeline(Readable.from(streamChunks()), res, {
        signal: controller.signal,
      });
    } catch (error) {
      if (clientDisconnected) {
        if (res.headersSent && !res.writableEnded) {
          res.end();
        }
        return;
      }
      if (timedOut || controller.signal.aborted) {
        if (!res.headersSent) {
          res.status(424).json({
            error: 'YT_BACKEND_TIMEOUT',
            message: 'The YouTube download request timed out. Please try again.',
          });
        } else if (!res.writableEnded) {
          res.destroy();
        }
        return;
      }
      console.error('[yt-downloader] stream proxy failed', error);
      if (!res.headersSent) {
        res.status(424).json({
          error: 'YT_BACKEND_UNREACHABLE',
          message: 'Could not reach the YouTube backend. Please retry shortly.',
        });
      } else if (!res.writableEnded) {
        res.destroy(error instanceof Error ? error : undefined);
      }
    } finally {
      clearTimeout(timeout);
      res.off('close', onClose);
    }
  }

  app.get('/api/yt-downloader/download', async (req: Request, res: Response) => {
    await proxyYtBackendMediaStream(req, res, '/api/download', 'video');
  });

  app.get('/api/yt-downloader/audio', async (req: Request, res: Response) => {
    await proxyYtBackendMediaStream(req, res, '/api/audio', 'audio');
  });

  app.get('/api/ytdlp/status', async (req: Request, res: Response) => {
    const cfg = inspectYtdlpEnvConfig();
    const shouldProbe = req.query?.probe === '1' || req.query?.probe === 'true';
    let remoteHealth: Record<string, unknown> | null = null;

    if (shouldProbe && cfg.urlValid && cfg.ytdlpBase) {
      const probeCtrl = new AbortController();
      const probeTimer = setTimeout(() => probeCtrl.abort(), 5000);
      try {
        const healthRes = await fetch(`${cfg.ytdlpBase}/health`, {
          method: 'GET',
          signal: probeCtrl.signal,
        });
        if (healthRes.ok) {
          const data = (await healthRes.json().catch(() => null)) as Record<
            string,
            unknown
          > | null;
          if (data) {
            remoteHealth = {
              ok: Boolean(data.ok),
              ytDlpVersion:
                typeof data.yt_dlp_version === 'string' ? data.yt_dlp_version : null,
              potProviderUrl: Boolean(data.pot_provider_url),
              potProviderReachable:
                typeof data.pot_provider_reachable === 'boolean'
                  ? data.pot_provider_reachable
                  : null,
              cookiesConfigured:
                typeof data.cookies_configured === 'boolean'
                  ? data.cookies_configured
                  : null,
              proxyConfigured:
                typeof data.proxy_configured === 'boolean'
                  ? data.proxy_configured
                  : null,
            };
          }
        } else {
          remoteHealth = { ok: false, status: healthRes.status };
        }
      } catch {
        remoteHealth = { ok: false, reachable: false };
      } finally {
        clearTimeout(probeTimer);
      }
    }

    res.json({
      configured: Boolean(cfg.urlValid && cfg.hasKey && cfg.keyFormatValid),
      hasUrl: cfg.hasUrl,
      hasKey: cfg.hasKey,
      urlValid: cfg.urlValid,
      keyFormatValid: cfg.keyFormatValid,
      issues: cfg.issues,
      ...(shouldProbe ? { remoteHealth } : {}),
    });
  });

  app.post('/api/ytdlp/download', async (req: Request, res: Response) => {
    const uid = await verifyFirebaseBearerToken(req);
    if (!uid) {
      res.status(401).json({
        error: 'AUTH_REQUIRED',
        message: 'Please sign in to use the downloader.',
      });
      return;
    }

    const cfg = inspectYtdlpEnvConfig();
    if (!cfg.hasUrl || !cfg.hasKey) {
      console.warn('[ytdlp] Missing server configuration', { issues: cfg.issues });
      res.status(424).json({
        error: 'YTDLP_NOT_CONFIGURED',
        message:
          'YouTube downloader is not configured. Add YTDLP_API_KEY to server secrets.',
      });
      return;
    }

    if (!cfg.urlValid || !cfg.backendUrl) {
      console.warn('[ytdlp] Invalid YTDLP_BACKEND_URL configuration');
      res.status(500).json({
        error: 'INVALID_YTDLP_CONFIG',
        message: 'YTDLP_BACKEND_URL must be a valid public HTTP or HTTPS URL.',
      });
      return;
    }

    if (!cfg.keyFormatValid) {
      console.warn('[ytdlp] YTDLP_API_KEY formatting issue detected in server secrets', {
        issues: cfg.issues,
      });
      const hintParts: string[] = [];
      if (cfg.issues.includes('KEY_HAS_QUOTES')) {
        hintParts.push('remove surrounding quotation marks');
      }
      if (cfg.issues.includes('KEY_HAS_BEARER_PREFIX')) {
        hintParts.push('remove the "Bearer " prefix (store only the raw secret)');
      }
      if (cfg.issues.includes('KEY_HAS_CONTROL_CHARS')) {
        hintParts.push('remove line breaks');
      }
      if (cfg.issues.includes('KEY_PLACEHOLDER')) {
        hintParts.push('replace the example placeholder with your real secret');
      }
      res.status(424).json({
        error: 'YTDLP_KEY_MISCONFIGURED',
        message: `YTDLP_API_KEY in AI Studio Secrets appears misconfigured (${hintParts.join('; ') || 'invalid format'}).`,
      });
      return;
    }

    const backendUrl = cfg.backendUrl;
    const backendKey = cfg.backendKey;
    const ytdlpBase = cfg.ytdlpBase;

    const mediaUrl = typeof req.body?.url === 'string' ? req.body.url.trim() : '';
    if (!mediaUrl || mediaUrl.length > 2048) {
      res.status(400).json({ error: 'INVALID_URL', message: 'Enter a valid YouTube URL.' });
      return;
    }
    let parsedMediaUrl: URL;
    try {
      parsedMediaUrl = new URL(mediaUrl);
    } catch {
      res.status(400).json({ error: 'INVALID_URL', message: 'Enter a valid YouTube URL.' });
      return;
    }
    const youtubeHosts = new Set([
      'youtube.com',
      'www.youtube.com',
      'm.youtube.com',
      'youtu.be',
      'youtube-nocookie.com',
      'music.youtube.com',
    ]);
    if (
      !['http:', 'https:'].includes(parsedMediaUrl.protocol) ||
      !youtubeHosts.has(parsedMediaUrl.hostname.toLowerCase()) ||
      parsedMediaUrl.username ||
      parsedMediaUrl.password
    ) {
      res.status(400).json({
        error: 'INVALID_URL',
        message: 'Only valid YouTube URLs are accepted by this endpoint.',
      });
      return;
    }

    const mode: 'video' | 'audio' = req.body?.mode === 'audio' ? 'audio' : 'video';
    const allowedQualities = new Set(['best', '1080', '720', '480', '360']);
    const quality = allowedQualities.has(String(req.body?.quality))
      ? String(req.body.quality)
      : '720';

    const controller = new AbortController();
    let timedOut = false;
    let clientDisconnected = false;
    const timeout = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, 15 * 60 * 1000);
    const onClose = () => {
      if (!res.writableFinished) {
        clientDisconnected = true;
        controller.abort();
      }
    };
    res.on('close', onClose);

    try {
      console.info('[ytdlp] Forwarding verified user request to yt-dlp backend', {
        uidPrefix: uid.slice(0, 6),
        mode,
        quality,
        targetHost: backendUrl.hostname,
        keyConfigured: true,
        configWarnings: cfg.issues,
      });

      const upstream = await fetch(`${ytdlpBase}/download`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${backendKey}`,
          Accept: '*/*',
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ url: parsedMediaUrl.toString(), mode, quality }),
        signal: controller.signal,
      });

      if (!upstream.ok || !upstream.body) {
        const rawErrText = await upstream.text().catch(() => '');
        let errJson: Record<string, unknown> | null = null;
        try {
          errJson = JSON.parse(rawErrText) as Record<string, unknown>;
        } catch {
          errJson = null;
        }

        const upstreamDetail =
          errJson && typeof errJson.detail === 'string' ? errJson.detail.trim() : '';

        console.warn('[ytdlp] Upstream yt-dlp backend returned non-OK response', {
          status: upstream.status,
          targetHost: backendUrl.hostname,
        });

        if (
          upstream.status === 503 &&
          upstreamDetail.toLowerCase().includes('ytdlp_api_key')
        ) {
          console.error(
            '[ytdlp] Render backend reported YTDLP_API_KEY is missing in Render Environment Variables (503).'
          );
          res.status(424).json({
            error: 'YTDLP_BACKEND_KEY_MISSING',
            message:
              'The Render yt-dlp backend is missing YTDLP_API_KEY in its Render Environment Variables.',
          });
          return;
        }

        if (upstream.status === 401) {
          const isMissingBearer = upstreamDetail
            .toLowerCase()
            .includes('missing bearer');
          console.error('[ytdlp] Upstream rejected backend authorization (401)', {
            reason: isMissingBearer ? 'missing_bearer_header' : 'invalid_bearer_token',
            targetHost: backendUrl.hostname,
            configWarnings: cfg.issues,
          });
          res.status(424).json({
            error: isMissingBearer ? 'YTDLP_BEARER_MISSING' : 'YTDLP_API_KEY_INVALID',
            message: isMissingBearer
              ? 'The Render yt-dlp backend did not receive an Authorization: Bearer token from the proxy.'
              : 'The Render yt-dlp backend rejected YTDLP_API_KEY (401 Invalid Bearer token). Ensure YTDLP_API_KEY in Google AI Studio Secrets exactly matches YTDLP_API_KEY in Render Environment Variables.',
          });
          return;
        }

        const safeStatus =
          !upstream.status || upstream.status === 403 || upstream.status >= 500
            ? 424
            : upstream.status;

        if (errJson) {
          const detailMsg =
            (typeof errJson.message === 'string' && errJson.message.trim()) ||
            (typeof errJson.detail === 'string' && errJson.detail.trim()) ||
            (typeof errJson.error === 'string' && errJson.error.trim()) ||
            `YouTube download failed (HTTP ${upstream.status}).`;
          res.status(safeStatus).json({
            error: 'YTDLP_REQUEST_FAILED',
            message: detailMsg,
          });
          return;
        }

        if (looksLikeHtmlText(rawErrText)) {
          res.status(424).json({
            error: 'YTDLP_HTML_ERROR',
            message:
              'The YouTube download service is waking up or returned an HTML page. Wait a few seconds and retry.',
          });
          return;
        }

        res.status(safeStatus).json({
          error: 'YTDLP_REQUEST_FAILED',
          message: `YouTube download failed (HTTP ${upstream.status}).`,
        });
        return;
      }

      const upstreamContentType = (
        upstream.headers.get('content-type') || ''
      ).trim();
      const lowerContentType = upstreamContentType.toLowerCase();

      if (
        lowerContentType.includes('application/json') ||
        lowerContentType.includes('text/html') ||
        lowerContentType.includes('application/xhtml') ||
        lowerContentType.startsWith('text/') ||
        lowerContentType.includes('xml')
      ) {
        const bodyText = await upstream.text().catch(() => '');
        res.status(424).json({
          error: 'YTDLP_UNEXPECTED_RESPONSE',
          message: looksLikeHtmlText(bodyText)
            ? 'The YouTube download service is still starting up. Wait a moment and retry.'
            : 'The YouTube download service returned unexpected non-media content.',
        });
        return;
      }

      const reader = upstream.body.getReader();
      const firstRead = await reader.read();
      if (firstRead.done || !firstRead.value || firstRead.value.length === 0) {
        await reader.cancel().catch(() => {});
        res.status(424).json({
          error: 'EMPTY_YTDLP_STREAM',
          message: 'The YouTube service returned an empty media stream.',
        });
        return;
      }

      const firstChunk = firstRead.value;
      const headPreview = new TextDecoder('utf-8', { fatal: false }).decode(
        firstChunk.subarray(0, Math.min(firstChunk.length, 1024))
      );
      if (looksLikeHtmlText(headPreview)) {
        await reader.cancel().catch(() => {});
        res.status(424).json({
          error: 'YTDLP_HTML_ERROR',
          message:
            'The YouTube service returned an HTML page instead of media bytes. Wait a moment and retry.',
        });
        return;
      }

      const upstreamDisp = upstream.headers.get('content-disposition') || '';
      const dispMatch = upstreamDisp.match(/filename="?([^";\r\n]+)"?/i);
      const fallbackName = mode === 'audio' ? 'youtube-audio.mp3' : 'youtube-video.mp4';
      const { filename: safeFilename, contentType: finalContentType } =
        normalizeMediaFilenameAndMime(
          dispMatch?.[1] || fallbackName,
          upstreamContentType,
          mode
        );

      res.status(200);
      res.setHeader('Content-Type', finalContentType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(safeFilename)}`
      );
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      const contentLength = upstream.headers.get('content-length');
      if (contentLength) {
        res.setHeader('Content-Length', contentLength);
      }

      async function* streamChunks() {
        try {
          yield firstChunk;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.length > 0) {
              yield value;
            }
          }
        } finally {
          reader.releaseLock();
        }
      }

      await pipeline(Readable.from(streamChunks()), res, {
        signal: controller.signal,
      });
    } catch (error) {
      if (clientDisconnected) {
        if (res.headersSent && !res.writableEnded) {
          res.end();
        }
        return;
      }
      if (timedOut || controller.signal.aborted) {
        if (!res.headersSent) {
          res.status(424).json({
            error: 'YTDLP_TIMEOUT',
            message: 'The YouTube download request timed out. Please try again.',
          });
        } else if (!res.writableEnded) {
          res.destroy();
        }
        return;
      }
      console.error('[ytdlp] download proxy failed', error);
      if (!res.headersSent) {
        res.status(424).json({
          error: 'YTDLP_UNREACHABLE',
          message: 'Could not reach the YouTube download service. Please retry shortly.',
        });
      } else if (!res.writableEnded) {
        res.destroy(error instanceof Error ? error : undefined);
      }
    } finally {
      clearTimeout(timeout);
      res.off('close', onClose);
    }
  });

  app.post('/api/cobalt/download', async (req: Request, res: Response) => {
    const uid = await verifyFirebaseBearerToken(req);
    if (!uid) {
      res.status(401).json({
        error: 'AUTH_REQUIRED',
        message: 'Please sign in to use the downloader.',
      });
      return;
    }

    const cobaltBaseRaw = (process.env.COBALT_API_URL || '')
      .trim()
      .replace(/\/+$/, '');
    const cobaltKey = (process.env.COBALT_API_KEY || '').trim();
    if (!cobaltBaseRaw || !cobaltKey) {
      res.status(424).json({
        error: 'COBALT_NOT_CONFIGURED',
        message:
          'Cobalt is not configured. Add COBALT_API_URL and COBALT_API_KEY to server secrets.',
      });
      return;
    }

    let cobaltBaseUrl: URL;
    try {
      cobaltBaseUrl = new URL(cobaltBaseRaw);
      if (!['http:', 'https:'].includes(cobaltBaseUrl.protocol)) {
        throw new Error('Invalid Cobalt scheme');
      }
    } catch {
      res.status(500).json({
        error: 'INVALID_COBALT_CONFIG',
        message:
          'COBALT_API_URL is not a valid http:// or https:// URL on the server.',
      });
      return;
    }
    const cobaltBase = `${cobaltBaseUrl.origin}${cobaltBaseUrl.pathname.replace(/\/+$/, '')}`;

    const mode = req.body?.mode === 'audio' ? 'audio' : 'video';
    const quality = ['1080', '720', '480', '360', 'best'].includes(
      String(req.body?.quality)
    )
      ? String(req.body.quality)
      : '720';
    const pickerUrlRaw =
      typeof req.body?.pickerUrl === 'string' ? req.body.pickerUrl.trim() : '';
    const mediaUrl =
      typeof req.body?.url === 'string' ? req.body.url.trim() : '';

    const abortController = new AbortController();
    let timedOut = false;
    let clientDisconnected = false;
    const requestTimeout = setTimeout(() => {
      timedOut = true;
      abortController.abort();
    }, 15 * 60 * 1000);
    const onResponseClose = () => {
      if (!res.writableFinished) {
        clientDisconnected = true;
        abortController.abort();
      }
    };
    res.on('close', onResponseClose);

    try {
      let downloadTargetUrl: URL;
      let fallbackName = mode === 'audio' ? 'cobalt-audio.mp3' : 'cobalt-video.mp4';

      if (pickerUrlRaw) {
        if (pickerUrlRaw.length > 4096) {
          res.status(400).json({
            error: 'INVALID_URL',
            message: 'Media item URL is too long.',
          });
          return;
        }
        try {
          downloadTargetUrl = await validateSafeExternalUrl(
            pickerUrlRaw,
            cobaltBaseUrl.origin
          );
        } catch (err) {
          res.status(400).json({
            error: 'INVALID_URL',
            message:
              err instanceof Error ? err.message : 'Invalid media item URL.',
          });
          return;
        }
      } else {
        if (!mediaUrl || mediaUrl.length > 2048) {
          res.status(400).json({
            error: 'INVALID_URL',
            message: 'Enter a valid media URL.',
          });
          return;
        }
        let parsedInput: URL;
        try {
          parsedInput = new URL(mediaUrl);
        } catch {
          res.status(400).json({
            error: 'INVALID_URL',
            message: 'Enter a valid media URL.',
          });
          return;
        }
        if (!['http:', 'https:'].includes(parsedInput.protocol)) {
          res.status(400).json({
            error: 'INVALID_URL',
            message: 'Only HTTP and HTTPS URLs are supported.',
          });
          return;
        }
        if (
          parsedInput.username ||
          parsedInput.password ||
          isBlockedHostname(parsedInput.hostname)
        ) {
          res.status(400).json({
            error: 'INVALID_URL',
            message: 'Private or local network URLs are not supported.',
          });
          return;
        }

        const cobaltResponse = await fetch(`${cobaltBase}/`, {
          method: 'POST',
          headers: {
            Authorization: `Api-Key ${cobaltKey}`,
            Accept: 'application/json',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            url: mediaUrl,
            downloadMode: mode === 'audio' ? 'audio' : 'auto',
            videoQuality: quality === 'best' ? 'max' : quality,
          }),
          signal: abortController.signal,
        });

        const rawCobaltText = await cobaltResponse.text();
        let result: Record<string, unknown> | null = null;
        try {
          result = JSON.parse(rawCobaltText) as Record<string, unknown>;
        } catch {
          result = null;
        }

        if (!cobaltResponse.ok || !result) {
          if (looksLikeHtmlText(rawCobaltText)) {
            const isStartupPage = /please wait while your application starts/i.test(
              rawCobaltText
            );
            res.status(424).json({
              error: isStartupPage ? 'COBALT_STARTING' : 'COBALT_HTML_RESPONSE',
              message: isStartupPage
                ? 'The configured Cobalt server returned an application startup page ("Please wait while your application starts"). Wait a few seconds or verify COBALT_API_URL.'
                : 'The Cobalt server returned an HTML page instead of an API response. Verify COBALT_API_URL points to a live Cobalt API endpoint.',
            });
            return;
          }
          const upstreamStatus = cobaltResponse.status;
          const safeStatus =
            !upstreamStatus || upstreamStatus === 403 || upstreamStatus >= 500
              ? 424
              : upstreamStatus;
          res.status(safeStatus).json({
            error: 'COBALT_REQUEST_FAILED',
            message: formatCobaltErrorMessage(
              result,
              'Cobalt could not process this link.'
            ),
          });
          return;
        }

        const status = String(result.status || '');
        if (status === 'error') {
          res.status(422).json({
            error: 'COBALT_PROCESSING_ERROR',
            message: formatCobaltErrorMessage(
              result,
              'Cobalt could not process this media.'
            ),
          });
          return;
        }

        if (status === 'picker') {
          const rawItems = Array.isArray(result.picker) ? result.picker : [];
          const items = rawItems
            .slice(0, 20)
            .map((entry) => {
              if (!entry || typeof entry !== 'object') return null;
              const rec = entry as Record<string, unknown>;
              const itemUrl = typeof rec.url === 'string' ? rec.url.trim() : '';
              try {
                const parsedItem = new URL(itemUrl);
                if (!['http:', 'https:'].includes(parsedItem.protocol)) {
                  return null;
                }
              } catch {
                return null;
              }
              const rawType = String(rec.type || '').toLowerCase();
              const type: 'photo' | 'video' | 'gif' =
                rawType === 'photo'
                  ? 'photo'
                  : rawType === 'gif'
                    ? 'gif'
                    : 'video';
              const thumb =
                typeof rec.thumb === 'string' && /^https?:\/\//i.test(rec.thumb)
                  ? rec.thumb
                  : undefined;
              return { type, url: itemUrl, thumb };
            })
            .filter(
              (
                item
              ): item is {
                type: 'photo' | 'video' | 'gif';
                url: string;
                thumb: string | undefined;
              } => item !== null
            );

          if (items.length === 0) {
            res.status(424).json({
              error: 'EMPTY_PICKER',
              message: 'Cobalt returned no downloadable items for this post.',
            });
            return;
          }

          let audioUrl: string | null = null;
          if (
            typeof result.audio === 'string' &&
            /^https?:\/\//i.test(result.audio)
          ) {
            audioUrl = result.audio;
          }

          res.json({ status: 'picker', items, audioUrl });
          return;
        }

        if (status !== 'tunnel' && status !== 'redirect') {
          res.status(424).json({
            error: 'UNEXPECTED_COBALT_RESPONSE',
            message: `Unexpected Cobalt response: ${status || 'unknown status'}`,
          });
          return;
        }

        const returnedUrl =
          typeof result.url === 'string' ? result.url.trim() : '';
        if (!returnedUrl) {
          res.status(424).json({
            error: 'MISSING_DOWNLOAD_URL',
            message: 'Cobalt did not return a download link.',
          });
          return;
        }

        if (typeof result.filename === 'string' && result.filename.trim()) {
          fallbackName = result.filename
            .replace(/[\r\n"\\/]/g, '_')
            .slice(0, 180);
        }

        if (status === 'tunnel') {
          let parsedTunnel: URL | null = null;
          try {
            parsedTunnel = new URL(returnedUrl, `${cobaltBase}/`);
          } catch {
            parsedTunnel = null;
          }

          if (!parsedTunnel || !['http:', 'https:'].includes(parsedTunnel.protocol)) {
            res.status(424).json({
              error: 'MISSING_TUNNEL_ID',
              message: 'Cobalt did not return a valid download tunnel.',
            });
            return;
          }

          const hasId = Boolean(parsedTunnel.searchParams.get('id'));
          if (hasId || isBlockedHostname(parsedTunnel.hostname)) {
            const basePrefix = cobaltBaseUrl.pathname.replace(/\/+$/, '');
            const tunnelPath =
              basePrefix && !parsedTunnel.pathname.startsWith(basePrefix)
                ? `${basePrefix}${parsedTunnel.pathname.startsWith('/') ? '' : '/'}${parsedTunnel.pathname}`
                : parsedTunnel.pathname;
            downloadTargetUrl = new URL(
              `${cobaltBaseUrl.origin}${tunnelPath}${parsedTunnel.search}`
            );
          } else {
            try {
              downloadTargetUrl = await validateSafeExternalUrl(
                parsedTunnel.toString(),
                cobaltBaseUrl.origin
              );
            } catch {
              res.status(424).json({
                error: 'MISSING_TUNNEL_ID',
                message: 'Cobalt did not return a valid download tunnel.',
              });
              return;
            }
          }
        } else {
          try {
            downloadTargetUrl = await validateSafeExternalUrl(
              returnedUrl,
              cobaltBaseUrl.origin
            );
          } catch (err) {
            res.status(424).json({
              error: 'UNSAFE_REDIRECT_URL',
              message:
                err instanceof Error
                  ? err.message
                  : 'Cobalt returned an unsupported redirect URL.',
            });
            return;
          }
        }
      }

      const fileResponse = await fetchMediaWithSafeRedirects(
        downloadTargetUrl,
        abortController.signal,
        cobaltBaseUrl.origin
      );

      if (!fileResponse.ok || !fileResponse.body) {
        const rawErrText = await fileResponse.text().catch(() => '');
        let errPayload: Record<string, unknown> | null = null;
        try {
          errPayload = JSON.parse(rawErrText) as Record<string, unknown>;
        } catch {
          errPayload = null;
        }
        if (!errPayload && looksLikeHtmlText(rawErrText)) {
          const isStartupPage = /please wait while your application starts/i.test(
            rawErrText
          );
          res.status(424).json({
            error: 'UPSTREAM_HTML_ERROR',
            message: isStartupPage
              ? 'Cobalt tunnel returned a startup page ("Please wait while your application starts"). Try again in a few seconds.'
              : `Cobalt tunnel returned an HTML error page (HTTP ${fileResponse.status}).`,
          });
          return;
        }
        res.status(424).json({
          error: 'TUNNEL_DOWNLOAD_FAILED',
          message: formatCobaltErrorMessage(
            errPayload,
            `Cobalt tunnel returned HTTP ${fileResponse.status}.`
          ),
        });
        return;
      }

      const upstreamContentType = (
        fileResponse.headers.get('content-type') || ''
      ).trim();
      const lowerContentType = upstreamContentType.toLowerCase();

      if (lowerContentType.includes('application/json')) {
        const errPayload = (await fileResponse.json().catch(() => null)) as Record<
          string,
          unknown
        > | null;
        res.status(424).json({
          error: 'TUNNEL_ERROR',
          message: formatCobaltErrorMessage(
            errPayload,
            'Cobalt returned an error instead of a media file.'
          ),
        });
        return;
      }

      if (
        lowerContentType.includes('text/html') ||
        lowerContentType.includes('application/xhtml') ||
        lowerContentType.startsWith('text/') ||
        lowerContentType.includes('xml')
      ) {
        const htmlText = await fileResponse.text().catch(() => '');
        const isStartupPage = /please wait while your application starts/i.test(
          htmlText
        );
        res.status(424).json({
          error: 'UPSTREAM_HTML_ERROR',
          message: isStartupPage
            ? 'The Cobalt tunnel returned a "Please wait while your application starts" HTML page instead of video bytes. Wait a moment and retry.'
            : 'The Cobalt tunnel returned an HTML/text page instead of a media file.',
        });
        return;
      }

      const reader = fileResponse.body.getReader();
      const firstRead = await reader.read();
      if (firstRead.done || !firstRead.value || firstRead.value.length === 0) {
        await reader.cancel().catch(() => {});
        res.status(424).json({
          error: 'EMPTY_MEDIA_STREAM',
          message: 'Cobalt returned an empty media stream.',
        });
        return;
      }

      const firstChunk = firstRead.value;
      const headPreview = new TextDecoder('utf-8', { fatal: false }).decode(
        firstChunk.subarray(0, Math.min(firstChunk.length, 1024))
      );
      if (looksLikeHtmlText(headPreview)) {
        await reader.cancel().catch(() => {});
        const isStartupPage = /please wait while your application starts/i.test(
          headPreview
        );
        res.status(424).json({
          error: 'UPSTREAM_HTML_ERROR',
          message: isStartupPage
            ? 'Cobalt returned a "Please wait while your application starts" HTML page instead of media bytes.'
            : 'Cobalt returned HTML content instead of valid video/audio bytes.',
        });
        return;
      }

      const upstreamDisp = fileResponse.headers.get('content-disposition') || '';
      const dispMatch = upstreamDisp.match(/filename="?([^";\r\n]+)"?/i);
      const { filename: safeFilename, contentType: finalContentType } =
        normalizeMediaFilenameAndMime(
          dispMatch?.[1] || fallbackName,
          upstreamContentType,
          mode
        );

      res.status(200);
      res.setHeader('Content-Type', finalContentType);
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="${safeFilename}"; filename*=UTF-8''${encodeURIComponent(safeFilename)}`
      );
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'no-store');
      const contentLength = fileResponse.headers.get('content-length');
      if (contentLength) {
        res.setHeader('Content-Length', contentLength);
      }

      async function* streamChunks() {
        try {
          yield firstChunk;
          while (true) {
            const { done, value } = await reader.read();
            if (done) break;
            if (value && value.length > 0) {
              yield value;
            }
          }
        } finally {
          reader.releaseLock();
        }
      }

      await pipeline(Readable.from(streamChunks()), res, {
        signal: abortController.signal,
      });
    } catch (error) {
      const errObj = error as {
        code?: string;
        name?: string;
        message?: string;
        cause?: {
          code?: string;
          name?: string;
          message?: string;
          cause?: { code?: string; name?: string; message?: string };
        };
      };
      const code =
        errObj?.code || errObj?.cause?.code || errObj?.cause?.cause?.code || '';
      const msg = [
        errObj?.message,
        errObj?.cause?.message,
        errObj?.cause?.cause?.message,
      ]
        .filter(Boolean)
        .join(' ');

      if (clientDisconnected) {
        if (res.headersSent && !res.writableEnded) {
          res.end();
        }
        return;
      }

      if (
        timedOut ||
        abortController.signal.aborted ||
        code === 'ERR_STREAM_PREMATURE_CLOSE'
      ) {
        if (!res.headersSent) {
          res.status(424).json({
            error: 'COBALT_TIMEOUT',
            message: 'The download request timed out or was cancelled.',
          });
        } else if (!res.writableEnded) {
          res.destroy();
        }
        return;
      }

      const isProxyOrDnsFailure =
        /proxy response \(502\)/i.test(msg) ||
        /enotfound|no such host|econnrefused|econnreset|etimedout|und_err_connect_timeout|und_err_socket/i.test(
          `${code} ${msg}`
        );

      console.error('[cobalt] download failed', error);
      if (!res.headersSent) {
        if (isProxyOrDnsFailure) {
          res.status(424).json({
            error: 'COBALT_UNREACHABLE',
            message:
              'Could not reach the configured Cobalt server (the server or tunnel appears offline or unreachable). Check COBALT_API_URL in Secrets and verify your Cobalt server is running.',
          });
        } else {
          res.status(424).json({
            error: 'COBALT_UNAVAILABLE',
            message:
              'Could not reach Cobalt or complete the download. Check your Cobalt URL and try again.',
          });
        }
      } else if (!res.writableEnded) {
        res.destroy(error instanceof Error ? error : undefined);
      }
    } finally {
      clearTimeout(requestTimeout);
      res.off('close', onResponseClose);
    }
  });

  app.get('/api/youtube/status', (_req: Request, res: Response) => {
    const apiKey = process.env.YOUTUBE_API_KEY?.trim() || '';
    res.json({ configured: apiKey.length > 0 });
  });

  app.post('/api/youtube/sync', async (req: Request, res: Response) => {
    const apiKey = process.env.YOUTUBE_API_KEY?.trim() || '';
    if (!apiKey) {
      res.status(503).json({
        errorCode: 'MISSING_YOUTUBE_API_KEY',
        message:
          'YOUTUBE_API_KEY is not configured yet. Add your YouTube Data API v3 key as the environment secret YOUTUBE_API_KEY in AI Studio Secrets.',
      });
      return;
    }

    const uid = await verifyFirebaseBearerToken(req);
    if (!uid) {
      res.status(401).json({
        errorCode: 'UNAUTHORIZED',
        message: 'Please sign in with Google to sync YouTube channel data.',
      });
      return;
    }

    const body = req.body as { channels?: unknown };
    if (!Array.isArray(body?.channels)) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'channels array is required.',
      });
      return;
    }

    const channelsInput: SyncChannelInput[] = body.channels
      .slice(0, 30)
      .filter(
        (item): item is SyncChannelInput =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as SyncChannelInput).id === 'string' &&
          typeof (item as SyncChannelInput).channelUrl === 'string'
      )
      .map((item) => ({
        id: item.id.slice(0, 128),
        handle: typeof item.handle === 'string' ? item.handle.slice(0, 80) : '',
        channelUrl: item.channelUrl.slice(0, 500),
        youtubeChannelId:
          typeof item.youtubeChannelId === 'string'
            ? item.youtubeChannelId.slice(0, 128)
            : undefined,
        uploadsPlaylistId:
          typeof item.uploadsPlaylistId === 'string'
            ? item.uploadsPlaylistId.slice(0, 128)
            : undefined,
      }));

    if (channelsInput.length === 0) {
      res.json({
        syncedAt: new Date().toISOString(),
        channelUpdates: [],
        recentVideos: [],
      });
      return;
    }

    try {
      // Step 1: Fetch channel snippet, stats, and uploads playlist IDs
      const resolvedMap = await resolveChannelsMetadata(channelsInput, apiKey);

      // Step 2: Fetch up to 30 video IDs from each channel's uploads playlist (1 unit per channel)
      const channelVideoIdMap = new Map<string, string[]>();
      const allVideoIdsSet = new Set<string>();

      for (const ch of channelsInput) {
        const meta = resolvedMap.get(ch.id);
        const uploadsPlaylistId =
          meta?.contentDetails?.relatedPlaylists?.uploads ||
          ch.uploadsPlaylistId;
        if (!uploadsPlaylistId) {
          channelVideoIdMap.set(ch.id, []);
          continue;
        }

        try {
          const playlistRes = await callYouTubeApi<{
            items?: Array<{ contentDetails?: { videoId?: string } }>;
          }>(
            'playlistItems',
            {
              part: 'contentDetails',
              playlistId: uploadsPlaylistId,
              maxResults: '30',
            },
            apiKey
          );

          const ids = (playlistRes.items || [])
            .map((it) => it.contentDetails?.videoId)
            .filter((vid): vid is string => Boolean(vid));

          channelVideoIdMap.set(ch.id, ids);
          for (const vid of ids) {
            allVideoIdsSet.add(vid);
          }
        } catch (err) {
          if (err instanceof YouTubeApiError && err.code === 'QUOTA_EXCEEDED') {
            throw err;
          }
          channelVideoIdMap.set(ch.id, []);
        }
      }

      // Step 3: Batch-fetch video snippets + view statistics (50 IDs per 1-unit call)
      interface VideoStatItem {
        id: string;
        snippet?: {
          title?: string;
          publishedAt?: string;
          thumbnails?: {
            medium?: { url?: string };
            high?: { url?: string };
            default?: { url?: string };
          };
        };
        statistics?: {
          viewCount?: string;
        };
      }

      const videoDetailsMap = new Map<string, VideoStatItem>();
      const allVideoIds = Array.from(allVideoIdsSet);
      for (let i = 0; i < allVideoIds.length; i += 50) {
        const chunk = allVideoIds.slice(i, i + 50);
        const vidRes = await callYouTubeApi<{ items?: VideoStatItem[] }>(
          'videos',
          {
            part: 'snippet,statistics',
            id: chunk.join(','),
            maxResults: '50',
          },
          apiKey
        );
        for (const v of vidRes.items || []) {
          videoDetailsMap.set(v.id, v);
        }
      }

      // Step 4: Compute per-channel 30-video average views + collect 7-day videos
      const nowMs = Date.now();
      const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;

      const channelUpdates: Array<{
        channelDocId: string;
        youtubeChannelId: string;
        uploadsPlaylistId: string;
        channelName: string;
        thumbnailUrl: string;
        subscriberCount: number;
        subscribersHidden: boolean;
        totalVideos: number;
        averageViews: number;
      }> = [];

      const recentVideos: Array<{
        videoId: string;
        channelDocId: string;
        channelName: string;
        channelUrl: string;
        channelLogoUrl: string;
        title: string;
        videoUrl: string;
        thumbnailUrl: string;
        publishedAt: string;
        views: number;
        channelAvgViews: number;
        outlierScore: number;
      }> = [];

      for (const ch of channelsInput) {
        const meta = resolvedMap.get(ch.id);
        if (!meta) continue;

        const videoIds = channelVideoIdMap.get(ch.id) || [];
        const resolvedVideos = videoIds
          .map((vid) => videoDetailsMap.get(vid))
          .filter((v): v is VideoStatItem => Boolean(v));

        let viewsSum = 0;
        for (const v of resolvedVideos) {
          viewsSum += Number(v.statistics?.viewCount || 0);
        }
        const averageViews =
          resolvedVideos.length > 0
            ? Math.round(viewsSum / resolvedVideos.length)
            : 0;

        const channelLogoUrl = extractChannelLogo(meta);
        const channelName = (meta.snippet?.title || ch.handle || 'Channel').slice(
          0,
          120
        );
        const uploadsPlaylistId =
          meta.contentDetails?.relatedPlaylists?.uploads ||
          ch.uploadsPlaylistId ||
          '';

        channelUpdates.push({
          channelDocId: ch.id,
          youtubeChannelId: meta.id,
          uploadsPlaylistId,
          channelName,
          thumbnailUrl: channelLogoUrl,
          subscriberCount: Number(meta.statistics?.subscriberCount || 0),
          subscribersHidden: Boolean(meta.statistics?.hiddenSubscriberCount),
          totalVideos: Number(meta.statistics?.videoCount || 0),
          averageViews,
        });

        for (const v of resolvedVideos) {
          const publishedAt = v.snippet?.publishedAt;
          if (!publishedAt) continue;
          const publishedMs = Date.parse(publishedAt);
          if (Number.isNaN(publishedMs)) continue;
          const ageMs = nowMs - publishedMs;
          if (ageMs < 0 || ageMs > sevenDaysMs) continue;

          const views = Number(v.statistics?.viewCount || 0);
          const outlierScore =
            averageViews > 0
              ? Math.round((views / averageViews) * 10) / 10
              : 0;

          const thumbUrl = sanitizeHttpsUrl(
            v.snippet?.thumbnails?.medium?.url ||
              v.snippet?.thumbnails?.high?.url ||
              v.snippet?.thumbnails?.default?.url ||
              ''
          );

          recentVideos.push({
            videoId: v.id,
            channelDocId: ch.id,
            channelName,
            channelUrl: sanitizeHttpsUrl(ch.channelUrl, ch.channelUrl),
            channelLogoUrl,
            title: (v.snippet?.title || 'Untitled Video').slice(0, 220),
            videoUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`,
            thumbnailUrl: thumbUrl,
            publishedAt,
            views,
            channelAvgViews: averageViews,
            outlierScore,
          });
        }
      }

      res.json({
        syncedAt: new Date(nowMs).toISOString(),
        channelUpdates,
        recentVideos: recentVideos.slice(0, 240),
      });
    } catch (err) {
      if (err instanceof YouTubeApiError) {
        res.status(err.status).json({
          errorCode: err.code,
          message: err.message,
        });
        return;
      }
      res.status(500).json({
        errorCode: 'SYNC_FAILED',
        message: 'Unexpected error while syncing YouTube Data API.',
      });
    }
  });

  app.get('/api/gemini/models', async (req: Request, res: Response) => {
    const uid = await verifyFirebaseBearerToken(req);
    if (!uid) {
      res.status(401).json({
        errorCode: 'UNAUTHORIZED',
        message: 'Please sign in with Google to use Gemini.',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        errorCode: 'MISSING_GEMINI_API_KEY',
        message: MISSING_GEMINI_KEY_MESSAGE,
      });
      return;
    }

    const listController = new AbortController();
    const listTimeout = setTimeout(() => listController.abort(), 9000);

    try {
      const pager = await ai.models.list({
        config: {
          pageSize: 1000,
          abortSignal: listController.signal,
        },
      });
      const models: GeminiModelItem[] = [];
      const seen = new Set<string>();
      let scannedCount = 0;

      // Pager iterates through all pages automatically via nextPageToken
      for await (const rawModel of pager) {
        scannedCount += 1;
        if (scannedCount > 2500) break;

        const rawName = String(rawModel.name || '').trim();
        if (!rawName) continue;
        const id = rawName.replace(/^models\//i, '');
        if (!id || seen.has(id)) continue;

        const record = rawModel as unknown as Record<string, unknown>;
        const actions = Array.isArray(rawModel.supportedActions)
          ? rawModel.supportedActions
          : Array.isArray(record.supportedGenerationMethods)
            ? (record.supportedGenerationMethods as unknown[]).map(String)
            : [];

        const displayName = (rawModel.displayName || id).trim();
        const purposes = classifyGeminiModelPurposes(id, displayName, actions);
        if (purposes.length === 0) continue;

        seen.add(id);
        models.push({
          id,
          displayName,
          description:
            typeof rawModel.description === 'string'
              ? rawModel.description.slice(0, 240)
              : undefined,
          group: classifyGeminiModelGroup(id, displayName),
          purposes,
          supportedActions: actions,
          inputTokenLimit:
            typeof rawModel.inputTokenLimit === 'number'
              ? rawModel.inputTokenLimit
              : undefined,
          outputTokenLimit:
            typeof rawModel.outputTokenLimit === 'number'
              ? rawModel.outputTokenLimit
              : undefined,
        });
      }

      const tabs = {
        chat: models.filter((m) => m.purposes.includes('chat')),
        voice: models.filter((m) => m.purposes.includes('voice')),
        images: models.filter((m) => m.purposes.includes('images')),
      };

      const defaultModels = {
        chat: pickDefaultForPurpose(models, 'chat'),
        voice: pickDefaultForPurpose(models, 'voice'),
        images: pickDefaultForPurpose(models, 'images'),
      };

      res.json({
        models,
        tabs,
        defaultModel: defaultModels.chat,
        defaultModels,
      });
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        res.status(504).json({
          errorCode: 'GEMINI_TIMEOUT',
          message:
            'Loading models from Gemini took too long. Check your connection and tap Retry.',
        });
        return;
      }
      const mapped = classifyGeminiError(err);
      res.status(mapped.status).json({
        errorCode: mapped.errorCode,
        message: mapped.message,
      });
    } finally {
      clearTimeout(listTimeout);
    }
  });

  app.post('/api/gemini/chat', async (req: Request, res: Response) => {
    const uid = await verifyFirebaseBearerToken(req);
    if (!uid) {
      res.status(401).json({
        errorCode: 'UNAUTHORIZED',
        message: 'Please sign in with Google to chat with Gemini.',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        errorCode: 'MISSING_GEMINI_API_KEY',
        message: MISSING_GEMINI_KEY_MESSAGE,
      });
      return;
    }

    interface IncomingImage {
      mimeType?: unknown;
      data?: unknown;
    }
    interface IncomingMessage {
      role?: unknown;
      text?: unknown;
      images?: unknown;
    }

    const body = req.body as {
      model?: unknown;
      systemInstruction?: unknown;
      temperature?: unknown;
      messages?: unknown;
    };

    const modelId =
      typeof body?.model === 'string'
        ? body.model.trim().replace(/^models\//i, '')
        : '';
    if (
      !modelId ||
      modelId.length > 128 ||
      !/^[a-zA-Z0-9._\-/:]+$/.test(modelId)
    ) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'Please select a valid Gemini model before sending.',
      });
      return;
    }

    if (!Array.isArray(body?.messages) || body.messages.length === 0) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'Please enter a message or attach an image to send.',
      });
      return;
    }

    const rawMessages = body.messages.slice(-80) as IncomingMessage[];
    const contents: Content[] = [];
    let totalImageBytes = 0;

    for (const msg of rawMessages) {
      if (!msg || typeof msg !== 'object') continue;
      const role = msg.role === 'model' ? 'model' : msg.role === 'user' ? 'user' : null;
      if (!role) continue;

      const text = typeof msg.text === 'string' ? msg.text.slice(0, 120000) : '';
      const parts: Part[] = [];

      if (text.trim().length > 0) {
        parts.push({ text });
      }

      if (Array.isArray(msg.images)) {
        for (const img of (msg.images as IncomingImage[]).slice(0, 4)) {
          if (!img || typeof img !== 'object') continue;
          const mimeType =
            typeof img.mimeType === 'string' ? img.mimeType.trim().toLowerCase() : '';
          const data = typeof img.data === 'string' ? img.data.trim() : '';
          if (!ALLOWED_GEMINI_IMAGE_MIME_TYPES.has(mimeType)) {
            res.status(400).json({
              errorCode: 'INVALID_IMAGE',
              message: 'Unsupported image format. Please attach a PNG, JPG, WebP, or GIF image.',
            });
            return;
          }
          if (!data || data.length > 8_500_000) {
            res.status(400).json({
              errorCode: 'IMAGE_TOO_LARGE',
              message: 'Attached image is too large. Please keep images under 6 MB.',
            });
            return;
          }
          totalImageBytes += data.length;
          if (totalImageBytes > 12_000_000) {
            res.status(400).json({
              errorCode: 'IMAGE_TOO_LARGE',
              message: 'Total attached image size is too large for one request.',
            });
            return;
          }
          parts.push({
            inlineData: {
              mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
              data,
            },
          });
        }
      }

      if (parts.length > 0) {
        contents.push({ role, parts });
      }
    }

    if (contents.length === 0) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'Please enter a message or attach an image to send.',
      });
      return;
    }

    const systemInstruction =
      typeof body.systemInstruction === 'string'
        ? body.systemInstruction.trim().slice(0, 32000)
        : '';

    const rawTemp =
      typeof body.temperature === 'number' && Number.isFinite(body.temperature)
        ? Math.min(2, Math.max(0, body.temperature))
        : undefined;

    const isGemini4 = /^gemini-4-/i.test(modelId);
    const abortController = new AbortController();
    let clientClosed = false;

    res.on('close', () => {
      if (!res.writableFinished) {
        clientClosed = true;
        abortController.abort();
      }
    });

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeSse = (payload: Record<string, unknown>) => {
      if (!clientClosed && !res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      const config: {
        abortSignal: AbortSignal;
        systemInstruction?: string;
        temperature?: number;
      } = {
        abortSignal: abortController.signal,
      };
      if (systemInstruction) {
        config.systemInstruction = systemInstruction;
      }
      if (rawTemp !== undefined && !isGemini4) {
        config.temperature = rawTemp;
      }

      const stream = await ai.models.generateContentStream({
        model: modelId,
        contents,
        config,
      });

      let emittedText = false;
      for await (const chunk of stream) {
        if (clientClosed) break;

        if (chunk.promptFeedback?.blockReason) {
          writeSse({
            type: 'error',
            errorCode: 'SAFETY_BLOCKED',
            message:
              'Your prompt was blocked by Gemini safety filters. Try rephrasing it.',
          });
          res.end();
          return;
        }

        const delta = chunk.text;
        if (delta) {
          emittedText = true;
          writeSse({ type: 'chunk', text: delta });
        }

        const finishReason = chunk.candidates?.[0]?.finishReason;
        if (
          finishReason === 'SAFETY' ||
          finishReason === 'PROHIBITED_CONTENT' ||
          finishReason === 'BLOCKLIST' ||
          finishReason === 'SPII'
        ) {
          if (!emittedText) {
            writeSse({
              type: 'error',
              errorCode: 'SAFETY_BLOCKED',
              message:
                'Gemini blocked the response due to safety filters. Try rephrasing your prompt.',
            });
            res.end();
            return;
          }
        }
      }

      if (!clientClosed) {
        writeSse({ type: 'done' });
        res.end();
      }
    } catch (err) {
      if (clientClosed || abortController.signal.aborted) {
        if (!res.writableEnded) res.end();
        return;
      }
      const mapped = classifyGeminiError(err);
      writeSse({
        type: 'error',
        errorCode: mapped.errorCode,
        message: mapped.message,
      });
      if (!res.writableEnded) res.end();
    }
  });

  app.post('/api/gemini/voice', async (req: Request, res: Response) => {
    const uid = await verifyFirebaseBearerToken(req);
    if (!uid) {
      res.status(401).json({
        errorCode: 'UNAUTHORIZED',
        message: 'Please sign in with Google to generate voice audio.',
      });
      return;
    }

    const ttsAi = getGeminiTtsClient();
    if (!ttsAi) {
      res.status(503).json({
        errorCode: 'MISSING_GEMINI_API_KEY',
        message: MISSING_GEMINI_KEY_MESSAGE,
      });
      return;
    }

    const body = req.body as {
      model?: unknown;
      text?: unknown;
      voiceName?: unknown;
      styleInstruction?: unknown;
    };

    const modelId =
      typeof body?.model === 'string'
        ? body.model.trim().replace(/^models\//i, '')
        : '';
    if (
      !modelId ||
      modelId.length > 128 ||
      !/^[a-zA-Z0-9._\-/:]+$/.test(modelId)
    ) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'Please select a valid Gemini TTS voice model first.',
      });
      return;
    }

    const text =
      typeof body?.text === 'string' ? body.text.trim().slice(0, 20000) : '';
    if (!text) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'Enter some text before generating voice audio.',
      });
      return;
    }

    const requestedVoice =
      typeof body?.voiceName === 'string' ? body.voiceName.trim() : 'Kore';
    const voiceName = ALLOWED_TTS_VOICE_NAMES.has(requestedVoice)
      ? requestedVoice
      : 'Kore';

    const styleInstruction =
      typeof body?.styleInstruction === 'string'
        ? body.styleInstruction.trim().slice(0, 500)
        : '';

    try {
      const isGemini38 = /gemini-3\.8/i.test(modelId);
      const partPayload: Part = isGemini38
        ? styleInstruction
          ? { text, speechMetadata: { style: styleInstruction } }
          : { text }
        : {
            text: styleInstruction ? `${styleInstruction}: ${text}` : text,
          };

      const speechConfig = {
        voiceConfig: {
          prebuiltVoiceConfig: { voiceName },
        },
      };

      const pcmChunks: Buffer[] = [];
      let blockDetected = false;

      const stream = await ttsAi.models.generateContentStream({
        model: modelId,
        contents: [{ role: 'user', parts: [partPayload] }],
        config: {
          responseModalities: ['AUDIO'],
          speechConfig,
        },
      });

      for await (const chunk of stream) {
        if (chunk.promptFeedback?.blockReason) {
          blockDetected = true;
          break;
        }
        const parts = chunk.candidates?.[0]?.content?.parts ?? [];
        for (const p of parts) {
          if (p.inlineData?.data) {
            pcmChunks.push(Buffer.from(p.inlineData.data, 'base64'));
          }
        }
      }

      if (blockDetected) {
        res.status(400).json({
          errorCode: 'SAFETY_BLOCKED',
          message:
            'Your voice script was blocked by Gemini safety filters. Try rephrasing it.',
        });
        return;
      }

      let audioBase64 = '';
      if (pcmChunks.length > 0) {
        audioBase64 = Buffer.concat(pcmChunks).toString('base64');
      } else {
        // Fallback to unary call if streaming yielded no audio parts on this model
        const unary = await ttsAi.models.generateContent({
          model: modelId,
          contents: [{ role: 'user', parts: [partPayload] }],
          config: {
            responseModalities: ['AUDIO'],
            speechConfig,
          },
        });
        const parts = unary.candidates?.[0]?.content?.parts ?? [];
        for (const p of parts) {
          if (p.inlineData?.data) {
            audioBase64 = p.inlineData.data;
            break;
          }
        }
      }

      if (!audioBase64) {
        res.status(502).json({
          errorCode: 'EMPTY_AUDIO',
          message:
            'Gemini did not return audio for that text. Try another voice or TTS model.',
        });
        return;
      }

      res.json({
        audioBase64,
        sampleRate: 24000,
        channels: 1,
        bitsPerSample: 16,
      });
    } catch (err) {
      const mapped = classifyGeminiError(err);
      res.status(mapped.status).json({
        errorCode: mapped.errorCode,
        message: mapped.message,
      });
    }
  });

  app.post('/api/gemini/image', async (req: Request, res: Response) => {
    const uid = await verifyFirebaseBearerToken(req);
    if (!uid) {
      res.status(401).json({
        errorCode: 'UNAUTHORIZED',
        message: 'Please sign in with Google to generate images.',
      });
      return;
    }

    const ai = getGeminiClient();
    if (!ai) {
      res.status(503).json({
        errorCode: 'MISSING_GEMINI_API_KEY',
        message: MISSING_GEMINI_KEY_MESSAGE,
      });
      return;
    }

    const body = req.body as {
      model?: unknown;
      prompt?: unknown;
      style?: unknown;
      negativePrompt?: unknown;
      aspectRatio?: unknown;
    };

    const modelId =
      typeof body?.model === 'string'
        ? body.model.trim().replace(/^models\//i, '')
        : '';
    if (
      !modelId ||
      modelId.length > 128 ||
      !/^[a-zA-Z0-9._\-/:]+$/.test(modelId)
    ) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'Please select a valid Gemini image model first.',
      });
      return;
    }

    const prompt =
      typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 6000) : '';
    if (!prompt) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'Enter an image prompt before generating.',
      });
      return;
    }

    const style =
      typeof body?.style === 'string' ? body.style.trim().slice(0, 1500) : '';
    const negativePrompt =
      typeof body?.negativePrompt === 'string'
        ? body.negativePrompt.trim().slice(0, 1500)
        : '';
    const requestedRatio =
      typeof body?.aspectRatio === 'string' ? body.aspectRatio.trim() : '1:1';
    const aspectRatio = ALLOWED_IMAGE_ASPECT_RATIOS.has(requestedRatio)
      ? requestedRatio
      : '1:1';

    const corePrompt = [prompt, style].filter(Boolean).join(', ');
    const effectivePrompt = negativePrompt
      ? `${corePrompt}\n\nAvoid: ${negativePrompt}`
      : corePrompt;

    try {
      const isImagenModel = /^imagen-/i.test(modelId);

      if (isImagenModel) {
        const imagenRes = await ai.models.generateImages({
          model: modelId,
          prompt: corePrompt,
          config: {
            numberOfImages: 1,
            aspectRatio,
            ...(negativePrompt ? { negativePrompt } : {}),
          },
        });
        const img = imagenRes.generatedImages?.[0]?.image;
        if (!img?.imageBytes) {
          res.status(502).json({
            errorCode: 'EMPTY_IMAGE',
            message:
              'Imagen did not return an image for that prompt. Try rephrasing it or choosing another model.',
          });
          return;
        }
        res.json({
          imageBase64: img.imageBytes,
          mimeType: img.mimeType || 'image/png',
          effectivePrompt,
        });
        return;
      }

      const response = await ai.models.generateContent({
        model: modelId,
        contents: {
          parts: [{ text: effectivePrompt }],
        },
        config: {
          imageConfig: {
            aspectRatio,
          },
        },
      });

      if (response.promptFeedback?.blockReason) {
        res.status(400).json({
          errorCode: 'SAFETY_BLOCKED',
          message:
            'Your image prompt was blocked by Gemini safety filters. Try rephrasing it.',
        });
        return;
      }

      const candidate = response.candidates?.[0];
      const finishReason = candidate?.finishReason;
      if (
        finishReason === 'SAFETY' ||
        finishReason === 'PROHIBITED_CONTENT' ||
        finishReason === 'BLOCKLIST' ||
        finishReason === 'SPII'
      ) {
        res.status(400).json({
          errorCode: 'SAFETY_BLOCKED',
          message:
            'The generated image was blocked by Gemini safety filters. Try adjusting your prompt.',
        });
        return;
      }

      let imageBase64 = '';
      let mimeType = 'image/png';
      for (const part of candidate?.content?.parts ?? []) {
        if (part.inlineData?.data) {
          imageBase64 = part.inlineData.data;
          if (part.inlineData.mimeType) {
            mimeType = part.inlineData.mimeType;
          }
          break;
        }
      }

      if (!imageBase64) {
        res.status(502).json({
          errorCode: 'EMPTY_IMAGE',
          message:
            'Gemini did not return an image. Check that your selected model supports image output or try another model.',
        });
        return;
      }

      res.json({
        imageBase64,
        mimeType,
        effectivePrompt,
      });
    } catch (err) {
      const mapped = classifyGeminiError(err);
      res.status(mapped.status).json({
        errorCode: mapped.errorCode,
        message: mapped.message,
      });
    }
  });

  /* ------------------------------------------------------------------------ */
  /* Anthropic (Claude) Server Proxy Routes                                   */
  /* ------------------------------------------------------------------------ */

  const MISSING_ANTHROPIC_KEY_MESSAGE =
    'Anthropic API key is missing. Add ANTHROPIC_API_KEY in AI Studio Settings > Secrets.';
  const ANTHROPIC_API_VERSION = '2023-06-01';

  const ALLOWED_CLAUDE_IMAGE_MIMES = new Set([
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/webp',
    'image/gif',
  ]);

  function classifyAnthropicError(
    statusHint: number | undefined,
    errType: string,
    rawMsg: string
  ): { status: number; errorCode: string; message: string } {
    const lower = `${errType} ${rawMsg}`.toLowerCase();

    if (
      statusHint === 401 ||
      lower.includes('authentication_error') ||
      lower.includes('invalid x-api-key') ||
      lower.includes('invalid api key')
    ) {
      return {
        status: 401,
        errorCode: 'INVALID_ANTHROPIC_API_KEY',
        message:
          'Your Anthropic API key is invalid or expired. Check ANTHROPIC_API_KEY in AI Studio Settings > Secrets and try again.',
      };
    }

    if (
      statusHint === 402 ||
      lower.includes('credit balance') ||
      lower.includes('billing') ||
      lower.includes('purchase credits') ||
      lower.includes('insufficient')
    ) {
      return {
        status: 402,
        errorCode: 'INSUFFICIENT_CREDITS',
        message:
          'Your Anthropic API account needs credits for this request. Add API credits in the Anthropic Console or switch to a different key.',
      };
    }

    if (
      statusHint === 429 ||
      lower.includes('rate_limit') ||
      lower.includes('too many requests') ||
      lower.includes('quota')
    ) {
      return {
        status: 429,
        errorCode: 'QUOTA_EXCEEDED',
        message:
          'Anthropic API rate limit or usage quota exceeded. Wait a moment and try again.',
      };
    }

    if (statusHint === 403 || lower.includes('permission_error')) {
      return {
        status: 403,
        errorCode: 'ACCESS_DENIED',
        message:
          'Your ANTHROPIC_API_KEY does not have permission for this Claude model or feature.',
      };
    }

    if (statusHint === 404 || lower.includes('not_found')) {
      return {
        status: 404,
        errorCode: 'MODEL_UNAVAILABLE',
        message:
          'That Claude model is not available on your Anthropic API key. Refresh the model list or pick a different model.',
      };
    }

    if (statusHint === 529 || lower.includes('overloaded')) {
      return {
        status: 503,
        errorCode: 'OVERLOADED',
        message:
          'Claude servers are temporarily overloaded. Please wait a few seconds and try again.',
      };
    }

    if (lower.includes('safety') || lower.includes('blocked') || lower.includes('content filtering')) {
      return {
        status: 400,
        errorCode: 'SAFETY_BLOCKED',
        message: 'The prompt was blocked by Claude safety filters. Try rephrasing it.',
      };
    }

    if (statusHint === 400) {
      return {
        status: 400,
        errorCode: 'INVALID_REQUEST',
        message:
          rawMsg && rawMsg.length < 220
            ? rawMsg
            : 'Claude could not process that request format. Check your input or attachment and try again.',
      };
    }

    if (
      lower.includes('enotfound') ||
      lower.includes('econnreset') ||
      lower.includes('etimedout') ||
      lower.includes('fetch failed') ||
      lower.includes('network')
    ) {
      return {
        status: 502,
        errorCode: 'NETWORK_ERROR',
        message: 'Could not reach Anthropic servers right now. Check your connection and retry.',
      };
    }

    return {
      status: statusHint && statusHint >= 400 && statusHint < 600 ? statusHint : 500,
      errorCode: 'ANTHROPIC_ERROR',
      message: 'Claude could not complete that request right now. Please try again.',
    };
  }

  function formatAnthropicDisplayName(id: string, rawName?: string): string {
    if (rawName && rawName.trim()) return rawName.trim();
    return id
      .replace(/^claude-/, 'Claude ')
      .replace(/-(\d+)-(\d+)(?=-|$)/g, ' $1.$2')
      .replace(/-/g, ' ')
      .replace(/\b\w/g, (c) => c.toUpperCase());
  }

  app.get('/api/claude/models', async (req: Request, res: Response) => {
    const uid = await verifyFirebaseBearerToken(req);
    if (!uid) {
      res.status(401).json({
        errorCode: 'UNAUTHORIZED',
        message: 'Please sign in with Google to use Claude.',
      });
      return;
    }

    const apiKey = process.env.ANTHROPIC_API_KEY?.trim() || '';
    if (!apiKey) {
      res.status(503).json({
        errorCode: 'MISSING_ANTHROPIC_API_KEY',
        message: MISSING_ANTHROPIC_KEY_MESSAGE,
      });
      return;
    }

    const listController = new AbortController();
    const listTimeout = setTimeout(() => listController.abort(), 9000);

    try {
      const models: Array<{ id: string; displayName: string; createdAt?: string }> = [];
      const seen = new Set<string>();
      let afterId: string | undefined;
      let pageCount = 0;

      while (pageCount < 10) {
        pageCount += 1;
        const url = new URL('https://api.anthropic.com/v1/models');
        url.searchParams.set('limit', '100');
        if (afterId) url.searchParams.set('after_id', afterId);

        const upstream = await fetch(url.toString(), {
          headers: {
            'x-api-key': apiKey,
            'anthropic-version': ANTHROPIC_API_VERSION,
          },
          signal: listController.signal,
        });

        if (!upstream.ok) {
          let errType = '';
          let errMsg = '';
          try {
            const errJson = (await upstream.json()) as {
              error?: { type?: string; message?: string };
            };
            errType = errJson.error?.type || '';
            errMsg = errJson.error?.message || '';
          } catch {
            // ignore
          }
          const mapped = classifyAnthropicError(upstream.status, errType, errMsg);
          res.status(mapped.status).json({
            errorCode: mapped.errorCode,
            message: mapped.message,
          });
          return;
        }

        const pageData = (await upstream.json()) as {
          data?: Array<{ id?: string; display_name?: string; created_at?: string }>;
          has_more?: boolean;
          last_id?: string;
        };

        for (const item of pageData.data || []) {
          const id = String(item.id || '').trim();
          if (!id || seen.has(id)) continue;
          seen.add(id);
          models.push({
            id,
            displayName: formatAnthropicDisplayName(id, item.display_name),
            createdAt: item.created_at,
          });
        }

        if (!pageData.has_more || !pageData.last_id) break;
        afterId = pageData.last_id;
      }

      const defaultModel =
        models.find((m) => /sonnet/i.test(m.id))?.id || models[0]?.id || null;

      res.json({
        models,
        defaultModel,
      });
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        res.status(504).json({
          errorCode: 'ANTHROPIC_TIMEOUT',
          message:
            'Loading models from Anthropic took too long. Check your connection and tap Retry.',
        });
        return;
      }
      const mapped = classifyAnthropicError(
        undefined,
        '',
        err instanceof Error ? err.message : String(err ?? '')
      );
      res.status(mapped.status).json({
        errorCode: mapped.errorCode,
        message: mapped.message,
      });
    } finally {
      clearTimeout(listTimeout);
    }
  });

  app.post('/api/claude/chat', async (req: Request, res: Response) => {
    const uid = await verifyFirebaseBearerToken(req);
    if (!uid) {
      res.status(401).json({
        errorCode: 'UNAUTHORIZED',
        message: 'Please sign in with Google to chat with Claude.',
      });
      return;
    }

    const apiKey = process.env.ANTHROPIC_API_KEY?.trim() || '';
    if (!apiKey) {
      res.status(503).json({
        errorCode: 'MISSING_ANTHROPIC_API_KEY',
        message: MISSING_ANTHROPIC_KEY_MESSAGE,
      });
      return;
    }

    interface IncomingAttachment {
      kind?: unknown;
      mimeType?: unknown;
      data?: unknown;
    }
    interface IncomingClaudeMsg {
      role?: unknown;
      text?: unknown;
      attachments?: unknown;
    }

    const body = req.body as {
      model?: unknown;
      systemInstruction?: unknown;
      temperature?: unknown;
      messages?: unknown;
    };

    const modelId = typeof body?.model === 'string' ? body.model.trim() : '';
    if (!modelId || modelId.length > 128 || !/^[a-zA-Z0-9._\-/:]+$/.test(modelId)) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'Please select a valid Claude model before sending.',
      });
      return;
    }

    if (!Array.isArray(body?.messages) || body.messages.length === 0) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'Please enter a message or attach a file before sending.',
      });
      return;
    }

    const rawMessages = body.messages.slice(-60) as IncomingClaudeMsg[];
    const anthropicMessages: Array<{
      role: 'user' | 'assistant';
      content: Array<Record<string, unknown>>;
    }> = [];
    let totalAttachmentChars = 0;

    for (const msg of rawMessages) {
      if (!msg || typeof msg !== 'object') continue;
      const role = msg.role === 'assistant' ? 'assistant' : msg.role === 'user' ? 'user' : null;
      if (!role) continue;

      const blocks: Array<Record<string, unknown>> = [];

      if (Array.isArray(msg.attachments)) {
        for (const att of (msg.attachments as IncomingAttachment[]).slice(0, 4)) {
          if (!att || typeof att !== 'object') continue;
          const mimeType =
            typeof att.mimeType === 'string' ? att.mimeType.trim().toLowerCase() : '';
          const data = typeof att.data === 'string' ? att.data.trim() : '';
          if (!data) continue;

          if (data.length > 14_200_000) {
            res.status(400).json({
              errorCode: 'FILE_TOO_LARGE',
              message: 'Attached file is too large. Please keep files at or under 10 MB.',
            });
            return;
          }
          totalAttachmentChars += data.length;
          if (totalAttachmentChars > 18_000_000) {
            res.status(400).json({
              errorCode: 'FILE_TOO_LARGE',
              message: 'Total attached file size is too large for one request.',
            });
            return;
          }

          if (mimeType === 'application/pdf' || att.kind === 'pdf') {
            blocks.push({
              type: 'document',
              source: {
                type: 'base64',
                media_type: 'application/pdf',
                data,
              },
            });
          } else if (ALLOWED_CLAUDE_IMAGE_MIMES.has(mimeType)) {
            blocks.push({
              type: 'image',
              source: {
                type: 'base64',
                media_type: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
                data,
              },
            });
          } else {
            res.status(400).json({
              errorCode: 'INVALID_ATTACHMENT',
              message: 'Only images (PNG, JPG, WebP, GIF) and PDF files can be attached for Claude.',
            });
            return;
          }
        }
      }

      const text = typeof msg.text === 'string' ? msg.text.slice(0, 120000) : '';
      if (text.trim().length > 0) {
        blocks.push({ type: 'text', text });
      }

      if (blocks.length > 0) {
        anthropicMessages.push({ role, content: blocks });
      }
    }

    if (anthropicMessages.length === 0) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'Please enter a message or attach a file before sending.',
      });
      return;
    }

    const systemInstruction =
      typeof body.systemInstruction === 'string'
        ? body.systemInstruction.trim().slice(0, 32000)
        : '';

    const rawTemp =
      typeof body.temperature === 'number' && Number.isFinite(body.temperature)
        ? Math.min(1, Math.max(0, body.temperature))
        : undefined;

    const abortController = new AbortController();
    let clientClosed = false;

    res.on('close', () => {
      if (!res.writableFinished) {
        clientClosed = true;
        abortController.abort();
      }
    });

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeSse = (payload: Record<string, unknown>) => {
      if (!clientClosed && !res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      const requestPayload: Record<string, unknown> = {
        model: modelId,
        max_tokens: 4096,
        stream: true,
        messages: anthropicMessages,
      };
      if (systemInstruction) {
        requestPayload.system = systemInstruction;
      }
      if (rawTemp !== undefined) {
        requestPayload.temperature = rawTemp;
      }

      const upstream = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': ANTHROPIC_API_VERSION,
        },
        body: JSON.stringify(requestPayload),
        signal: abortController.signal,
      });

      if (!upstream.ok) {
        let errType = '';
        let errMsg = '';
        try {
          const errJson = (await upstream.json()) as {
            error?: { type?: string; message?: string };
          };
          errType = errJson.error?.type || '';
          errMsg = errJson.error?.message || '';
        } catch {
          // ignore
        }
        const mapped = classifyAnthropicError(upstream.status, errType, errMsg);
        writeSse({
          type: 'error',
          errorCode: mapped.errorCode,
          message: mapped.message,
        });
        res.end();
        return;
      }

      const reader = upstream.body?.getReader();
      if (!reader) {
        writeSse({
          type: 'error',
          errorCode: 'STREAM_UNAVAILABLE',
          message: 'Claude did not return a readable stream.',
        });
        res.end();
        return;
      }

      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done || clientClosed) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';

        for (const frame of frames) {
          const dataLines = frame
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trim());
          if (dataLines.length === 0) continue;

          const rawJson = dataLines.join('\n');
          if (rawJson === '[DONE]') continue;

          try {
            const parsed = JSON.parse(rawJson) as {
              type?: string;
              delta?: { type?: string; text?: string };
              error?: { type?: string; message?: string };
            };
            if (
              parsed.type === 'content_block_delta' &&
              parsed.delta?.type === 'text_delta' &&
              typeof parsed.delta.text === 'string'
            ) {
              writeSse({ type: 'chunk', text: parsed.delta.text });
            } else if (parsed.type === 'error' && parsed.error) {
              const mapped = classifyAnthropicError(
                undefined,
                parsed.error.type || '',
                parsed.error.message || ''
              );
              writeSse({
                type: 'error',
                errorCode: mapped.errorCode,
                message: mapped.message,
              });
              res.end();
              return;
            }
          } catch {
            // ignore non-JSON keepalives
          }
        }
      }

      if (!clientClosed) {
        writeSse({ type: 'done' });
        res.end();
      }
    } catch (err) {
      if (clientClosed || abortController.signal.aborted) {
        if (!res.writableEnded) res.end();
        return;
      }
      const mapped = classifyAnthropicError(
        undefined,
        '',
        err instanceof Error ? err.message : String(err ?? '')
      );
      writeSse({
        type: 'error',
        errorCode: mapped.errorCode,
        message: mapped.message,
      });
      if (!res.writableEnded) res.end();
    }
  });

  /* ------------------------------------------------------------------------ */
  /* OpenAI (ChatGPT) Server Proxy Routes                                     */
  /* ------------------------------------------------------------------------ */

  const MISSING_OPENAI_KEY_MESSAGE =
    'OpenAI API key is missing. Add OPENAI_API_KEY in AI Studio Settings > Secrets.';

  const ALLOWED_OPENAI_IMAGE_MIMES = new Set([
    'image/png',
    'image/jpeg',
    'image/jpg',
    'image/webp',
    'image/gif',
  ]);

  const ALLOWED_OPENAI_VOICES = new Set([
    'alloy',
    'ash',
    'ballad',
    'coral',
    'echo',
    'fable',
    'onyx',
    'nova',
    'sage',
    'shimmer',
  ]);

  function classifyOpenAiError(
    statusHint: number | undefined,
    errCode: string,
    errType: string,
    rawMsg: string
  ): { status: number; errorCode: string; message: string } {
    const lower = `${errCode} ${errType} ${rawMsg}`.toLowerCase();

    if (
      statusHint === 401 ||
      lower.includes('invalid_api_key') ||
      lower.includes('incorrect api key') ||
      lower.includes('invalid api key')
    ) {
      return {
        status: 401,
        errorCode: 'INVALID_OPENAI_API_KEY',
        message:
          'Your OpenAI API key is invalid or expired. Check OPENAI_API_KEY in AI Studio Settings > Secrets and try again.',
      };
    }

    if (
      statusHint === 402 ||
      lower.includes('insufficient_quota') ||
      lower.includes('billing_hard_limit') ||
      lower.includes('billing') ||
      lower.includes('exceeded your current quota')
    ) {
      return {
        status: 402,
        errorCode: 'QUOTA_EXCEEDED',
        message:
          'Your OpenAI API quota or credit balance is exhausted. Check billing in your OpenAI account or pick a different key.',
      };
    }

    if (
      statusHint === 429 ||
      lower.includes('rate_limit') ||
      lower.includes('too many requests')
    ) {
      return {
        status: 429,
        errorCode: 'RATE_LIMITED',
        message:
          'OpenAI rate limit reached. Wait a moment and try again.',
      };
    }

    if (
      statusHint === 404 ||
      lower.includes('model_not_found') ||
      lower.includes('does not exist') ||
      lower.includes('do not have access')
    ) {
      return {
        status: 404,
        errorCode: 'MODEL_UNAVAILABLE',
        message:
          'That OpenAI model is not available on your API key. Refresh the model list or pick a different model.',
      };
    }

    if (statusHint === 403 || lower.includes('permission')) {
      return {
        status: 403,
        errorCode: 'ACCESS_DENIED',
        message:
          'Your OPENAI_API_KEY does not have permission for this model or feature.',
      };
    }

    if (
      lower.includes('content_policy_violation') ||
      lower.includes('safety') ||
      lower.includes('rejected as a result of our safety system') ||
      lower.includes('moderation')
    ) {
      return {
        status: 400,
        errorCode: 'SAFETY_BLOCKED',
        message:
          'The request was blocked by OpenAI safety filters. Try rephrasing your prompt.',
      };
    }

    if (statusHint === 400) {
      return {
        status: 400,
        errorCode: 'INVALID_REQUEST',
        message:
          rawMsg && rawMsg.length < 220
            ? rawMsg
            : 'OpenAI could not process that request. Check your model selection and prompt.',
      };
    }

    if (
      lower.includes('enotfound') ||
      lower.includes('econnreset') ||
      lower.includes('etimedout') ||
      lower.includes('fetch failed') ||
      lower.includes('network')
    ) {
      return {
        status: 502,
        errorCode: 'NETWORK_ERROR',
        message:
          'Could not reach OpenAI servers right now. Check your connection and retry.',
      };
    }

    return {
      status: statusHint && statusHint >= 400 && statusHint < 600 ? statusHint : 500,
      errorCode: 'OPENAI_ERROR',
      message: 'OpenAI could not complete that request right now. Please try again.',
    };
  }

  function classifyOpenAiPurposes(id: string): Array<'chat' | 'voice' | 'images'> {
    const lower = id.toLowerCase();

    if (
      /(embedding|moderation|whisper|transcribe|realtime|diarize|babbage|davinci|curie|ada\b|instruct|computer-use|sora)/i.test(
        lower
      )
    ) {
      return [];
    }

    if (lower.startsWith('tts-') || lower.includes('-tts')) {
      return ['voice'];
    }

    if (lower.startsWith('dall-e-') || lower.startsWith('gpt-image-')) {
      return ['images'];
    }

    if (
      (lower.startsWith('gpt-') ||
        lower.startsWith('o1') ||
        lower.startsWith('o3') ||
        lower.startsWith('o4') ||
        lower.startsWith('chatgpt-')) &&
      !lower.includes('-audio') &&
      !lower.includes('-image')
    ) {
      return ['chat'];
    }

    return [];
  }

  function formatOpenAiDisplayName(id: string): string {
    return id
      .replace(/^gpt-/i, 'GPT-')
      .replace(/^dall-e-/i, 'DALL-E ')
      .replace(/^tts-/i, 'TTS ')
      .replace(/-/g, ' ');
  }

  app.get('/api/openai/models', async (req: Request, res: Response) => {
    const uid = await verifyFirebaseBearerToken(req);
    if (!uid) {
      res.status(401).json({
        errorCode: 'UNAUTHORIZED',
        message: 'Please sign in with Google to use ChatGPT.',
      });
      return;
    }

    const apiKey = process.env.OPENAI_API_KEY?.trim() || '';
    if (!apiKey) {
      res.status(503).json({
        errorCode: 'MISSING_OPENAI_API_KEY',
        message: MISSING_OPENAI_KEY_MESSAGE,
      });
      return;
    }

    const listController = new AbortController();
    const listTimeout = setTimeout(() => listController.abort(), 9000);

    try {
      const upstream = await fetch('https://api.openai.com/v1/models', {
        headers: {
          Authorization: `Bearer ${apiKey}`,
        },
        signal: listController.signal,
      });

      if (!upstream.ok) {
        let errCode = '';
        let errType = '';
        let errMsg = '';
        try {
          const errJson = (await upstream.json()) as {
            error?: { code?: string; type?: string; message?: string };
          };
          errCode = errJson.error?.code || '';
          errType = errJson.error?.type || '';
          errMsg = errJson.error?.message || '';
        } catch {
          // ignore
        }
        const mapped = classifyOpenAiError(upstream.status, errCode, errType, errMsg);
        res.status(mapped.status).json({
          errorCode: mapped.errorCode,
          message: mapped.message,
        });
        return;
      }

      const payload = (await upstream.json()) as {
        data?: Array<{ id?: string; created?: number }>;
      };

      const models: Array<{
        id: string;
        displayName: string;
        purposes: Array<'chat' | 'voice' | 'images'>;
        createdAt?: number;
      }> = [];
      const seen = new Set<string>();

      for (const item of payload.data || []) {
        const id = String(item.id || '').trim();
        if (!id || seen.has(id)) continue;
        const purposes = classifyOpenAiPurposes(id);
        if (purposes.length === 0) continue;
        seen.add(id);
        models.push({
          id,
          displayName: formatOpenAiDisplayName(id),
          purposes,
          createdAt: item.created,
        });
      }

      models.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));

      const chatList = models.filter((m) => m.purposes.includes('chat'));
      const voiceList = models.filter((m) => m.purposes.includes('voice'));
      const imageList = models.filter((m) => m.purposes.includes('images'));

      const defaultModels = {
        chat:
          chatList.find((m) => m.id === 'gpt-4o-mini')?.id ||
          chatList.find((m) => m.id === 'gpt-4o')?.id ||
          chatList[0]?.id ||
          null,
        voice:
          voiceList.find((m) => m.id === 'gpt-4o-mini-tts')?.id ||
          voiceList.find((m) => m.id === 'tts-1')?.id ||
          voiceList[0]?.id ||
          null,
        images:
          imageList.find((m) => m.id === 'gpt-image-1')?.id ||
          imageList.find((m) => m.id === 'dall-e-3')?.id ||
          imageList[0]?.id ||
          null,
      };

      res.json({
        models,
        tabs: {
          chat: chatList,
          voice: voiceList,
          images: imageList,
        },
        defaultModels,
      });
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        res.status(504).json({
          errorCode: 'OPENAI_TIMEOUT',
          message:
            'Loading models from OpenAI took too long. Check your connection and tap Retry.',
        });
        return;
      }
      const mapped = classifyOpenAiError(
        undefined,
        '',
        '',
        err instanceof Error ? err.message : String(err ?? '')
      );
      res.status(mapped.status).json({
        errorCode: mapped.errorCode,
        message: mapped.message,
      });
    } finally {
      clearTimeout(listTimeout);
    }
  });

  app.post('/api/openai/chat', async (req: Request, res: Response) => {
    const uid = await verifyFirebaseBearerToken(req);
    if (!uid) {
      res.status(401).json({
        errorCode: 'UNAUTHORIZED',
        message: 'Please sign in with Google to chat with ChatGPT.',
      });
      return;
    }

    const apiKey = process.env.OPENAI_API_KEY?.trim() || '';
    if (!apiKey) {
      res.status(503).json({
        errorCode: 'MISSING_OPENAI_API_KEY',
        message: MISSING_OPENAI_KEY_MESSAGE,
      });
      return;
    }

    interface IncomingOpenAiImage {
      mimeType?: unknown;
      data?: unknown;
    }
    interface IncomingOpenAiMsg {
      role?: unknown;
      text?: unknown;
      images?: unknown;
    }

    const body = req.body as {
      model?: unknown;
      systemInstruction?: unknown;
      temperature?: unknown;
      messages?: unknown;
    };

    const modelId = typeof body?.model === 'string' ? body.model.trim() : '';
    if (!modelId || modelId.length > 128 || !/^[a-zA-Z0-9._\-/:]+$/.test(modelId)) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'Please select a valid OpenAI model before sending.',
      });
      return;
    }

    if (!Array.isArray(body?.messages) || body.messages.length === 0) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'Please enter a message or attach an image to send.',
      });
      return;
    }

    const openaiMessages: Array<Record<string, unknown>> = [];
    const systemInstruction =
      typeof body.systemInstruction === 'string'
        ? body.systemInstruction.trim().slice(0, 32000)
        : '';
    if (systemInstruction) {
      openaiMessages.push({ role: 'system', content: systemInstruction });
    }

    const rawMessages = body.messages.slice(-80) as IncomingOpenAiMsg[];
    let totalImageBytes = 0;

    for (const msg of rawMessages) {
      if (!msg || typeof msg !== 'object') continue;
      const role = msg.role === 'assistant' ? 'assistant' : msg.role === 'user' ? 'user' : null;
      if (!role) continue;

      const text = typeof msg.text === 'string' ? msg.text.slice(0, 120000) : '';
      const validImages: Array<{ mimeType: string; data: string }> = [];

      if (role === 'user' && Array.isArray(msg.images)) {
        for (const img of (msg.images as IncomingOpenAiImage[]).slice(0, 4)) {
          if (!img || typeof img !== 'object') continue;
          const mimeType =
            typeof img.mimeType === 'string' ? img.mimeType.trim().toLowerCase() : '';
          const data = typeof img.data === 'string' ? img.data.trim() : '';
          if (!ALLOWED_OPENAI_IMAGE_MIMES.has(mimeType)) {
            res.status(400).json({
              errorCode: 'INVALID_IMAGE',
              message: 'Unsupported image format. Please attach a PNG, JPG, WebP, or GIF image.',
            });
            return;
          }
          if (!data || data.length > 8_500_000) {
            res.status(400).json({
              errorCode: 'IMAGE_TOO_LARGE',
              message: 'Attached image is too large. Please keep images under 6 MB.',
            });
            return;
          }
          totalImageBytes += data.length;
          if (totalImageBytes > 12_000_000) {
            res.status(400).json({
              errorCode: 'IMAGE_TOO_LARGE',
              message: 'Total attached image size is too large for one request.',
            });
            return;
          }
          validImages.push({
            mimeType: mimeType === 'image/jpg' ? 'image/jpeg' : mimeType,
            data,
          });
        }
      }

      if (validImages.length > 0) {
        const parts: Array<Record<string, unknown>> = [];
        if (text.trim().length > 0) {
          parts.push({ type: 'text', text });
        }
        for (const img of validImages) {
          parts.push({
            type: 'image_url',
            image_url: { url: `data:${img.mimeType};base64,${img.data}` },
          });
        }
        openaiMessages.push({ role, content: parts });
      } else if (text.trim().length > 0) {
        openaiMessages.push({ role, content: text });
      }
    }

    if (openaiMessages.filter((m) => m.role !== 'system').length === 0) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'Please enter a message or attach an image to send.',
      });
      return;
    }

    const isReasoningModel = /^(o1|o3|o4|gpt-5)/i.test(modelId);
    const rawTemp =
      typeof body.temperature === 'number' && Number.isFinite(body.temperature)
        ? Math.min(2, Math.max(0, body.temperature))
        : undefined;

    const abortController = new AbortController();
    let clientClosed = false;

    res.on('close', () => {
      if (!res.writableFinished) {
        clientClosed = true;
        abortController.abort();
      }
    });

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const writeSse = (payload: Record<string, unknown>) => {
      if (!clientClosed && !res.writableEnded) {
        res.write(`data: ${JSON.stringify(payload)}\n\n`);
      }
    };

    try {
      const requestPayload: Record<string, unknown> = {
        model: modelId,
        stream: true,
        messages: openaiMessages,
      };
      if (rawTemp !== undefined && !isReasoningModel) {
        requestPayload.temperature = rawTemp;
      }

      const upstream = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(requestPayload),
        signal: abortController.signal,
      });

      if (!upstream.ok) {
        let errCode = '';
        let errType = '';
        let errMsg = '';
        try {
          const errJson = (await upstream.json()) as {
            error?: { code?: string; type?: string; message?: string };
          };
          errCode = errJson.error?.code || '';
          errType = errJson.error?.type || '';
          errMsg = errJson.error?.message || '';
        } catch {
          // ignore
        }
        const mapped = classifyOpenAiError(upstream.status, errCode, errType, errMsg);
        writeSse({
          type: 'error',
          errorCode: mapped.errorCode,
          message: mapped.message,
        });
        res.end();
        return;
      }

      const reader = upstream.body?.getReader();
      if (!reader) {
        writeSse({
          type: 'error',
          errorCode: 'STREAM_UNAVAILABLE',
          message: 'OpenAI did not return a readable stream.',
        });
        res.end();
        return;
      }

      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done || clientClosed) break;
        buffer += decoder.decode(value, { stream: true });

        const lines = buffer.split('\n');
        buffer = lines.pop() || '';

        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const dataStr = trimmed.slice(5).trim();
          if (!dataStr || dataStr === '[DONE]') continue;

          try {
            const parsed = JSON.parse(dataStr) as {
              choices?: Array<{ delta?: { content?: string | null } }>;
              error?: { code?: string; type?: string; message?: string };
            };
            if (parsed.error) {
              const mapped = classifyOpenAiError(
                undefined,
                parsed.error.code || '',
                parsed.error.type || '',
                parsed.error.message || ''
              );
              writeSse({
                type: 'error',
                errorCode: mapped.errorCode,
                message: mapped.message,
              });
              res.end();
              return;
            }
            const deltaText = parsed.choices?.[0]?.delta?.content;
            if (typeof deltaText === 'string' && deltaText.length > 0) {
              writeSse({ type: 'chunk', text: deltaText });
            }
          } catch {
            // ignore keepalive
          }
        }
      }

      if (!clientClosed) {
        writeSse({ type: 'done' });
        res.end();
      }
    } catch (err) {
      if (clientClosed || abortController.signal.aborted) {
        if (!res.writableEnded) res.end();
        return;
      }
      const mapped = classifyOpenAiError(
        undefined,
        '',
        '',
        err instanceof Error ? err.message : String(err ?? '')
      );
      writeSse({
        type: 'error',
        errorCode: mapped.errorCode,
        message: mapped.message,
      });
      if (!res.writableEnded) res.end();
    }
  });

  app.post('/api/openai/voice', async (req: Request, res: Response) => {
    const uid = await verifyFirebaseBearerToken(req);
    if (!uid) {
      res.status(401).json({
        errorCode: 'UNAUTHORIZED',
        message: 'Please sign in with Google to generate voice audio.',
      });
      return;
    }

    const apiKey = process.env.OPENAI_API_KEY?.trim() || '';
    if (!apiKey) {
      res.status(503).json({
        errorCode: 'MISSING_OPENAI_API_KEY',
        message: MISSING_OPENAI_KEY_MESSAGE,
      });
      return;
    }

    const body = req.body as {
      model?: unknown;
      text?: unknown;
      voiceName?: unknown;
      styleInstruction?: unknown;
    };

    const modelId = typeof body?.model === 'string' ? body.model.trim() : '';
    if (!modelId || modelId.length > 128 || !/^[a-zA-Z0-9._\-/:]+$/.test(modelId)) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'Please select a valid OpenAI voice model first.',
      });
      return;
    }

    const text =
      typeof body?.text === 'string' ? body.text.trim().slice(0, 20000) : '';
    if (!text) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'Enter some text before generating voice audio.',
      });
      return;
    }

    const requestedVoice =
      typeof body?.voiceName === 'string' ? body.voiceName.trim().toLowerCase() : 'alloy';
    const voiceName = ALLOWED_OPENAI_VOICES.has(requestedVoice) ? requestedVoice : 'alloy';

    const styleInstruction =
      typeof body?.styleInstruction === 'string'
        ? body.styleInstruction.trim().slice(0, 500)
        : '';

    try {
      const payload: Record<string, unknown> = {
        model: modelId,
        input: text,
        voice: voiceName,
        response_format: 'mp3',
      };
      if (styleInstruction && /gpt-4o.*tts/i.test(modelId)) {
        payload.instructions = styleInstruction;
      }

      const upstream = await fetch('https://api.openai.com/v1/audio/speech', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(payload),
      });

      if (!upstream.ok) {
        let errCode = '';
        let errType = '';
        let errMsg = '';
        try {
          const errJson = (await upstream.json()) as {
            error?: { code?: string; type?: string; message?: string };
          };
          errCode = errJson.error?.code || '';
          errType = errJson.error?.type || '';
          errMsg = errJson.error?.message || '';
        } catch {
          // ignore
        }
        const mapped = classifyOpenAiError(upstream.status, errCode, errType, errMsg);
        res.status(mapped.status).json({
          errorCode: mapped.errorCode,
          message: mapped.message,
        });
        return;
      }

      const buffer = Buffer.from(await upstream.arrayBuffer());
      if (buffer.byteLength === 0) {
        res.status(502).json({
          errorCode: 'EMPTY_AUDIO',
          message: 'OpenAI did not return audio for that script. Try a different voice or model.',
        });
        return;
      }

      res.json({
        audioBase64: buffer.toString('base64'),
        mimeType: 'audio/mpeg',
      });
    } catch (err) {
      const mapped = classifyOpenAiError(
        undefined,
        '',
        '',
        err instanceof Error ? err.message : String(err ?? '')
      );
      res.status(mapped.status).json({
        errorCode: mapped.errorCode,
        message: mapped.message,
      });
    }
  });

  app.post('/api/openai/image', async (req: Request, res: Response) => {
    const uid = await verifyFirebaseBearerToken(req);
    if (!uid) {
      res.status(401).json({
        errorCode: 'UNAUTHORIZED',
        message: 'Please sign in with Google to generate images.',
      });
      return;
    }

    const apiKey = process.env.OPENAI_API_KEY?.trim() || '';
    if (!apiKey) {
      res.status(503).json({
        errorCode: 'MISSING_OPENAI_API_KEY',
        message: MISSING_OPENAI_KEY_MESSAGE,
      });
      return;
    }

    const body = req.body as {
      model?: unknown;
      prompt?: unknown;
      style?: unknown;
      negativePrompt?: unknown;
      size?: unknown;
    };

    const modelId = typeof body?.model === 'string' ? body.model.trim() : '';
    if (!modelId || modelId.length > 128 || !/^[a-zA-Z0-9._\-/:]+$/.test(modelId)) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'Please select a valid OpenAI image model first.',
      });
      return;
    }

    const prompt =
      typeof body?.prompt === 'string' ? body.prompt.trim().slice(0, 4000) : '';
    if (!prompt) {
      res.status(400).json({
        errorCode: 'INVALID_REQUEST',
        message: 'Enter an image prompt before generating.',
      });
      return;
    }

    const style =
      typeof body?.style === 'string' ? body.style.trim().slice(0, 1000) : '';
    const negativePrompt =
      typeof body?.negativePrompt === 'string'
        ? body.negativePrompt.trim().slice(0, 1000)
        : '';
    const requestedSize =
      typeof body?.size === 'string' ? body.size.trim() : '1024x1024';

    const corePrompt = [prompt, style].filter(Boolean).join(', ');
    const effectivePrompt = negativePrompt
      ? `${corePrompt}\n\nAvoid: ${negativePrompt}`
      : corePrompt;

    const isDallE3 = /^dall-e-3/i.test(modelId);
    const isDallE2 = /^dall-e-2/i.test(modelId);

    let safeSize = '1024x1024';
    if (isDallE3) {
      if (requestedSize === '1024x1536' || requestedSize === '1024x1792') {
        safeSize = '1024x1792';
      } else if (requestedSize === '1536x1024' || requestedSize === '1792x1024') {
        safeSize = '1792x1024';
      }
    } else if (!isDallE2) {
      if (requestedSize === '1024x1536' || requestedSize === '1024x1792') {
        safeSize = '1024x1536';
      } else if (requestedSize === '1536x1024' || requestedSize === '1792x1024') {
        safeSize = '1536x1024';
      }
    }

    try {
      const requestPayload: Record<string, unknown> = {
        model: modelId,
        prompt: effectivePrompt,
        n: 1,
        size: safeSize,
      };
      if (isDallE3 || isDallE2) {
        requestPayload.response_format = 'b64_json';
      }

      const upstream = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify(requestPayload),
      });

      if (!upstream.ok) {
        let errCode = '';
        let errType = '';
        let errMsg = '';
        try {
          const errJson = (await upstream.json()) as {
            error?: { code?: string; type?: string; message?: string };
          };
          errCode = errJson.error?.code || '';
          errType = errJson.error?.type || '';
          errMsg = errJson.error?.message || '';
        } catch {
          // ignore
        }
        const mapped = classifyOpenAiError(upstream.status, errCode, errType, errMsg);
        res.status(mapped.status).json({
          errorCode: mapped.errorCode,
          message: mapped.message,
        });
        return;
      }

      const data = (await upstream.json()) as {
        data?: Array<{ b64_json?: string; url?: string }>;
      };
      const first = data.data?.[0];
      let imageBase64 = first?.b64_json || '';
      let mimeType = 'image/png';

      if (!imageBase64 && first?.url) {
        const imgFetch = await fetch(first.url);
        if (imgFetch.ok) {
          const ct = imgFetch.headers.get('content-type');
          if (ct && ct.startsWith('image/')) {
            mimeType = ct.split(';')[0];
          }
          imageBase64 = Buffer.from(await imgFetch.arrayBuffer()).toString('base64');
        }
      }

      if (!imageBase64) {
        res.status(502).json({
          errorCode: 'EMPTY_IMAGE',
          message: 'OpenAI did not return an image for that prompt. Try rephrasing or choosing another model.',
        });
        return;
      }

      res.json({
        imageBase64,
        mimeType,
        effectivePrompt,
        size: safeSize,
      });
    } catch (err) {
      const mapped = classifyOpenAiError(
        undefined,
        '',
        '',
        err instanceof Error ? err.message : String(err ?? '')
      );
      res.status(mapped.status).json({
        errorCode: mapped.errorCode,
        message: mapped.message,
      });
    }
  });

  app.all('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({
      error: 'API_NOT_FOUND',
      message: 'API endpoint not found.',
    });
  });

  const httpServer = http.createServer(app);

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const disableHmr = process.env.DISABLE_HMR === 'true';
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ...(disableHmr
          ? { hmr: false, ws: false }
          : { hmr: { server: httpServer } }),
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response, next: NextFunction) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        next();
      }
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Harbor Work server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
