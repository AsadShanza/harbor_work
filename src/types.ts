import type { Timestamp } from 'firebase/firestore';

export type NoteColorKey =
  | 'navy'
  | 'blue'
  | 'amber'
  | 'emerald'
  | 'crimson'
  | 'indigo'
  | 'slate';

export type NoteFontKey =
  | 'instrument'
  | 'mulish'
  | 'mono'
  | 'serif'
  | 'jakarta';

export type AppView =
  | 'home'
  | 'notepad'
  | 'prompts'
  | 'youtube'
  | 'downloader'
  | 'styler'
  | 'docs'
  | 'srt'
  | 'editor'
  | 'aihub'
  | 'archive';

export interface YouTubeAccountPreset {
  id: string;
  name: string;
  email: string;
  authUserIndex?: number;
}

export interface UserProfile {
  uid: string;
  displayName: string;
  email: string;
  photoURL?: string;
  sfxEnabled: boolean;
  youtubeAuthEmail?: string;
  youtubeAuthUserIndex?: number;
  youtubeAccounts?: YouTubeAccountPreset[];
  geminiModel?: string;
  geminiChatModel?: string;
  geminiVoiceModel?: string;
  geminiImageModel?: string;
  geminiTierMap?: Record<string, 'free' | 'paid'>;
  claudeDefaultEmail?: string;
  claudeCodeDefaultEmail?: string;
  chatgptDefaultEmail?: string;
  claudeChatModel?: string;
  claudeTierMap?: Record<string, 'free' | 'paid'>;
  openaiChatModel?: string;
  openaiVoiceModel?: string;
  openaiImageModel?: string;
  openaiTierMap?: Record<string, 'free' | 'paid'>;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface Note {
  id: string;
  ownerId: string;
  title: string;
  content: string;
  color: NoteColorKey;
  fontFamily: NoteFontKey;
  isArchived: boolean;
  isPinned: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface MasterPrompt {
  id: string;
  ownerId: string;
  name: string;
  promptText: string;
  category: string;
  targetModel: string;
  copyCount: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface ColabPrompt {
  id: string;
  ownerId: string;
  name: string;
  promptText: string;
  copyCount: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface MarkdownDocument {
  id: string;
  ownerId: string;
  name: string;
  content: string;
  copyCount: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type GeminiTabType = 'chat' | 'voice' | 'images';
export type GeminiModelTier = 'free' | 'paid';
export type GeminiModelGroup = 'flash_lite' | 'pro' | 'other';

export interface GeminiModelOption {
  id: string;
  displayName: string;
  description?: string;
  group: GeminiModelGroup;
  purposes: GeminiTabType[];
  supportedActions?: string[];
  inputTokenLimit?: number;
  outputTokenLimit?: number;
}

export interface GeminiVoiceItem {
  id: string;
  ownerId: string;
  title: string;
  text: string;
  voiceName: string;
  styleInstruction: string;
  model: string;
  audioStoredInDb: boolean;
  audioBase64?: string;
  durationSec: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface GeminiGeneratedImage {
  id: string;
  prompt: string;
  effectivePrompt: string;
  style: string;
  negativePrompt: string;
  aspectRatio: string;
  model: string;
  mimeType: string;
  imageBase64: string;
  createdAtMs: number;
}

export interface GeminiChat {
  id: string;
  ownerId: string;
  title: string;
  model: string;
  systemInstruction: string;
  temperature: number;
  messageCount: number;
  lastMessagePreview: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface GeminiChatMessage {
  id: string;
  chatId: string;
  ownerId: string;
  role: 'user' | 'model';
  text: string;
  hasImage: boolean;
  attachmentName?: string;
  orderIndex: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type ExternalProviderId = 'claude' | 'openai';
export type ProviderAccountKey = 'claude' | 'claudeCode' | 'chatgpt';
export type OpenAITabType = 'chat' | 'voice' | 'images';
export type ClaudeTabType = 'chat' | 'files' | 'helper';

export interface ProviderModelOption {
  id: string;
  displayName: string;
  description?: string;
  purposes?: OpenAITabType[];
  createdAt?: string | number;
}

export interface ProviderChat {
  id: string;
  ownerId: string;
  provider: ExternalProviderId;
  title: string;
  model: string;
  systemInstruction: string;
  temperature: number;
  messageCount: number;
  lastMessagePreview: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface ProviderChatMessage {
  id: string;
  chatId: string;
  ownerId: string;
  role: 'user' | 'assistant';
  text: string;
  hasAttachment: boolean;
  attachmentName?: string;
  orderIndex: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface OpenAIVoiceItem {
  id: string;
  ownerId: string;
  title: string;
  text: string;
  voiceName: string;
  styleInstruction: string;
  model: string;
  audioStoredInDb: boolean;
  audioBase64?: string;
  mimeType: string;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface OpenAIGeneratedImage {
  id: string;
  prompt: string;
  effectivePrompt: string;
  style: string;
  negativePrompt: string;
  size: string;
  model: string;
  mimeType: string;
  imageBase64: string;
  createdAtMs: number;
}

export interface ClaudeCodeCommand {
  id: string;
  ownerId: string;
  name: string;
  commandText: string;
  copyCount: number;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface YouTubeChannel {
  id: string;
  ownerId: string;
  channelName: string;
  handle: string;
  channelUrl: string;
  niche: string;
  notes: string;
  totalVideos: number;
  watchedIndex: number;
  youtubeChannelId?: string;
  uploadsPlaylistId?: string;
  thumbnailUrl?: string;
  subscriberCount?: number;
  subscribersHidden?: boolean;
  averageViews?: number;
  lastSyncedAt?: Timestamp;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export type VideoFeedType = 'recent' | 'latest' | 'popular';

export interface ChannelVideo {
  id: string;
  channelId: string;
  ownerId: string;
  videoIndex: number;
  title: string;
  videoUrl: string;
  viewsLabel: string;
  feedType: VideoFeedType;
  isWatched: boolean;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface SyncedRecentVideo {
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
}

export interface YouTubeAnalyticsCache {
  uid: string;
  recentVideos: SyncedRecentVideo[];
  lastSyncedAt: Timestamp;
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

export interface DailyOutlierLogEntry {
  videoId: string;
  title: string;
  videoUrl: string;
  thumbnailUrl: string;
  channelName: string;
  channelUrl: string;
  channelLogoUrl: string;
  views: number;
  channelAvgViews: number;
  score: number;
  publishedAt: string;
  actedOn: boolean;
}

export interface DailyOutlierLog {
  id: string;
  ownerId: string;
  dateKey: string;
  entries: DailyOutlierLogEntry[];
  createdAt: Timestamp;
  updatedAt: Timestamp;
}

/**
 * Volumetric bounds synchronized verbatim with firebase-blueprint.json
 */
export const SCHEMA_LIMITS = {
  ID_PATTERN: /^[a-zA-Z0-9_\-]+$/,
  ID_MAX: 128,
  DISPLAY_NAME_MAX: 100,
  EMAIL_MAX: 200,
  PHOTO_URL_MAX: 1000,
  NOTE_TITLE_MAX: 200,
  NOTE_CONTENT_MAX: 500000,
  PROMPT_NAME_MAX: 160,
  PROMPT_TEXT_MAX: 100000,
  PROMPT_CATEGORY_MAX: 60,
  PROMPT_MODEL_MAX: 60,
  CHANNEL_NAME_MAX: 120,
  CHANNEL_HANDLE_MAX: 80,
  CHANNEL_URL_MAX: 500,
  CHANNEL_NICHE_MAX: 80,
  CHANNEL_NOTES_MAX: 2000,
  VIDEO_TITLE_MAX: 200,
  VIDEO_URL_MAX: 500,
  VIDEO_VIEWS_MAX: 60,
  YT_ACCOUNT_NAME_MAX: 80,
  YT_ACCOUNTS_MAX: 20,
  SYNCED_VIDEOS_MAX: 240,
  OUTLIER_LOG_ENTRIES_MAX: 100,
  COLAB_PROMPT_NAME_MAX: 160,
  COLAB_PROMPT_TEXT_MAX: 500000,
  MARKDOWN_DOC_NAME_MAX: 160,
  MARKDOWN_DOC_CONTENT_MAX: 900000,
  FIRESTORE_DOC_MAX_BYTES: 950000,
  GEMINI_CHAT_TITLE_MAX: 160,
  GEMINI_MODEL_ID_MAX: 128,
  GEMINI_SYSTEM_INSTRUCTION_MAX: 10000,
  GEMINI_MESSAGE_TEXT_MAX: 500000,
  GEMINI_PREVIEW_MAX: 300,
  GEMINI_VOICE_TITLE_MAX: 160,
  GEMINI_VOICE_TEXT_MAX: 20000,
  GEMINI_VOICE_STYLE_MAX: 500,
  GEMINI_VOICE_AUDIO_MAX_CHARS: 700000,
  GEMINI_TIER_MAP_MAX: 150,
  CLAUDE_CODE_COMMAND_MAX: 50000,
  CLAUDE_CODE_NAME_MAX: 160,
} as const;

export function generateFirestoreId(prefix: string): string {
  const randomPart =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${randomPart}`;
}
