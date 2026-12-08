import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import ReactMarkdown, { defaultUrlTransform } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  History,
  Image as ImageIcon,
  ImagePlus,
  KeyRound,
  Loader2,
  MessageSquare,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../lib/firebase';
import {
  filterModelsForTab,
  OFFLINE_FALLBACK_MODELS,
  pickDefaultModelForTab,
} from '../lib/geminiTierMapping';

const EMPTY_TIER_MAP: Record<string, GeminiModelTier> = {};
import { GeminiAccountBar } from './GeminiAccountBar';
import { GeminiImagesTab } from './GeminiImagesTab';
import { GeminiModelBar } from './GeminiModelBar';
import { GeminiVoiceTab } from './GeminiVoiceTab';
import { SavedAccountsModal } from './SavedAccountsModal';
import {
  generateFirestoreId,
  SCHEMA_LIMITS,
  type GeminiChat,
  type GeminiChatMessage,
  type GeminiModelOption,
  type GeminiModelTier,
  type GeminiTabType,
  type GeminiVoiceItem,
  type YouTubeAccountPreset,
} from '../types';

const MAX_IMAGE_BYTES = 6 * 1024 * 1024; // 6 MB

interface PendingImage {
  name: string;
  mimeType: string;
  base64Data: string;
  previewDataUrl: string;
}

interface LocalChatMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  hasImage: boolean;
  attachmentName?: string;
  imagePreviewUrl?: string;
  imageBase64?: string;
  imageMimeType?: string;
}

function extractNodeText(node: React.ReactNode): string {
  if (typeof node === 'string' || typeof node === 'number') {
    return String(node);
  }
  if (Array.isArray(node)) {
    return node.map(extractNodeText).join('');
  }
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractNodeText(node.props.children);
  }
  return '';
}

function extractCodeLanguage(node: React.ReactNode): string {
  if (React.isValidElement<{ className?: string }>(node)) {
    const cls = node.props.className || '';
    const match = cls.match(/language-([a-zA-Z0-9_+\-]+)/);
    if (match?.[1]) return match[1];
  }
  return 'code';
}

