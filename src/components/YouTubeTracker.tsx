import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  BookmarkCheck,
  CalendarClock,
  Check,
  CheckCircle2,
  Chrome,
  Clock,
  Copy,
  ExternalLink,
  Flame,
  History,
  Info,
  KeyRound,
  Link2,
  Plus,
  RefreshCw,
  Smartphone,
  Sparkles,
  Trash2,
  TrendingUp,
  Tv,
  UserPlus,
  X,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import {
  extractTrendingTopics,
  formatCompactNumber,
  formatOutlierMultiplier,
  formatSyncTimeLabel,
  getLocalDateKey,
  getPublishedAgeInfo,
} from '../lib/youtubeAnalytics';
import { SavedAccountsModal } from './SavedAccountsModal';
import {
  SCHEMA_LIMITS,
  type ChannelVideo,
  type DailyOutlierLog,
  type SyncedRecentVideo,
  type VideoFeedType,
  type YouTubeAccountPreset,
  type YouTubeChannel,
} from '../types';

type TrackerSectionTab = 'channels' | 'outliers' | 'trending';

interface YouTubeSyncState {
  syncing: boolean;
  apiKeyMissing: boolean;
  quotaExceeded: boolean;
  error: string | null;
}

interface YouTubeTrackerProps {
  channels: YouTubeChannel[];
  activeChannelId: string | null;
  onSelectChannel: (channelId: string | null) => void;
  videos: ChannelVideo[];
  recentVideos: SyncedRecentVideo[];
  lastSyncedAtMs: number | null;
  outlierLogs: DailyOutlierLog[];
  syncState: YouTubeSyncState;
  onRefreshYouTube: () => void;
  onToggleOutlierActed: (logId: string, videoId: string) => Promise<void>;
  savedYouTubeEmail?: string;
  savedYouTubeAccounts?: YouTubeAccountPreset[];
  onSaveYouTubeSettings: (payload: {
    youtubeAuthEmail?: string | null;
    youtubeAccounts?: YouTubeAccountPreset[];
  }) => Promise<void>;
  onCreateChannel: (data: {
    channelName: string;
    handle: string;
    channelUrl: string;
    niche: string;
    notes: string;
    totalVideos: number;
    watchedIndex: number;
  }) => Promise<string | null>;
  onUpdateChannel: (
    channelId: string,
    patch: Partial<
      Pick<
        YouTubeChannel,
        | 'channelName'
        | 'handle'
        | 'channelUrl'
        | 'niche'
        | 'notes'
        | 'totalVideos'
        | 'watchedIndex'
      >
    >
  ) => Promise<void>;
  onDeleteChannel: (channelId: string) => Promise<void>;
  onAddVideo: (
    channelId: string,
    data: {
      videoIndex: number;
      title: string;
      videoUrl: string;
      viewsLabel: string;
      feedType: VideoFeedType;
      isWatched: boolean;
    }
  ) => Promise<void>;
  onToggleWatchedVideo: (
    channel: YouTubeChannel,
    video: ChannelVideo
  ) => Promise<void>;
  onDeleteVideo: (channelId: string, videoId: string) => Promise<void>;
  onPlayCopyTone: () => void;
}

function stripProtocol(httpsUrl: string): string {
  return httpsUrl.replace(/^https?:\/\//i, '');
}

function buildYouTubeAppIntentUrl(httpsUrl: string): string {
  return `intent://${stripProtocol(httpsUrl)}#Intent;scheme=https;package=com.google.android.youtube;end`;
}

function buildChromeYouTubeUrl(defaultEmail?: string | null): string {
  const trimmed = defaultEmail?.trim();
  if (!trimmed) {
    return 'https://www.youtube.com/';
  }
  return `https://accounts.google.com/AccountChooser?Email=${encodeURIComponent(trimmed)}&continue=https%3A%2F%2Fwww.youtube.com%2F`;
}

function isAndroidDevice(): boolean {
  return (
    typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent)
  );
}

function openHrefInNewTab(url: string): void {
  const link = document.createElement('a');
  link.href = url;
  link.target = '_blank';
  link.rel = 'noopener noreferrer';
  link.style.display = 'none';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
}

function openUrlInNewTab(url: string): void {
  const opened = window.open(url, '_blank', 'noopener,noreferrer');
  if (!opened) {
    openHrefInNewTab(url);
  }
}

function getInitials(name: string): string {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]?.toUpperCase())
      .join('') || 'YT'
  );
}

