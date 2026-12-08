import type { SyncedRecentVideo } from '../types';

const ENGLISH_STOP_WORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of',
  'with', 'by', 'from', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'have', 'has', 'had', 'do', 'does', 'did', 'will', 'would', 'could', 'should',
  'can', 'may', 'might', 'must', 'this', 'that', 'these', 'those', 'how', 'why',
  'what', 'when', 'where', 'who', 'whom', 'whose', 'which', 'your', 'you',
  'my', 'our', 'their', 'his', 'her', 'its', 'it', 'they', 'we', 'he', 'she',
  'not', 'no', 'nor', 'vs', 'versus', 'part', 'video', 'videos', 'new', 'full',
  'explained', 'story', 'truth', 'real', 'about', 'into', 'over', 'under',
  'after', 'before', 'most', 'best', 'top', 'more', 'just', 'only', 'like',
  'make', 'made', 'get', 'got', 'watch', 'official', 'episode', 'ep', 'shorts',
  'because', 'things', 'reasons', 'ways', 'every', 'everything', 'anyone',
  'someone', 'nobody', 'people', 'world', 'day', 'days', 'time', 'years',
  'year', 'month', 'months', 'week', 'weeks', 'life', 'man', 'men', 'woman',
  'women', 'first', 'last', 'next', 'big', 'huge', 'inside', 'behind',
  'secret', 'secrets', 'hidden', 'dark', 'shocking', 'crazy', 'insane',
  'unbelievable', 'happened', 'actually', 'really', 'dont', 'didnt', 'cant',
  'wont', 'isnt', 'arent', 'heres', 'thats', 'whats', 'youre', 'theyre',
  'all', 'out', 'off', 'too', 'very', 'here', 'there', 'then', 'than', 'one',
  'two', 'three', 'four', 'five', '2024', '2025', '2026', '2027',
]);

const ROMAN_URDU_STOP_WORDS = new Set([
  'ka', 'ki', 'ke', 'ko', 'se', 'me', 'mein', 'par', 'pe', 'ne', 'hai',
  'hain', 'tha', 'thi', 'the', 'ho', 'hota', 'hoti', 'hote', 'hua', 'hui',
  'hue', 'kya', 'kyun', 'kyu', 'kaise', 'kab', 'kahan', 'kaun', 'aur', 'ya',
  'lekin', 'magar', 'bhi', 'hi', 'to', 'toh', 'ye', 'yeh', 'wo', 'woh',
  'is', 'us', 'un', 'ap', 'aap', 'hum', 'tum', 'main', 'maine', 'mera',
  'meri', 'mere', 'apna', 'apni', 'apne', 'koi', 'kuch', 'sab', 'bohot',
  'bahut', 'zyada', 'ziada', 'kam', 'ab', 'phir', 'jab', 'tab', 'agar',
  'karke', 'karna', 'karne', 'karta', 'karti', 'karo', 'kiya', 'liye', 'liya',
  'diya', 'de', 'wala', 'wali', 'wale', 'saath', 'sath', 'baad', 'pehle',
  'tareeqa', 'tarika', 'baray', 'bare', 'bata', 'bataya', 'dekho', 'dekhein',
  'sun', 'suno', 'ek', 'teen', 'nahi', 'nahin', 'na', 'mat', 'kyunki',
  'isliye', 'tak', 'jaisa', 'jaise', 'acha', 'achi', 'achay', 'buri', 'bura',
  'sirf', 'bas', 'sabse', 'bohat', 'kisko', 'kisne', 'kiska', 'kiski', 'unke',
  'unka', 'unki', 'iske', 'iska', 'iski', 'apke', 'aapke', 'aapka', 'aapki',
  'hamara', 'hamari', 'hamare', 'tumhara', 'tumhari', 'tumhare', 'hoga',
  'hogi', 'honge', 'gaya', 'gayi', 'gaye', 'raha', 'rahi', 'rahe', 'rha',
  'rhi', 'rhe', 'sakta', 'sakti', 'sakte', 'chahiye', 'zaroor', 'abhi',
  'yahan', 'wahan', 'jahan', 'jabke', 'jabki', 'balki', 'warna', 'aik',
  'subah', 'raat', 'waqt', 'duniya', 'dunya', 'log', 'logon', 'baat', 'batein',
]);

