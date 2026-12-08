import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  filterOpenAiModelsForTab,
  getOpenAiEffectiveTier,
  OPENAI_OFFLINE_FALLBACK_MODELS,
  pickDefaultProviderModel,
} from '../lib/providerTierMapping';
import { ChatGptImagesTab } from './ChatGptImagesTab';
import { ChatGptVoiceTab } from './ChatGptVoiceTab';
import { ProviderAccountBar } from './ProviderAccountBar';
import { ProviderMarkdown } from './ProviderMarkdown';
import { ProviderModelBar } from './ProviderModelBar';
import { SavedAccountsModal } from './SavedAccountsModal';
import {
  generateFirestoreId,
  SCHEMA_LIMITS,
  type GeminiModelTier,
  type MasterPrompt,
  type OpenAITabType,
  type OpenAIVoiceItem,
  type ProviderChat,
  type ProviderChatMessage,
  type ProviderModelOption,
  type YouTubeAccountPreset,
} from '../types';

const EMPTY_TIER_MAP: Record<string, GeminiModelTier> = {};
const MAX_IMAGE_BYTES = 6 * 1024 * 1024; // 6 MB

interface PendingOpenAiImage {
  name: string;
  mimeType: string;
  base64Data: string;
  previewDataUrl: string;
}

interface LocalOpenAiMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  hasAttachment: boolean;
  attachmentName?: string;
  imagePreviewUrl?: string;
  imageBase64?: string;
  imageMimeType?: string;
}

interface ChatGptPanelProps {
  prompts: MasterPrompt[];
  savedDefaultEmail?: string;
  savedAccounts?: YouTubeAccountPreset[];
  onSaveAccountSettings: (payload: {
    defaultEmail?: string | null;
    accounts?: YouTubeAccountPreset[];
  }) => Promise<void>;
  preferredChatModel?: string;
  preferredVoiceModel?: string;
  preferredImageModel?: string;
  onSaveTabModel: (tab: OpenAITabType, modelId: string) => Promise<void>;
  openaiTierMap?: Record<string, GeminiModelTier>;
  onSaveTierMap: (nextMap: Record<string, GeminiModelTier>) => Promise<void>;
  savedChats: ProviderChat[];
  onLoadChatMessages: (chatId: string) => Promise<ProviderChatMessage[]>;
  onSaveChatTurn: (params: {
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
  }) => Promise<string | null>;
  onRenameChat: (chatId: string, newTitle: string) => Promise<void>;
  onDeleteChat: (chatId: string) => Promise<void>;
  savedVoices: OpenAIVoiceItem[];
  onSaveVoiceItem: (params: {
    id: string;
    title: string;
    text: string;
    voiceName: string;
    styleInstruction: string;
    model: string;
    audioStoredInDb: boolean;
    audioBase64?: string;
    mimeType: string;
  }) => Promise<void>;
  onRenameVoiceItem: (voiceId: string, newTitle: string) => Promise<void>;
  onDeleteVoiceItem: (voiceId: string) => Promise<void>;
  sharedImageStyle: string;
  sharedNegativePrompt: string;
  onPlayTone?: () => void;
  onNotify: (msg: string) => void;
}