function ChannelAvatar({
  name,
  logoUrl,
  sizeClass = 'w-9 h-9',
  active = false,
}: {
  name: string;
  logoUrl?: string;
  sizeClass?: string;
  active?: boolean;
}) {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [logoUrl]);

  if (logoUrl && !imgFailed) {
    return (
      <img
        src={logoUrl}
        alt={`${name} logo`}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} rounded-full object-cover border border-[#424656] bg-[#060D24] shrink-0`}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} rounded-full flex items-center justify-center text-xs font-bold shrink-0 ${
        active
          ? 'bg-[#0066FF] text-[#F8F7FF]'
          : 'bg-[#060D24] text-[#B3C5FF] border border-[#424656]'
      }`}
    >
      {getInitials(name)}
    </div>
  );
}

export function YouTubeTracker({
  channels,
  activeChannelId,
  onSelectChannel,
  videos,
  recentVideos,
  lastSyncedAtMs,
  outlierLogs,
  syncState,
  onRefreshYouTube,
  onToggleOutlierActed,
  savedYouTubeEmail,
  savedYouTubeAccounts,
  onSaveYouTubeSettings,
  onCreateChannel,
  onUpdateChannel,
  onDeleteChannel,
  onAddVideo,
  onToggleWatchedVideo,
  onDeleteVideo,
  onPlayCopyTone,
}: YouTubeTrackerProps) {
  const [sectionTab, setSectionTab] = useState<TrackerSectionTab>('channels');
  const [channelInput, setChannelInput] = useState('');
  const [nicheInput, setNicheInput] = useState('');
  const [addingChannel, setAddingChannel] = useState(false);

  const [activeTab, setActiveTab] = useState<VideoFeedType>('recent');
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const [fallbackLink, setFallbackLink] = useState<{
    label: string;
    url: string;
  } | null>(null);
  const [confirmDeleteChannel, setConfirmDeleteChannel] = useState(false);

  // Optimistic YouTube accounts & default Gmail state
  const derivedAccountsFromProps = useMemo<YouTubeAccountPreset[]>(() => {
    if (savedYouTubeAccounts && savedYouTubeAccounts.length > 0) {
      return savedYouTubeAccounts;
    }
    if (savedYouTubeEmail) {
      return [
        {
          id: 'ytacc_default',
          name: savedYouTubeEmail.split('@')[0] || 'Default Account',
          email: savedYouTubeEmail,
        },
      ];
    }
    return [];
  }, [savedYouTubeAccounts, savedYouTubeEmail]);

  const [optimisticAccounts, setOptimisticAccounts] = useState<
    YouTubeAccountPreset[]
  >(derivedAccountsFromProps);
  const [optimisticDefaultEmail, setOptimisticDefaultEmail] = useState<
    string | null
  >(savedYouTubeEmail ?? null);

  useEffect(() => {
    setOptimisticAccounts(derivedAccountsFromProps);
  }, [derivedAccountsFromProps]);

  useEffect(() => {
    setOptimisticDefaultEmail(savedYouTubeEmail ?? null);
  }, [savedYouTubeEmail]);

  const [accountDialogOpen, setAccountDialogOpen] = useState(false);

  const [showAddVideoForm, setShowAddVideoForm] = useState(false);
  const [videoTitle, setVideoTitle] = useState('');
  const [videoUrl, setVideoUrl] = useState('');
  const [videoIndexInput, setVideoIndexInput] = useState('1');
  const [videoViewsInput, setVideoViewsInput] = useState('');
  const [videoFeedType, setVideoFeedType] = useState<VideoFeedType>('recent');
  const [savingVideo, setSavingVideo] = useState(false);

  const fallbackTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
      }
    };
  }, []);

  const activeChannel = useMemo(
    () =>
      channels.find((c) => c.id === activeChannelId) || channels[0] || null,
    [channels, activeChannelId]
  );

  // Outliers computed from last 7 days of synced videos
  const { priorityOutliers, risingOutliers, allOutlierCount } = useMemo(() => {
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    const sorted = recentVideos
      .filter((v) => {
        const parsed = Date.parse(v.publishedAt);
        if (Number.isNaN(parsed)) return true;
        return now - parsed <= sevenDaysMs;
      })
      .filter((v) => v.outlierScore >= 10)
      .sort((a, b) => b.outlierScore - a.outlierScore);

    return {
      priorityOutliers: sorted.filter((v) => v.outlierScore >= 50),
      risingOutliers: sorted.filter(
        (v) => v.outlierScore >= 10 && v.outlierScore < 50
      ),
      allOutlierCount: sorted.length,
    };
  }, [recentVideos]);

  // Trending topics computed from last 7 days across 2+ channels
  const { topics: trendingTopics, suggested: suggestedTopics } = useMemo(() => {
    const sevenDaysMs = 7 * 24 * 60 * 60 * 1000;
    const now = Date.now();
    const sevenDayVideos = recentVideos.filter((v) => {
      const parsed = Date.parse(v.publishedAt);
      if (Number.isNaN(parsed)) return true;
      return now - parsed <= sevenDaysMs;
    });
    return extractTrendingTopics(sevenDayVideos);
  }, [recentVideos]);

  const activeChannelRecentVideos = useMemo(() => {
    if (!activeChannel) return [];
    return recentVideos
      .filter((v) => v.channelDocId === activeChannel.id)
      .sort(
        (a, b) =>
          (Date.parse(b.publishedAt) || 0) - (Date.parse(a.publishedAt) || 0)
      );
  }, [recentVideos, activeChannel]);

  const todayDateKey = getLocalDateKey();
  const todayLog = useMemo(
    () => outlierLogs.find((l) => l.dateKey === todayDateKey) || null,
    [outlierLogs, todayDateKey]
  );

  const showToast = (msg: string) => {
    onPlayCopyTone();
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 2200);
  };

  const handleAppIntentAnchorClick = (
    httpsUrl: string,
    targetLabel: string
  ) => {
    setFallbackLink(null);
    if (!isAndroidDevice()) {
      return;
    }

    if (fallbackTimerRef.current !== null) {
      window.clearTimeout(fallbackTimerRef.current);
    }

    let appOpened = false;
    const cancelFallback = () => {
      appOpened = true;
      if (fallbackTimerRef.current !== null) {
        window.clearTimeout(fallbackTimerRef.current);
        fallbackTimerRef.current = null;
      }
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('pagehide', cancelFallback);
      window.removeEventListener('blur', cancelFallback);
    };

    const onVisChange = () => {
      if (document.visibilityState === 'hidden') {
        cancelFallback();
      }
    };

    document.addEventListener('visibilitychange', onVisChange);
    window.addEventListener('pagehide', cancelFallback, { once: true });
    window.addEventListener('blur', cancelFallback, { once: true });

    fallbackTimerRef.current = window.setTimeout(() => {
      document.removeEventListener('visibilitychange', onVisChange);
      window.removeEventListener('pagehide', cancelFallback);
      window.removeEventListener('blur', cancelFallback);
      fallbackTimerRef.current = null;

      if (!appOpened && document.visibilityState === 'visible') {
        setFallbackLink({ label: targetLabel, url: httpsUrl });
        openHrefInNewTab(httpsUrl);
      }
    }, 1100);
  };

  const openManageAccountsDialog = () => {
    setAccountDialogOpen(true);
  };

  const handleOpenInChrome = () => {
    const targetUrl = buildChromeYouTubeUrl(optimisticDefaultEmail);
    openUrlInNewTab(targetUrl);
  };

  const copyText = async (text: string, msg: string) => {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      const el = document.createElement('textarea');
      el.value = text;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    showToast(msg);
  };

  const handleAddChannel = async (e: React.FormEvent) => {
    e.preventDefault();
    const raw = channelInput.trim();
    if (!raw) return;

    let handle = '';
    let url = '';
    let cleanName = '';

    if (raw.startsWith('http://') || raw.startsWith('https://')) {
      url = raw;
      if (raw.includes('@')) {
        handle = '@' + raw.split('@').pop()!.split(/[/?#]/)[0];
        cleanName = handle.replace(/^@/, '');
      } else {
        const lastPart = raw.replace(/\/+$/, '').split('/').pop() || 'channel';
        handle = `@${lastPart}`;
        cleanName = lastPart;
      }
    } else {
      const cleaned = raw.replace(/^@/, '').replace(/[^a-zA-Z0-9._\- ]/g, '');
      handle = `@${cleaned.replace(/\s+/g, '')}`;
      cleanName = cleaned || 'Creator';
      url = `https://www.youtube.com/${handle}`;
    }

    setAddingChannel(true);
    try {
      const newId = await onCreateChannel({
        channelName: cleanName.slice(0, SCHEMA_LIMITS.CHANNEL_NAME_MAX),
        handle: handle.slice(0, SCHEMA_LIMITS.CHANNEL_HANDLE_MAX),
        channelUrl: url.slice(0, SCHEMA_LIMITS.CHANNEL_URL_MAX),
        niche:
          nicheInput.trim().slice(0, SCHEMA_LIMITS.CHANNEL_NICHE_MAX) ||
          'Tracked',
        notes: '',
        totalVideos: 0,
        watchedIndex: 0,
      });
      if (newId) {
        onSelectChannel(newId);
      }
      setChannelInput('');
      setNicheInput('');
      showToast(`Saved ${cleanName}`);
    } finally {
      setAddingChannel(false);
    }
  };

  const handleCreateVideo = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeChannel || !videoTitle.trim()) return;
    const parsedIndex = Math.max(1, parseInt(videoIndexInput, 10) || 1);
    const resolvedUrl = videoUrl.trim() || activeChannel.channelUrl;

    setSavingVideo(true);
    try {
      await onAddVideo(activeChannel.id, {
        videoIndex: parsedIndex,
        title: videoTitle.trim().slice(0, SCHEMA_LIMITS.VIDEO_TITLE_MAX),
        videoUrl: resolvedUrl.slice(0, SCHEMA_LIMITS.VIDEO_URL_MAX),
        viewsLabel:
          videoViewsInput.trim().slice(0, SCHEMA_LIMITS.VIDEO_VIEWS_MAX) ||
          'Logged',
        feedType: videoFeedType,
        isWatched: videoFeedType === 'recent',
      });
      setShowAddVideoForm(false);
      setVideoTitle('');
      setVideoUrl('');
      setVideoViewsInput('');
      showToast('Video logged to channel index');
    } finally {
      setSavingVideo(false);
    }
  };

  const tabVideos = useMemo(() => {
    return videos
      .filter((v) => v.feedType === activeTab)
      .sort((a, b) => a.videoIndex - b.videoIndex);
  }, [videos, activeTab]);

  const ytAppHomeHttpsUrl = 'https://www.youtube.com/';
  const ytAppHomeIntentUrl = buildYouTubeAppIntentUrl(ytAppHomeHttpsUrl);
  const androidPlatform = isAndroidDevice();

  const renderVideoActionsBar = (
    title: string,
    vUrl: string,
    chUrl: string,
    chName: string,
    videoIdForLog?: string
  ) => {
    const videoAppIntent = buildYouTubeAppIntentUrl(vUrl);
    const todayEntry = videoIdForLog
      ? todayLog?.entries.find((e) => e.videoId === videoIdForLog)
      : undefined;

    return (
      <div className="flex flex-wrap items-center gap-1.5 pt-1">
        <button
          type="button"
          onClick={() => void copyText(title, 'Video title copied')}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#424656] bg-[#141A32] text-[#DCE1FF] text-[11px] font-semibold hover:bg-[#222941] transition-colors"
        >
          <Copy className="w-3 h-3 text-[#B3C5FF]" />
          <span>Copy title</span>
        </button>

        <button
          type="button"
          onClick={() => void copyText(vUrl, 'Video URL copied')}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#424656] bg-[#141A32] text-[#DCE1FF] text-[11px] font-semibold hover:bg-[#222941] transition-colors"
        >
          <Link2 className="w-3 h-3 text-[#B3C5FF]" />
          <span>Copy video URL</span>
        </button>

        <button
          type="button"
          onClick={() => void copyText(chUrl, 'Channel URL copied')}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-[#424656] bg-[#141A32] text-[#DCE1FF] text-[11px] font-semibold hover:bg-[#222941] transition-colors"
        >
          <Copy className="w-3 h-3 text-[#8C90A1]" />
          <span>Copy channel URL</span>
        </button>

        <button
          type="button"
          onClick={() => openUrlInNewTab(vUrl)}
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#FE9400] text-[#4B2800] text-[11px] font-bold hover:brightness-110 transition-all"
        >
          <Chrome className="w-3 h-3" />
          <span>Chrome</span>
        </button>

        <a
          href={androidPlatform ? videoAppIntent : vUrl}
          data-intent-url={videoAppIntent}
          target={androidPlatform ? undefined : '_blank'}
          rel={androidPlatform ? undefined : 'noopener noreferrer'}
          onClick={() =>
            handleAppIntentAnchorClick(vUrl, `${chName} video in YouTube App`)
          }
          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-[11px] font-semibold hover:bg-[#0054D6] transition-colors"
        >
          <Smartphone className="w-3 h-3" />
          <span>App</span>
        </a>

        {todayLog && todayEntry && videoIdForLog && (
          <button
            type="button"
            onClick={() => void onToggleOutlierActed(todayLog.id, videoIdForLog)}
            className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold transition-colors ${
              todayEntry.actedOn
                ? 'bg-[#22C55E]/20 border border-[#22C55E]/60 text-[#86EFAC]'
                : 'bg-[#181E36] border border-[#424656] text-[#C2C6D8] hover:text-[#DCE1FF]'
            }`}
          >
            <BookmarkCheck className="w-3 h-3" />
            <span>{todayEntry.actedOn ? 'Acted' : 'Mark acted'}</span>
          </button>
        )}
      </div>
    );
  };

  const renderOutlierCard = (v: SyncedRecentVideo, compact = false) => {
    const age = getPublishedAgeInfo(v.publishedAt);
    const isTopPriority = v.outlierScore >= 100;
    const isPriority = v.outlierScore >= 50 && v.outlierScore < 100;

    return (
      <article
        key={`${v.channelDocId}_${v.videoId}`}
        className={`rounded-2xl border p-4 flex flex-col gap-3 transition-colors ${
          isTopPriority
            ? 'bg-[#1D1829] border-[#EF4444]/70'
            : isPriority
              ? 'bg-[#201D2A] border-[#F97316]/70'
              : 'bg-[#141A32] border-[#424656]'
        }`}
      >
        <div className="flex flex-col sm:flex-row gap-3.5">
          {/* Thumbnail */}
          <div
            className={`${compact ? 'sm:w-36' : 'sm:w-48'} aspect-video rounded-xl overflow-hidden bg-[#060D24] border border-[#424656] shrink-0 relative`}
          >
            {v.thumbnailUrl ? (
              <img
                src={v.thumbnailUrl}
                alt={v.title}
                referrerPolicy="no-referrer"
                className="w-full h-full object-cover"
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center text-xs text-[#8C90A1]">
                No thumbnail
              </div>
            )}
            <span className="absolute top-2 left-2 px-2 py-0.5 rounded-md bg-[#060D24]/90 border border-[#424656] font-mono-studio text-xs font-extrabold text-[#DCE1FF] tabular-nums">
              {formatOutlierMultiplier(v.outlierScore)}
            </span>
          </div>

          {/* Info & Badges */}
          <div className="flex-1 min-w-0 flex flex-col justify-between gap-2">
            <div className="flex flex-col gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                {isTopPriority && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#DC2626] text-white text-[11px] font-bold">
                    <Flame className="w-3 h-3" />
                    <span>Top priority</span>
                  </span>
                )}
                {isPriority && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#F97316] text-[#2A1000] text-[11px] font-bold">
                    <Flame className="w-3 h-3" />
                    <span>Priority</span>
                  </span>
                )}
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#222941] border border-[#424656] text-[#B3C5FF] text-[11px] font-bold tabular-nums">
                  {formatOutlierMultiplier(v.outlierScore)} avg
                </span>
                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#060D24] border border-[#424656] text-[#C2C6D8] text-[11px] font-medium tabular-nums">
                  <Clock className="w-3 h-3 text-[#8C90A1]" />
                  <span>{age.label}</span>
                </span>
                {age.isLate ? (
                  <span className="px-2 py-0.5 rounded-md bg-[#F59E0B]/15 border border-[#F59E0B]/50 text-[#FCD34D] text-[11px] font-semibold">
                    Late
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-md bg-[#22C55E]/15 border border-[#22C55E]/50 text-[#86EFAC] text-[11px] font-semibold">
                    Act today
                  </span>
                )}
              </div>

              <h3 className="text-sm font-bold text-[#DCE1FF] leading-snug">
                {v.title}
              </h3>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <div className="flex items-center gap-2 min-w-0">
                <ChannelAvatar
                  name={v.channelName}
                  logoUrl={v.channelLogoUrl}
                  sizeClass="w-6 h-6"
                />
                <span className="text-xs font-semibold text-[#C2C6D8] truncate">
                  {v.channelName}
                </span>
              </div>
              <span className="text-xs font-semibold text-[#DCE1FF] tabular-nums">
                {formatCompactNumber(v.views)} views{' '}
                <span className="text-[#8C90A1] font-normal">
                  (avg {formatCompactNumber(v.channelAvgViews)})
                </span>
              </span>
            </div>
          </div>
        </div>

        {renderVideoActionsBar(
          v.title,
          v.videoUrl,
          v.channelUrl,
          v.channelName,
          v.videoId
        )}
      </article>
    );
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.2, 0, 0, 1] }}
      className="flex flex-col gap-5 max-w-4xl mx-auto w-full"
    >
      {/* Header */}
      <div className="flex flex-col gap-4">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h1 className="font-display text-2xl font-extrabold text-[#DCE1FF]">
              YouTube Tracker
            </h1>
            <p className="text-sm text-[#C2C6D8]">
              Track competitor stats, catch 50x–100x breakout outliers, and spot
              multi-channel trending topics.
            </p>
            {optimisticDefaultEmail ? (
              <span className="text-xs text-[#8C90A1] tabular-nums">
                Default Chrome account: {optimisticDefaultEmail}
              </span>
            ) : (
              <span className="text-xs text-[#8C90A1]">
                No default Chrome Gmail set — Open in Chrome launches YouTube
                directly.
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 self-start shrink-0">
            <span className="text-[11px] text-[#8C90A1] tabular-nums">
              Last updated: {formatSyncTimeLabel(lastSyncedAtMs)}
            </span>
            <button
              type="button"
              onClick={onRefreshYouTube}
              disabled={syncState.syncing}
              className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#181E36] border border-[#424656] text-[#DCE1FF] text-xs font-semibold hover:border-[#B3C5FF] disabled:opacity-60 transition-colors whitespace-nowrap"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 text-[#B3C5FF] ${syncState.syncing ? 'animate-spin' : ''}`}
              />
              <span>{syncState.syncing ? 'Syncing...' : 'Refresh'}</span>
            </button>
          </div>
        </div>

        {/* Missing YOUTUBE_API_KEY Friendly Setup Notice */}
        {syncState.apiKeyMissing && (
          <div
            role="status"
            className="rounded-2xl bg-[#1B223D] border border-[#FE9400]/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <div className="flex items-start gap-3">
              <KeyRound className="w-5 h-5 text-[#FFBC7C] shrink-0 mt-0.5" />
              <div className="flex flex-col gap-1">
                <span className="text-xs font-bold text-[#DCE1FF]">
                  YouTube Data API v3 key not configured yet
                </span>
                <p className="text-xs text-[#C2C6D8] leading-relaxed">
                  To load live subscriber counts, channel logos, Outlier
                  scores, and Trending topics, add a{' '}
                  <code className="px-1.5 py-0.5 rounded bg-[#060D24] text-[#FFBC7C]">
                    YOUTUBE_API_KEY
                  </code>{' '}
                  environment secret in AI Studio Settings &rarr; Secrets (or in
                  your local <code className="text-[#FFBC7C]">.env</code> file),
                  then tap Refresh.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onRefreshYouTube}
              className="px-3.5 py-2 rounded-xl bg-[#FE9400] text-[#4B2800] text-xs font-bold hover:brightness-110 whitespace-nowrap self-start sm:self-center"
            >
              Retry Sync
            </button>
          </div>
        )}

        {/* Quota Exceeded / Sync Error Banner */}
        {syncState.error && (
          <div
            role="alert"
            className="rounded-2xl bg-[#93000A]/25 border border-[#FFB4AB]/60 p-4 flex items-start gap-3"
          >
            <AlertTriangle className="w-5 h-5 text-[#FFB4AB] shrink-0 mt-0.5" />
            <div className="flex flex-col gap-1 flex-1">
              <span className="text-xs font-bold text-[#FFB4AB]">
                {syncState.quotaExceeded
                  ? 'YouTube API Daily Quota Reached'
                  : 'YouTube Sync Notice'}
              </span>
              <p className="text-xs text-[#DCE1FF] leading-relaxed">
                {syncState.error}
              </p>
            </div>
          </div>
        )}

        {/* Open in Chrome / Change Account / Open in YouTube App */}
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3 rounded-2xl bg-[#141A32] border border-[#424656] p-4">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={handleOpenInChrome}
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#FE9400] text-[#4B2800] text-xs font-bold hover:brightness-110 transition-all whitespace-nowrap"
            >
              <Chrome className="w-4 h-4" />
              <span>Open in Chrome</span>
            </button>

            <button
              type="button"
              onClick={openManageAccountsDialog}
              className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-[#181E36] border border-[#424656] text-[#DCE1FF] text-xs font-semibold hover:border-[#B3C5FF] transition-colors whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5 text-[#B3C5FF]" />
              <span>Change account</span>
            </button>
          </div>

          <div className="flex flex-col gap-1.5 sm:items-end">
            <a
              href={androidPlatform ? ytAppHomeIntentUrl : ytAppHomeHttpsUrl}
              data-intent-url={ytAppHomeIntentUrl}
              target={androidPlatform ? undefined : '_blank'}
              rel={androidPlatform ? undefined : 'noopener noreferrer'}
              onClick={() =>
                handleAppIntentAnchorClick(
                  ytAppHomeHttpsUrl,
                  'YouTube App (Fallback)'
                )
              }
              className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6] transition-colors whitespace-nowrap self-start sm:self-end"
            >
              <Smartphone className="w-4 h-4" />
              <span>Open in YouTube App</span>
            </a>
            <p className="text-[11px] text-[#C2C6D8] leading-snug sm:text-right max-w-xs">
              The YouTube app uses its own active account. To change it, tap
              the profile icon inside the app.
            </p>
          </div>
        </div>

        {/* Fallback notice if Android YouTube app intent did not open */}
        {fallbackLink && (
          <div className="rounded-xl bg-[#222941] border border-[#FE9400]/60 px-4 py-2.5 flex items-center justify-between gap-3">
            <span className="text-xs text-[#DCE1FF]">
              App did not launch automatically — open via browser instead:
            </span>
            <a
              href={fallbackLink.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() => setFallbackLink(null)}
              className="inline-flex items-center gap-1 text-xs font-bold text-[#FFBC7C] hover:underline whitespace-nowrap"
            >
              <span>Open {fallbackLink.label}</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        )}

        {/* Section Tabs: Channels | Outliers | Trending */}
        <div
          role="tablist"
          aria-label="YouTube Tracker views"
          className="grid grid-cols-3 p-1 rounded-xl bg-[#060D24] border border-[#424656]"
        >
          {(
            [
              {
                id: 'channels',
                label: 'Channels',
                count: channels.length,
                icon: Tv,
              },
              {
                id: 'outliers',
                label: 'Outliers',
                count: allOutlierCount,
                icon: Flame,
              },
              {
                id: 'trending',
                label: 'Trending',
                count: trendingTopics.length,
                icon: TrendingUp,
              },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = sectionTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSectionTab(tab.id)}
                className={`py-2.5 px-2 sm:px-3 rounded-lg text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#0066FF] text-[#F8F7FF]'
                    : 'text-[#C2C6D8] hover:text-[#DCE1FF]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{tab.label}</span>
                {tab.count > 0 && (
                  <span
                    className={`px-1.5 py-0.2 rounded text-[10px] font-bold tabular-nums ${
                      active
                        ? 'bg-white/20 text-white'
                        : 'bg-[#181E36] text-[#B3C5FF]'
                    }`}
                  >
                    {tab.count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* ============================================================
          TAB 1: CHANNELS
      ============================================================ */}
      {sectionTab === 'channels' && (
        <div className="flex flex-col gap-5">
          {/* Add Competitor Input Bar */}
          <form
            onSubmit={handleAddChannel}
            aria-label="Add competitor"
            className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
          >
            <label className="relative flex-1 flex items-center">
              <Link2 className="w-4 h-4 text-[#8C90A1] absolute left-3.5 pointer-events-none" />
              <input
                type="text"
                required
                value={channelInput}
                onChange={(e) => setChannelInput(e.target.value)}
                placeholder="Add @handle or channel URL"
                aria-label="Add YouTube channel"
                className="w-full rounded-xl bg-[#060D24] border border-[#424656] pl-10 pr-3.5 py-2.5 text-sm text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:ring-2 focus:ring-[#B3C5FF]/40 focus:outline-none"
              />
            </label>
            <input
              type="text"
              maxLength={SCHEMA_LIMITS.CHANNEL_NICHE_MAX}
              value={nicheInput}
              onChange={(e) => setNicheInput(e.target.value)}
              placeholder="Niche (optional)"
              aria-label="Channel niche"
              className="sm:w-44 rounded-xl bg-[#060D24] border border-[#424656] px-3.5 py-2.5 text-sm text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
            />
            <button
              type="submit"
              disabled={addingChannel || !channelInput.trim()}
              aria-label="Save competitor channel"
              className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-[#0066FF] text-[#F8F7FF] text-sm font-semibold hover:bg-[#0054D6] disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
            >
              <UserPlus className="w-4 h-4" />
              <span>{addingChannel ? 'Saving...' : 'Save Channel'}</span>
            </button>
          </form>

          {/* Saved Competitors Cards Grid */}
          {channels.length > 0 && (
            <section
              aria-label="Saved channels"
              className="flex flex-col gap-2.5"
            >
              <span className="text-xs font-semibold text-[#C2C6D8]">
                Saved Competitors ({channels.length})
              </span>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {channels.map((ch) => {
                  const active = ch.id === activeChannel?.id;
                  const chAppIntentUrl = buildYouTubeAppIntentUrl(
                    ch.channelUrl
                  );
                  const subsText = ch.subscribersHidden
                    ? 'Hidden'
                    : ch.lastSyncedAt
                      ? formatCompactNumber(ch.subscriberCount)
                      : 'Pending sync';
                  const updatedLabel = formatSyncTimeLabel(
                    ch.lastSyncedAt?.toMillis?.() ?? null
                  );

                  return (
                    <div
                      key={ch.id}
                      className={`rounded-xl p-3.5 border flex flex-col gap-3 transition-colors ${
                        active
                          ? 'bg-[#222941] border-[#0066FF]'
                          : 'bg-[#181E36] border-[#424656] hover:border-[#8C90A1]'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onSelectChannel(ch.id);
                          setConfirmDeleteChannel(false);
                        }}
                        className="flex items-center gap-3 text-left min-w-0 w-full"
                      >
                        <ChannelAvatar
                          name={ch.channelName}
                          logoUrl={ch.thumbnailUrl}
                          sizeClass="w-10 h-10"
                          active={active}
                        />
                        <div className="flex flex-col min-w-0 flex-1">
                          <span className="text-xs font-bold text-[#DCE1FF] truncate">
                            {ch.channelName}
                          </span>
                          <span className="text-[11px] text-[#C2C6D8] tabular-nums truncate">
                            {subsText} subs ·{' '}
                            {formatCompactNumber(ch.totalVideos)} videos
                          </span>
                          <span className="text-[10px] text-[#8C90A1] truncate tabular-nums">
                            {ch.handle} · Updated: {updatedLabel}
                          </span>
                        </div>
                      </button>

                      <div className="grid grid-cols-3 gap-1.5">
                        <button
                          type="button"
                          onClick={() => {
                            onSelectChannel(ch.id);
                            openUrlInNewTab(ch.channelUrl);
                          }}
                          className="inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-[#FE9400] text-[#4B2800] text-[11px] font-bold hover:brightness-110 transition-all"
                        >
                          <Chrome className="w-3 h-3" />
                          <span>Chrome</span>
                        </button>

                        <a
                          href={androidPlatform ? chAppIntentUrl : ch.channelUrl}
                          data-intent-url={chAppIntentUrl}
                          target={androidPlatform ? undefined : '_blank'}
                          rel={androidPlatform ? undefined : 'noopener noreferrer'}
                          onClick={() => {
                            onSelectChannel(ch.id);
                            handleAppIntentAnchorClick(
                              ch.channelUrl,
                              `${ch.channelName} in YouTube App`
                            );
                          }}
                          className="inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-[11px] font-semibold hover:bg-[#0054D6] transition-colors"
                        >
                          <Smartphone className="w-3 h-3" />
                          <span>App</span>
                        </a>

                        <button
                          type="button"
                          onClick={() =>
                            void copyText(ch.channelUrl, 'Channel URL copied')
                          }
                          aria-label={`Copy ${ch.channelName} URL`}
                          className="inline-flex items-center justify-center gap-1 py-1.5 px-2 rounded-lg border border-[#424656] bg-[#141A32] text-[#DCE1FF] text-[11px] font-semibold hover:bg-[#222941] transition-colors"
                        >
                          <Copy className="w-3 h-3 text-[#B3C5FF]" />
                          <span>Copy</span>
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          )}

          {!activeChannel ? (
            <div className="rounded-2xl bg-[#141A32] border border-[#424656] p-10 text-center flex flex-col items-center gap-3">
              <Tv className="w-8 h-8 text-[#FFBC7C]" />
              <h2 className="font-display font-bold text-lg text-[#DCE1FF]">
                No competitor channels saved yet
              </h2>
              <p className="text-sm text-[#C2C6D8] max-w-md">
                Enter a YouTube @handle (like @MagnatesMedia) or full channel
                URL above to load live channel stats, outliers, and trending
                topics.
              </p>
            </div>
          ) : (
            <>
              {/* Active Channel Card */}
              {(() => {
                const activeAppIntentUrl = buildYouTubeAppIntentUrl(
                  activeChannel.channelUrl
                );
                const activeSubsText = activeChannel.subscribersHidden
                  ? 'Hidden'
                  : activeChannel.lastSyncedAt
                    ? formatCompactNumber(activeChannel.subscriberCount)
                    : 'Not synced';

                return (
                  <article className="rounded-2xl bg-[#181E36] border border-[#424656] p-5 flex flex-col gap-4">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3.5 min-w-0">
                        <ChannelAvatar
                          name={activeChannel.channelName}
                          logoUrl={activeChannel.thumbnailUrl}
                          sizeClass="w-12 h-12"
                          active
                        />
                        <div className="flex flex-col min-w-0 gap-0.5">
                          <h2 className="font-display font-bold text-base text-[#DCE1FF] truncate">
                            {activeChannel.channelName}
                          </h2>
                          <span className="text-xs text-[#C2C6D8] tabular-nums truncate">
                            {activeSubsText} subscribers ·{' '}
                            {formatCompactNumber(activeChannel.totalVideos)}{' '}
                            videos · {activeChannel.niche}
                          </span>
                          <span className="text-[11px] text-[#8C90A1] tabular-nums truncate">
                            {activeChannel.handle} · Last updated:{' '}
                            {formatSyncTimeLabel(
                              activeChannel.lastSyncedAt?.toMillis?.() ?? null
                            )}
                            {activeChannel.averageViews
                              ? ` · 30-video avg: ${formatCompactNumber(activeChannel.averageViews)} views`
                              : ''}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() =>
                            openUrlInNewTab(activeChannel.channelUrl)
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#FE9400] text-[#4B2800] text-xs font-bold hover:brightness-110 transition-all whitespace-nowrap"
                        >
                          <Chrome className="w-3.5 h-3.5" />
                          <span>Chrome</span>
                        </button>

                        <a
                          href={
                            androidPlatform
                              ? activeAppIntentUrl
                              : activeChannel.channelUrl
                          }
                          data-intent-url={activeAppIntentUrl}
                          target={androidPlatform ? undefined : '_blank'}
                          rel={
                            androidPlatform ? undefined : 'noopener noreferrer'
                          }
                          onClick={() =>
                            handleAppIntentAnchorClick(
                              activeChannel.channelUrl,
                              `${activeChannel.channelName} in YouTube App`
                            )
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6] transition-colors whitespace-nowrap"
                        >
                          <Smartphone className="w-3.5 h-3.5" />
                          <span>App</span>
                        </a>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() =>
                          void copyText(
                            activeChannel.channelUrl,
                            'Channel URL copied'
                          )
                        }
                        className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-[#424656] bg-[#141A32] text-[#DCE1FF] text-xs font-semibold hover:bg-[#222941] transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5 text-[#B3C5FF]" />
                        <span>Copy Channel URL</span>
                      </button>

                      {confirmDeleteChannel ? (
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={async () => {
                              setConfirmDeleteChannel(false);
                              await onDeleteChannel(activeChannel.id);
                            }}
                            className="px-3 py-2.5 rounded-xl bg-[#BA1A1A] text-white text-xs font-semibold"
                          >
                            Confirm Delete
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteChannel(false)}
                            className="px-3 py-2.5 rounded-xl bg-[#222941] text-[#C2C6D8] text-xs font-semibold"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteChannel(true)}
                          className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl border border-[#424656] bg-[#141A32] text-[#FFB4AB] text-xs font-semibold hover:bg-[#93000A]/25 transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Remove Channel</span>
                        </button>
                      )}
                    </div>
                  </article>
                );
              })()}

              {/* Recent 7-Day Videos from API for Active Channel */}
              {activeChannelRecentVideos.length > 0 && (
                <section className="flex flex-col gap-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-[#C2C6D8]">
                      Recent Uploads (Last 7 Days ·{' '}
                      {activeChannelRecentVideos.length})
                    </span>
                  </div>
                  <div className="flex flex-col gap-2.5">
                    {activeChannelRecentVideos.slice(0, 8).map((rv) => {
                      const age = getPublishedAgeInfo(rv.publishedAt);
                      return (
                        <article
                          key={rv.videoId}
                          className="rounded-xl bg-[#141A32] border border-[#424656] p-3.5 flex flex-col gap-2.5"
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="flex flex-col gap-1 min-w-0">
                              <h3 className="text-xs font-bold text-[#DCE1FF] leading-snug">
                                {rv.title}
                              </h3>
                              <span className="text-[11px] text-[#C2C6D8] tabular-nums">
                                {formatCompactNumber(rv.views)} views ·{' '}
                                {formatOutlierMultiplier(rv.outlierScore)} vs avg
                                · {age.label}
                              </span>
                            </div>
                          </div>
                          {renderVideoActionsBar(
                            rv.title,
                            rv.videoUrl,
                            rv.channelUrl,
                            rv.channelName
                          )}
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Manual Feed Tabs: Watched # / Latest / Popular */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div
                  role="tablist"
                  aria-label="Video feed mode"
                  className="grid grid-cols-3 p-1 rounded-xl bg-[#060D24] border border-[#424656] flex-1"
                >
                  {(
                    [
                      { id: 'recent', label: 'Watched #' },
                      { id: 'latest', label: 'Latest' },
                      { id: 'popular', label: 'Popular' },
                    ] as const
                  ).map((tab) => {
                    const active = activeTab === tab.id;
                    return (
                      <button
                        key={tab.id}
                        role="tab"
                        type="button"
                        aria-selected={active}
                        onClick={() => {
                          setActiveTab(tab.id);
                          setVideoFeedType(tab.id);
                        }}
                        className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                          active
                            ? 'bg-[#0066FF] text-[#F8F7FF]'
                            : 'text-[#C2C6D8] hover:text-[#DCE1FF]'
                        }`}
                      >
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setVideoIndexInput(String(videos.length + 1));
                    setVideoFeedType(activeTab);
                    setShowAddVideoForm((v) => !v);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-xl bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6] whitespace-nowrap shrink-0"
                >
                  <Plus className="w-4 h-4" />
                  <span>Log Video</span>
                </button>
              </div>

              {/* Log Video Form */}
              <AnimatePresence>
                {showAddVideoForm && (
                  <motion.form
                    initial={{ opacity: 0, y: -6 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -6 }}
                    onSubmit={handleCreateVideo}
                    className="rounded-2xl bg-[#181E36] border border-[#0066FF]/60 p-4 flex flex-col gap-3"
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-display font-bold text-sm text-[#DCE1FF]">
                        Log Indexed Video for {activeChannel.channelName}
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowAddVideoForm(false)}
                        className="p-1 text-[#C2C6D8] hover:text-[#DCE1FF]"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3">
                      <label className="sm:col-span-2 flex flex-col gap-1">
                        <span className="text-xs font-semibold text-[#C2C6D8]">
                          Index #
                        </span>
                        <input
                          type="number"
                          min={1}
                          max={1000000}
                          required
                          value={videoIndexInput}
                          onChange={(e) => setVideoIndexInput(e.target.value)}
                          className="rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 text-sm text-[#DCE1FF] font-mono-studio tabular-nums"
                        />
                      </label>
                      <label className="sm:col-span-6 flex flex-col gap-1">
                        <span className="text-xs font-semibold text-[#C2C6D8]">
                          Video Title
                        </span>
                        <input
                          type="text"
                          required
                          maxLength={SCHEMA_LIMITS.VIDEO_TITLE_MAX}
                          value={videoTitle}
                          onChange={(e) => setVideoTitle(e.target.value)}
                          placeholder="How NVIDIA Built an AI Empire"
                          className="rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 text-sm text-[#DCE1FF]"
                        />
                      </label>
                      <label className="sm:col-span-4 flex flex-col gap-1">
                        <span className="text-xs font-semibold text-[#C2C6D8]">
                          Views / Label
                        </span>
                        <input
                          type="text"
                          maxLength={SCHEMA_LIMITS.VIDEO_VIEWS_MAX}
                          value={videoViewsInput}
                          onChange={(e) => setVideoViewsInput(e.target.value)}
                          placeholder="1.4M views"
                          className="rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 text-sm text-[#DCE1FF]"
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-3 items-end">
                      <label className="sm:col-span-8 flex flex-col gap-1">
                        <span className="text-xs font-semibold text-[#C2C6D8]">
                          Video URL (optional — defaults to channel)
                        </span>
                        <input
                          type="url"
                          maxLength={SCHEMA_LIMITS.VIDEO_URL_MAX}
                          value={videoUrl}
                          onChange={(e) => setVideoUrl(e.target.value)}
                          placeholder="https://www.youtube.com/watch?v=..."
                          className="rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 text-sm text-[#DCE1FF]"
                        />
                      </label>

                      <div className="sm:col-span-4 flex justify-end">
                        <button
                          type="submit"
                          disabled={savingVideo || !videoTitle.trim()}
                          className="w-full px-4 py-2 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6] disabled:opacity-60"
                        >
                          {savingVideo ? 'Saving...' : 'Save to Channel'}
                        </button>
                      </div>
                    </div>
                  </motion.form>
                )}
              </AnimatePresence>

              {/* Exact Index Banner */}
              {activeTab === 'recent' && (
                <div className="rounded-xl bg-[#141A32] border border-[#424656] px-4 py-2.5 flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <History className="w-4 h-4 text-[#FFBC7C] shrink-0" />
                    <span className="text-xs font-semibold text-[#DCE1FF] tabular-nums">
                      Watched at #{activeChannel.watchedIndex} of{' '}
                      {Math.max(activeChannel.totalVideos, videos.length)} ·
                      Check above &amp; below
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      void onUpdateChannel(activeChannel.id, {
                        watchedIndex: activeChannel.watchedIndex + 1,
                      })
                    }
                    className="text-xs font-semibold text-[#B3C5FF] hover:underline whitespace-nowrap shrink-0"
                  >
                    +1 Index
                  </button>
                </div>
              )}

              {/* Manual Video Index Cards */}
              {tabVideos.length === 0 ? (
                <div className="rounded-2xl bg-[#141A32] border border-[#424656] p-8 text-center flex flex-col items-center gap-2">
                  <p className="text-sm font-semibold text-[#DCE1FF]">
                    No manual videos logged in{' '}
                    {activeTab === 'recent'
                      ? 'Watched #'
                      : activeTab === 'latest'
                        ? 'Latest'
                        : 'Popular'}
                  </p>
                  <p className="text-xs text-[#C2C6D8]">
                    Click Log Video to save indexed videos from{' '}
                    {activeChannel.channelName} with direct title &amp; URL
                    copy.
                  </p>
                </div>
              ) : (
                <div className="flex flex-col gap-3">
                  {tabVideos.map((v) => (
                    <article
                      key={v.id}
                      className={`rounded-xl p-4 flex flex-col gap-3 border transition-colors ${
                        v.isWatched
                          ? 'bg-[#222941] border-[#FFBC7C]'
                          : 'bg-[#141A32] border-[#424656]'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <span className="px-2 py-0.5 rounded bg-[#060D24] border border-[#424656] font-mono-studio text-xs text-[#B3C5FF] tabular-nums shrink-0">
                            #{v.videoIndex}
                          </span>
                          <div className="flex flex-col gap-1 min-w-0">
                            <h3 className="text-sm font-semibold text-[#DCE1FF]">
                              {v.title}
                            </h3>
                            <span className="text-xs text-[#C2C6D8] tabular-nums">
                              {v.viewsLabel}
                              {v.isWatched ? ' · Recently Watched' : ''}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() =>
                              void onToggleWatchedVideo(activeChannel, v)
                            }
                            className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition-colors ${
                              v.isWatched
                                ? 'bg-[#FE9400]/20 text-[#FFBC7C] border border-[#FFBC7C]/50'
                                : 'bg-[#181E36] text-[#C2C6D8] border border-[#424656] hover:text-[#DCE1FF]'
                            }`}
                          >
                            {v.isWatched ? 'Watched' : 'Mark Watched'}
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void onDeleteVideo(activeChannel.id, v.id)
                            }
                            aria-label={`Delete ${v.title}`}
                            className="p-1.5 rounded-lg text-[#8C90A1] hover:text-[#FFB4AB]"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>

                      <div className="grid grid-cols-3 gap-2">
                        <button
                          type="button"
                          onClick={() => void copyText(v.title, 'Title copied')}
                          className="py-2 rounded-lg border border-[#424656] bg-[#181E36] text-[#DCE1FF] text-xs font-semibold hover:bg-[#222941]"
                        >
                          Copy Title
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void copyText(v.videoUrl, 'Video URL copied')
                          }
                          className="py-2 rounded-lg border border-[#424656] bg-[#181E36] text-[#DCE1FF] text-xs font-semibold hover:bg-[#222941]"
                        >
                          Copy Video URL
                        </button>
                        <button
                          type="button"
                          onClick={() => openUrlInNewTab(v.videoUrl)}
                          className="py-2 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold text-center hover:bg-[#0054D6]"
                        >
                          Watch
                        </button>
                      </div>
                    </article>
                  ))}
                </div>
              )}
            </>
          )}
        </div>
      )}

      {/* ============================================================
          TAB 2: OUTLIERS
      ============================================================ */}
      {sectionTab === 'outliers' && (
        <div className="flex flex-col gap-5">
          {/* Outliers Guide Info Box */}
          <div className="rounded-2xl bg-[#141A32] border border-[#424656] p-4 flex items-start gap-3">
            <Info className="w-5 h-5 text-[#FFBC7C] shrink-0 mt-0.5" />
            <div className="flex flex-col gap-1 text-xs text-[#C2C6D8] leading-relaxed">
              <span className="font-bold text-[#DCE1FF]">
                How Outliers Work (Check Every Morning)
              </span>
              <p>
                An outlier is a topic already performing{' '}
                <strong className="text-[#DCE1FF]">30x–100x</strong> above a
                channel&apos;s normal 30-video average views.{' '}
                <strong className="text-[#FFBC7C]">50x</strong> is the minimum
                priority threshold to act on, and{' '}
                <strong className="text-[#FCA5A5]">100x+</strong> is top
                priority. Focus on uploads from the{' '}
                <strong className="text-[#DCE1FF]">last 7 days</strong>—ideally{' '}
                <strong className="text-[#86EFAC]">48 hours or less</strong>{' '}
                (Act today).
              </p>
            </div>
          </div>

          {channels.length === 0 ? (
            <div className="rounded-2xl bg-[#141A32] border border-[#424656] p-8 text-center flex flex-col items-center gap-2">
              <Flame className="w-7 h-7 text-[#FFBC7C]" />
              <p className="text-sm font-bold text-[#DCE1FF]">
                Add channels first to scan for outliers
              </p>
              <p className="text-xs text-[#C2C6D8]">
                Switch to the Channels tab and add competitor @handles to
                compute 30-video averages and 7-day outlier scores.
              </p>
            </div>
          ) : priorityOutliers.length === 0 && risingOutliers.length === 0 ? (
            <div className="rounded-2xl bg-[#141A32] border border-[#424656] p-8 text-center flex flex-col items-center gap-2">
              <Flame className="w-7 h-7 text-[#8C90A1]" />
              <p className="text-sm font-bold text-[#DCE1FF]">
                No 10x+ outliers found in the last 7 days
              </p>
              <p className="text-xs text-[#C2C6D8] max-w-md">
                {recentVideos.length > 0
                  ? `Analyzed ${recentVideos.length} videos published in the last 7 days across your tracked channels. Check again tomorrow morning or add more channels.`
                  : 'Tap Refresh above to fetch the latest 30 videos per channel and detect breakout outliers.'}
              </p>
            </div>
          ) : (
            <>
              {/* Priority Outliers (>= 50x) */}
              {priorityOutliers.length > 0 && (
                <section className="flex flex-col gap-3">
                  <div className="flex items-center justify-between">
                    <h2 className="font-display font-bold text-sm text-[#DCE1FF] flex items-center gap-2">
                      <Flame className="w-4 h-4 text-[#F97316]" />
                      <span>
                        Priority Outliers (50x+ · {priorityOutliers.length})
                      </span>
                    </h2>
                  </div>
                  <div className="flex flex-col gap-3">
                    {priorityOutliers.map((v) => renderOutlierCard(v, false))}
                  </div>
                </section>
              )}

              {/* Rising Section (10x - 49.9x) */}
              {risingOutliers.length > 0 && (
                <section className="flex flex-col gap-2.5">
                  <h2 className="font-display font-bold text-xs uppercase tracking-wide text-[#C2C6D8]">
                    Rising (10x – 49x · {risingOutliers.length})
                  </h2>
                  <div className="flex flex-col gap-2.5">
                    {risingOutliers.map((v) => renderOutlierCard(v, true))}
                  </div>
                </section>
              )}
            </>
          )}

          {/* Daily Log Section */}
          <section className="flex flex-col gap-3 pt-2 border-t border-[#424656]/70">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <CalendarClock className="w-4 h-4 text-[#B3C5FF]" />
                <h2 className="font-display font-bold text-sm text-[#DCE1FF]">
                  Daily Log
                </h2>
              </div>
              <span className="text-[11px] text-[#8C90A1]">
                Saved daily scores (including unacted)
              </span>
            </div>

            {outlierLogs.length === 0 ? (
              <div className="rounded-xl bg-[#141A32] border border-[#424656] p-5 text-center text-xs text-[#C2C6D8]">
                Daily outlier snapshots (10x+) are automatically saved here when
                you sync YouTube Tracker.
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                {outlierLogs.map((log) => (
                  <div
                    key={log.id}
                    className="rounded-2xl bg-[#141A32] border border-[#424656] p-4 flex flex-col gap-3"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-bold text-[#DCE1FF] tabular-nums">
                        {log.dateKey}
                        {log.dateKey === todayDateKey ? ' (Today)' : ''}
                      </span>
                      <span className="text-[11px] text-[#8C90A1] tabular-nums">
                        {log.entries.length} outliers ·{' '}
                        {log.entries.filter((e) => e.actedOn).length} acted on
                      </span>
                    </div>

                    {log.entries.length === 0 ? (
                      <p className="text-xs text-[#8C90A1]">
                        No 10x+ outliers logged on this date.
                      </p>
                    ) : (
                      <div className="flex flex-col gap-2">
                        {log.entries.map((entry) => (
                          <div
                            key={`${log.id}_${entry.videoId}`}
                            className="rounded-xl bg-[#181E36] border border-[#424656]/80 p-3 flex flex-col gap-2"
                          >
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                                <span
                                  className={`px-2 py-0.5 rounded text-[11px] font-bold tabular-nums ${
                                    entry.score >= 100
                                      ? 'bg-[#DC2626] text-white'
                                      : entry.score >= 50
                                        ? 'bg-[#F97316] text-[#2A1000]'
                                        : 'bg-[#222941] text-[#B3C5FF]'
                                  }`}
                                >
                                  {formatOutlierMultiplier(entry.score)}
                                </span>
                                <span className="text-xs font-semibold text-[#DCE1FF] truncate">
                                  {entry.title}
                                </span>
                              </div>

                              <button
                                type="button"
                                onClick={() =>
                                  void onToggleOutlierActed(
                                    log.id,
                                    entry.videoId
                                  )
                                }
                                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-[11px] font-semibold shrink-0 transition-colors ${
                                  entry.actedOn
                                    ? 'bg-[#22C55E]/20 border border-[#22C55E]/60 text-[#86EFAC]'
                                    : 'bg-[#141A32] border border-[#424656] text-[#C2C6D8] hover:text-[#DCE1FF]'
                                }`}
                              >
                                <BookmarkCheck className="w-3 h-3" />
                                <span>
                                  {entry.actedOn ? 'Acted' : 'Not acted'}
                                </span>
                              </button>
                            </div>

                            <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8C90A1]">
                              <span className="tabular-nums">
                                {entry.channelName} ·{' '}
                                {formatCompactNumber(entry.views)} views (avg{' '}
                                {formatCompactNumber(entry.channelAvgViews)})
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() =>
                                    void copyText(
                                      entry.title,
                                      'Video title copied'
                                    )
                                  }
                                  className="px-2 py-1 rounded bg-[#141A32] border border-[#424656] text-[#DCE1FF] hover:bg-[#222941]"
                                >
                                  Copy title
                                </button>
                                <button
                                  type="button"
                                  onClick={() =>
                                    void copyText(
                                      entry.videoUrl,
                                      'Video URL copied'
                                    )
                                  }
                                  className="px-2 py-1 rounded bg-[#141A32] border border-[#424656] text-[#DCE1FF] hover:bg-[#222941]"
                                >
                                  Copy video URL
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openUrlInNewTab(entry.videoUrl)}
                                  className="px-2 py-1 rounded bg-[#FE9400] text-[#4B2800] font-bold"
                                >
                                  Chrome
                                </button>
                                <a
                                  href={
                                    androidPlatform
                                      ? buildYouTubeAppIntentUrl(entry.videoUrl)
                                      : entry.videoUrl
                                  }
                                  target={androidPlatform ? undefined : '_blank'}
                                  rel={
                                    androidPlatform
                                      ? undefined
                                      : 'noopener noreferrer'
                                  }
                                  onClick={() =>
                                    handleAppIntentAnchorClick(
                                      entry.videoUrl,
                                      `${entry.channelName} video in YouTube App`
                                    )
                                  }
                                  className="px-2 py-1 rounded bg-[#0066FF] text-white font-semibold"
                                >
                                  App
                                </a>
                              </div>
                            </div>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      )}

      {/* ============================================================
          TAB 3: TRENDING
      ============================================================ */}
      {sectionTab === 'trending' && (
        <div className="flex flex-col gap-5">
          {/* Trending Info Box + Refresh & Last Refresh Time */}
          <div className="rounded-2xl bg-[#141A32] border border-[#424656] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-3">
              <Info className="w-5 h-5 text-[#B3C5FF] shrink-0 mt-0.5" />
              <div className="flex flex-col gap-1 text-xs text-[#C2C6D8] leading-relaxed">
                <span className="font-bold text-[#DCE1FF]">
                  Cross-Channel Trending Radar
                </span>
                <p>
                  Trending means a topic is rising in the real world right now
                  across multiple creators, with a short window before it goes
                  cold. Topics covered by 2+ channels appear below.
                </p>
              </div>
            </div>

            <div className="flex flex-col sm:items-end gap-1.5 shrink-0">
              <button
                type="button"
                onClick={onRefreshYouTube}
                disabled={syncState.syncing}
                className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 rounded-xl bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6] disabled:opacity-60 whitespace-nowrap"
              >
                <RefreshCw
                  className={`w-3.5 h-3.5 ${syncState.syncing ? 'animate-spin' : ''}`}
                />
                <span>{syncState.syncing ? 'Refreshing...' : 'Refresh'}</span>
              </button>
              <span className="text-[11px] text-[#8C90A1] tabular-nums">
                Last refresh: {formatSyncTimeLabel(lastSyncedAtMs)}
              </span>
            </div>
          </div>

          {/* Suggested For You (Top 3) */}
          {suggestedTopics.length > 0 && (
            <section className="flex flex-col gap-2.5">
              <div className="flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-[#FFBC7C]" />
                <h2 className="font-display font-bold text-sm text-[#DCE1FF]">
                  Suggested for you
                </h2>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                {suggestedTopics.map((item, idx) => {
                  const trendsUrl = `https://trends.google.com/trends/explore?q=${encodeURIComponent(
                    item.topic
                  )}`;
                  return (
                    <article
                      key={`suggested_${item.normalizedKey}`}
                      className="rounded-2xl bg-[#1D2440] border border-[#0066FF]/70 p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-bold text-[#B3C5FF]">
                            #{idx + 1} Pick
                          </span>
                          {item.isWindowClosing && (
                            <span className="px-2 py-0.5 rounded bg-[#EF4444]/20 border border-[#EF4444]/60 text-[#FCA5A5] text-[10px] font-bold">
                              Window closing
                            </span>
                          )}
                        </div>
                        <h3 className="font-display font-bold text-base text-[#DCE1FF] leading-snug">
                          {item.topic}
                        </h3>
                        <p className="text-xs text-[#C2C6D8] tabular-nums">
                          {item.suggestedReason}
                        </p>
                      </div>

                      <div className="flex items-center gap-1.5 pt-1">
                        <button
                          type="button"
                          onClick={() => openUrlInNewTab(trendsUrl)}
                          className="flex-1 inline-flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-[11px] font-semibold hover:bg-[#0054D6]"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Google Trends</span>
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void copyText(item.topic, 'Topic copied')
                          }
                          className="inline-flex items-center justify-center gap-1 py-1.5 px-2.5 rounded-lg border border-[#424656] bg-[#141A32] text-[#DCE1FF] text-[11px] font-semibold hover:bg-[#222941]"
                        >
                          <Copy className="w-3 h-3 text-[#B3C5FF]" />
                          <span>Copy</span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}

          {/* All Trending Topics (2+ Channels) */}
          {trendingTopics.length === 0 ? (
            <div className="rounded-2xl bg-[#141A32] border border-[#424656] p-8 text-center flex flex-col items-center gap-2">
              <TrendingUp className="w-7 h-7 text-[#8C90A1]" />
              <p className="text-sm font-bold text-[#DCE1FF]">
                No shared trending topics across 2+ channels yet
              </p>
              <p className="text-xs text-[#C2C6D8] max-w-md">
                {recentVideos.length > 0
                  ? 'Add a few more competitor channels in the same niche so shared 7-day keywords and 2–3 word phrases appear here.'
                  : 'Add channels and tap Refresh to analyze titles from the last 7 days.'}
              </p>
            </div>
          ) : (
            <section className="flex flex-col gap-3">
              <h2 className="font-display font-bold text-sm text-[#DCE1FF]">
                Trending Topics ({trendingTopics.length})
              </h2>
              <div className="flex flex-col gap-3">
                {trendingTopics.map((topicItem) => {
                  const googleTrendsUrl = `https://trends.google.com/trends/explore?q=${encodeURIComponent(
                    topicItem.topic
                  )}`;

                  return (
                    <article
                      key={topicItem.normalizedKey}
                      className="rounded-2xl bg-[#141A32] border border-[#424656] p-4 flex flex-col gap-3"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-2.5">
                        <div className="flex flex-col gap-1.5 min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <h3 className="font-display font-bold text-base text-[#DCE1FF]">
                              {topicItem.topic}
                            </h3>
                            <span className="px-2 py-0.5 rounded-md bg-[#222941] border border-[#424656] text-[#B3C5FF] text-[11px] font-bold tabular-nums">
                              {topicItem.channelCount} channels
                            </span>
                            {topicItem.isWindowClosing && (
                              <span className="px-2 py-0.5 rounded-md bg-[#EF4444]/20 border border-[#EF4444]/60 text-[#FCA5A5] text-[11px] font-bold">
                                Window closing
                              </span>
                            )}
                          </div>
                          <span className="text-xs text-[#C2C6D8]">
                            Channels: {topicItem.channels.join(', ')}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => openUrlInNewTab(googleTrendsUrl)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6] whitespace-nowrap"
                          >
                            <ExternalLink className="w-3.5 h-3.5" />
                            <span>Check Google Trends</span>
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              void copyText(topicItem.topic, 'Topic copied')
                            }
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl border border-[#424656] bg-[#181E36] text-[#DCE1FF] text-xs font-semibold hover:bg-[#222941] whitespace-nowrap"
                          >
                            <Copy className="w-3.5 h-3.5 text-[#B3C5FF]" />
                            <span>Copy topic</span>
                          </button>
                        </div>
                      </div>

                      {/* Matching Video Titles */}
                      <div className="flex flex-col gap-1.5 pt-2 border-t border-[#424656]/60">
                        <span className="text-[11px] font-semibold text-[#8C90A1]">
                          Matching videos ({topicItem.videos.length})
                        </span>
                        {topicItem.videos.map((mv) => (
                          <div
                            key={`${topicItem.normalizedKey}_${mv.videoId}`}
                            className="rounded-xl bg-[#181E36] border border-[#424656]/70 px-3 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                          >
                            <div className="flex flex-col min-w-0">
                              <span className="text-xs font-semibold text-[#DCE1FF]">
                                {mv.title}
                              </span>
                              <span className="text-[11px] text-[#8C90A1] tabular-nums">
                                {mv.channelName} ·{' '}
                                {formatCompactNumber(mv.views)} views ·{' '}
                                {formatOutlierMultiplier(mv.outlierScore)}
                              </span>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  void copyText(mv.title, 'Video title copied')
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#424656] bg-[#141A32] text-[#DCE1FF] text-[11px] font-semibold hover:bg-[#222941]"
                              >
                                <Copy className="w-3 h-3 text-[#B3C5FF]" />
                                <span>Copy title</span>
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  void copyText(
                                    mv.videoUrl,
                                    'Video URL copied'
                                  )
                                }
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-[#424656] bg-[#141A32] text-[#DCE1FF] text-[11px] font-semibold hover:bg-[#222941]"
                              >
                                <Link2 className="w-3 h-3 text-[#B3C5FF]" />
                                <span>URL</span>
                              </button>
                            </div>
                          </div>
                        ))}
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          )}
        </div>
      )}

      {/* Chrome YouTube Accounts Dialog */}
      <SavedAccountsModal
        open={accountDialogOpen}
        onClose={() => setAccountDialogOpen(false)}
        title="Chrome YouTube Accounts"
        accounts={optimisticAccounts}
        defaultEmail={optimisticDefaultEmail}
        onSaveYouTubeSettings={onSaveYouTubeSettings}
        onOptimisticSync={(nextAccounts, nextDefault) => {
          setOptimisticAccounts(nextAccounts);
          setOptimisticDefaultEmail(nextDefault);
        }}
        onNotify={showToast}
      />

      {/* Copy / Save Toast */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            role="status"
            aria-live="polite"
            className="rounded-xl bg-[#222941] border border-[#424656] px-4 py-2.5 flex items-center gap-2.5"
          >
            <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0" />
            <span className="text-xs font-semibold text-[#DCE1FF]">
              {toastMsg}
            </span>
          </motion.div>
        )}
      </AnimatePresence>
    </motion.div>
  );
}