function MarkdownCodeBlock({
  children,
  onCopy,
}: {
  children: React.ReactNode;
  onCopy: (codeText: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const lang = extractCodeLanguage(children);
  const rawCode = extractNodeText(children).replace(/\n$/, '');

  const handleCopy = () => {
    onCopy(rawCode);
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="my-3 rounded-xl overflow-hidden border border-[#424656] bg-[#060D24]">
      <div className="flex items-center justify-between gap-2 px-3 py-1.5 bg-[#141A32] border-b border-[#424656]/80">
        <span className="font-mono-studio text-[11px] font-semibold uppercase tracking-wider text-[#8C90A1]">
          {lang}
        </span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#181E36] border border-[#424656] hover:border-[#B3C5FF] text-[11px] font-semibold text-[#B3C5FF]"
        >
          {copied ? (
            <>
              <Check className="w-3 h-3 text-[#22C55E]" />
              <span className="text-[#7CE8A8]">Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-3 h-3" />
              <span>Copy</span>
            </>
          )}
        </button>
      </div>
      <pre className="w-full overflow-x-auto p-3.5 font-mono-studio text-[13px] leading-[1.6] text-[#DCE1FF] select-text">
        {children}
      </pre>
    </div>
  );
}

interface GeminiChatPanelProps {
  savedDefaultEmail?: string;
  savedAccounts?: YouTubeAccountPreset[];
  onSaveYouTubeSettings: (payload: {
    youtubeAuthEmail?: string | null;
    youtubeAccounts?: YouTubeAccountPreset[];
  }) => Promise<void>;
  preferredChatModel?: string;
  preferredVoiceModel?: string;
  preferredImageModel?: string;
  onSaveTabModel: (tab: GeminiTabType, modelId: string) => Promise<void>;
  geminiTierMap?: Record<string, GeminiModelTier>;
  onSaveGeminiTierMap: (
    nextMap: Record<string, GeminiModelTier>
  ) => Promise<void>;
  savedChats: GeminiChat[];
  onLoadChatMessages: (chatId: string) => Promise<GeminiChatMessage[]>;
  onSaveChatTurn: (params: {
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
  }) => Promise<string | null>;
  onRenameChat: (chatId: string, newTitle: string) => Promise<void>;
  onDeleteChat: (chatId: string) => Promise<void>;
  savedVoices: GeminiVoiceItem[];
  onSaveVoiceItem: (params: {
    id: string;
    title: string;
    text: string;
    voiceName: string;
    styleInstruction: string;
    model: string;
    audioStoredInDb: boolean;
    audioBase64?: string;
    durationSec: number;
  }) => Promise<void>;
  onRenameVoiceItem: (voiceId: string, newTitle: string) => Promise<void>;
  onDeleteVoiceItem: (voiceId: string) => Promise<void>;
  sharedImageStyle: string;
  sharedNegativePrompt: string;
  onPlayTone?: () => void;
  onNotify: (msg: string) => void;
}

export function GeminiChatPanel({
  savedDefaultEmail,
  savedAccounts,
  onSaveYouTubeSettings,
  preferredChatModel,
  preferredVoiceModel,
  preferredImageModel,
  onSaveTabModel,
  geminiTierMap = EMPTY_TIER_MAP,
  onSaveGeminiTierMap,
  savedChats,
  onLoadChatMessages,
  onSaveChatTurn,
  onRenameChat,
  onDeleteChat,
  savedVoices,
  onSaveVoiceItem,
  onRenameVoiceItem,
  onDeleteVoiceItem,
  sharedImageStyle,
  sharedNegativePrompt,
  onPlayTone,
  onNotify,
}: GeminiChatPanelProps) {
  // Active Gemini mode tab
  const [geminiTab, setGeminiTab] = useState<GeminiTabType>('chat');

  // Saved Google accounts optimistic state
  const derivedAccounts = useMemo<YouTubeAccountPreset[]>(() => {
    if (savedAccounts && savedAccounts.length > 0) return savedAccounts;
    if (savedDefaultEmail) {
      return [
        {
          id: 'ytacc_default',
          name: savedDefaultEmail.split('@')[0] || 'Default Account',
          email: savedDefaultEmail,
        },
      ];
    }
    return [];
  }, [savedAccounts, savedDefaultEmail]);

  const [optimisticAccounts, setOptimisticAccounts] =
    useState<YouTubeAccountPreset[]>(derivedAccounts);
  const [optimisticDefaultEmail, setOptimisticDefaultEmail] = useState<
    string | null
  >(savedDefaultEmail ?? null);
  const [accountModalOpen, setAccountModalOpen] = useState(false);

  useEffect(() => {
    setOptimisticAccounts(derivedAccounts);
  }, [derivedAccounts]);

  useEffect(() => {
    setOptimisticDefaultEmail(savedDefaultEmail ?? null);
  }, [savedDefaultEmail]);

  // Dynamic model list state (shared across Chat, Voice, Images)
  const [models, setModels] = useState<GeminiModelOption[]>([]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [apiKeyMissing, setApiKeyMissing] = useState(false);
  const [isOfflineFallback, setIsOfflineFallback] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [authReadyUid, setAuthReadyUid] = useState<string | null>(
    auth.currentUser?.uid ?? null
  );

  const [selectedChatModel, setSelectedChatModel] = useState<string>(
    preferredChatModel || ''
  );
  const [selectedVoiceModel, setSelectedVoiceModel] = useState<string>(
    preferredVoiceModel || ''
  );
  const [selectedImageModel, setSelectedImageModel] = useState<string>(
    preferredImageModel || ''
  );

  const userChoseChatRef = useRef(false);
  const userChoseVoiceRef = useRef(false);
  const userChoseImageRef = useRef(false);

  // Refs for latest preferences so fetchModels never re-triggers in a render loop
  const preferredChatRef = useRef(preferredChatModel);
  const preferredVoiceRef = useRef(preferredVoiceModel);
  const preferredImageRef = useRef(preferredImageModel);
  const tierMapRef = useRef(geminiTierMap);
  const fetchSeqRef = useRef(0);

  useEffect(() => {
    preferredChatRef.current = preferredChatModel;
  }, [preferredChatModel]);
  useEffect(() => {
    preferredVoiceRef.current = preferredVoiceModel;
  }, [preferredVoiceModel]);
  useEffect(() => {
    preferredImageRef.current = preferredImageModel;
  }, [preferredImageModel]);
  useEffect(() => {
    tierMapRef.current = geminiTierMap;
  }, [geminiTierMap]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setAuthReadyUid(u?.uid ?? null);
    });
    return unsub;
  }, []);

  // Chat Settings (System instruction + Temperature)
  const [showSettings, setShowSettings] = useState(false);
  const [systemInstruction, setSystemInstruction] = useState('');
  const [temperature, setTemperature] = useState<number>(0.7);

  // Chat state
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<LocalChatMessage[]>([]);
  const [promptInput, setPromptInput] = useState('');
  const [pendingImage, setPendingImage] = useState<PendingImage | null>(null);
  const [streaming, setStreaming] = useState(false);
  const [streamingReplyId, setStreamingReplyId] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [loadingChatId, setLoadingChatId] = useState<string | null>(null);
  const [copiedReplyId, setCopiedReplyId] = useState<string | null>(null);

  // History panel state
  const [showHistory, setShowHistory] = useState(false);
  const [renamingChatId, setRenamingChatId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [savingRename, setSavingRename] = useState(false);
  const [confirmDeleteChatId, setConfirmDeleteChatId] = useState<string | null>(
    null
  );
  const [deletingChatId, setDeletingChatId] = useState<string | null>(null);

  const abortControllerRef = useRef<AbortController | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  const applyFallbackModels = useCallback((errorMessage: string | null) => {
    setModels(OFFLINE_FALLBACK_MODELS);
    setIsOfflineFallback(true);
    setModelError(errorMessage);
    const tMap = tierMapRef.current;

    if (!userChoseChatRef.current) {
      setSelectedChatModel(
        pickDefaultModelForTab(
          OFFLINE_FALLBACK_MODELS,
          'chat',
          preferredChatRef.current,
          tMap
        )
      );
    }
    if (!userChoseVoiceRef.current) {
      setSelectedVoiceModel(
        pickDefaultModelForTab(
          OFFLINE_FALLBACK_MODELS,
          'voice',
          preferredVoiceRef.current,
          tMap
        )
      );
    }
    if (!userChoseImageRef.current) {
      setSelectedImageModel(
        pickDefaultModelForTab(
          OFFLINE_FALLBACK_MODELS,
          'images',
          preferredImageRef.current,
          tMap
        )
      );
    }
  }, []);

  const fetchModels = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    const currentUser = auth.currentUser;
    if (!currentUser) {
      applyFallbackModels(
        'Please sign in with Google to load your live Gemini model list. Showing offline list.'
      );
      setModelsLoading(false);
      return;
    }

    setModelsLoading(true);
    setModelError(null);
    setApiKeyMissing(false);
    setIsOfflineFallback(false);

    const timeoutController = new AbortController();
    const timeoutId = window.setTimeout(() => {
      timeoutController.abort();
    }, 10000);

    try {
      const idToken = await currentUser.getIdToken();
      if (seq !== fetchSeqRef.current) return;

      const res = await fetch('/api/gemini/models', {
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
        signal: timeoutController.signal,
      });

      if (seq !== fetchSeqRef.current) return;

      let payload: {
        errorCode?: string;
        message?: string;
        models?: GeminiModelOption[];
        defaultModels?: Partial<Record<GeminiTabType, string | null>>;
      } = {};

      try {
        payload = (await res.json()) as typeof payload;
      } catch {
        payload = {};
      }

      if (!res.ok) {
        if (payload.errorCode === 'MISSING_GEMINI_API_KEY') {
          setApiKeyMissing(true);
          applyFallbackModels(null);
          return;
        }
        applyFallbackModels(
          payload.message ||
            'Could not load live Gemini models. Showing offline list — tap Retry to reload.'
        );
        return;
      }

      const fetched = Array.isArray(payload.models) ? payload.models : [];
      setModels(fetched);
      setIsOfflineFallback(false);
      setModelError(null);

      const tMap = tierMapRef.current;
      if (!userChoseChatRef.current) {
        setSelectedChatModel(
          pickDefaultModelForTab(
            fetched,
            'chat',
            preferredChatRef.current,
            tMap
          ) ||
            payload.defaultModels?.chat ||
            ''
        );
      }
      if (!userChoseVoiceRef.current) {
        setSelectedVoiceModel(
          pickDefaultModelForTab(
            fetched,
            'voice',
            preferredVoiceRef.current,
            tMap
          ) ||
            payload.defaultModels?.voice ||
            ''
        );
      }
      if (!userChoseImageRef.current) {
        setSelectedImageModel(
          pickDefaultModelForTab(
            fetched,
            'images',
            preferredImageRef.current,
            tMap
          ) ||
            payload.defaultModels?.images ||
            ''
        );
      }
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      const isTimeout = (err as { name?: string })?.name === 'AbortError';
      applyFallbackModels(
        isTimeout
          ? 'Loading Gemini models timed out after 10 seconds. Showing offline list — tap Retry.'
          : 'Could not reach the server to load Gemini models. Showing offline list — tap Retry.'
      );
    } finally {
      window.clearTimeout(timeoutId);
      if (seq === fetchSeqRef.current) {
        setModelsLoading(false);
      }
    }
  }, [applyFallbackModels]);

  useEffect(() => {
    void fetchModels();
  }, [fetchModels, authReadyUid]);

  const chatModels = useMemo(
    () => filterModelsForTab(models, 'chat'),
    [models]
  );
  const voiceModels = useMemo(
    () => filterModelsForTab(models, 'voice'),
    [models]
  );
  const imageModels = useMemo(
    () => filterModelsForTab(models, 'images'),
    [models]
  );

  // Sync saved Firestore preferences if profile finishes loading after models fetch
  useEffect(() => {
    if (
      !userChoseChatRef.current &&
      preferredChatModel &&
      chatModels.some((m) => m.id === preferredChatModel)
    ) {
      setSelectedChatModel(preferredChatModel);
    }
  }, [preferredChatModel, chatModels]);

  useEffect(() => {
    if (
      !userChoseVoiceRef.current &&
      preferredVoiceModel &&
      voiceModels.some((m) => m.id === preferredVoiceModel)
    ) {
      setSelectedVoiceModel(preferredVoiceModel);
    }
  }, [preferredVoiceModel, voiceModels]);

  useEffect(() => {
    if (
      !userChoseImageRef.current &&
      preferredImageModel &&
      imageModels.some((m) => m.id === preferredImageModel)
    ) {
      setSelectedImageModel(preferredImageModel);
    }
  }, [preferredImageModel, imageModels]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (geminiTab === 'chat' && messages.length > 0) {
      messagesEndRef.current?.scrollIntoView({
        behavior: streaming ? 'auto' : 'smooth',
        block: 'nearest',
      });
    }
  }, [geminiTab, messages.length, streaming]);

  const handleSelectDefaultAndOpen = async (account: YouTubeAccountPreset) => {
    const prevDefault = optimisticDefaultEmail;
    setOptimisticDefaultEmail(account.email);
    try {
      await onSaveYouTubeSettings({
        youtubeAuthEmail: account.email,
        youtubeAccounts: optimisticAccounts,
      });
      onNotify(`Default set to ${account.email}`);
    } catch {
      setOptimisticDefaultEmail(prevDefault);
      onNotify('Opened Gemini in Chrome, but could not save default account.');
    }
  };

  const handleChatModelChange = (nextId: string) => {
    userChoseChatRef.current = true;
    setSelectedChatModel(nextId);
    setChatError(null);
    void onSaveTabModel('chat', nextId);
  };

  const handleVoiceModelChange = (nextId: string) => {
    userChoseVoiceRef.current = true;
    setSelectedVoiceModel(nextId);
    void onSaveTabModel('voice', nextId);
  };

  const handleImageModelChange = (nextId: string) => {
    userChoseImageRef.current = true;
    setSelectedImageModel(nextId);
    void onSaveTabModel('images', nextId);
  };

  const copyText = async (text: string, replyId?: string) => {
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
    onPlayTone?.();
    onNotify('Copied');
    if (replyId) {
      setCopiedReplyId(replyId);
      window.setTimeout(() => {
        setCopiedReplyId((curr) => (curr === replyId ? null : curr));
      }, 1500);
    }
  };

  const handleNewChat = () => {
    if (streaming) {
      abortControllerRef.current?.abort();
      abortControllerRef.current = null;
      setStreaming(false);
      setStreamingReplyId(null);
    }
    setActiveChatId(null);
    setMessages([]);
    setPromptInput('');
    setPendingImage(null);
    setChatError(null);
    onPlayTone?.();
  };

  const handleStopGeneration = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setStreaming(false);
    setStreamingReplyId(null);
  };

  const handleImagePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setChatError(null);
    if (!file.type.startsWith('image/')) {
      setChatError(
        'Only image files (PNG, JPG, WebP, GIF) can be attached to Gemini chat.'
      );
      return;
    }
    if (file.size === 0) {
      setChatError('The selected image file is empty.');
      return;
    }
    if (file.size > MAX_IMAGE_BYTES) {
      setChatError('Image is too large. Please choose an image under 6 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = dataUrl.indexOf(',');
      if (!dataUrl || commaIdx < 0) {
        setChatError('Could not read the selected image.');
        return;
      }
      const base64Data = dataUrl.slice(commaIdx + 1);
      setPendingImage({
        name: file.name.slice(0, 120),
        mimeType: file.type || 'image/png',
        base64Data,
        previewDataUrl: dataUrl,
      });
    };
    reader.onerror = () => {
      setChatError('Failed to read the selected image from your device.');
    };
    reader.readAsDataURL(file);
  };

  const handleSend = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (streaming) return;

    const cleanPrompt = promptInput.trim();
    if (!cleanPrompt && !pendingImage) return;
    if (!selectedChatModel) {
      setChatError(
        apiKeyMissing
          ? 'Add GEMINI_API_KEY in Settings -> Secrets first, then retry.'
          : 'Please select a Gemini model above first.'
      );
      return;
    }

    const currentUser = auth.currentUser;
    if (!currentUser) {
      setChatError('Please sign in with Google to chat with Gemini.');
      return;
    }

    setChatError(null);

    const userMsgId = generateFirestoreId('gmsg');
    const modelMsgId = generateFirestoreId('gmsg');
    const attached = pendingImage;

    const userTurn: LocalChatMessage = {
      id: userMsgId,
      role: 'user',
      text: cleanPrompt,
      hasImage: Boolean(attached),
      attachmentName: attached?.name,
      imagePreviewUrl: attached?.previewDataUrl,
      imageBase64: attached?.base64Data,
      imageMimeType: attached?.mimeType,
    };

    const placeholderModelTurn: LocalChatMessage = {
      id: modelMsgId,
      role: 'model',
      text: '',
      hasImage: false,
    };

    const nextHistory = [...messages, userTurn];
    const orderBase = messages.length;
    setMessages([...nextHistory, placeholderModelTurn]);
    setPromptInput('');
    setPendingImage(null);
    setStreaming(true);
    setStreamingReplyId(modelMsgId);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    let accumulatedText = '';
    let streamErrored = false;

    try {
      const idToken = await currentUser.getIdToken();
      const apiMessages = nextHistory.map((m) => ({
        role: m.role,
        text:
          m.text ||
          (m.hasImage && !m.imageBase64 ? '[Image previously attached]' : ''),
        ...(m.imageBase64 && m.imageMimeType
          ? {
              images: [
                {
                  mimeType: m.imageMimeType,
                  data: m.imageBase64,
                },
              ],
            }
          : {}),
      }));

      const res = await fetch('/api/gemini/chat', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        signal: controller.signal,
        body: JSON.stringify({
          model: selectedChatModel,
          systemInstruction: systemInstruction.trim() || undefined,
          temperature,
          messages: apiMessages,
        }),
      });

      const contentType = res.headers.get('content-type') || '';
      if (!res.ok || !contentType.includes('text/event-stream')) {
        let errMessage = 'Gemini could not reply right now. Please try again.';
        let errCode = '';
        try {
          const errPayload = (await res.json()) as {
            errorCode?: string;
            message?: string;
          };
          if (errPayload.message) errMessage = errPayload.message;
          if (errPayload.errorCode) errCode = errPayload.errorCode;
        } catch {
          // Non-JSON response
        }
        if (errCode === 'MISSING_GEMINI_API_KEY') {
          setApiKeyMissing(true);
        }
        streamErrored = true;
        setChatError(errMessage);
        setMessages((prev) => prev.filter((m) => m.id !== modelMsgId));
        return;
      }

      const reader = res.body?.getReader();
      if (!reader) {
        throw new Error('Streaming unavailable in this browser.');
      }

      const decoder = new TextDecoder();
      let buffer = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const events = buffer.split('\n\n');
        buffer = events.pop() || '';

        for (const evt of events) {
          const dataLines = evt
            .split('\n')
            .filter((line) => line.startsWith('data:'))
            .map((line) => line.slice(5).trim());
          if (dataLines.length === 0) continue;

          const jsonText = dataLines.join('\n');
          try {
            const parsed = JSON.parse(jsonText) as {
              type?: string;
              text?: string;
              errorCode?: string;
              message?: string;
            };
            if (parsed.type === 'chunk' && typeof parsed.text === 'string') {
              accumulatedText += parsed.text;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === modelMsgId ? { ...m, text: accumulatedText } : m
                )
              );
            } else if (parsed.type === 'error') {
              streamErrored = true;
              if (parsed.errorCode === 'MISSING_GEMINI_API_KEY') {
                setApiKeyMissing(true);
              }
              setChatError(
                parsed.message ||
                  'Gemini stopped generating due to an error. Please try again.'
              );
            }
          } catch {
            // Ignore malformed keepalive lines
          }
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') {
        // User stopped generation; keep whatever streamed so far
      } else {
        streamErrored = true;
        setChatError(
          'Connection interrupted while streaming from Gemini. Please try again.'
        );
      }
    } finally {
      abortControllerRef.current = null;
      setStreaming(false);
      setStreamingReplyId(null);

      if (!accumulatedText.trim() && streamErrored) {
        setMessages((prev) => prev.filter((m) => m.id !== modelMsgId));
      } else if (accumulatedText.trim().length > 0) {
        onPlayTone?.();
        const titleSource = cleanPrompt || attached?.name || 'Image chat';
        try {
          const savedId = await onSaveChatTurn({
            existingChatId: activeChatId,
            titleSuggestion: titleSource,
            model: selectedChatModel,
            systemInstruction: systemInstruction.trim(),
            temperature,
            userMessage: {
              id: userMsgId,
              text: cleanPrompt,
              hasImage: Boolean(attached),
              attachmentName: attached?.name,
              orderIndex: orderBase,
            },
            modelMessage: {
              id: modelMsgId,
              text: accumulatedText,
              orderIndex: orderBase + 1,
            },
          });
          if (savedId && !activeChatId) {
            setActiveChatId(savedId);
          }
        } catch (saveErr) {
          setChatError(
            saveErr instanceof Error
              ? saveErr.message
              : 'Reply arrived, but saving chat history failed.'
          );
        }
      } else {
        setMessages((prev) => prev.filter((m) => m.id !== modelMsgId));
      }
    }
  };

  const handleOpenSavedChat = async (chat: GeminiChat) => {
    if (streaming) {
      handleStopGeneration();
    }
    setLoadingChatId(chat.id);
    setChatError(null);
    try {
      const loaded = await onLoadChatMessages(chat.id);
      setActiveChatId(chat.id);
      setMessages(
        loaded.map((m) => ({
          id: m.id,
          role: m.role,
          text: m.text,
          hasImage: m.hasImage,
          attachmentName: m.attachmentName,
        }))
      );
      if (chat.model && chatModels.some((m) => m.id === chat.model)) {
        userChoseChatRef.current = true;
        setSelectedChatModel(chat.model);
      }
      setSystemInstruction(chat.systemInstruction || '');
      if (typeof chat.temperature === 'number') {
        setTemperature(chat.temperature);
      }
      setShowHistory(false);
      onPlayTone?.();
    } catch (err) {
      setChatError(
        err instanceof Error
          ? err.message
          : 'Could not load that saved chat.'
      );
    } finally {
      setLoadingChatId(null);
    }
  };

  const handleSubmitRename = async (chatId: string) => {
    const clean = renameValue.trim();
    if (!clean) return;
    setSavingRename(true);
    setChatError(null);
    try {
      await onRenameChat(chatId, clean);
      setRenamingChatId(null);
      setRenameValue('');
      onNotify('Chat renamed');
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : 'Could not rename chat.'
      );
    } finally {
      setSavingRename(false);
    }
  };

  const handleConfirmDeleteChat = async (chatId: string) => {
    setDeletingChatId(chatId);
    setChatError(null);
    try {
      await onDeleteChat(chatId);
      setConfirmDeleteChatId(null);
      if (activeChatId === chatId) {
        setActiveChatId(null);
        setMessages([]);
      }
      onNotify('Chat deleted');
    } catch (err) {
      setChatError(
        err instanceof Error ? err.message : 'Could not delete chat.'
      );
    } finally {
      setDeletingChatId(null);
    }
  };

  return (
    <section
      aria-labelledby="gemini-section-heading"
      className="rounded-xl bg-[#181E36] border border-[#424656] p-4 sm:p-5 flex flex-col gap-4"
    >
      {/* Clean Gemini Title Row */}
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#0066FF]/20 border border-[#0066FF]/50 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-[#B3C5FF]" />
          </div>
          <div className="min-w-0">
            <h2
              id="gemini-section-heading"
              className="font-display font-bold text-base text-[#DCE1FF] leading-tight"
            >
              Gemini
            </h2>
            <p className="text-[11px] text-[#C2C6D8] truncate">
              Chat, Voice &amp; Image studio
            </p>
          </div>
        </div>
      </div>

      {/* Top Account Bar */}
      <GeminiAccountBar
        accounts={optimisticAccounts}
        defaultEmail={optimisticDefaultEmail}
        onSelectDefaultAndOpen={handleSelectDefaultAndOpen}
        onOpenManageAccounts={() => setAccountModalOpen(true)}
      />

      {/* Segmented 3-Tab Control (Chat | Voice | Images) */}
      <div
        role="tablist"
        aria-label="Gemini tools"
        className="grid grid-cols-3 p-1 rounded-xl bg-[#060D24] border border-[#424656] gap-1"
      >
        {(
          [
            { id: 'chat', label: 'Chat', icon: MessageSquare },
            { id: 'voice', label: 'Voice', icon: Volume2 },
            { id: 'images', label: 'Images', icon: ImageIcon },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = geminiTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => setGeminiTab(tab.id)}
              className={`min-h-[40px] py-2 px-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#0066FF] text-[#F8F7FF]'
                  : 'text-[#C2C6D8] hover:text-[#DCE1FF]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span>{tab.label}</span>
            </button>
          );
        })}
      </div>

      {/* Missing API Key Guidance */}
      {apiKeyMissing && (
        <div
          role="alert"
          className="rounded-xl bg-[#141A32] border border-[#FE9400]/60 p-4 flex flex-col gap-2.5"
        >
          <div className="flex items-center gap-2 text-xs font-bold text-[#FFBC7C]">
            <KeyRound className="w-4 h-4 shrink-0" />
            <span>GEMINI_API_KEY Setup Needed</span>
          </div>
          <p className="text-xs leading-relaxed text-[#DCE1FF]">
            Gemini API key is missing. Add GEMINI_API_KEY in AI Studio Settings &gt; Secrets.
          </p>
          <div>
            <button
              type="button"
              onClick={() => void fetchModels()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0066FF] text-white text-xs font-semibold hover:bg-[#0054D6]"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Retry</span>
            </button>
          </div>
        </div>
      )}

      {/* TAB 1: Chat */}
      {geminiTab === 'chat' && (
        <div className="flex flex-col gap-3.5">
          <GeminiModelBar
            tab="chat"
            allModels={models}
            tabModels={chatModels}
            selectedModel={selectedChatModel}
            onSelectModel={handleChatModelChange}
            modelsLoading={modelsLoading}
            modelError={modelError}
            isOfflineFallback={isOfflineFallback}
            onRefreshModels={() => void fetchModels()}
            userTierMap={geminiTierMap}
            onSaveTierMap={onSaveGeminiTierMap}
            onNotify={onNotify}
          />

          {/* Chat Toolbar: History | New Chat | Tune */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 flex-wrap">
              <button
                type="button"
                onClick={() => setShowHistory((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                  showHistory
                    ? 'bg-[#222941] border-[#B3C5FF] text-[#DCE1FF]'
                    : 'bg-[#141A32] border-[#424656] text-[#C2C6D8] hover:text-[#DCE1FF]'
                }`}
              >
                <History className="w-3.5 h-3.5 text-[#B3C5FF]" />
                <span>History ({savedChats.length})</span>
              </button>

              <button
                type="button"
                onClick={() => setShowSettings((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                  showSettings || systemInstruction.trim().length > 0
                    ? 'bg-[#222941] border-[#B3C5FF]/70 text-[#DCE1FF]'
                    : 'bg-[#141A32] border-[#424656] text-[#C2C6D8] hover:text-[#DCE1FF]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#FFBC7C]" />
                <span>Tune</span>
                <span className="font-mono-studio text-[11px] text-[#8C90A1]">
                  {temperature.toFixed(1)}
                </span>
                {showSettings ? (
                  <ChevronUp className="w-3.5 h-3.5" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5" />
                )}
              </button>
            </div>

            <button
              type="button"
              onClick={handleNewChat}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0066FF] hover:bg-[#0054D6] text-[#F8F7FF] text-xs font-semibold transition-colors"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>New chat</span>
            </button>
          </div>

          {/* Saved Chat History Drawer */}
          {showHistory && (
            <div className="rounded-xl bg-[#141A32] border border-[#424656] p-3.5 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#DCE1FF]">
                  Saved Gemini Chats ({savedChats.length})
                </span>
                <button
                  type="button"
                  onClick={() => setShowHistory(false)}
                  aria-label="Close chat history"
                  className="p-1 rounded-lg text-[#8C90A1] hover:text-[#DCE1FF]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {savedChats.length === 0 ? (
                <p className="text-xs text-[#8C90A1] py-2">
                  Your chats are saved automatically as soon as Gemini replies.
                </p>
              ) : (
                <div className="flex flex-col gap-2 max-h-64 overflow-y-auto pr-0.5">
                  {savedChats.map((chat) => {
                    const isActive = activeChatId === chat.id;
                    const isRenaming = renamingChatId === chat.id;
                    const isConfirmDelete = confirmDeleteChatId === chat.id;
                    const isOpening = loadingChatId === chat.id;
                    const isDeleting = deletingChatId === chat.id;

                    return (
                      <div
                        key={chat.id}
                        className={`rounded-lg border p-2.5 flex flex-col gap-2 ${
                          isActive
                            ? 'bg-[#222941] border-[#0066FF]'
                            : 'bg-[#060D24] border-[#424656]'
                        }`}
                      >
                        {isRenaming ? (
                          <div className="flex items-center gap-2">
                            <input
                              type="text"
                              value={renameValue}
                              maxLength={SCHEMA_LIMITS.GEMINI_CHAT_TITLE_MAX}
                              onChange={(e) => setRenameValue(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') {
                                  e.preventDefault();
                                  void handleSubmitRename(chat.id);
                                }
                              }}
                              aria-label="Rename chat title"
                              className="flex-1 min-h-[36px] rounded-lg bg-[#141A32] border border-[#424656] px-2.5 py-1 text-xs text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
                            />
                            <button
                              type="button"
                              disabled={savingRename || !renameValue.trim()}
                              onClick={() => void handleSubmitRename(chat.id)}
                              className="px-2.5 py-1.5 rounded-lg bg-[#0066FF] text-white text-xs font-semibold disabled:opacity-50"
                            >
                              {savingRename ? 'Saving...' : 'Save'}
                            </button>
                            <button
                              type="button"
                              onClick={() => setRenamingChatId(null)}
                              className="px-2 py-1.5 rounded-lg bg-[#181E36] text-[#C2C6D8] text-xs"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              disabled={isOpening}
                              onClick={() => void handleOpenSavedChat(chat)}
                              className="min-w-0 flex-1 text-left flex flex-col gap-0.5"
                            >
                              <span className="text-xs font-semibold text-[#DCE1FF] truncate">
                                {chat.title}
                              </span>
                              <span className="text-[11px] text-[#8C90A1] truncate">
                                {chat.model} · {chat.messageCount} msgs
                              </span>
                            </button>

                            <div className="flex items-center gap-1 shrink-0">
                              <button
                                type="button"
                                disabled={isOpening}
                                onClick={() => void handleOpenSavedChat(chat)}
                                className="px-2.5 py-1 rounded-md bg-[#181E36] border border-[#424656] hover:border-[#B3C5FF] text-[11px] font-semibold text-[#B3C5FF]"
                              >
                                {isOpening ? 'Opening...' : 'Open'}
                              </button>
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingChatId(chat.id);
                                  setRenameValue(chat.title);
                                  setConfirmDeleteChatId(null);
                                }}
                                aria-label={`Rename ${chat.title}`}
                                className="p-1.5 rounded-md text-[#8C90A1] hover:text-[#DCE1FF]"
                              >
                                <Pencil className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  setConfirmDeleteChatId(
                                    isConfirmDelete ? null : chat.id
                                  )
                                }
                                aria-label={`Delete ${chat.title}`}
                                className="p-1.5 rounded-md text-[#8C90A1] hover:text-[#FFB4AB]"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                        )}

                        {isConfirmDelete && (
                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#424656]/60">
                            <span className="text-[11px] text-[#FFB4AB] font-medium">
                              Delete this saved chat?
                            </span>
                            <div className="flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={isDeleting}
                                onClick={() =>
                                  void handleConfirmDeleteChat(chat.id)
                                }
                                className="px-2.5 py-1 rounded-md bg-[#BA1A1A] text-white text-[11px] font-semibold disabled:opacity-50"
                              >
                                {isDeleting ? 'Deleting...' : 'Confirm Delete'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteChatId(null)}
                                className="px-2.5 py-1 rounded-md bg-[#181E36] text-[#C2C6D8] text-[11px]"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Expandable System Instruction & Temperature Controls */}
          {showSettings && (
            <div className="rounded-xl bg-[#141A32] border border-[#424656] p-3.5 flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="gemini-temp-slider"
                    className="text-xs font-semibold text-[#DCE1FF]"
                  >
                    Temperature
                  </label>
                  <span className="font-mono-studio text-xs font-bold text-[#FFBC7C] tabular-nums">
                    {temperature.toFixed(1)}
                  </span>
                </div>
                <input
                  id="gemini-temp-slider"
                  type="range"
                  min={0}
                  max={2}
                  step={0.1}
                  value={temperature}
                  onChange={(e) => setTemperature(Number(e.target.value))}
                  className="w-full accent-[#0066FF] cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-[#8C90A1]">
                  <span>0.0 Focused</span>
                  <span>1.0 Balanced</span>
                  <span>2.0 Creative</span>
                </div>
              </div>

              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-[#DCE1FF]">
                  System instruction (optional)
                </span>
                <textarea
                  rows={2}
                  maxLength={SCHEMA_LIMITS.GEMINI_SYSTEM_INSTRUCTION_MAX}
                  value={systemInstruction}
                  onChange={(e) => setSystemInstruction(e.target.value)}
                  placeholder="e.g. Write punchy YouTube documentary scripts in plain English..."
                  className="w-full rounded-lg bg-[#060D24] border border-[#424656] p-2.5 text-xs text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
                />
              </label>
            </div>
          )}

          {/* Chat Conversation Thread */}
          <div className="min-h-[260px] max-h-[520px] overflow-y-auto rounded-xl bg-[#060D24] border border-[#424656] p-3.5 sm:p-4 flex flex-col gap-3.5">
            {messages.length === 0 ? (
              <div className="my-auto py-8 text-center flex flex-col items-center gap-2">
                <Sparkles className="w-6 h-6 text-[#B3C5FF]" />
                <p className="text-sm font-semibold text-[#DCE1FF]">
                  Ask Gemini anything
                </p>
                <p className="text-xs text-[#8C90A1] max-w-md">
                  Draft video hooks, review scripts, analyze thumbnails or
                  screenshots, and save every conversation automatically to your
                  account.
                </p>
              </div>
            ) : (
              messages.map((msg) => {
                const isUser = msg.role === 'user';
                const isCurrentlyStreaming =
                  streaming && streamingReplyId === msg.id;
                const isCopied = copiedReplyId === msg.id;

                if (isUser) {
                  return (
                    <div key={msg.id} className="flex justify-end">
                      <div className="max-w-[90%] sm:max-w-[82%] rounded-2xl rounded-br-sm bg-[#0066FF] text-[#F8F7FF] px-3.5 py-2.5 flex flex-col gap-2">
                        {msg.imagePreviewUrl && (
                          <img
                            src={msg.imagePreviewUrl}
                            alt={msg.attachmentName || 'Attached image'}
                            className="max-h-48 w-auto rounded-lg object-contain border border-white/20 bg-black/20"
                          />
                        )}
                        {!msg.imagePreviewUrl && msg.hasImage && (
                          <span className="inline-flex items-center gap-1.5 text-[11px] bg-black/20 px-2 py-1 rounded-md w-fit">
                            <ImagePlus className="w-3.5 h-3.5" />
                            <span>
                              {msg.attachmentName || 'Image attached'}
                            </span>
                          </span>
                        )}
                        {msg.text && (
                          <p className="text-sm leading-relaxed whitespace-pre-wrap break-words select-text">
                            {msg.text}
                          </p>
                        )}
                      </div>
                    </div>
                  );
                }

                return (
                  <div key={msg.id} className="flex justify-start">
                    <div className="w-full max-w-[96%] sm:max-w-[90%] rounded-2xl rounded-bl-sm bg-[#141A32] border border-[#424656] px-3.5 py-3 flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-2">
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#B3C5FF]">
                          <Sparkles className="w-3.5 h-3.5" />
                          <span>Gemini</span>
                          {isCurrentlyStreaming && (
                            <Loader2 className="w-3 h-3 animate-spin text-[#FFBC7C]" />
                          )}
                        </span>

                        {msg.text.trim().length > 0 && (
                          <button
                            type="button"
                            onClick={() => void copyText(msg.text, msg.id)}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-[#181E36] border border-[#424656] hover:border-[#B3C5FF] text-[11px] font-semibold text-[#B3C5FF]"
                          >
                            {isCopied ? (
                              <>
                                <Check className="w-3 h-3 text-[#22C55E]" />
                                <span className="text-[#7CE8A8]">Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="w-3 h-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        )}
                      </div>

                      {msg.text ? (
                        <div className="text-sm leading-[1.65] text-[#DCE1FF] break-words">
                          <ReactMarkdown
                            remarkPlugins={[remarkGfm]}
                            skipHtml={true}
                            urlTransform={(url) => defaultUrlTransform(url)}
                            components={{
                              h1: ({ children }) => (
                                <h1 className="font-display font-bold text-lg text-[#F8F7FF] mt-3 mb-2 first:mt-0">
                                  {children}
                                </h1>
                              ),
                              h2: ({ children }) => (
                                <h2 className="font-display font-bold text-base text-[#F8F7FF] mt-3 mb-1.5 first:mt-0">
                                  {children}
                                </h2>
                              ),
                              h3: ({ children }) => (
                                <h3 className="font-display font-semibold text-sm text-[#DCE1FF] mt-2.5 mb-1 first:mt-0">
                                  {children}
                                </h3>
                              ),
                              p: ({ children }) => (
                                <p className="my-2 first:mt-0 last:mb-0 text-[#DCE1FF] select-text">
                                  {children}
                                </p>
                              ),
                              strong: ({ children }) => (
                                <strong className="font-semibold text-[#F8F7FF]">
                                  {children}
                                </strong>
                              ),
                              em: ({ children }) => (
                                <em className="italic text-[#DCE1FF]">
                                  {children}
                                </em>
                              ),
                              a: ({ href, children }) => (
                                <a
                                  href={href}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-[#B3C5FF] underline underline-offset-2 hover:text-[#F8F7FF] break-words"
                                >
                                  {children}
                                </a>
                              ),
                              ul: ({ children }) => (
                                <ul className="my-2 pl-5 list-disc space-y-1 text-[#DCE1FF]">
                                  {children}
                                </ul>
                              ),
                              ol: ({ children }) => (
                                <ol className="my-2 pl-5 list-decimal space-y-1 text-[#DCE1FF]">
                                  {children}
                                </ol>
                              ),
                              li: ({ children }) => (
                                <li className="marker:text-[#FFBC7C] select-text">
                                  {children}
                                </li>
                              ),
                              blockquote: ({ children }) => (
                                <blockquote className="my-2.5 rounded-lg border border-[#424656] bg-[#060D24]/80 px-3 py-2 text-[#C2C6D8] italic select-text">
                                  {children}
                                </blockquote>
                              ),
                              hr: () => (
                                <hr className="my-3 border-t border-[#424656]/80" />
                              ),
                              table: ({ children }) => (
                                <div className="my-3 w-full overflow-x-auto rounded-lg border border-[#424656]">
                                  <table className="w-full border-collapse text-left text-xs">
                                    {children}
                                  </table>
                                </div>
                              ),
                              thead: ({ children }) => (
                                <thead className="bg-[#060D24] border-b border-[#424656] text-[#FFBC7C]">
                                  {children}
                                </thead>
                              ),
                              tbody: ({ children }) => (
                                <tbody>{children}</tbody>
                              ),
                              tr: ({ children }) => (
                                <tr className="border-b last:border-b-0 border-[#424656]/50">
                                  {children}
                                </tr>
                              ),
                              th: ({ children }) => (
                                <th className="px-2.5 py-1.5 font-semibold whitespace-nowrap border-r last:border-r-0 border-[#424656]/60">
                                  {children}
                                </th>
                              ),
                              td: ({ children }) => (
                                <td className="px-2.5 py-1.5 text-[#DCE1FF] align-top border-r last:border-r-0 border-[#424656]/40">
                                  {children}
                                </td>
                              ),
                              pre: ({ children }) => (
                                <MarkdownCodeBlock
                                  onCopy={(codeText) => void copyText(codeText)}
                                >
                                  {children}
                                </MarkdownCodeBlock>
                              ),
                              code: ({ children }) => (
                                <code className="font-mono-studio text-[#FFBC7C] bg-[#060D24] px-1.5 py-0.5 rounded text-[0.88em] [pre_&]:bg-transparent [pre_&]:p-0 [pre_&]:text-[#DCE1FF] [pre_&]:text-[1em] [pre_&]:rounded-none select-text">
                                  {children}
                                </code>
                              ),
                            }}
                          >
                            {msg.text}
                          </ReactMarkdown>
                        </div>
                      ) : (
                        <p className="text-xs text-[#8C90A1] italic">
                          Thinking...
                        </p>
                      )}
                    </div>
                  </div>
                );
              })
            )}
            <div ref={messagesEndRef} />
          </div>

          {/* Chat Error Banner */}
          {chatError && (
            <div
              role="alert"
              className="rounded-xl bg-[#93000A]/30 border border-[#FFB4AB]/50 px-3.5 py-2.5 text-xs font-semibold text-[#FFB4AB] flex items-start justify-between gap-2"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{chatError}</span>
              </div>
              <button
                type="button"
                onClick={() => setChatError(null)}
                aria-label="Dismiss error"
                className="text-[#FFB4AB]/80 hover:text-[#FFB4AB] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Pending Image Preview */}
          {pendingImage && (
            <div className="rounded-xl bg-[#141A32] border border-[#424656] p-2.5 flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <img
                  src={pendingImage.previewDataUrl}
                  alt={pendingImage.name}
                  className="w-12 h-12 rounded-lg object-cover border border-[#424656] shrink-0"
                />
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-[#DCE1FF] truncate">
                    {pendingImage.name}
                  </div>
                  <div className="text-[11px] text-[#8C90A1]">
                    Image ready to send
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPendingImage(null)}
                aria-label="Remove attached image"
                className="p-2 rounded-lg text-[#8C90A1] hover:text-[#FFB4AB]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* Chat Composer */}
          <form
            onSubmit={(e) => void handleSend(e)}
            className="flex flex-col gap-2"
          >
            <input
              ref={imageInputRef}
              type="file"
              accept="image/*"
              onChange={handleImagePick}
              className="sr-only"
              aria-label="Attach image for Gemini"
            />

            <div className="flex items-end gap-2">
              <button
                type="button"
                disabled={streaming}
                onClick={() => imageInputRef.current?.click()}
                aria-label="Attach image"
                title="Attach image"
                className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-[#060D24] border border-[#424656] hover:border-[#B3C5FF] text-[#B3C5FF] disabled:opacity-50 shrink-0"
              >
                <ImagePlus className="w-4 h-4" />
              </button>

              <textarea
                rows={2}
                value={promptInput}
                onChange={(e) => setPromptInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void handleSend();
                  }
                }}
                placeholder="Message Gemini..."
                aria-label="Message Gemini"
                className="flex-1 min-h-[44px] max-h-40 rounded-xl bg-[#060D24] border border-[#424656] px-3.5 py-2.5 text-sm text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none resize-y"
              />

              {streaming ? (
                <button
                  type="button"
                  onClick={handleStopGeneration}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#BA1A1A] hover:brightness-110 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>Stop</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!promptInput.trim() && !pendingImage}
                  className="min-h-[44px] px-4 py-2 rounded-xl bg-[#0066FF] hover:bg-[#0054D6] text-[#F8F7FF] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 shrink-0"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>Send</span>
                </button>
              )}
            </div>
          </form>
        </div>
      )}

      {/* TAB 2: Voice */}
      {geminiTab === 'voice' && (
        <GeminiVoiceTab
          allModels={models}
          voiceModels={voiceModels}
          selectedModel={selectedVoiceModel}
          onSelectModel={handleVoiceModelChange}
          modelsLoading={modelsLoading}
          modelError={modelError}
          isOfflineFallback={isOfflineFallback}
          onRefreshModels={() => void fetchModels()}
          userTierMap={geminiTierMap}
          onSaveTierMap={onSaveGeminiTierMap}
          savedVoices={savedVoices}
          onSaveVoiceItem={onSaveVoiceItem}
          onRenameVoiceItem={onRenameVoiceItem}
          onDeleteVoiceItem={onDeleteVoiceItem}
          onMissingApiKey={() => setApiKeyMissing(true)}
          onPlayTone={onPlayTone}
          onNotify={onNotify}
        />
      )}

      {/* TAB 3: Images */}
      {geminiTab === 'images' && (
        <GeminiImagesTab
          allModels={models}
          imageModels={imageModels}
          selectedModel={selectedImageModel}
          onSelectModel={handleImageModelChange}
          modelsLoading={modelsLoading}
          modelError={modelError}
          isOfflineFallback={isOfflineFallback}
          onRefreshModels={() => void fetchModels()}
          userTierMap={geminiTierMap}
          onSaveTierMap={onSaveGeminiTierMap}
          sharedStyle={sharedImageStyle}
          sharedNegativePrompt={sharedNegativePrompt}
          onMissingApiKey={() => setApiKeyMissing(true)}
          onPlayTone={onPlayTone}
          onNotify={onNotify}
        />
      )}

      {/* Shared Saved Accounts Dialog */}
      <SavedAccountsModal
        open={accountModalOpen}
        onClose={() => setAccountModalOpen(false)}
        title="Chrome Google Accounts"
        accounts={optimisticAccounts}
        defaultEmail={optimisticDefaultEmail}
        onSaveYouTubeSettings={onSaveYouTubeSettings}
        onOptimisticSync={(nextAccs, nextDef) => {
          setOptimisticAccounts(nextAccs);
          setOptimisticDefaultEmail(nextDef);
        }}
        onNotify={onNotify}
      />
    </section>
  );
}
