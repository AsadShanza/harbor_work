import { useCallback, useEffect, useRef, useState } from 'react';
import { onAuthStateChanged, signOut, type User } from 'firebase/auth';
import {
  collection,
  deleteDoc,
  deleteField,
  doc,
  getDoc,
  getDocs,
  increment,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import {
  Download,
  Home,
  Menu,
  NotebookPen,
  Volume2,
  VolumeX,
  Wand2,
  Zap,
} from 'lucide-react';
import {
  auth,
  db,
  formatFriendlyFirestoreError,
  handleFirestoreError,
  isFirestoreOfflineError,
  logFirestoreError,
  OperationType,
} from './lib/firebase';
import { playStudioTone } from './lib/sfx';
import { getLocalDateKey } from './lib/youtubeAnalytics';
import { extractMediaUrlFromText } from './lib/linkParse';
import { canSaveMarkdownToFirestore } from './lib/markdownReader';
import {
  generateFirestoreId,
  SCHEMA_LIMITS,
  type AppView,
  type ChannelVideo,
  type ClaudeCodeCommand,
  type ColabPrompt,
  type DailyOutlierLog,
  type DailyOutlierLogEntry,
  type GeminiChat,
  type GeminiChatMessage,
  type GeminiModelTier,
  type GeminiTabType,
  type GeminiVoiceItem,
  type MarkdownDocument,
  type MasterPrompt,
  type Note,
  type OpenAITabType,
  type OpenAIVoiceItem,
  type ProviderAccountKey,
  type ProviderChat,
  type ProviderChatMessage,
  type SyncedRecentVideo,
  type UserProfile,
  type VideoFeedType,
  type YouTubeAccountPreset,
  type YouTubeAnalyticsCache,
  type YouTubeChannel,
} from './types';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthScreen } from './components/AuthScreen';
import { Sidebar } from './components/Sidebar';
import { HomeDashboard } from './components/HomeDashboard';
import { ColorfulNotepad } from './components/ColorfulNotepad';
import { MasterPrompts } from './components/MasterPrompts';
import { YouTubeTracker } from './components/YouTubeTracker';
import { AiHubView, SrtCaptionLabView } from './components/StudioTools';
import { VnVideoEditorView } from './components/VnVideoEditor';
import {
  MediaDownloaderView,
  PENDING_SHARE_STORAGE_KEY,
} from './components/MediaDownloader';
import { BrandEmblem } from './components/BrandEmblem';
import { PWAInstallButton } from './components/PWAInstallButton';

function consumeIncomingRouteView(): AppView {
  if (typeof window === 'undefined') return 'home';
  const pathname = window.location.pathname;
  if (pathname === '/share') {
    const params = new URLSearchParams(window.location.search);
    const rawShared = [
      params.get('url'),
      params.get('text'),
      params.get('title'),
    ]
      .filter((v): v is string => Boolean(v && v.trim()))
      .join(' ');
    const extracted = extractMediaUrlFromText(rawShared) || rawShared.trim();
    if (extracted) {
      try {
        window.sessionStorage.setItem(PENDING_SHARE_STORAGE_KEY, extracted);
      } catch {
        // Ignore sessionStorage write errors
      }
    }
    window.history.replaceState({}, '', '/downloader');
    return 'downloader';
  }
  return pathname === '/downloader' ? 'downloader' : 'home';
}