function isStopWord(word: string): boolean {
  return (
    ENGLISH_STOP_WORDS.has(word) ||
    ROMAN_URDU_STOP_WORDS.has(word) ||
    /^\d{1,2}$/.test(word)
  );
}

export function formatCompactNumber(value?: number): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '0';
  if (value >= 1_000_000_000) {
    return `${(value / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}B`;
  }
  if (value >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  }
  if (value >= 1_000) {
    return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  }
  return String(Math.round(value));
}

export function formatOutlierMultiplier(score: number): string {
  if (!Number.isFinite(score) || score <= 0) return '0x';
  if (score >= 10) return `${Math.round(score)}x`;
  return `${score.toFixed(1).replace(/\.0$/, '')}x`;
}

export function getPublishedAgeInfo(
  publishedAtIso: string,
  nowMs = Date.now()
): { hoursAgo: number; label: string; isLate: boolean } {
  const parsed = Date.parse(publishedAtIso);
  if (Number.isNaN(parsed)) {
    return { hoursAgo: 0, label: 'Recent', isLate: false };
  }
  const hoursAgo = Math.max(0, Math.round((nowMs - parsed) / (1000 * 60 * 60)));
  const label =
    hoursAgo < 1
      ? '<1h ago'
      : hoursAgo === 1
        ? '1h ago'
        : `${hoursAgo}h ago`;
  return {
    hoursAgo,
    label,
    isLate: hoursAgo > 48,
  };
}

export function getLocalDateKey(date = new Date()): string {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

export function formatSyncTimeLabel(ms?: number | null): string {
  if (!ms) return 'Never synced';
  const d = new Date(ms);
  return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
}

export interface TrendingTopic {
  topic: string;
  normalizedKey: string;
  wordCount: number;
  channelCount: number;
  channels: string[];
  isWindowClosing: boolean;
  bestOutlierScore: number;
  combinedRankScore: number;
  suggestedReason: string;
  videos: SyncedRecentVideo[];
}

function toDisplayTopic(phrase: string): string {
  return phrase
    .split(' ')
    .map((w) =>
      w.length <= 2 ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)
    )
    .join(' ');
}

function tokenizeTitle(title: string): string[] {
  const cleaned = title
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ');
  return cleaned
    .split(/\s+/)
    .map((t) => t.trim())
    .filter((t) => t.length >= 2);
}