export function ChatGptPanel({
  prompts,
  savedDefaultEmail,
  savedAccounts,
  onSaveAccountSettings,
  preferredChatModel,
  preferredVoiceModel,
  preferredImageModel,
  onSaveTabModel,
  openaiTierMap = EMPTY_TIER_MAP,
  onSaveTierMap,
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
}: ChatGptPanelProps) {
  const [activeTab, setActiveTab] = useState<OpenAITabType>('chat');

  // Saved account bar optimistic state
  const derivedAccounts = useMemo<YouTubeAccountPreset[]>(() => {
    if (savedAccounts && savedAccounts.length > 0) return savedAccounts;
    if (savedDefaultEmail) {
      return [
        {
          id: 'ytacc_chatgpt_default',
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

  // Dynamic OpenAI model list
  const [models, setModels] = useState<ProviderModelOption[]>([]);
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

  const preferredChatRef = useRef(preferredChatModel);
  const preferredVoiceRef = useRef(preferredVoiceModel);
  const preferredImageRef = useRef(preferredImageModel);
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
    const unsub = onAuthStateChanged(auth, (u) => {
      setAuthReadyUid(u?.uid ?? null);
    });
    return unsub;
  }, []);

  const applyFallbackModels = useCallback((errorMessage: string | null) => {
    setModels(OPENAI_OFFLINE_FALLBACK_MODELS);
    setIsOfflineFallback(true);
    setModelError(errorMessage);

    if (!userChoseChatRef.current) {
      setSelectedChatModel(
        pickDefaultProviderModel(
          filterOpenAiModelsForTab(OPENAI_OFFLINE_FALLBACK_MODELS, 'chat'),
          preferredChatRef.current,
          ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini']
        )
      );
    }
    if (!userChoseVoiceRef.current) {
      setSelectedVoiceModel(
        pickDefaultProviderModel(
          filterOpenAiModelsForTab(OPENAI_OFFLINE_FALLBACK_MODELS, 'voice'),
          preferredVoiceRef.current,
          ['gpt-4o-mini-tts', 'tts-1', 'tts-1-hd']
        )
      );
    }
    if (!userChoseImageRef.current) {
      setSelectedImageModel(
        pickDefaultProviderModel(
          filterOpenAiModelsForTab(OPENAI_OFFLINE_FALLBACK_MODELS, 'images'),
          preferredImageRef.current,
          ['gpt-image-1', 'dall-e-3']
        )
      );
    }
  }, []);

  const fetchModels = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    const currentUser = auth.currentUser;
    if (!currentUser) {
      applyFallbackModels(
        'Please sign in with Google to load live OpenAI models. Showing offline list.'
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

      const res = await fetch('/api/openai/models', {
        headers: {
          Authorization: `Bearer ${idToken}`,
        },
        signal: timeoutController.signal,
      });

      if (seq !== fetchSeqRef.current) return;

      let payload: {
        errorCode?: string;
        message?: string;
        models?: ProviderModelOption[];
        defaultModels?: Partial<Record<OpenAITabType, string | null>>;
      } = {};
      try {
        payload = (await res.json()) as typeof payload;
      } catch {
        payload = {};
      }

      if (!res.ok) {
        if (payload.errorCode === 'MISSING_OPENAI_API_KEY') {
          setApiKeyMissing(true);
          applyFallbackModels(null);
          return;
        }
        applyFallbackModels(
          payload.message ||
            'Could not load live OpenAI models. Showing offline list — tap Retry.'
        );
        return;
      }

      const fetched = Array.isArray(payload.models) ? payload.models : [];
      if (fetched.length === 0) {
        applyFallbackModels(
          'No OpenAI models were returned. Showing offline list.'
        );
        return;
      }

      setModels(fetched);
      setIsOfflineFallback(false);
      setModelError(null);

      const chatList = filterOpenAiModelsForTab(fetched, 'chat');
      const voiceList = filterOpenAiModelsForTab(fetched, 'voice');
      const imageList = filterOpenAiModelsForTab(fetched, 'images');

      if (!userChoseChatRef.current) {
        setSelectedChatModel(
          pickDefaultProviderModel(chatList, preferredChatRef.current, [
            payload.defaultModels?.chat || '',
            'gpt-4o-mini',
            'gpt-4o',
          ])
        );
      }
      if (!userChoseVoiceRef.current) {
        setSelectedVoiceModel(
          pickDefaultProviderModel(voiceList, preferredVoiceRef.current, [
            payload.defaultModels?.voice || '',
            'gpt-4o-mini-tts',
            'tts-1',
          ])
        );
      }
      if (!userChoseImageRef.current) {
        setSelectedImageModel(
          pickDefaultProviderModel(imageList, preferredImageRef.current, [
            payload.defaultModels?.images || '',
            'gpt-image-1',
            'dall-e-3',
          ])
        );
      }
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      const isTimeout = (err as { name?: string })?.name === 'AbortError';
      applyFallbackModels(
        isTimeout
          ? 'Loading OpenAI models timed out after 10 seconds. Showing offline list — tap Retry.'
          : 'Could not reach the server to load OpenAI models. Showing offline list — tap Retry.'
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
    () => filterOpenAiModelsForTab(models, 'chat'),
    [models]
  );
  const voiceModels = useMemo(
    () => filterOpenAiModelsForTab(models, 'voice'),
    [models]
  );
  const imageModels = useMemo(
    () => filterOpenAiModelsForTab(models, 'images'),
    [models]
  );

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

  // Chat state
  const [showHistory, setShowHistory] = useState(false);
  const [showTune, setShowTune] = useState(false);
  const [systemInstruction, setSystemInstruction] = useState('');
  const [temperature, setTemperature] = useState<number>(0.7);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<LocalOpenAiMessage[]>([]);
  const [promptInput, setPromptInput] = useState('');
  const [pendingImage, setPendingImage] = useState<PendingOpenAiImage | null>(
    null
  );
  const [streaming, setStreaming] = useState(false);
  const [streamingReplyId, setStreamingReplyId] = useState<string | null>(null);
  const [chatError, setChatError] = useState<string | null>(null);
  const [copiedReplyId, setCopiedReplyId] = useState<string | null>(null);

  const [loadingChatId, setLoadingChatId] = useState<string | null>(null);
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

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (activeTab === 'chat' && messages.length > 0) {
      messagesEndRef.current?.scrollIntoView({
        behavior: streaming ? 'auto' : 'smooth',
        block: 'nearest',
      });
    }
  }, [activeTab, messages.length, streaming]);

  const handleSelectDefaultAndOpen = async (account: YouTubeAccountPreset) => {
    const prevDefault = optimisticDefaultEmail;
    setOptimisticDefaultEmail(account.email);
    try {
      await onSaveAccountSettings({
        defaultEmail: account.email,
        accounts: optimisticAccounts,
      });
    } catch {
      setOptimisticDefaultEmail(prevDefault);
      onNotify('Opened ChatGPT, but could not save default email.');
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
        'Only image files (PNG, JPG, WebP, GIF) can be attached to ChatGPT chat.'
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
      setPendingImage({
        name: file.name.slice(0, 120),
        mimeType: file.type === 'image/jpg' ? 'image/jpeg' : file.type || 'image/png',
        base64Data: dataUrl.slice(commaIdx + 1),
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
          ? 'OpenAI API key is missing. Add OPENAI_API_KEY in AI Studio Settings > Secrets.'
          : 'Please select an OpenAI model above first.'
      );
      return;
    }

    const currentUser = auth.currentUser;
    if (!currentUser) {
      setChatError('Please sign in with Google to chat with ChatGPT.');
      return;
    }

    setChatError(null);

    const userMsgId = generateFirestoreId('pmsg');
    const assistantMsgId = generateFirestoreId('pmsg');
    const attached = pendingImage;

    const userTurn: LocalOpenAiMessage = {
      id: userMsgId,
      role: 'user',
      text: cleanPrompt,
      hasAttachment: Boolean(attached),
      attachmentName: attached?.name,
      imagePreviewUrl: attached?.previewDataUrl,
      imageBase64: attached?.base64Data,
      imageMimeType: attached?.mimeType,
    };

    const placeholderReply: LocalOpenAiMessage = {
      id: assistantMsgId,
      role: 'assistant',
      text: '',
      hasAttachment: false,
    };

    const nextHistory = [...messages, userTurn];
    const orderBase = messages.length;
    setMessages([...nextHistory, placeholderReply]);
    setPromptInput('');
    setPendingImage(null);
    setStreaming(true);
    setStreamingReplyId(assistantMsgId);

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
          (m.hasAttachment && !m.imageBase64
            ? '[Image previously attached]'
            : ''),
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

      const res = await fetch('/api/openai/chat', {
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
        let errMessage = 'ChatGPT could not reply right now. Please try again.';
        let errCode = '';
        try {
          const errPayload = (await res.json()) as {
            errorCode?: string;
            message?: string;
          };
          if (errPayload.message) errMessage = errPayload.message;
          if (errPayload.errorCode) errCode = errPayload.errorCode;
        } catch {
          // non-JSON
        }
        if (errCode === 'MISSING_OPENAI_API_KEY') {
          setApiKeyMissing(true);
        }
        streamErrored = true;
        setChatError(errMessage);
        setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId));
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

          try {
            const parsed = JSON.parse(dataLines.join('\n')) as {
              type?: string;
              text?: string;
              errorCode?: string;
              message?: string;
            };
            if (parsed.type === 'chunk' && typeof parsed.text === 'string') {
              accumulatedText += parsed.text;
              setMessages((prev) =>
                prev.map((m) =>
                  m.id === assistantMsgId ? { ...m, text: accumulatedText } : m
                )
              );
            } else if (parsed.type === 'error') {
              streamErrored = true;
              if (parsed.errorCode === 'MISSING_OPENAI_API_KEY') {
                setApiKeyMissing(true);
              }
              setChatError(
                parsed.message ||
                  'ChatGPT stopped generating due to an error. Please try again.'
              );
            }
          } catch {
            // ignore keepalive
          }
        }
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        streamErrored = true;
        setChatError(
          'Connection interrupted while streaming from OpenAI. Please try again.'
        );
      }
    } finally {
      abortControllerRef.current = null;
      setStreaming(false);
      setStreamingReplyId(null);

      if (!accumulatedText.trim() && streamErrored) {
        setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId));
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
              hasAttachment: Boolean(attached),
              attachmentName: attached?.name,
              orderIndex: orderBase,
            },
            assistantMessage: {
              id: assistantMsgId,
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
        setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId));
      }
    }
  };

  const handleOpenSavedChat = async (chat: ProviderChat) => {
    if (streaming) handleStopGeneration();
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
          hasAttachment: m.hasAttachment,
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
        err instanceof Error ? err.message : 'Could not load that saved chat.'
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

  const isReasoningSelected = /^(o1|o3|o4|gpt-5)/i.test(selectedChatModel);

  return (
    <section
      aria-labelledby="chatgpt-section-heading"
      className="rounded-xl bg-[#181E36] border border-[#424656] p-4 sm:p-5 flex flex-col gap-4"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#0066FF]/20 border border-[#0066FF]/50 flex items-center justify-center shrink-0">
            <Sparkles className="w-4 h-4 text-[#B3C5FF]" />
          </div>
          <div className="min-w-0">
            <h2
              id="chatgpt-section-heading"
              className="font-display font-bold text-base text-[#DCE1FF] leading-tight"
            >
              ChatGPT
            </h2>
            <p className="text-[11px] text-[#C2C6D8] truncate">
              OpenAI Chat, MP3 Voice &amp; Image studio
            </p>
          </div>
        </div>
      </div>

      {/* Shared Provider Account Bar */}
      <ProviderAccountBar
        provider="chatgpt"
        accounts={optimisticAccounts}
        defaultEmail={optimisticDefaultEmail}
        onSelectDefaultAndOpen={handleSelectDefaultAndOpen}
        onOpenManageAccounts={() => setAccountModalOpen(true)}
        onNotify={onNotify}
        onPlayTone={onPlayTone}
      />

      {/* Segmented 3-Tab Control (Chat | Voice | Images) */}
      <div
        role="tablist"
        aria-label="ChatGPT tools"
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
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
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
            <span>OPENAI_API_KEY Setup Needed</span>
          </div>
          <p className="text-xs leading-relaxed text-[#DCE1FF]">
            OpenAI API key is missing. Add OPENAI_API_KEY in AI Studio Settings
            &gt; Secrets.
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
      {activeTab === 'chat' && (
        <div className="flex flex-col gap-3.5">
          <ProviderModelBar
            providerLabel="ChatGPT"
            tabLabel="chat"
            allModels={models}
            tabModels={chatModels}
            selectedModel={selectedChatModel}
            onSelectModel={handleChatModelChange}
            modelsLoading={modelsLoading}
            modelError={modelError}
            isOfflineFallback={isOfflineFallback}
            onRefreshModels={() => void fetchModels()}
            userTierMap={openaiTierMap}
            onSaveTierMap={onSaveTierMap}
            getTier={getOpenAiEffectiveTier}
            paidBadgeLabel="Paid"
            onNotify={onNotify}
          />

          {/* Chat Toolbar */}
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
                onClick={() => setShowTune((prev) => !prev)}
                className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                  showTune || systemInstruction.trim().length > 0
                    ? 'bg-[#222941] border-[#B3C5FF]/70 text-[#DCE1FF]'
                    : 'bg-[#141A32] border-[#424656] text-[#C2C6D8] hover:text-[#DCE1FF]'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 text-[#FFBC7C]" />
                <span>Tune</span>
                <span className="font-mono-studio text-[11px] text-[#8C90A1]">
                  {temperature.toFixed(1)}
                </span>
                {showTune ? (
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

          {/* Saved History Drawer */}
          {showHistory && (
            <div className="rounded-xl bg-[#141A32] border border-[#424656] p-3.5 flex flex-col gap-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#DCE1FF]">
                  Saved ChatGPT Chats ({savedChats.length})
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
                  Your ChatGPT conversations are saved automatically once
                  ChatGPT replies.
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

          {/* Tune Drawer */}
          {showTune && (
            <div className="rounded-xl bg-[#141A32] border border-[#424656] p-3.5 flex flex-col gap-3">
              <div className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="openai-temp-slider"
                    className="text-xs font-semibold text-[#DCE1FF]"
                  >
                    Temperature
                  </label>
                  <span className="font-mono-studio text-xs font-bold text-[#FFBC7C] tabular-nums">
                    {temperature.toFixed(1)}
                  </span>
                </div>
                <input
                  id="openai-temp-slider"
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
                {isReasoningSelected && (
                  <p className="text-[11px] text-[#8C90A1]">
                    Reasoning models (o1/o3/o4/GPT-5) ignore custom temperature.
                  </p>
                )}
              </div>

              <label className="flex flex-col gap-1.5">
                <span className="text-xs font-semibold text-[#DCE1FF]">
                  System prompt (optional)
                </span>
                <textarea
                  rows={2}
                  maxLength={SCHEMA_LIMITS.GEMINI_SYSTEM_INSTRUCTION_MAX}
                  value={systemInstruction}
                  onChange={(e) => setSystemInstruction(e.target.value)}
                  placeholder="e.g. Brainstorm viral documentary titles and crisp hook intros..."
                  className="w-full rounded-lg bg-[#060D24] border border-[#424656] p-2.5 text-xs text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
                />
              </label>
            </div>
          )}

          {/* Insert Saved Master Prompt Dropdown */}
          {prompts.length > 0 && (
            <select
              defaultValue=""
              aria-label="Insert a saved Master Prompt into ChatGPT"
              onChange={(e) => {
                const found = prompts.find((p) => p.id === e.target.value);
                if (found) {
                  setPromptInput((prev) =>
                    prev.trim()
                      ? `${prev.trimEnd()}\n\n${found.promptText}`
                      : found.promptText
                  );
                }
                e.target.value = '';
              }}
              className="w-full min-h-[42px] rounded-xl bg-[#060D24] border border-[#424656] px-3 py-2 text-xs text-[#C2C6D8] focus:border-[#B3C5FF] focus:outline-none"
            >
              <option value="" disabled>
                Insert a saved Master Prompt...
              </option>
              {prompts.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} ({p.targetModel})
                </option>
              ))}
            </select>
          )}

          {/* Chat Conversation Thread */}
          <div className="min-h-[260px] max-h-[520px] overflow-y-auto rounded-xl bg-[#060D24] border border-[#424656] p-3.5 sm:p-4 flex flex-col gap-3.5">
            {messages.length === 0 ? (
              <div className="my-auto py-8 text-center flex flex-col items-center gap-2">
                <Sparkles className="w-6 h-6 text-[#B3C5FF]" />
                <p className="text-sm font-semibold text-[#DCE1FF]">
                  Ask ChatGPT anything
                </p>
                <p className="text-xs text-[#8C90A1] max-w-md">
                  Ideate titles, write video outlines, analyze attached images,
                  and keep your chat history synced to your account.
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
                        {!msg.imagePreviewUrl && msg.hasAttachment && (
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
                          <span>ChatGPT</span>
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
                        <ProviderMarkdown
                          content={msg.text}
                          onCopyCode={(codeText) => void copyText(codeText)}
                        />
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
              aria-label="Attach image for ChatGPT"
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
                placeholder="Message ChatGPT..."
                aria-label="Message ChatGPT"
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
      {activeTab === 'voice' && (
        <ChatGptVoiceTab
          allModels={models}
          voiceModels={voiceModels}
          selectedModel={selectedVoiceModel}
          onSelectModel={handleVoiceModelChange}
          modelsLoading={modelsLoading}
          modelError={modelError}
          isOfflineFallback={isOfflineFallback}
          onRefreshModels={() => void fetchModels()}
          userTierMap={openaiTierMap}
          onSaveTierMap={onSaveTierMap}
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
      {activeTab === 'images' && (
        <ChatGptImagesTab
          allModels={models}
          imageModels={imageModels}
          selectedModel={selectedImageModel}
          onSelectModel={handleImageModelChange}
          modelsLoading={modelsLoading}
          modelError={modelError}
          isOfflineFallback={isOfflineFallback}
          onRefreshModels={() => void fetchModels()}
          userTierMap={openaiTierMap}
          onSaveTierMap={onSaveTierMap}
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
        title="ChatGPT Saved Accounts"
        subtitle="Select your default ChatGPT email or save a new email below."
        emailLabel="Email address"
        emailPlaceholder="name@example.com"
        accounts={optimisticAccounts}
        defaultEmail={optimisticDefaultEmail}
        onSaveProviderAccounts={onSaveAccountSettings}
        onOptimisticSync={(nextAccs, nextDef) => {
          setOptimisticAccounts(nextAccs);
          setOptimisticDefaultEmail(nextDef);
        }}
        onNotify={onNotify}
      />
    </section>
  );
}