function HarborStudioApp() {
  const [authReady, setAuthReady] = useState(false);
  const [user, setUser] = useState<User | null>(null);
  const [profile, setProfile] = useState<UserProfile | null>(null);
  const [notes, setNotes] = useState<Note[]>([]);
  const [prompts, setPrompts] = useState<MasterPrompt[]>([]);
  const [colabPrompts, setColabPrompts] = useState<ColabPrompt[]>([]);
  const [markdownDocs, setMarkdownDocs] = useState<MarkdownDocument[]>([]);
  const [geminiChats, setGeminiChats] = useState<GeminiChat[]>([]);
  const [geminiVoices, setGeminiVoices] = useState<GeminiVoiceItem[]>([]);
  const [providerChats, setProviderChats] = useState<ProviderChat[]>([]);
  const [openaiVoices, setOpenaiVoices] = useState<OpenAIVoiceItem[]>([]);
  const [claudeCodeCommands, setClaudeCodeCommands] = useState<
    ClaudeCodeCommand[]
  >([]);
  const [sharedImageStyle, setSharedImageStyle] = useState(
    '35mm documentary photography, dramatic lighting'
  );
  const [sharedNegativePrompt, setSharedNegativePrompt] = useState(
    'blurry, deformed hands, watermark'
  );
  const [editedStylerNegative, setEditedStylerNegative] = useState(false);
  const [channels, setChannels] = useState<YouTubeChannel[]>([]);
  const [selectedChannelId, setSelectedChannelId] = useState<string | null>(
    null
  );
  const [channelVideos, setChannelVideos] = useState<ChannelVideo[]>([]);
  const [youtubeCache, setYoutubeCache] =
    useState<YouTubeAnalyticsCache | null>(null);
  const [youtubeCacheLoaded, setYoutubeCacheLoaded] = useState(false);
  const [outlierLogs, setOutlierLogs] = useState<DailyOutlierLog[]>([]);
  const [ytSyncState, setYtSyncState] = useState<{
    syncing: boolean;
    apiKeyMissing: boolean;
    quotaExceeded: boolean;
    error: string | null;
  }>({
    syncing: false,
    apiKeyMissing: false,
    quotaExceeded: false,
    error: null,
  });

  const [activeView, setActiveView] = useState<AppView>(() =>
    consumeIncomingRouteView()
  );
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [forceOpenPromptForm, setForceOpenPromptForm] = useState(false);
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [localSfx, setLocalSfx] = useState(true);
  const [syncOffline, setSyncOffline] = useState(false);
  const ytSyncInFlightRef = useRef(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handlePopState = () => {
      setActiveView(consumeIncomingRouteView());
      setSelectedNoteId(null);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  const sfxEnabled = profile?.sfxEnabled ?? localSfx;
  const activeChannelId =
    selectedChannelId && channels.some((c) => c.id === selectedChannelId)
      ? selectedChannelId
      : channels[0]?.id || null;

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (firebaseUser) => {
      setUser(firebaseUser);
      setAuthReady(true);
      if (!firebaseUser) {
        setProfile(null);
        setNotes([]);
        setPrompts([]);
        setColabPrompts([]);
        setMarkdownDocs([]);
        setGeminiChats([]);
        setGeminiVoices([]);
        setProviderChats([]);
        setOpenaiVoices([]);
        setClaudeCodeCommands([]);
        setChannels([]);
        setChannelVideos([]);
        setYoutubeCache(null);
        setYoutubeCacheLoaded(false);
        setOutlierLogs([]);
        setYtSyncState({
          syncing: false,
          apiKeyMissing: false,
          quotaExceeded: false,
          error: null,
        });
        setSelectedNoteId(null);
        setSelectedChannelId(null);
        setSyncOffline(false);
      }
    });
    return () => unsub();
  }, []);

  useEffect(() => {
    if (!authReady || !user) return;

    const userRef = doc(db, 'users', user.uid);
    let cancelled = false;
    let retryTimer: number | null = null;

    async function ensureUserProfile() {
      try {
        const snap = await getDoc(userRef);
        if (cancelled) return;
        setSyncOffline(false);
        const safeName = (
          user!.displayName ||
          user!.email?.split('@')[0] ||
          'Creator'
        ).slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
        const safeEmail = (user!.email || 'creator@harborwork.studio').slice(
          0,
          SCHEMA_LIMITS.EMAIL_MAX
        );
        const safePhoto = user!.photoURL
          ? user!.photoURL.slice(0, SCHEMA_LIMITS.PHOTO_URL_MAX)
          : undefined;

        if (!snap.exists()) {
          const payload: Record<string, unknown> = {
            uid: user!.uid,
            displayName: safeName,
            email: safeEmail,
            sfxEnabled: true,
            createdAt: serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (safePhoto) {
            payload.photoURL = safePhoto;
          }
          await setDoc(userRef, payload);
        }
      } catch (err) {
        if (cancelled) return;
        if (isFirestoreOfflineError(err)) {
          setSyncOffline(true);
          if (retryTimer === null) {
            retryTimer = window.setTimeout(() => {
              retryTimer = null;
              if (!cancelled) void ensureUserProfile();
            }, 3500);
          }
          return;
        }
        handleFirestoreError(err, OperationType.WRITE, `users/${user!.uid}`);
      }
    }

    const handleOnline = () => {
      if (!cancelled) void ensureUserProfile();
    };
    window.addEventListener('online', handleOnline);

    void ensureUserProfile();

    const unsubProfile = onSnapshot(
      userRef,
      (snap) => {
        setSyncOffline(false);
        if (snap.exists()) {
          setProfile(snap.data() as UserProfile);
        }
      },
      (err) => {
        if (isFirestoreOfflineError(err)) {
          setSyncOffline(true);
          return;
        }
        handleFirestoreError(err, OperationType.GET, `users/${user.uid}`);
      }
    );

    const unsubNotes = onSnapshot(
      query(collection(db, 'notes'), where('ownerId', '==', user.uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => d.data() as Note);
        items.sort(
          (a, b) =>
            (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0)
        );
        setNotes(items);
      },
      (err) => {
        if (isFirestoreOfflineError(err)) {
          setSyncOffline(true);
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'notes');
      }
    );

    const unsubPrompts = onSnapshot(
      query(collection(db, 'prompts'), where('ownerId', '==', user.uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => d.data() as MasterPrompt);
        items.sort(
          (a, b) =>
            (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0)
        );
        setPrompts(items);
      },
      (err) => {
        if (isFirestoreOfflineError(err)) {
          setSyncOffline(true);
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'prompts');
      }
    );

    const unsubChannels = onSnapshot(
      query(collection(db, 'channels'), where('ownerId', '==', user.uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => d.data() as YouTubeChannel);
        items.sort(
          (a, b) =>
            (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0)
        );
        setChannels(items);
      },
      (err) => {
        if (isFirestoreOfflineError(err)) {
          setSyncOffline(true);
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'channels');
      }
    );

    const unsubYtCache = onSnapshot(
      doc(db, 'youtubeCache', user.uid),
      (snap) => {
        setYoutubeCache(
          snap.exists() ? (snap.data() as YouTubeAnalyticsCache) : null
        );
        setYoutubeCacheLoaded(true);
      },
      (err) => {
        if (isFirestoreOfflineError(err)) {
          setSyncOffline(true);
          return;
        }
        handleFirestoreError(err, OperationType.GET, `youtubeCache/${user.uid}`);
      }
    );

    const unsubOutlierLogs = onSnapshot(
      query(collection(db, 'outlierLogs'), where('ownerId', '==', user.uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => d.data() as DailyOutlierLog);
        items.sort((a, b) => b.dateKey.localeCompare(a.dateKey));
        setOutlierLogs(items);
      },
      (err) => {
        if (isFirestoreOfflineError(err)) {
          setSyncOffline(true);
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'outlierLogs');
      }
    );

    const unsubColabPrompts = onSnapshot(
      query(collection(db, 'colabPrompts'), where('ownerId', '==', user.uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => d.data() as ColabPrompt);
        items.sort(
          (a, b) =>
            (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0)
        );
        setColabPrompts(items);
      },
      (err) => {
        if (isFirestoreOfflineError(err)) {
          setSyncOffline(true);
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'colabPrompts');
      }
    );

    const unsubMarkdownDocs = onSnapshot(
      query(collection(db, 'markdownDocs'), where('ownerId', '==', user.uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => d.data() as MarkdownDocument);
        items.sort(
          (a, b) =>
            (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0)
        );
        setMarkdownDocs(items);
      },
      (err) => {
        if (isFirestoreOfflineError(err)) {
          setSyncOffline(true);
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'markdownDocs');
      }
    );

    const unsubGeminiChats = onSnapshot(
      query(collection(db, 'geminiChats'), where('ownerId', '==', user.uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => d.data() as GeminiChat);
        items.sort(
          (a, b) =>
            (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0)
        );
        setGeminiChats(items);
      },
      (err) => {
        if (isFirestoreOfflineError(err)) {
          setSyncOffline(true);
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'geminiChats');
      }
    );

    const unsubGeminiVoices = onSnapshot(
      query(collection(db, 'geminiVoices'), where('ownerId', '==', user.uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => d.data() as GeminiVoiceItem);
        items.sort(
          (a, b) =>
            (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0)
        );
        setGeminiVoices(items);
      },
      (err) => {
        if (isFirestoreOfflineError(err)) {
          setSyncOffline(true);
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'geminiVoices');
      }
    );

    const unsubProviderChats = onSnapshot(
      query(collection(db, 'providerChats'), where('ownerId', '==', user.uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => d.data() as ProviderChat);
        items.sort(
          (a, b) =>
            (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0)
        );
        setProviderChats(items);
      },
      (err) => {
        if (isFirestoreOfflineError(err)) {
          setSyncOffline(true);
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'providerChats');
      }
    );

    const unsubOpenAiVoices = onSnapshot(
      query(collection(db, 'openaiVoices'), where('ownerId', '==', user.uid)),
      (snapshot) => {
        const items = snapshot.docs.map((d) => d.data() as OpenAIVoiceItem);
        items.sort(
          (a, b) =>
            (b.createdAt?.toMillis?.() ?? 0) - (a.createdAt?.toMillis?.() ?? 0)
        );
        setOpenaiVoices(items);
      },
      (err) => {
        if (isFirestoreOfflineError(err)) {
          setSyncOffline(true);
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'openaiVoices');
      }
    );

    const unsubClaudeCodeCommands = onSnapshot(
      query(
        collection(db, 'claudeCodeCommands'),
        where('ownerId', '==', user.uid)
      ),
      (snapshot) => {
        const items = snapshot.docs.map((d) => d.data() as ClaudeCodeCommand);
        items.sort(
          (a, b) =>
            (b.updatedAt?.toMillis?.() ?? 0) - (a.updatedAt?.toMillis?.() ?? 0)
        );
        setClaudeCodeCommands(items);
      },
      (err) => {
        if (isFirestoreOfflineError(err)) {
          setSyncOffline(true);
          return;
        }
        handleFirestoreError(err, OperationType.LIST, 'claudeCodeCommands');
      }
    );

    return () => {
      cancelled = true;
      if (retryTimer !== null) {
        window.clearTimeout(retryTimer);
      }
      window.removeEventListener('online', handleOnline);
      unsubProfile();
      unsubNotes();
      unsubPrompts();
      unsubChannels();
      unsubYtCache();
      unsubOutlierLogs();
      unsubColabPrompts();
      unsubMarkdownDocs();
      unsubGeminiChats();
      unsubGeminiVoices();
      unsubProviderChats();
      unsubOpenAiVoices();
      unsubClaudeCodeCommands();
    };
  }, [authReady, user?.uid]);

  // Subscribe to indexed videos for the currently selected YouTube channel
  useEffect(() => {
    if (!authReady || !user || !activeChannelId) {
      setChannelVideos([]);
      return;
    }

    const videosQuery = query(
      collection(db, 'channels', activeChannelId, 'videos'),
      where('ownerId', '==', user.uid),
      where('channelId', '==', activeChannelId)
    );

    const unsubVideos = onSnapshot(
      videosQuery,
      (snapshot) => {
        const items = snapshot.docs.map((d) => d.data() as ChannelVideo);
        setChannelVideos(items);
      },
      (err) => {
        if (isFirestoreOfflineError(err)) {
          setSyncOffline(true);
          return;
        }
        handleFirestoreError(
          err,
          OperationType.LIST,
          `channels/${activeChannelId}/videos`
        );
      }
    );

    return () => unsubVideos();
  }, [authReady, user?.uid, activeChannelId]);

  const handleToggleSfx = async () => {
    const next = !sfxEnabled;
    setLocalSfx(next);
    playStudioTone(next, 640, 0.08);
    if (user && profile) {
      try {
        await updateDoc(doc(db, 'users', user.uid), {
          sfxEnabled: next,
          updatedAt: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      }
    }
  };

  // Note CRUD
  const handleCreateNote = async (): Promise<string | null> => {
    if (!user) return null;
    const noteId = generateFirestoreId('note');
    try {
      await setDoc(doc(db, 'notes', noteId), {
        id: noteId,
        ownerId: user.uid,
        title: 'Untitled Note',
        content: '',
        color: 'navy',
        fontFamily: 'instrument',
        isArchived: false,
        isPinned: false,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      playStudioTone(sfxEnabled, 660, 0.08);
      return noteId;
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `notes/${noteId}`);
    }
  };

  const handleUpdateNote = async (
    noteId: string,
    patch: Partial<
      Pick<
        Note,
        'title' | 'content' | 'color' | 'fontFamily' | 'isArchived' | 'isPinned'
      >
    >
  ) => {
    const safePatch: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (patch.title !== undefined) {
      safePatch.title =
        patch.title.trim().slice(0, SCHEMA_LIMITS.NOTE_TITLE_MAX) ||
        'Untitled Note';
    }
    if (patch.content !== undefined) {
      safePatch.content = patch.content.slice(
        0,
        SCHEMA_LIMITS.NOTE_CONTENT_MAX
      );
    }
    if (patch.color !== undefined) safePatch.color = patch.color;
    if (patch.fontFamily !== undefined) safePatch.fontFamily = patch.fontFamily;
    if (patch.isArchived !== undefined) safePatch.isArchived = patch.isArchived;
    if (patch.isPinned !== undefined) safePatch.isPinned = patch.isPinned;

    try {
      await updateDoc(doc(db, 'notes', noteId), safePatch);
      if (patch.isArchived !== undefined) {
        playStudioTone(sfxEnabled, 480, 0.08);
        if (selectedNoteId === noteId) setSelectedNoteId(null);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `notes/${noteId}`);
    }
  };

  const handleDeleteNote = async (noteId: string) => {
    try {
      await deleteDoc(doc(db, 'notes', noteId));
      playStudioTone(sfxEnabled, 340, 0.09);
      if (selectedNoteId === noteId) {
        setSelectedNoteId(null);
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `notes/${noteId}`);
    }
  };

  // Master Prompt CRUD
  const handleCreatePrompt = async (data: {
    name: string;
    promptText: string;
    category: string;
    targetModel: string;
  }) => {
    if (!user) return;
    const promptId = generateFirestoreId('prompt');
    try {
      await setDoc(doc(db, 'prompts', promptId), {
        id: promptId,
        ownerId: user.uid,
        name: data.name.trim().slice(0, SCHEMA_LIMITS.PROMPT_NAME_MAX),
        promptText: data.promptText.trim().slice(0, SCHEMA_LIMITS.PROMPT_TEXT_MAX),
        category: data.category.trim().slice(0, SCHEMA_LIMITS.PROMPT_CATEGORY_MAX),
        targetModel: data.targetModel.trim().slice(0, SCHEMA_LIMITS.PROMPT_MODEL_MAX),
        copyCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      playStudioTone(sfxEnabled, 720, 0.1);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `prompts/${promptId}`);
    }
  };

  const handleUpdatePrompt = async (
    promptId: string,
    data: {
      name: string;
      promptText: string;
      category: string;
      targetModel: string;
    }
  ) => {
    try {
      await updateDoc(doc(db, 'prompts', promptId), {
        name: data.name.trim().slice(0, SCHEMA_LIMITS.PROMPT_NAME_MAX),
        promptText: data.promptText.trim().slice(0, SCHEMA_LIMITS.PROMPT_TEXT_MAX),
        category: data.category.trim().slice(0, SCHEMA_LIMITS.PROMPT_CATEGORY_MAX),
        targetModel: data.targetModel.trim().slice(0, SCHEMA_LIMITS.PROMPT_MODEL_MAX),
        updatedAt: serverTimestamp(),
      });
      playStudioTone(sfxEnabled, 660, 0.08);
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `prompts/${promptId}`);
    }
  };

  const handleDeletePrompt = async (promptId: string) => {
    try {
      await deleteDoc(doc(db, 'prompts', promptId));
      playStudioTone(sfxEnabled, 340, 0.09);
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `prompts/${promptId}`);
    }
  };

  const handleCopyPrompt = async (prompt: MasterPrompt) => {
    try {
      await navigator.clipboard.writeText(prompt.promptText);
    } catch {
      const el = document.createElement('textarea');
      el.value = prompt.promptText;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    playStudioTone(sfxEnabled, 780, 0.09);

    try {
      await updateDoc(doc(db, 'prompts', prompt.id), {
        copyCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `prompts/${prompt.id}`);
    }
  };

  // Colab Prompt CRUD (saved under ownerId in /colabPrompts; text-only, no uploaded files)
  const handleCreateColabPrompt = async (data: {
    name: string;
    promptText: string;
  }) => {
    if (!user) return;
    const safeName = data.name
      .trim()
      .slice(0, SCHEMA_LIMITS.COLAB_PROMPT_NAME_MAX);
    const safeText = data.promptText
      .trim()
      .slice(0, SCHEMA_LIMITS.COLAB_PROMPT_TEXT_MAX);
    if (!safeName || !safeText) {
      throw new Error('Please provide both a prompt name and prompt text.');
    }

    const colabPromptId = generateFirestoreId('cprompt');
    try {
      await setDoc(doc(db, 'colabPrompts', colabPromptId), {
        id: colabPromptId,
        ownerId: user.uid,
        name: safeName,
        promptText: safeText,
        copyCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      playStudioTone(sfxEnabled, 720, 0.1);
    } catch (err) {
      logFirestoreError(
        err,
        OperationType.CREATE,
        `colabPrompts/${colabPromptId}`
      );
      throw new Error(formatFriendlyFirestoreError(err, 'save Colab prompt'));
    }
  };

  const handleUpdateColabPrompt = async (
    colabPromptId: string,
    data: { name?: string; promptText?: string }
  ) => {
    const updatePayload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (data.name !== undefined) {
      const safeName = data.name
        .trim()
        .slice(0, SCHEMA_LIMITS.COLAB_PROMPT_NAME_MAX);
      if (!safeName) {
        throw new Error('Prompt name cannot be empty.');
      }
      updatePayload.name = safeName;
    }
    if (data.promptText !== undefined) {
      const safeText = data.promptText
        .trim()
        .slice(0, SCHEMA_LIMITS.COLAB_PROMPT_TEXT_MAX);
      if (!safeText) {
        throw new Error('Prompt text cannot be empty.');
      }
      updatePayload.promptText = safeText;
    }

    try {
      await updateDoc(doc(db, 'colabPrompts', colabPromptId), updatePayload);
      playStudioTone(sfxEnabled, 660, 0.08);
    } catch (err) {
      logFirestoreError(
        err,
        OperationType.UPDATE,
        `colabPrompts/${colabPromptId}`
      );
      throw new Error(formatFriendlyFirestoreError(err, 'update Colab prompt'));
    }
  };

  const handleDeleteColabPrompt = async (colabPromptId: string) => {
    try {
      await deleteDoc(doc(db, 'colabPrompts', colabPromptId));
      playStudioTone(sfxEnabled, 340, 0.09);
    } catch (err) {
      logFirestoreError(
        err,
        OperationType.DELETE,
        `colabPrompts/${colabPromptId}`
      );
      throw new Error(formatFriendlyFirestoreError(err, 'delete Colab prompt'));
    }
  };

  const handleCopyColabPrompt = async (colabPrompt: ColabPrompt) => {
    try {
      await navigator.clipboard.writeText(colabPrompt.promptText);
    } catch {
      const el = document.createElement('textarea');
      el.value = colabPrompt.promptText;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    playStudioTone(sfxEnabled, 780, 0.09);

    try {
      await updateDoc(doc(db, 'colabPrompts', colabPrompt.id), {
        copyCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      logFirestoreError(
        err,
        OperationType.UPDATE,
        `colabPrompts/${colabPrompt.id}`
      );
    }
  };

  // Markdown Reader CRUD (saved under ownerId in /markdownDocs; respects 1 MB Firestore limit)
  const handleCreateMarkdownDoc = async (data: {
    name: string;
    content: string;
  }) => {
    if (!user) return;
    const safeName = data.name
      .trim()
      .slice(0, SCHEMA_LIMITS.MARKDOWN_DOC_NAME_MAX);
    const limitCheck = canSaveMarkdownToFirestore(safeName, data.content);
    if (!limitCheck.ok) {
      throw new Error(limitCheck.reason);
    }

    const docId = generateFirestoreId('mddoc');
    try {
      await setDoc(doc(db, 'markdownDocs', docId), {
        id: docId,
        ownerId: user.uid,
        name: safeName,
        content: data.content,
        copyCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      playStudioTone(sfxEnabled, 720, 0.1);
    } catch (err) {
      logFirestoreError(err, OperationType.CREATE, `markdownDocs/${docId}`);
      throw new Error(
        formatFriendlyFirestoreError(err, 'save Markdown document')
      );
    }
  };

  const handleUpdateMarkdownDoc = async (
    docId: string,
    data: { name?: string; content?: string }
  ) => {
    const updatePayload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (data.name !== undefined) {
      const safeName = data.name
        .trim()
        .slice(0, SCHEMA_LIMITS.MARKDOWN_DOC_NAME_MAX);
      if (!safeName) {
        throw new Error('Document name cannot be empty.');
      }
      updatePayload.name = safeName;
    }
    if (data.content !== undefined) {
      const limitCheck = canSaveMarkdownToFirestore(
        data.name || 'Document',
        data.content
      );
      if (!limitCheck.ok) {
        throw new Error(limitCheck.reason);
      }
      updatePayload.content = data.content;
    }

    try {
      await updateDoc(doc(db, 'markdownDocs', docId), updatePayload);
      playStudioTone(sfxEnabled, 660, 0.08);
    } catch (err) {
      logFirestoreError(err, OperationType.UPDATE, `markdownDocs/${docId}`);
      throw new Error(
        formatFriendlyFirestoreError(err, 'update Markdown document')
      );
    }
  };

  const handleDeleteMarkdownDoc = async (docId: string) => {
    try {
      await deleteDoc(doc(db, 'markdownDocs', docId));
      playStudioTone(sfxEnabled, 340, 0.09);
    } catch (err) {
      logFirestoreError(err, OperationType.DELETE, `markdownDocs/${docId}`);
      throw new Error(
        formatFriendlyFirestoreError(err, 'delete Markdown document')
      );
    }
  };

  const handleCopyMarkdownDoc = async (docItem: MarkdownDocument) => {
    try {
      await navigator.clipboard.writeText(docItem.content);
    } catch {
      const el = document.createElement('textarea');
      el.value = docItem.content;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    playStudioTone(sfxEnabled, 780, 0.09);

    try {
      await updateDoc(doc(db, 'markdownDocs', docItem.id), {
        copyCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      logFirestoreError(err, OperationType.UPDATE, `markdownDocs/${docItem.id}`);
    }
  };

  const handleSaveYouTubeSettings = async (payload: {
    youtubeAuthEmail?: string | null;
    youtubeAccounts?: YouTubeAccountPreset[];
  }) => {
    if (!user) return;
    const userRef = doc(db, 'users', user.uid);
    const updateData: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };

    let safeAccounts: YouTubeAccountPreset[] | undefined;
    if (payload.youtubeAccounts !== undefined) {
      safeAccounts = payload.youtubeAccounts
        .slice(0, SCHEMA_LIMITS.YT_ACCOUNTS_MAX)
        .map((acc) => ({
          id:
            SCHEMA_LIMITS.ID_PATTERN.test(acc.id) &&
            acc.id.length > 0 &&
            acc.id.length <= SCHEMA_LIMITS.ID_MAX
              ? acc.id
              : generateFirestoreId('ytacc'),
          name:
            acc.name.trim().slice(0, SCHEMA_LIMITS.YT_ACCOUNT_NAME_MAX) ||
            'Account',
          email: acc.email.trim().slice(0, SCHEMA_LIMITS.EMAIL_MAX),
        }))
        .filter((acc) => acc.email.length >= 3);
      updateData.youtubeAccounts = safeAccounts;
    }

    let safeEmailForCreate: string | undefined;
    if (payload.youtubeAuthEmail === null) {
      updateData.youtubeAuthEmail = deleteField();
      if (profile?.youtubeAuthUserIndex !== undefined) {
        updateData.youtubeAuthUserIndex = deleteField();
      }
    } else if (typeof payload.youtubeAuthEmail === 'string') {
      const safeEmail = payload.youtubeAuthEmail
        .trim()
        .slice(0, SCHEMA_LIMITS.EMAIL_MAX);
      if (safeEmail.length >= 3) {
        updateData.youtubeAuthEmail = safeEmail;
        safeEmailForCreate = safeEmail;
      }
    }

    try {
      const snap = await getDoc(userRef);
      if (!snap.exists()) {
        const safeName = (
          user.displayName ||
          user.email?.split('@')[0] ||
          'Creator'
        ).slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
        const safeUserEmail = (user.email || 'creator@harborwork.studio').slice(
          0,
          SCHEMA_LIMITS.EMAIL_MAX
        );
        const createPayload: Record<string, unknown> = {
          uid: user.uid,
          displayName: safeName,
          email: safeUserEmail,
          sfxEnabled,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (user.photoURL) {
          createPayload.photoURL = user.photoURL.slice(
            0,
            SCHEMA_LIMITS.PHOTO_URL_MAX
          );
        }
        if (safeAccounts !== undefined) {
          createPayload.youtubeAccounts = safeAccounts;
        }
        if (safeEmailForCreate !== undefined) {
          createPayload.youtubeAuthEmail = safeEmailForCreate;
        }
        await setDoc(userRef, createPayload);
      } else {
        await updateDoc(userRef, updateData);
      }
      playStudioTone(sfxEnabled, 680, 0.08);
    } catch (err) {
      logFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      throw new Error(
        formatFriendlyFirestoreError(err, 'save Chrome account settings')
      );
    }
  };

  // Gemini Per-Tab Model Preferences, Free/Paid Tier Map & History CRUD
  const handleSaveGeminiTabModel = async (
    tab: GeminiTabType,
    modelId: string
  ) => {
    if (!user) return;
    const cleanModel = modelId
      .trim()
      .slice(0, SCHEMA_LIMITS.GEMINI_MODEL_ID_MAX);
    if (!cleanModel) return;

    const fieldName =
      tab === 'voice'
        ? 'geminiVoiceModel'
        : tab === 'images'
          ? 'geminiImageModel'
          : 'geminiChatModel';

    const userRef = doc(db, 'users', user.uid);
    try {
      const snap = await getDoc(userRef);
      if (!snap.exists()) {
        const safeName = (
          user.displayName ||
          user.email?.split('@')[0] ||
          'Creator'
        ).slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
        const safeUserEmail = (user.email || 'creator@harborwork.studio').slice(
          0,
          SCHEMA_LIMITS.EMAIL_MAX
        );
        const createPayload: Record<string, unknown> = {
          uid: user.uid,
          displayName: safeName,
          email: safeUserEmail,
          sfxEnabled,
          [fieldName]: cleanModel,
          ...(tab === 'chat' ? { geminiModel: cleanModel } : {}),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (user.photoURL) {
          createPayload.photoURL = user.photoURL.slice(
            0,
            SCHEMA_LIMITS.PHOTO_URL_MAX
          );
        }
        await setDoc(userRef, createPayload);
      } else {
        await updateDoc(userRef, {
          [fieldName]: cleanModel,
          ...(tab === 'chat' ? { geminiModel: cleanModel } : {}),
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      logFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    }
  };

  const handleSaveGeminiTierMap = async (
    nextMap: Record<string, GeminiModelTier>
  ) => {
    if (!user) return;
    const sanitized: Record<string, GeminiModelTier> = {};
    let count = 0;
    for (const [k, v] of Object.entries(nextMap)) {
      if (count >= SCHEMA_LIMITS.GEMINI_TIER_MAP_MAX) break;
      const cleanKey = k.trim().slice(0, SCHEMA_LIMITS.GEMINI_MODEL_ID_MAX);
      if (
        cleanKey &&
        /^[a-zA-Z0-9._\-/:]+$/.test(cleanKey) &&
        (v === 'free' || v === 'paid')
      ) {
        sanitized[cleanKey] = v;
        count += 1;
      }
    }

    const userRef = doc(db, 'users', user.uid);
    try {
      const snap = await getDoc(userRef);
      if (!snap.exists()) {
        const safeName = (
          user.displayName ||
          user.email?.split('@')[0] ||
          'Creator'
        ).slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
        const safeUserEmail = (user.email || 'creator@harborwork.studio').slice(
          0,
          SCHEMA_LIMITS.EMAIL_MAX
        );
        const createPayload: Record<string, unknown> = {
          uid: user.uid,
          displayName: safeName,
          email: safeUserEmail,
          sfxEnabled,
          geminiTierMap: sanitized,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (user.photoURL) {
          createPayload.photoURL = user.photoURL.slice(
            0,
            SCHEMA_LIMITS.PHOTO_URL_MAX
          );
        }
        await setDoc(userRef, createPayload);
      } else {
        await updateDoc(userRef, {
          geminiTierMap: sanitized,
          updatedAt: serverTimestamp(),
        });
      }
      playStudioTone(sfxEnabled, 680, 0.08);
    } catch (err) {
      logFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      throw new Error(
        formatFriendlyFirestoreError(err, 'save Free / Paid model list')
      );
    }
  };

  const handleLoadGeminiChatMessages = async (
    chatId: string
  ): Promise<GeminiChatMessage[]> => {
    if (!user) return [];
    try {
      const q = query(
        collection(db, 'geminiChats', chatId, 'messages'),
        where('ownerId', '==', user.uid),
        where('chatId', '==', chatId)
      );
      const snapshot = await getDocs(q);
      const msgs = snapshot.docs.map((d) => d.data() as GeminiChatMessage);
      msgs.sort((a, b) => a.orderIndex - b.orderIndex);
      return msgs;
    } catch (err) {
      logFirestoreError(
        err,
        OperationType.LIST,
        `geminiChats/${chatId}/messages`
      );
      throw new Error(
        formatFriendlyFirestoreError(err, 'load saved Gemini chat')
      );
    }
  };

  const handleSaveGeminiChatTurn = async (params: {
    existingChatId: string | null;
    titleSuggestion: string;
    model: string;
    systemInstruction: string;
    temperature: number;
    userMessage: {
      id: string;
      text: string;
      hasImage: boolean;
      attachmentName?: string;
      orderIndex: number;
    };
    modelMessage: {
      id: string;
      text: string;
      orderIndex: number;
    };
  }): Promise<string | null> => {
    if (!user) return null;

    const chatId = params.existingChatId || generateFirestoreId('gchat');
    const chatRef = doc(db, 'geminiChats', chatId);
    const safeTitle =
      params.titleSuggestion
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, SCHEMA_LIMITS.GEMINI_CHAT_TITLE_MAX) || 'Gemini Chat';
    const safeModel =
      params.model.trim().slice(0, SCHEMA_LIMITS.GEMINI_MODEL_ID_MAX) || 'gemini';
    const safeSys = params.systemInstruction
      .trim()
      .slice(0, SCHEMA_LIMITS.GEMINI_SYSTEM_INSTRUCTION_MAX);
    const safeTemp = Math.min(2, Math.max(0, Number(params.temperature) || 0));
    const safePreview = params.modelMessage.text
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, SCHEMA_LIMITS.GEMINI_PREVIEW_MAX);
    const nextMessageCount = Math.max(0, params.modelMessage.orderIndex + 1);

    try {
      if (!params.existingChatId) {
        await setDoc(chatRef, {
          id: chatId,
          ownerId: user.uid,
          title: safeTitle,
          model: safeModel,
          systemInstruction: safeSys,
          temperature: safeTemp,
          messageCount: nextMessageCount,
          lastMessagePreview: safePreview,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(chatRef, {
          model: safeModel,
          systemInstruction: safeSys,
          temperature: safeTemp,
          messageCount: nextMessageCount,
          lastMessagePreview: safePreview,
          updatedAt: serverTimestamp(),
        });
      }

      const userPayload: Record<string, unknown> = {
        id: params.userMessage.id,
        chatId,
        ownerId: user.uid,
        role: 'user',
        text: params.userMessage.text.slice(0, SCHEMA_LIMITS.GEMINI_MESSAGE_TEXT_MAX),
        hasImage: Boolean(params.userMessage.hasImage),
        orderIndex: Math.max(0, Math.round(params.userMessage.orderIndex)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (
        params.userMessage.attachmentName &&
        params.userMessage.attachmentName.trim().length > 0
      ) {
        userPayload.attachmentName = params.userMessage.attachmentName
          .trim()
          .slice(0, SCHEMA_LIMITS.GEMINI_CHAT_TITLE_MAX);
      }

      await setDoc(
        doc(db, 'geminiChats', chatId, 'messages', params.userMessage.id),
        userPayload
      );

      await setDoc(
        doc(db, 'geminiChats', chatId, 'messages', params.modelMessage.id),
        {
          id: params.modelMessage.id,
          chatId,
          ownerId: user.uid,
          role: 'model',
          text: params.modelMessage.text.slice(
            0,
            SCHEMA_LIMITS.GEMINI_MESSAGE_TEXT_MAX
          ),
          hasImage: false,
          orderIndex: Math.max(0, Math.round(params.modelMessage.orderIndex)),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }
      );

      return chatId;
    } catch (err) {
      logFirestoreError(err, OperationType.WRITE, `geminiChats/${chatId}`);
      throw new Error(
        formatFriendlyFirestoreError(err, 'save Gemini conversation')
      );
    }
  };

  const handleRenameGeminiChat = async (chatId: string, newTitle: string) => {
    const safeTitle = newTitle
      .trim()
      .slice(0, SCHEMA_LIMITS.GEMINI_CHAT_TITLE_MAX);
    if (!safeTitle) {
      throw new Error('Chat title cannot be empty.');
    }
    try {
      await updateDoc(doc(db, 'geminiChats', chatId), {
        title: safeTitle,
        updatedAt: serverTimestamp(),
      });
      playStudioTone(sfxEnabled, 660, 0.08);
    } catch (err) {
      logFirestoreError(err, OperationType.UPDATE, `geminiChats/${chatId}`);
      throw new Error(formatFriendlyFirestoreError(err, 'rename Gemini chat'));
    }
  };

  const handleDeleteGeminiChat = async (chatId: string) => {
    if (!user) return;
    try {
      const msgSnap = await getDocs(
        query(
          collection(db, 'geminiChats', chatId, 'messages'),
          where('ownerId', '==', user.uid),
          where('chatId', '==', chatId)
        )
      );
      for (const msgDoc of msgSnap.docs) {
        await deleteDoc(msgDoc.ref);
      }
      await deleteDoc(doc(db, 'geminiChats', chatId));
      playStudioTone(sfxEnabled, 340, 0.09);
    } catch (err) {
      logFirestoreError(err, OperationType.DELETE, `geminiChats/${chatId}`);
      throw new Error(formatFriendlyFirestoreError(err, 'delete Gemini chat'));
    }
  };

  // Gemini TTS Voice History CRUD (/geminiVoices)
  const handleSaveGeminiVoice = async (params: {
    id: string;
    title: string;
    text: string;
    voiceName: string;
    styleInstruction: string;
    model: string;
    audioStoredInDb: boolean;
    audioBase64?: string;
    durationSec: number;
  }) => {
    if (!user) return;
    const voiceId =
      SCHEMA_LIMITS.ID_PATTERN.test(params.id) &&
      params.id.length <= SCHEMA_LIMITS.ID_MAX
        ? params.id
        : generateFirestoreId('gvoice');

    const safeTitle =
      params.title.trim().slice(0, SCHEMA_LIMITS.GEMINI_VOICE_TITLE_MAX) ||
      'Gemini Voice';
    const safeText = params.text
      .trim()
      .slice(0, SCHEMA_LIMITS.GEMINI_VOICE_TEXT_MAX);
    const safeVoice =
      params.voiceName.trim().slice(0, 60) || 'Kore';
    const safeStyle = params.styleInstruction
      .trim()
      .slice(0, SCHEMA_LIMITS.GEMINI_VOICE_STYLE_MAX);
    const safeModel =
      params.model.trim().slice(0, SCHEMA_LIMITS.GEMINI_MODEL_ID_MAX) ||
      'gemini-tts';
    const safeDuration = Math.min(
      3600,
      Math.max(0, Math.round((Number(params.durationSec) || 0) * 10) / 10)
    );

    const payload: Record<string, unknown> = {
      id: voiceId,
      ownerId: user.uid,
      title: safeTitle,
      text: safeText,
      voiceName: safeVoice,
      styleInstruction: safeStyle,
      model: safeModel,
      audioStoredInDb: Boolean(
        params.audioStoredInDb &&
          params.audioBase64 &&
          params.audioBase64.length <= SCHEMA_LIMITS.GEMINI_VOICE_AUDIO_MAX_CHARS
      ),
      durationSec: safeDuration,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (payload.audioStoredInDb && params.audioBase64) {
      payload.audioBase64 = params.audioBase64;
    }

    try {
      await setDoc(doc(db, 'geminiVoices', voiceId), payload);
    } catch (err) {
      logFirestoreError(err, OperationType.CREATE, `geminiVoices/${voiceId}`);
      throw new Error(
        formatFriendlyFirestoreError(err, 'save voice clip to history')
      );
    }
  };

  const handleRenameGeminiVoice = async (voiceId: string, newTitle: string) => {
    const safeTitle = newTitle
      .trim()
      .slice(0, SCHEMA_LIMITS.GEMINI_VOICE_TITLE_MAX);
    if (!safeTitle) {
      throw new Error('Voice clip title cannot be empty.');
    }
    try {
      await updateDoc(doc(db, 'geminiVoices', voiceId), {
        title: safeTitle,
        updatedAt: serverTimestamp(),
      });
      playStudioTone(sfxEnabled, 660, 0.08);
    } catch (err) {
      logFirestoreError(err, OperationType.UPDATE, `geminiVoices/${voiceId}`);
      throw new Error(
        formatFriendlyFirestoreError(err, 'rename voice clip')
      );
    }
  };

  const handleDeleteGeminiVoice = async (voiceId: string) => {
    try {
      await deleteDoc(doc(db, 'geminiVoices', voiceId));
      playStudioTone(sfxEnabled, 340, 0.09);
    } catch (err) {
      logFirestoreError(err, OperationType.DELETE, `geminiVoices/${voiceId}`);
      throw new Error(
        formatFriendlyFirestoreError(err, 'delete voice clip')
      );
    }
  };

  // Shared Account Settings for Claude, Claude Code & ChatGPT
  const handleSaveProviderAccountSettings = async (
    providerKey: ProviderAccountKey,
    payload: {
      defaultEmail?: string | null;
      accounts?: YouTubeAccountPreset[];
    }
  ) => {
    if (!user) return;
    const fieldName =
      providerKey === 'claude'
        ? 'claudeDefaultEmail'
        : providerKey === 'claudeCode'
          ? 'claudeCodeDefaultEmail'
          : 'chatgptDefaultEmail';

    const userRef = doc(db, 'users', user.uid);
    const updateData: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };

    let safeAccounts: YouTubeAccountPreset[] | undefined;
    if (payload.accounts !== undefined) {
      safeAccounts = payload.accounts
        .slice(0, SCHEMA_LIMITS.YT_ACCOUNTS_MAX)
        .map((acc) => ({
          id:
            SCHEMA_LIMITS.ID_PATTERN.test(acc.id) &&
            acc.id.length > 0 &&
            acc.id.length <= SCHEMA_LIMITS.ID_MAX
              ? acc.id
              : generateFirestoreId('ytacc'),
          name:
            acc.name.trim().slice(0, SCHEMA_LIMITS.YT_ACCOUNT_NAME_MAX) ||
            'Account',
          email: acc.email.trim().slice(0, SCHEMA_LIMITS.EMAIL_MAX),
        }))
        .filter((acc) => acc.email.length >= 3);
      updateData.youtubeAccounts = safeAccounts;
    }

    let safeEmailForCreate: string | undefined;
    if (payload.defaultEmail === null) {
      updateData[fieldName] = deleteField();
    } else if (typeof payload.defaultEmail === 'string') {
      const safeEmail = payload.defaultEmail
        .trim()
        .slice(0, SCHEMA_LIMITS.EMAIL_MAX);
      if (safeEmail.length >= 3) {
        updateData[fieldName] = safeEmail;
        safeEmailForCreate = safeEmail;
      }
    }

    try {
      const snap = await getDoc(userRef);
      if (!snap.exists()) {
        const safeName = (
          user.displayName ||
          user.email?.split('@')[0] ||
          'Creator'
        ).slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
        const safeUserEmail = (user.email || 'creator@harborwork.studio').slice(
          0,
          SCHEMA_LIMITS.EMAIL_MAX
        );
        const createPayload: Record<string, unknown> = {
          uid: user.uid,
          displayName: safeName,
          email: safeUserEmail,
          sfxEnabled,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (user.photoURL) {
          createPayload.photoURL = user.photoURL.slice(
            0,
            SCHEMA_LIMITS.PHOTO_URL_MAX
          );
        }
        if (safeAccounts !== undefined) {
          createPayload.youtubeAccounts = safeAccounts;
        }
        if (safeEmailForCreate !== undefined) {
          createPayload[fieldName] = safeEmailForCreate;
        }
        await setDoc(userRef, createPayload);
      } else {
        await updateDoc(userRef, updateData);
      }
      playStudioTone(sfxEnabled, 680, 0.08);
    } catch (err) {
      logFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      throw new Error(
        formatFriendlyFirestoreError(err, 'save account settings')
      );
    }
  };

  const handleSaveProviderModelField = async (
    fieldName:
      | 'claudeChatModel'
      | 'openaiChatModel'
      | 'openaiVoiceModel'
      | 'openaiImageModel',
    modelId: string
  ) => {
    if (!user) return;
    const cleanModel = modelId
      .trim()
      .slice(0, SCHEMA_LIMITS.GEMINI_MODEL_ID_MAX);
    if (!cleanModel) return;

    const userRef = doc(db, 'users', user.uid);
    try {
      const snap = await getDoc(userRef);
      if (!snap.exists()) {
        const safeName = (
          user.displayName ||
          user.email?.split('@')[0] ||
          'Creator'
        ).slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
        const safeUserEmail = (user.email || 'creator@harborwork.studio').slice(
          0,
          SCHEMA_LIMITS.EMAIL_MAX
        );
        const createPayload: Record<string, unknown> = {
          uid: user.uid,
          displayName: safeName,
          email: safeUserEmail,
          sfxEnabled,
          [fieldName]: cleanModel,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (user.photoURL) {
          createPayload.photoURL = user.photoURL.slice(
            0,
            SCHEMA_LIMITS.PHOTO_URL_MAX
          );
        }
        await setDoc(userRef, createPayload);
      } else {
        await updateDoc(userRef, {
          [fieldName]: cleanModel,
          updatedAt: serverTimestamp(),
        });
      }
    } catch (err) {
      logFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
    }
  };

  const handleSaveOpenAiTabModel = async (
    tab: OpenAITabType,
    modelId: string
  ) => {
    const fieldName =
      tab === 'voice'
        ? 'openaiVoiceModel'
        : tab === 'images'
          ? 'openaiImageModel'
          : 'openaiChatModel';
    await handleSaveProviderModelField(fieldName, modelId);
  };

  const handleSaveProviderTierMap = async (
    fieldName: 'claudeTierMap' | 'openaiTierMap',
    nextMap: Record<string, GeminiModelTier>
  ) => {
    if (!user) return;
    const sanitized: Record<string, GeminiModelTier> = {};
    let count = 0;
    for (const [k, v] of Object.entries(nextMap)) {
      if (count >= SCHEMA_LIMITS.GEMINI_TIER_MAP_MAX) break;
      const cleanKey = k.trim().slice(0, SCHEMA_LIMITS.GEMINI_MODEL_ID_MAX);
      if (
        cleanKey &&
        /^[a-zA-Z0-9._\-/:]+$/.test(cleanKey) &&
        (v === 'free' || v === 'paid')
      ) {
        sanitized[cleanKey] = v;
        count += 1;
      }
    }

    const userRef = doc(db, 'users', user.uid);
    try {
      const snap = await getDoc(userRef);
      if (!snap.exists()) {
        const safeName = (
          user.displayName ||
          user.email?.split('@')[0] ||
          'Creator'
        ).slice(0, SCHEMA_LIMITS.DISPLAY_NAME_MAX);
        const safeUserEmail = (user.email || 'creator@harborwork.studio').slice(
          0,
          SCHEMA_LIMITS.EMAIL_MAX
        );
        const createPayload: Record<string, unknown> = {
          uid: user.uid,
          displayName: safeName,
          email: safeUserEmail,
          sfxEnabled,
          [fieldName]: sanitized,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        };
        if (user.photoURL) {
          createPayload.photoURL = user.photoURL.slice(
            0,
            SCHEMA_LIMITS.PHOTO_URL_MAX
          );
        }
        await setDoc(userRef, createPayload);
      } else {
        await updateDoc(userRef, {
          [fieldName]: sanitized,
          updatedAt: serverTimestamp(),
        });
      }
      playStudioTone(sfxEnabled, 680, 0.08);
    } catch (err) {
      logFirestoreError(err, OperationType.UPDATE, `users/${user.uid}`);
      throw new Error(
        formatFriendlyFirestoreError(err, 'save Free / Paid model list')
      );
    }
  };

  // Claude & ChatGPT Chat History CRUD (/providerChats)
  const handleLoadProviderChatMessages = async (
    chatId: string
  ): Promise<ProviderChatMessage[]> => {
    if (!user) return [];
    try {
      const q = query(
        collection(db, 'providerChats', chatId, 'messages'),
        where('ownerId', '==', user.uid),
        where('chatId', '==', chatId)
      );
      const snapshot = await getDocs(q);
      const msgs = snapshot.docs.map((d) => d.data() as ProviderChatMessage);
      msgs.sort((a, b) => a.orderIndex - b.orderIndex);
      return msgs;
    } catch (err) {
      logFirestoreError(
        err,
        OperationType.LIST,
        `providerChats/${chatId}/messages`
      );
      throw new Error(formatFriendlyFirestoreError(err, 'load saved chat'));
    }
  };

  const handleSaveProviderChatTurn = async (
    provider: 'claude' | 'openai',
    params: {
      existingChatId: string | null;
      titleSuggestion: string;
      model: string;
      systemInstruction: string;
      temperature: number;
      userMessage: {
        id: string;
        text: string;
        hasAttachment: boolean;
        attachmentName?: string;
        orderIndex: number;
      };
      assistantMessage: {
        id: string;
        text: string;
        orderIndex: number;
      };
    }
  ): Promise<string | null> => {
    if (!user) return null;

    const chatId =
      params.existingChatId ||
      generateFirestoreId(provider === 'claude' ? 'cchat' : 'ochat');
    const chatRef = doc(db, 'providerChats', chatId);
    const safeTitle =
      params.titleSuggestion
        .replace(/\s+/g, ' ')
        .trim()
        .slice(0, SCHEMA_LIMITS.GEMINI_CHAT_TITLE_MAX) ||
      (provider === 'claude' ? 'Claude Chat' : 'ChatGPT Chat');
    const safeModel =
      params.model.trim().slice(0, SCHEMA_LIMITS.GEMINI_MODEL_ID_MAX) ||
      provider;
    const safeSys = params.systemInstruction
      .trim()
      .slice(0, SCHEMA_LIMITS.GEMINI_SYSTEM_INSTRUCTION_MAX);
    const safeTemp = Math.min(2, Math.max(0, Number(params.temperature) || 0));
    const safePreview = params.assistantMessage.text
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, SCHEMA_LIMITS.GEMINI_PREVIEW_MAX);
    const nextMessageCount = Math.max(
      0,
      params.assistantMessage.orderIndex + 1
    );

    try {
      if (!params.existingChatId) {
        await setDoc(chatRef, {
          id: chatId,
          ownerId: user.uid,
          provider,
          title: safeTitle,
          model: safeModel,
          systemInstruction: safeSys,
          temperature: safeTemp,
          messageCount: nextMessageCount,
          lastMessagePreview: safePreview,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
      } else {
        await updateDoc(chatRef, {
          model: safeModel,
          systemInstruction: safeSys,
          temperature: safeTemp,
          messageCount: nextMessageCount,
          lastMessagePreview: safePreview,
          updatedAt: serverTimestamp(),
        });
      }

      const userPayload: Record<string, unknown> = {
        id: params.userMessage.id,
        chatId,
        ownerId: user.uid,
        role: 'user',
        text: params.userMessage.text.slice(
          0,
          SCHEMA_LIMITS.GEMINI_MESSAGE_TEXT_MAX
        ),
        hasAttachment: Boolean(params.userMessage.hasAttachment),
        orderIndex: Math.max(0, Math.round(params.userMessage.orderIndex)),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (
        params.userMessage.attachmentName &&
        params.userMessage.attachmentName.trim().length > 0
      ) {
        userPayload.attachmentName = params.userMessage.attachmentName
          .trim()
          .slice(0, SCHEMA_LIMITS.GEMINI_CHAT_TITLE_MAX);
      }

      await setDoc(
        doc(db, 'providerChats', chatId, 'messages', params.userMessage.id),
        userPayload
      );

      await setDoc(
        doc(
          db,
          'providerChats',
          chatId,
          'messages',
          params.assistantMessage.id
        ),
        {
          id: params.assistantMessage.id,
          chatId,
          ownerId: user.uid,
          role: 'assistant',
          text: params.assistantMessage.text.slice(
            0,
            SCHEMA_LIMITS.GEMINI_MESSAGE_TEXT_MAX
          ),
          hasAttachment: false,
          orderIndex: Math.max(
            0,
            Math.round(params.assistantMessage.orderIndex)
          ),
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        }
      );

      return chatId;
    } catch (err) {
      logFirestoreError(err, OperationType.WRITE, `providerChats/${chatId}`);
      throw new Error(
        formatFriendlyFirestoreError(err, 'save conversation history')
      );
    }
  };

  const handleRenameProviderChat = async (chatId: string, newTitle: string) => {
    const safeTitle = newTitle
      .trim()
      .slice(0, SCHEMA_LIMITS.GEMINI_CHAT_TITLE_MAX);
    if (!safeTitle) {
      throw new Error('Chat title cannot be empty.');
    }
    try {
      await updateDoc(doc(db, 'providerChats', chatId), {
        title: safeTitle,
        updatedAt: serverTimestamp(),
      });
      playStudioTone(sfxEnabled, 660, 0.08);
    } catch (err) {
      logFirestoreError(err, OperationType.UPDATE, `providerChats/${chatId}`);
      throw new Error(formatFriendlyFirestoreError(err, 'rename saved chat'));
    }
  };

  const handleDeleteProviderChat = async (chatId: string) => {
    if (!user) return;
    try {
      const msgSnap = await getDocs(
        query(
          collection(db, 'providerChats', chatId, 'messages'),
          where('ownerId', '==', user.uid),
          where('chatId', '==', chatId)
        )
      );
      for (const msgDoc of msgSnap.docs) {
        await deleteDoc(msgDoc.ref);
      }
      await deleteDoc(doc(db, 'providerChats', chatId));
      playStudioTone(sfxEnabled, 340, 0.09);
    } catch (err) {
      logFirestoreError(err, OperationType.DELETE, `providerChats/${chatId}`);
      throw new Error(formatFriendlyFirestoreError(err, 'delete saved chat'));
    }
  };

  // OpenAI TTS Voice History CRUD (/openaiVoices)
  const handleSaveOpenAiVoice = async (params: {
    id: string;
    title: string;
    text: string;
    voiceName: string;
    styleInstruction: string;
    model: string;
    audioStoredInDb: boolean;
    audioBase64?: string;
    mimeType: string;
  }) => {
    if (!user) return;
    const voiceId =
      SCHEMA_LIMITS.ID_PATTERN.test(params.id) &&
      params.id.length <= SCHEMA_LIMITS.ID_MAX
        ? params.id
        : generateFirestoreId('ovoice');

    const safeTitle =
      params.title.trim().slice(0, SCHEMA_LIMITS.GEMINI_VOICE_TITLE_MAX) ||
      'ChatGPT Voice';
    const safeText = params.text
      .trim()
      .slice(0, SCHEMA_LIMITS.GEMINI_VOICE_TEXT_MAX);
    const safeVoice = params.voiceName.trim().slice(0, 60) || 'alloy';
    const safeStyle = params.styleInstruction
      .trim()
      .slice(0, SCHEMA_LIMITS.GEMINI_VOICE_STYLE_MAX);
    const safeModel =
      params.model.trim().slice(0, SCHEMA_LIMITS.GEMINI_MODEL_ID_MAX) ||
      'gpt-4o-mini-tts';
    const safeMime = (params.mimeType || 'audio/mpeg').trim().slice(0, 60);

    const payload: Record<string, unknown> = {
      id: voiceId,
      ownerId: user.uid,
      title: safeTitle,
      text: safeText,
      voiceName: safeVoice,
      styleInstruction: safeStyle,
      model: safeModel,
      audioStoredInDb: Boolean(
        params.audioStoredInDb &&
          params.audioBase64 &&
          params.audioBase64.length <= SCHEMA_LIMITS.GEMINI_VOICE_AUDIO_MAX_CHARS
      ),
      mimeType: safeMime,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    if (payload.audioStoredInDb && params.audioBase64) {
      payload.audioBase64 = params.audioBase64;
    }

    try {
      await setDoc(doc(db, 'openaiVoices', voiceId), payload);
    } catch (err) {
      logFirestoreError(err, OperationType.CREATE, `openaiVoices/${voiceId}`);
      throw new Error(
        formatFriendlyFirestoreError(err, 'save voice clip to history')
      );
    }
  };

  const handleRenameOpenAiVoice = async (voiceId: string, newTitle: string) => {
    const safeTitle = newTitle
      .trim()
      .slice(0, SCHEMA_LIMITS.GEMINI_VOICE_TITLE_MAX);
    if (!safeTitle) {
      throw new Error('Voice clip title cannot be empty.');
    }
    try {
      await updateDoc(doc(db, 'openaiVoices', voiceId), {
        title: safeTitle,
        updatedAt: serverTimestamp(),
      });
      playStudioTone(sfxEnabled, 660, 0.08);
    } catch (err) {
      logFirestoreError(err, OperationType.UPDATE, `openaiVoices/${voiceId}`);
      throw new Error(formatFriendlyFirestoreError(err, 'rename voice clip'));
    }
  };

  const handleDeleteOpenAiVoice = async (voiceId: string) => {
    try {
      await deleteDoc(doc(db, 'openaiVoices', voiceId));
      playStudioTone(sfxEnabled, 340, 0.09);
    } catch (err) {
      logFirestoreError(err, OperationType.DELETE, `openaiVoices/${voiceId}`);
      throw new Error(formatFriendlyFirestoreError(err, 'delete voice clip'));
    }
  };

  // Claude Code Saved Commands CRUD (/claudeCodeCommands)
  const handleCreateClaudeCodeCommand = async (data: {
    name: string;
    commandText: string;
  }) => {
    if (!user) return;
    const safeName = data.name
      .trim()
      .slice(0, SCHEMA_LIMITS.CLAUDE_CODE_NAME_MAX);
    const safeCommand = data.commandText
      .trim()
      .slice(0, SCHEMA_LIMITS.CLAUDE_CODE_COMMAND_MAX);
    if (!safeName || !safeCommand) {
      throw new Error('Please enter both a name and command/prompt text.');
    }
    const commandId = generateFirestoreId('cccmd');
    try {
      await setDoc(doc(db, 'claudeCodeCommands', commandId), {
        id: commandId,
        ownerId: user.uid,
        name: safeName,
        commandText: safeCommand,
        copyCount: 0,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      playStudioTone(sfxEnabled, 720, 0.1);
    } catch (err) {
      logFirestoreError(
        err,
        OperationType.CREATE,
        `claudeCodeCommands/${commandId}`
      );
      throw new Error(
        formatFriendlyFirestoreError(err, 'save Claude Code command')
      );
    }
  };

  const handleUpdateClaudeCodeCommand = async (
    commandId: string,
    data: { name?: string; commandText?: string }
  ) => {
    const updatePayload: Record<string, unknown> = {
      updatedAt: serverTimestamp(),
    };
    if (data.name !== undefined) {
      const safeName = data.name
        .trim()
        .slice(0, SCHEMA_LIMITS.CLAUDE_CODE_NAME_MAX);
      if (!safeName) throw new Error('Command name cannot be empty.');
      updatePayload.name = safeName;
    }
    if (data.commandText !== undefined) {
      const safeCommand = data.commandText
        .trim()
        .slice(0, SCHEMA_LIMITS.CLAUDE_CODE_COMMAND_MAX);
      if (!safeCommand) throw new Error('Command text cannot be empty.');
      updatePayload.commandText = safeCommand;
    }
    try {
      await updateDoc(doc(db, 'claudeCodeCommands', commandId), updatePayload);
      playStudioTone(sfxEnabled, 660, 0.08);
    } catch (err) {
      logFirestoreError(
        err,
        OperationType.UPDATE,
        `claudeCodeCommands/${commandId}`
      );
      throw new Error(
        formatFriendlyFirestoreError(err, 'update Claude Code command')
      );
    }
  };

  const handleDeleteClaudeCodeCommand = async (commandId: string) => {
    try {
      await deleteDoc(doc(db, 'claudeCodeCommands', commandId));
      playStudioTone(sfxEnabled, 340, 0.09);
    } catch (err) {
      logFirestoreError(
        err,
        OperationType.DELETE,
        `claudeCodeCommands/${commandId}`
      );
      throw new Error(
        formatFriendlyFirestoreError(err, 'delete Claude Code command')
      );
    }
  };

  const handleCopyClaudeCodeCommand = async (cmd: ClaudeCodeCommand) => {
    try {
      await navigator.clipboard.writeText(cmd.commandText);
    } catch {
      const el = document.createElement('textarea');
      el.value = cmd.commandText;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    playStudioTone(sfxEnabled, 780, 0.09);
    try {
      await updateDoc(doc(db, 'claudeCodeCommands', cmd.id), {
        copyCount: increment(1),
        updatedAt: serverTimestamp(),
      });
    } catch (err) {
      logFirestoreError(
        err,
        OperationType.UPDATE,
        `claudeCodeCommands/${cmd.id}`
      );
    }
  };

  // YouTube Tracker CRUD
  const handleCreateChannel = async (data: {
    channelName: string;
    handle: string;
    channelUrl: string;
    niche: string;
    notes: string;
    totalVideos: number;
    watchedIndex: number;
  }): Promise<string | null> => {
    if (!user) return null;
    const channelId = generateFirestoreId('ch');
    try {
      await setDoc(doc(db, 'channels', channelId), {
        id: channelId,
        ownerId: user.uid,
        channelName:
          data.channelName.trim().slice(0, SCHEMA_LIMITS.CHANNEL_NAME_MAX) ||
          'Channel',
        handle:
          data.handle.trim().slice(0, SCHEMA_LIMITS.CHANNEL_HANDLE_MAX) ||
          '@channel',
        channelUrl:
          data.channelUrl.trim().slice(0, SCHEMA_LIMITS.CHANNEL_URL_MAX) ||
          'https://www.youtube.com/',
        niche:
          data.niche.trim().slice(0, SCHEMA_LIMITS.CHANNEL_NICHE_MAX) ||
          'Tracked',
        notes: data.notes.slice(0, SCHEMA_LIMITS.CHANNEL_NOTES_MAX),
        totalVideos: Math.min(
          1000000,
          Math.max(0, Math.round(Number(data.totalVideos) || 0))
        ),
        watchedIndex: Math.min(
          1000000,
          Math.max(0, Math.round(Number(data.watchedIndex) || 0))
        ),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      playStudioTone(sfxEnabled, 700, 0.09);
      return channelId;
    } catch (err) {
      logFirestoreError(err, OperationType.CREATE, `channels/${channelId}`);
      setYtSyncState((prev) => ({
        ...prev,
        error: formatFriendlyFirestoreError(err, 'save channel'),
      }));
      return null;
    }
  };

  const handleUpdateChannel = async (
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
  ) => {
    try {
      await updateDoc(doc(db, 'channels', channelId), {
        ...patch,
        updatedAt: serverTimestamp(),
      });
      playStudioTone(sfxEnabled, 600, 0.06);
    } catch (err) {
      logFirestoreError(err, OperationType.UPDATE, `channels/${channelId}`);
      setYtSyncState((prev) => ({
        ...prev,
        error: formatFriendlyFirestoreError(err, 'update channel'),
      }));
    }
  };

  const handleDeleteChannel = async (channelId: string) => {
    try {
      await deleteDoc(doc(db, 'channels', channelId));
      playStudioTone(sfxEnabled, 340, 0.09);
      if (selectedChannelId === channelId) {
        setSelectedChannelId(null);
      }
    } catch (err) {
      logFirestoreError(err, OperationType.DELETE, `channels/${channelId}`);
      setYtSyncState((prev) => ({
        ...prev,
        error: formatFriendlyFirestoreError(err, 'delete channel'),
      }));
    }
  };

  const handleAddChannelVideo = async (
    channelId: string,
    data: {
      videoIndex: number;
      title: string;
      videoUrl: string;
      viewsLabel: string;
      feedType: VideoFeedType;
      isWatched: boolean;
    }
  ) => {
    if (!user) return;
    const videoId = generateFirestoreId('vid');
    try {
      await setDoc(doc(db, 'channels', channelId, 'videos', videoId), {
        id: videoId,
        channelId,
        ownerId: user.uid,
        videoIndex: Math.min(
          1000000,
          Math.max(1, Math.round(Number(data.videoIndex) || 1))
        ),
        title:
          data.title.trim().slice(0, SCHEMA_LIMITS.VIDEO_TITLE_MAX) ||
          'Untitled Video',
        videoUrl:
          data.videoUrl.trim().slice(0, SCHEMA_LIMITS.VIDEO_URL_MAX) ||
          'https://www.youtube.com/',
        viewsLabel: data.viewsLabel.slice(0, SCHEMA_LIMITS.VIDEO_VIEWS_MAX),
        feedType: data.feedType,
        isWatched: data.isWatched,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      const currentCh = channels.find((c) => c.id === channelId);
      if (currentCh) {
        const nextTotal = Math.min(
          1000000,
          Math.max(currentCh.totalVideos, data.videoIndex)
        );
        await updateDoc(doc(db, 'channels', channelId), {
          totalVideos: nextTotal,
          watchedIndex: data.isWatched ? data.videoIndex : currentCh.watchedIndex,
          updatedAt: serverTimestamp(),
        });
      }
      playStudioTone(sfxEnabled, 700, 0.08);
    } catch (err) {
      logFirestoreError(
        err,
        OperationType.CREATE,
        `channels/${channelId}/videos/${videoId}`
      );
      setYtSyncState((prev) => ({
        ...prev,
        error: formatFriendlyFirestoreError(err, 'save channel video'),
      }));
    }
  };

  const handleToggleWatchedVideo = async (
    channel: YouTubeChannel,
    video: ChannelVideo
  ) => {
    const nextWatched = !video.isWatched;
    try {
      await updateDoc(
        doc(db, 'channels', channel.id, 'videos', video.id),
        {
          isWatched: nextWatched,
          updatedAt: serverTimestamp(),
        }
      );
      if (nextWatched) {
        await updateDoc(doc(db, 'channels', channel.id), {
          watchedIndex: video.videoIndex,
          updatedAt: serverTimestamp(),
        });
      }
      playStudioTone(sfxEnabled, 640, 0.07);
    } catch (err) {
      logFirestoreError(
        err,
        OperationType.UPDATE,
        `channels/${channel.id}/videos/${video.id}`
      );
      setYtSyncState((prev) => ({
        ...prev,
        error: formatFriendlyFirestoreError(err, 'update watched video'),
      }));
    }
  };

  const handleDeleteChannelVideo = async (
    channelId: string,
    videoId: string
  ) => {
    try {
      await deleteDoc(doc(db, 'channels', channelId, 'videos', videoId));
      playStudioTone(sfxEnabled, 340, 0.08);
    } catch (err) {
      logFirestoreError(
        err,
        OperationType.DELETE,
        `channels/${channelId}/videos/${videoId}`
      );
      setYtSyncState((prev) => ({
        ...prev,
        error: formatFriendlyFirestoreError(err, 'delete channel video'),
      }));
    }
  };

  // YouTube Data API v3 Sync with 30-minute Firestore cache & Daily Outlier Log persistence
  const handleSyncYouTube = useCallback(
    async (force = false) => {
      if (!user || ytSyncInFlightRef.current) return;

      const CACHE_TTL_MS = 30 * 60 * 1000;
      const cacheTimeMs = youtubeCache?.lastSyncedAt?.toMillis?.() ?? 0;
      const cacheIsFresh =
        cacheTimeMs > 0 && Date.now() - cacheTimeMs < CACHE_TTL_MS;
      const allChannelsSynced =
        channels.length > 0 &&
        channels.every((ch) => Boolean(ch.lastSyncedAt?.toMillis?.()));

      if (!force && channels.length > 0 && cacheIsFresh && allChannelsSynced) {
        return;
      }

      ytSyncInFlightRef.current = true;
      setYtSyncState((prev) => ({
        ...prev,
        syncing: true,
        error: null,
        quotaExceeded: false,
      }));

      try {
        const statusRes = await fetch('/api/youtube/status');
        if (statusRes.ok) {
          const statusData = (await statusRes.json()) as {
            configured?: boolean;
          };
          if (!statusData.configured) {
            setYtSyncState({
              syncing: false,
              apiKeyMissing: true,
              quotaExceeded: false,
              error: null,
            });
            return;
          }
        }

        if (channels.length === 0) {
          setYtSyncState({
            syncing: false,
            apiKeyMissing: false,
            quotaExceeded: false,
            error: null,
          });
          return;
        }

        const idToken = await user.getIdToken();
        const res = await fetch('/api/youtube/sync', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            channels: channels.map((c) => ({
              id: c.id,
              handle: c.handle,
              channelUrl: c.channelUrl,
              youtubeChannelId: c.youtubeChannelId,
              uploadsPlaylistId: c.uploadsPlaylistId,
            })),
          }),
        });

        const payload = (await res.json()) as {
          errorCode?: string;
          message?: string;
          channelUpdates?: Array<{
            channelDocId: string;
            youtubeChannelId: string;
            uploadsPlaylistId: string;
            channelName: string;
            thumbnailUrl: string;
            subscriberCount: number;
            subscribersHidden: boolean;
            totalVideos: number;
            averageViews: number;
          }>;
          recentVideos?: SyncedRecentVideo[];
        };

        if (!res.ok) {
          if (payload.errorCode === 'MISSING_YOUTUBE_API_KEY') {
            setYtSyncState({
              syncing: false,
              apiKeyMissing: true,
              quotaExceeded: false,
              error: null,
            });
            return;
          }
          if (payload.errorCode === 'QUOTA_EXCEEDED') {
            setYtSyncState({
              syncing: false,
              apiKeyMissing: false,
              quotaExceeded: true,
              error:
                payload.message ||
                'YouTube Data API daily quota exceeded. Cached data remains visible.',
            });
            return;
          }
          setYtSyncState({
            syncing: false,
            apiKeyMissing: false,
            quotaExceeded: false,
            error:
              payload.message || 'Unable to sync YouTube channel statistics.',
          });
          return;
        }

        const channelUpdates = payload.channelUpdates || [];
        let syncWriteError: string | null = null;

        for (const upd of channelUpdates) {
          const existingChannel = channels.find(
            (c) => c.id === upd.channelDocId
          );
          if (!existingChannel) continue;

          try {
            await updateDoc(doc(db, 'channels', upd.channelDocId), {
              channelName: (
                (upd.channelName || existingChannel.channelName || 'Channel').trim() ||
                'Channel'
              ).slice(0, SCHEMA_LIMITS.CHANNEL_NAME_MAX),
              youtubeChannelId: (upd.youtubeChannelId || '').slice(0, 128),
              uploadsPlaylistId: (upd.uploadsPlaylistId || '').slice(0, 128),
              thumbnailUrl: (upd.thumbnailUrl || '').slice(0, 500),
              subscriberCount: Math.min(
                2000000000,
                Math.max(0, Math.round(Number(upd.subscriberCount) || 0))
              ),
              subscribersHidden: Boolean(upd.subscribersHidden),
              totalVideos: Math.min(
                1000000,
                Math.max(0, Math.round(Number(upd.totalVideos) || 0))
              ),
              averageViews: Math.min(
                2000000000,
                Math.max(0, Math.round(Number(upd.averageViews) || 0))
              ),
              lastSyncedAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } catch (err) {
            if (!isFirestoreOfflineError(err)) {
              logFirestoreError(
                err,
                OperationType.UPDATE,
                `channels/${upd.channelDocId}`
              );
              syncWriteError = formatFriendlyFirestoreError(
                err,
                'save synced channel metadata'
              );
            }
          }
        }

        const sanitizedRecentVideos: SyncedRecentVideo[] = (
          payload.recentVideos || []
        )
          .slice(0, SCHEMA_LIMITS.SYNCED_VIDEOS_MAX)
          .filter((v) => v.videoId && v.channelDocId && v.videoUrl)
          .map((v) => ({
            videoId: (String(v.videoId).trim() || 'vid').slice(0, 64),
            channelDocId: (String(v.channelDocId).trim() || 'ch').slice(0, 128),
            channelName: (
              String(v.channelName || '').trim() || 'Channel'
            ).slice(0, 120),
            channelUrl: (
              String(v.channelUrl || '').trim() || 'https://www.youtube.com/'
            ).slice(0, 500),
            channelLogoUrl: String(v.channelLogoUrl || '').slice(0, 500),
            title: (String(v.title || '').trim() || 'Untitled Video').slice(
              0,
              240
            ),
            videoUrl: (
              String(v.videoUrl || '').trim() || 'https://www.youtube.com/'
            ).slice(0, 500),
            thumbnailUrl: String(v.thumbnailUrl || '').slice(0, 500),
            publishedAt: (
              String(v.publishedAt || '').trim() || new Date().toISOString()
            ).slice(0, 40),
            views: Math.max(0, Math.round(Number(v.views) || 0)),
            channelAvgViews: Math.max(
              0,
              Math.round(Number(v.channelAvgViews) || 0)
            ),
            outlierScore: Math.max(
              0,
              Math.round((Number(v.outlierScore) || 0) * 10) / 10
            ),
          }));

        const cacheRef = doc(db, 'youtubeCache', user.uid);
        try {
          const existingCacheSnap = await getDoc(cacheRef);
          if (existingCacheSnap.exists()) {
            await updateDoc(cacheRef, {
              recentVideos: sanitizedRecentVideos,
              lastSyncedAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          } else {
            await setDoc(cacheRef, {
              uid: user.uid,
              recentVideos: sanitizedRecentVideos,
              lastSyncedAt: serverTimestamp(),
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
          }
        } catch (err) {
          if (!isFirestoreOfflineError(err)) {
            logFirestoreError(
              err,
              OperationType.WRITE,
              `youtubeCache/${user.uid}`
            );
            syncWriteError = formatFriendlyFirestoreError(
              err,
              'save YouTube analytics cache'
            );
          }
        }

        // Save daily outlier results (>= 10x) to Firestore daily log
        const dateKey = getLocalDateKey();
        const logId = `${user.uid}_${dateKey}`.slice(0, 128);
        const logRef = doc(db, 'outlierLogs', logId);
        const todaysOutliers = sanitizedRecentVideos
          .filter((v) => v.outlierScore >= 10)
          .sort((a, b) => b.outlierScore - a.outlierScore);

        try {
          const existingLogSnap = await getDoc(logRef);
          const existingEntries: DailyOutlierLogEntry[] = existingLogSnap.exists()
            ? ((existingLogSnap.data() as DailyOutlierLog).entries ?? [])
            : [];

          if (todaysOutliers.length > 0 || existingLogSnap.exists()) {
            const entryByVideoId = new Map<string, DailyOutlierLogEntry>();
            for (const oldEntry of existingEntries) {
              if (!oldEntry?.videoId) continue;
              entryByVideoId.set(oldEntry.videoId, {
                videoId: (String(oldEntry.videoId).trim() || 'vid').slice(0, 64),
                title: (
                  String(oldEntry.title || '').trim() || 'Untitled Video'
                ).slice(0, 240),
                videoUrl: (
                  String(oldEntry.videoUrl || '').trim() ||
                  'https://www.youtube.com/'
                ).slice(0, 500),
                thumbnailUrl: String(oldEntry.thumbnailUrl || '').slice(0, 500),
                channelName: (
                  String(oldEntry.channelName || '').trim() || 'Channel'
                ).slice(0, 120),
                channelUrl: (
                  String(oldEntry.channelUrl || '').trim() ||
                  'https://www.youtube.com/'
                ).slice(0, 500),
                channelLogoUrl: String(oldEntry.channelLogoUrl || '').slice(
                  0,
                  500
                ),
                views: Math.max(0, Math.round(Number(oldEntry.views) || 0)),
                channelAvgViews: Math.max(
                  0,
                  Math.round(Number(oldEntry.channelAvgViews) || 0)
                ),
                score: Math.max(
                  0,
                  Math.round((Number(oldEntry.score) || 0) * 10) / 10
                ),
                publishedAt: (
                  String(oldEntry.publishedAt || '').trim() ||
                  new Date().toISOString()
                ).slice(0, 40),
                actedOn: Boolean(oldEntry.actedOn),
              });
            }
            for (const v of todaysOutliers) {
              const prev = entryByVideoId.get(v.videoId);
              entryByVideoId.set(v.videoId, {
                videoId: v.videoId,
                title: v.title,
                videoUrl: v.videoUrl,
                thumbnailUrl: v.thumbnailUrl,
                channelName: v.channelName,
                channelUrl: v.channelUrl,
                channelLogoUrl: v.channelLogoUrl,
                views: v.views,
                channelAvgViews: v.channelAvgViews,
                score: v.outlierScore,
                publishedAt: v.publishedAt,
                actedOn: prev?.actedOn ?? false,
              });
            }

            const mergedEntries = Array.from(entryByVideoId.values())
              .sort((a, b) => b.score - a.score)
              .slice(0, SCHEMA_LIMITS.OUTLIER_LOG_ENTRIES_MAX);

            if (existingLogSnap.exists()) {
              await updateDoc(logRef, {
                entries: mergedEntries,
                updatedAt: serverTimestamp(),
              });
            } else {
              await setDoc(logRef, {
                id: logId,
                ownerId: user.uid,
                dateKey,
                entries: mergedEntries,
                createdAt: serverTimestamp(),
                updatedAt: serverTimestamp(),
              });
            }
          }
        } catch (err) {
          if (!isFirestoreOfflineError(err)) {
            logFirestoreError(
              err,
              OperationType.WRITE,
              `outlierLogs/${logId}`
            );
            syncWriteError = formatFriendlyFirestoreError(
              err,
              'save daily outlier log'
            );
          }
        }

        setYtSyncState({
          syncing: false,
          apiKeyMissing: false,
          quotaExceeded: false,
          error: syncWriteError,
        });
      } catch (err) {
        setYtSyncState({
          syncing: false,
          apiKeyMissing: false,
          quotaExceeded: false,
          error: formatFriendlyFirestoreError(
            err,
            'sync YouTube channel data'
          ),
        });
      } finally {
        ytSyncInFlightRef.current = false;
      }
    },
    [user, channels, youtubeCache]
  );

  const handleToggleOutlierActed = async (logId: string, videoId: string) => {
    const targetLog = outlierLogs.find((l) => l.id === logId);
    if (!targetLog) return;
    const nextEntries = targetLog.entries.map((entry) =>
      entry.videoId === videoId ? { ...entry, actedOn: !entry.actedOn } : entry
    );
    try {
      await updateDoc(doc(db, 'outlierLogs', logId), {
        entries: nextEntries,
        updatedAt: serverTimestamp(),
      });
      playStudioTone(sfxEnabled, 660, 0.07);
    } catch (err) {
      logFirestoreError(err, OperationType.UPDATE, `outlierLogs/${logId}`);
      setYtSyncState((prev) => ({
        ...prev,
        error: formatFriendlyFirestoreError(err, 'update outlier status'),
      }));
    }
  };

  // Auto-refresh YouTube data when entering YouTube Tracker (respecting 30-minute Firestore cache)
  useEffect(() => {
    if (!authReady || !user || activeView !== 'youtube' || !youtubeCacheLoaded) {
      return;
    }
    void handleSyncYouTube(false);
  }, [authReady, user?.uid, activeView, youtubeCacheLoaded, channels.length, handleSyncYouTube]);

  if (!authReady) {
    return (
      <div className="min-h-screen bg-[#0B1229] flex flex-col items-center justify-center gap-4">
        <BrandEmblem size="lg" />
        <p className="text-sm font-medium text-[#C2C6D8]">
          Loading Harbor Work Studio...
        </p>
      </div>
    );
  }

  if (!user) {
    return (
      <AuthScreen
        sfxEnabled={sfxEnabled}
        onToggleSfx={() => void handleToggleSfx()}
      />
    );
  }

  const activeNotesCount = notes.filter((n) => !n.isArchived).length;
  const archivedNotesCount = notes.filter((n) => n.isArchived).length;
  const displayName =
    profile?.displayName ||
    user.displayName ||
    user.email?.split('@')[0] ||
    'Creator';

  const initials =
    displayName
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || 'HW';

  const viewTitleMap: Record<AppView, string> = {
    home: 'Studio Home',
    notepad: 'Colorful Notepad',
    prompts: 'Master Prompts',
    youtube: 'YouTube Tracker',
    downloader: 'Cobalt Downloader',
    styler: 'Prompt Styler',
    docs: 'Document Studio',
    srt: 'SRT Caption Lab',
    editor: 'VN Editor',
    aihub: 'AI Models Hub',
    archive: 'Archive',
  };

  const mobileNavTabs: { id: AppView; label: string; icon: typeof Home }[] = [
    { id: 'home', label: 'Home', icon: Home },
    { id: 'notepad', label: 'Notepad', icon: NotebookPen },
    { id: 'prompts', label: 'Prompts', icon: Zap },
    { id: 'downloader', label: 'Cobalt Downloader', icon: Download },
    { id: 'aihub', label: 'AI Hub', icon: Wand2 },
  ];

  const navigate = (v: AppView) => {
    setActiveView(v);
    setSelectedNoteId(null);
    if (typeof window !== 'undefined') {
      const targetPath = v === 'downloader' ? '/downloader' : '/';
      if (window.location.pathname !== targetPath) {
        window.history.pushState({}, '', targetPath);
      }
    }
    playStudioTone(sfxEnabled, 560, 0.06);
  };

  return (
    <div className="min-h-screen bg-[#0B1229] text-[#DCE1FF] flex">
      <Sidebar
        activeView={activeView}
        onSelectView={navigate}
        activeNotesCount={activeNotesCount}
        archivedNotesCount={archivedNotesCount}
        promptsCount={prompts.length}
        channelsCount={channels.length}
        userName={displayName}
        userEmail={user.email || ''}
        userPhoto={profile?.photoURL || user.photoURL || undefined}
        onSignOut={() => void signOut(auth)}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      <div className="flex-1 min-w-0 flex flex-col min-h-screen">
        {/* Top Studio Bar */}
        <header className="sticky top-0 z-30 bg-[#0B1229]/95 backdrop-blur border-b border-[#424656]/70 px-4 lg:px-8 h-14 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open navigation menu"
              className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg bg-[#181E36] border border-[#424656] text-[#DCE1FF]"
            >
              <Menu className="w-5 h-5" />
            </button>
            <span className="font-display font-bold text-lg text-[#DCE1FF] truncate">
              {viewTitleMap[activeView]}
            </span>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => void handleToggleSfx()}
              aria-pressed={sfxEnabled}
              aria-label="Toggle studio sound effects"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#181E36] border border-[#424656] text-[#C2C6D8] text-xs font-semibold hover:border-[#8C90A1] hover:text-[#DCE1FF] transition-colors whitespace-nowrap"
            >
              {sfxEnabled ? (
                <Volume2 className="w-4 h-4 text-[#B3C5FF]" />
              ) : (
                <VolumeX className="w-4 h-4 text-[#8C90A1]" />
              )}
              <span className="hidden sm:inline">SFX</span>
            </button>

            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              title={displayName}
              className="lg:hidden w-9 h-9 rounded-full bg-[#0066FF] text-[#F8F7FF] flex items-center justify-center text-xs font-semibold"
            >
              {initials}
            </button>
          </div>
        </header>

        {/* Main Workspace Content */}
        <main className="flex-1 w-full max-w-[1280px] mx-auto px-4 py-6 lg:px-8 lg:py-8">
          {syncOffline && (
            <div
              role="status"
              className="mb-5 rounded-xl bg-[#222941] border border-[#FE9400]/60 px-4 py-2.5 flex items-center justify-between gap-3 text-xs text-[#DCE1FF]"
            >
              <span>
                Connecting to Cloud Firestore... Changes will sync automatically
                once the connection is restored.
              </span>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="font-semibold text-[#FFBC7C] hover:underline whitespace-nowrap"
              >
                Retry
              </button>
            </div>
          )}
          {activeView === 'home' && (
            <HomeDashboard
              userName={displayName}
              notes={notes}
              prompts={prompts}
              channels={channels}
              onNavigate={navigate}
              onCreateNoteAndOpen={async () => {
                const newId = await handleCreateNote();
                if (newId) {
                  setSelectedNoteId(newId);
                  setActiveView('notepad');
                }
              }}
              onOpenNote={(noteId) => {
                setSelectedNoteId(noteId);
                setActiveView('notepad');
              }}
              onOpenNewPrompt={() => {
                setForceOpenPromptForm(true);
                setActiveView('prompts');
              }}
              onCopyPrompt={handleCopyPrompt}
            />
          )}

          {(activeView === 'notepad' ||
            activeView === 'archive' ||
            activeView === 'docs') && (
            <ColorfulNotepad
              mode={activeView}
              notes={notes}
              selectedNoteId={selectedNoteId}
              onSelectNote={setSelectedNoteId}
              onCreateNote={handleCreateNote}
              onUpdateNote={handleUpdateNote}
              onDeleteNote={handleDeleteNote}
            />
          )}

          {(activeView === 'prompts' || activeView === 'styler') && (
            <MasterPrompts
              mode={activeView}
              prompts={prompts}
              forceOpenForm={forceOpenPromptForm}
              onConsumeForceOpen={() => setForceOpenPromptForm(false)}
              onCreatePrompt={handleCreatePrompt}
              onUpdatePrompt={handleUpdatePrompt}
              onDeletePrompt={handleDeletePrompt}
              onCopyPrompt={handleCopyPrompt}
              onPlayCopyTone={() => playStudioTone(sfxEnabled, 780, 0.09)}
              sharedStyleText={sharedImageStyle}
              onChangeSharedStyleText={setSharedImageStyle}
              sharedNegativePrompt={sharedNegativePrompt}
              onChangeSharedNegativePrompt={(val) => {
                setEditedStylerNegative(true);
                setSharedNegativePrompt(val);
              }}
            />
          )}

          {activeView === 'youtube' && (
            <YouTubeTracker
              channels={channels}
              activeChannelId={activeChannelId}
              onSelectChannel={setSelectedChannelId}
              videos={channelVideos}
              recentVideos={youtubeCache?.recentVideos || []}
              lastSyncedAtMs={youtubeCache?.lastSyncedAt?.toMillis?.() ?? null}
              outlierLogs={outlierLogs}
              syncState={ytSyncState}
              onRefreshYouTube={() => void handleSyncYouTube(true)}
              onToggleOutlierActed={handleToggleOutlierActed}
              savedYouTubeEmail={profile?.youtubeAuthEmail}
              savedYouTubeAccounts={profile?.youtubeAccounts}
              onSaveYouTubeSettings={handleSaveYouTubeSettings}
              onCreateChannel={handleCreateChannel}
              onUpdateChannel={handleUpdateChannel}
              onDeleteChannel={handleDeleteChannel}
              onAddVideo={handleAddChannelVideo}
              onToggleWatchedVideo={handleToggleWatchedVideo}
              onDeleteVideo={handleDeleteChannelVideo}
              onPlayCopyTone={() => playStudioTone(sfxEnabled, 760, 0.08)}
            />
          )}

          {activeView === 'downloader' && (
            <MediaDownloaderView
              onBackHome={() => navigate('home')}
              onPlayTone={() => playStudioTone(sfxEnabled, 740, 0.08)}
            />
          )}

          {activeView === 'srt' && (
            <SrtCaptionLabView
              notes={notes}
              colabPrompts={colabPrompts}
              onCreateColabPrompt={handleCreateColabPrompt}
              onUpdateColabPrompt={handleUpdateColabPrompt}
              onDeleteColabPrompt={handleDeleteColabPrompt}
              onCopyColabPrompt={handleCopyColabPrompt}
              markdownDocs={markdownDocs}
              onCreateMarkdownDoc={handleCreateMarkdownDoc}
              onUpdateMarkdownDoc={handleUpdateMarkdownDoc}
              onDeleteMarkdownDoc={handleDeleteMarkdownDoc}
              onCopyMarkdownDoc={handleCopyMarkdownDoc}
              onPlayTone={() => playStudioTone(sfxEnabled, 740, 0.08)}
            />
          )}

          {activeView === 'editor' && (
            <VnVideoEditorView
              onPlayTone={() => playStudioTone(sfxEnabled, 740, 0.08)}
            />
          )}

          {activeView === 'aihub' && (
            <AiHubView
              prompts={prompts}
              savedYouTubeEmail={profile?.youtubeAuthEmail}
              savedYouTubeAccounts={profile?.youtubeAccounts}
              onSaveYouTubeSettings={handleSaveYouTubeSettings}
              preferredChatModel={
                profile?.geminiChatModel || profile?.geminiModel
              }
              preferredVoiceModel={profile?.geminiVoiceModel}
              preferredImageModel={profile?.geminiImageModel}
              onSaveGeminiTabModel={handleSaveGeminiTabModel}
              geminiTierMap={profile?.geminiTierMap}
              onSaveGeminiTierMap={handleSaveGeminiTierMap}
              geminiChats={geminiChats}
              onLoadGeminiChatMessages={handleLoadGeminiChatMessages}
              onSaveGeminiChatTurn={handleSaveGeminiChatTurn}
              onRenameGeminiChat={handleRenameGeminiChat}
              onDeleteGeminiChat={handleDeleteGeminiChat}
              geminiVoices={geminiVoices}
              onSaveGeminiVoice={handleSaveGeminiVoice}
              onRenameGeminiVoice={handleRenameGeminiVoice}
              onDeleteGeminiVoice={handleDeleteGeminiVoice}
              claudeDefaultEmail={profile?.claudeDefaultEmail}
              claudeCodeDefaultEmail={profile?.claudeCodeDefaultEmail}
              chatgptDefaultEmail={profile?.chatgptDefaultEmail}
              onSaveProviderAccountSettings={handleSaveProviderAccountSettings}
              preferredClaudeModel={profile?.claudeChatModel}
              onSaveClaudeModel={(modelId) =>
                handleSaveProviderModelField('claudeChatModel', modelId)
              }
              claudeTierMap={profile?.claudeTierMap}
              onSaveClaudeTierMap={(nextMap) =>
                handleSaveProviderTierMap('claudeTierMap', nextMap)
              }
              preferredOpenAiChatModel={profile?.openaiChatModel}
              preferredOpenAiVoiceModel={profile?.openaiVoiceModel}
              preferredOpenAiImageModel={profile?.openaiImageModel}
              onSaveOpenAiTabModel={handleSaveOpenAiTabModel}
              openaiTierMap={profile?.openaiTierMap}
              onSaveOpenAiTierMap={(nextMap) =>
                handleSaveProviderTierMap('openaiTierMap', nextMap)
              }
              providerChats={providerChats}
              onLoadProviderChatMessages={handleLoadProviderChatMessages}
              onSaveProviderChatTurn={handleSaveProviderChatTurn}
              onRenameProviderChat={handleRenameProviderChat}
              onDeleteProviderChat={handleDeleteProviderChat}
              openaiVoices={openaiVoices}
              onSaveOpenAiVoice={handleSaveOpenAiVoice}
              onRenameOpenAiVoice={handleRenameOpenAiVoice}
              onDeleteOpenAiVoice={handleDeleteOpenAiVoice}
              claudeCodeCommands={claudeCodeCommands}
              onCreateClaudeCodeCommand={handleCreateClaudeCodeCommand}
              onUpdateClaudeCodeCommand={handleUpdateClaudeCodeCommand}
              onDeleteClaudeCodeCommand={handleDeleteClaudeCodeCommand}
              onCopyClaudeCodeCommand={handleCopyClaudeCodeCommand}
              sharedImageStyle={sharedImageStyle}
              sharedNegativePrompt={(() => {
                if (editedStylerNegative) return sharedNegativePrompt;
                const latestImagePrompt = prompts.find(
                  (p) => p.category === 'Image Gen' && /--no\s+/i.test(p.promptText)
                );
                if (latestImagePrompt) {
                  const match = latestImagePrompt.promptText.match(/--no\s+(.+)$/i);
                  if (match?.[1]?.trim()) return match[1].trim();
                }
                return sharedNegativePrompt;
              })()}
              onPlayTone={() => playStudioTone(sfxEnabled, 760, 0.08)}
            />
          )}
        </main>

        {/* Sticky Mobile Bottom Navigation */}
        <nav
          aria-label="Mobile studio navigation"
          className="lg:hidden sticky bottom-0 z-20 bg-[#060D24] border-t border-[#424656] px-2 py-2 grid grid-cols-5"
        >
          {mobileNavTabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeView === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => navigate(tab.id)}
                className={`flex flex-col items-center gap-1 py-0.5 text-[11px] font-semibold transition-colors ${
                  active ? 'text-[#B3C5FF]' : 'text-[#C2C6D8]'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span className="truncate">{tab.label}</span>
              </button>
            );
          })}
        </nav>
      </div>
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <HarborStudioApp />
    </ErrorBoundary>
  );
}