export function extractTrendingTopics(
  recentVideos: SyncedRecentVideo[]
): { topics: TrendingTopic[]; suggested: TrendingTopic[] } {
  interface Bucket {
    phrase: string;
    wordCount: number;
    channelIds: Set<string>;
    channelNames: Set<string>;
    videosById: Map<string, SyncedRecentVideo>;
  }

  const buckets = new Map<string, Bucket>();

  const addCandidate = (
    phrase: string,
    wordCount: number,
    video: SyncedRecentVideo
  ) => {
    let bucket = buckets.get(phrase);
    if (!bucket) {
      bucket = {
        phrase,
        wordCount,
        channelIds: new Set(),
        channelNames: new Set(),
        videosById: new Map(),
      };
      buckets.set(phrase, bucket);
    }
    bucket.channelIds.add(video.channelDocId);
    bucket.channelNames.add(video.channelName);
    bucket.videosById.set(video.videoId, video);
  };

  for (const video of recentVideos) {
    const rawTokens = tokenizeTitle(video.title);
    const seenInVideo = new Set<string>();

    // 1. Single meaningful keywords (len >= 3)
    for (const token of rawTokens) {
      if (token.length >= 3 && !isStopWord(token)) {
        if (!seenInVideo.has(token)) {
          seenInVideo.add(token);
          addCandidate(token, 1, video);
        }
      }
    }

    // 2. Two-word phrases (adjacent non-stop words)
    for (let i = 0; i < rawTokens.length - 1; i++) {
      const w1 = rawTokens[i];
      const w2 = rawTokens[i + 1];
      if (!isStopWord(w1) && !isStopWord(w2)) {
        const phrase = `${w1} ${w2}`;
        if (!seenInVideo.has(phrase)) {
          seenInVideo.add(phrase);
          addCandidate(phrase, 2, video);
        }
      }
    }

    // 3. Three-word phrases (adjacent tokens, boundary non-stop words, at least 2 meaningful words)
    for (let i = 0; i < rawTokens.length - 2; i++) {
      const w1 = rawTokens[i];
      const w2 = rawTokens[i + 1];
      const w3 = rawTokens[i + 2];
      if (!isStopWord(w1) && !isStopWord(w3)) {
        const phrase = `${w1} ${w2} ${w3}`;
        if (!seenInVideo.has(phrase)) {
          seenInVideo.add(phrase);
          addCandidate(phrase, 3, video);
        }
      }
    }
  }

  // Keep only topics covered by 2+ distinct channels
  const multiChannelBuckets = Array.from(buckets.values()).filter(
    (b) => b.channelIds.size >= 2
  );

  // Sort longer phrases first so redundant shorter fragments with identical video sets can be pruned
  multiChannelBuckets.sort((a, b) => {
    if (b.wordCount !== a.wordCount) return b.wordCount - a.wordCount;
    if (b.channelIds.size !== a.channelIds.size) {
      return b.channelIds.size - a.channelIds.size;
    }
    return b.videosById.size - a.videosById.size;
  });

  const keptBuckets: Bucket[] = [];
  for (const candidate of multiChannelBuckets) {
    const candidateVideoIds = new Set(candidate.videosById.keys());
    const redundantToLonger = keptBuckets.some((longer) => {
      if (longer.wordCount <= candidate.wordCount) return false;
      if (!longer.phrase.includes(candidate.phrase)) return false;
      // Redundant if every video in candidate is already covered by the longer phrase
      for (const vid of candidateVideoIds) {
        if (!longer.videosById.has(vid)) return false;
      }
      return true;
    });
    if (!redundantToLonger) {
      keptBuckets.push(candidate);
    }
  }

  const topics: TrendingTopic[] = keptBuckets.map((b) => {
    const videos = Array.from(b.videosById.values()).sort(
      (a, c) => c.outlierScore - a.outlierScore
    );
    const bestOutlierScore = videos.reduce(
      (max, v) => Math.max(max, v.outlierScore),
      0
    );
    const channelCount = b.channelIds.size;
    const combinedRankScore =
      channelCount * 30 + Math.min(bestOutlierScore, 300);

    return {
      topic: toDisplayTopic(b.phrase),
      normalizedKey: b.phrase,
      wordCount: b.wordCount,
      channelCount,
      channels: Array.from(b.channelNames),
      isWindowClosing: channelCount >= 3,
      bestOutlierScore,
      combinedRankScore,
      suggestedReason: `Appears on ${channelCount} channels, best score ${formatOutlierMultiplier(bestOutlierScore)}`,
      videos,
    };
  });

  topics.sort((a, b) => {
    if (b.channelCount !== a.channelCount) {
      return b.channelCount - a.channelCount;
    }
    if (b.bestOutlierScore !== a.bestOutlierScore) {
      return b.bestOutlierScore - a.bestOutlierScore;
    }
    return b.videos.length - a.videos.length;
  });

  const suggested = [...topics]
    .sort((a, b) => {
      if (b.combinedRankScore !== a.combinedRankScore) {
        return b.combinedRankScore - a.combinedRankScore;
      }
      if (b.bestOutlierScore !== a.bestOutlierScore) {
        return b.bestOutlierScore - a.bestOutlierScore;
      }
      return b.channelCount - a.channelCount;
    })
    .slice(0, 3);

  return { topics, suggested };
}
