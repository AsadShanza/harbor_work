import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Bot,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  FileText,
  History,
  ImagePlus,
  KeyRound,
  Loader2,
  MessageSquare,
  Paperclip,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  SlidersHorizontal,
  Square,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth } from '../lib/firebase';
import {
  CLAUDE_OFFLINE_FALLBACK_MODELS,
  getClaudeEffectiveTier,
  pickDefaultProviderModel,
} from '../lib/providerTierMapping';
import { ProviderAccountBar } from './ProviderAccountBar';
import { ProviderMarkdown } from './ProviderMarkdown';
import { ProviderModelBar } from './ProviderModelBar';
import { SavedAccountsModal } from './SavedAccountsModal';
import {
  generateFirestoreId,
  SCHEMA_LIMITS,
  type ClaudeTabType,
  type GeminiModelTier,
  type MasterPrompt,
  type ProviderChat,
  type ProviderChatMessage,
  type ProviderModelOption,
  type YouTubeAccountPreset,
} from '../types';

const EMPTY_TIER_MAP: Record<string, GeminiModelTier> = {};
const MAX_CLAUDE_FILE_BYTES = 10 * 1024 * 1024; // 10 MB

interface PendingClaudeAttachment {
  kind: 'image' | 'pdf';
  name: string;
  sizeBytes: number;
  mimeType: string;
  base64Data: string;
  previewDataUrl?: string;
}

interface LocalClaudeMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  hasAttachment: boolean;
  attachmentName?: string;
  imagePreviewUrl?: string;
  attachmentKind?: 'image' | 'pdf';
  attachmentMimeType?: string;
  attachmentBase64?: string;
}

interface StagedHelperItem {
  id: string;
  model: string;
  account: string;
  text: string;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function detectClaudeAttachment(
  file: File
): { kind: 'image' | 'pdf'; mimeType: string } | null {
  const mime = (file.type || '').toLowerCase().trim();
  const name = file.name.toLowerCase();

  if (mime === 'application/pdf' || name.endsWith('.pdf')) {
    return { kind: 'pdf', mimeType: 'application/pdf' };
  }
  if (
    mime === 'image/png' ||
    mime === 'image/jpeg' ||
    mime === 'image/jpg' ||
    mime === 'image/webp' ||
    mime === 'image/gif'
  ) {
    return {
      kind: 'image',
      mimeType: mime === 'image/jpg' ? 'image/jpeg' : mime,
    };
  }
  if (!mime) {
    if (name.endsWith('.png')) return { kind: 'image', mimeType: 'image/png' };
    if (name.endsWith('.jpg') || name.endsWith('.jpeg')) {
      return { kind: 'image', mimeType: 'image/jpeg' };
    }
    if (name.endsWith('.webp')) return { kind: 'image', mimeType: 'image/webp' };
    if (name.endsWith('.gif')) return { kind: 'image', mimeType: 'image/gif' };
  }
  return null;
}

interface ClaudePanelProps {
  prompts: MasterPrompt[];
  savedDefaultEmail?: string;
  savedAccounts?: YouTubeAccountPreset[];
  onSaveAccountSettings: (payload: {
    defaultEmail?: string | null;
    accounts?: YouTubeAccountPreset[];
  }) => Promise<void>;
  preferredModel?: string;
  onSaveModel: (modelId: string) => Promise<void>;
  claudeTierMap?: Record<string, GeminiModelTier>;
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
  onPlayTone?: () => void;
  onNotify: (msg: string) => void;
}

export function ClaudePanel({
  prompts,
  savedDefaultEmail,
  savedAccounts,
  onSaveAccountSettings,
  preferredModel,
  onSaveModel,
  claudeTierMap = EMPTY_TIER_MAP,
  onSaveTierMap,
  savedChats,
  onLoadChatMessages,
  onSaveChatTurn,
  onRenameChat,
  onDeleteChat,
  onPlayTone,
  onNotify,
}: ClaudePanelProps) {
  const [claudeTab, setClaudeTab] = useState<ClaudeTabType>('chat');

  // Saved account bar optimistic state
  const derivedAccounts = useMemo<YouTubeAccountPreset[]>(() => {
    if (savedAccounts && savedAccounts.length > 0) return savedAccounts;
    if (savedDefaultEmail) {
      return [
        {
          id: 'ytacc_claude_default',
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

  // Dynamic Anthropic model list
  const [models, setModels] = useState<ProviderModelOption[]>([]);
  const [modelsLoading, setModelsLoading] = useState(true);
  const [apiKeyMissing, setApiKeyMissing] = useState(false);
  const [isOfflineFallback, setIsOfflineFallback] = useState(false);
  const [modelError, setModelError] = useState<string | null>(null);
  const [authReadyUid, setAuthReadyUid] = useState<string | null>(
    auth.currentUser?.uid ?? null
  );
  const [selectedModel, setSelectedModel] = useState<string>(
    preferredModel || ''
  );

  const userChoseModelRef = useRef(false);
  const preferredModelRef = useRef(preferredModel);
  const fetchSeqRef = useRef(0);

  useEffect(() => {
    preferredModelRef.current = preferredModel;
  }, [preferredModel]);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (u) => {
      setAuthReadyUid(u?.uid ?? null);
    });
    return unsub;
  }, []);

  const applyFallbackModels = useCallback((errorMessage: string | null) => {
    setModels(CLAUDE_OFFLINE_FALLBACK_MODELS);
    setIsOfflineFallback(true);
    setModelError(errorMessage);
    if (!userChoseModelRef.current) {
      setSelectedModel(
        pickDefaultProviderModel(
          CLAUDE_OFFLINE_FALLBACK_MODELS,
          preferredModelRef.current,
          ['claude-sonnet-4-5', 'claude-sonnet-4', 'claude-haiku-4-5']
        )
      );
    }
  }, []);

  const fetchModels = useCallback(async () => {
    const seq = ++fetchSeqRef.current;
    const currentUser = auth.currentUser;
    if (!currentUser) {
      applyFallbackModels(
        'Please sign in with Google to load live Claude models. Showing offline list.'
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

      const res = await fetch('/api/claude/models', {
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
        defaultModel?: string | null;
      } = {};
      try {
        payload = (await res.json()) as typeof payload;
      } catch {
        payload = {};
      }

      if (!res.ok) {
        if (payload.errorCode === 'MISSING_ANTHROPIC_API_KEY') {
          setApiKeyMissing(true);
          applyFallbackModels(null);
          return;
        }
        applyFallbackModels(
          payload.message ||
            'Could not load live Claude models. Showing offline list — tap Retry.'
        );
        return;
      }

      const fetched = Array.isArray(payload.models) ? payload.models : [];
      if (fetched.length === 0) {
        applyFallbackModels(
          'No Claude models were returned by Anthropic. Showing offline list.'
        );
        return;
      }

      setModels(fetched);
      setIsOfflineFallback(false);
      setModelError(null);

      if (!userChoseModelRef.current) {
        setSelectedModel(
          pickDefaultProviderModel(fetched, preferredModelRef.current, [
            payload.defaultModel || '',
            'claude-sonnet',
            'claude-haiku',
          ])
        );
      }
    } catch (err) {
      if (seq !== fetchSeqRef.current) return;
      const isTimeout = (err as { name?: string })?.name === 'AbortError';
      applyFallbackModels(
        isTimeout
          ? 'Loading Claude models timed out after 10 seconds. Showing offline list — tap Retry.'
          : 'Could not reach the server to load Claude models. Showing offline list — tap Retry.'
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

  useEffect(() => {
    if (
      !userChoseModelRef.current &&
      preferredModel &&
      models.some((m) => m.id === preferredModel)
    ) {
      setSelectedModel(preferredModel);
    }
  }, [preferredModel, models]);

  // Chat state
  const [showHistory, setShowHistory] = useState(false);
  const [showTune, setShowTune] = useState(false);
  const [systemInstruction, setSystemInstruction] = useState('');
  const [temperature, setTemperature] = useState<number>(0.7);
  const [activeChatId, setActiveChatId] = useState<string | null>(null);
  const [messages, setMessages] = useState<LocalClaudeMessage[]>([]);
  const [promptInput, setPromptInput] = useState('');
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

  const chatAbortRef = useRef<AbortController | null>(null);
  const messagesEndRef = useRef<HTMLDivElement | null>(null);

  // Files tab state
  const [attachedFile, setAttachedFile] =
    useState<PendingClaudeAttachment | null>(null);
  const [fileQuestion, setFileQuestion] = useState('');
  const [fileStreaming, setFileStreaming] = useState(false);
  const [fileAnswer, setFileAnswer] = useState('');
  const [fileError, setFileError] = useState<string | null>(null);
  const [copiedFileReply, setCopiedFileReply] = useState(false);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const fileAbortRef = useRef<AbortController | null>(null);

  // Prompt Helper tab state
  const [helperInput, setHelperInput] = useState('');
  const [helperStaged, setHelperStaged] = useState<StagedHelperItem[]>([]);

  useEffect(() => {
    return () => {
      chatAbortRef.current?.abort();
      fileAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (claudeTab === 'chat' && messages.length > 0) {
      messagesEndRef.current?.scrollIntoView({
        behavior: streaming ? 'auto' : 'smooth',
        block: 'nearest',
      });
    }
  }, [claudeTab, messages.length, streaming]);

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

  const handleSelectModel = (nextId: string) => {
    userChoseModelRef.current = true;
    setSelectedModel(nextId);
    setChatError(null);
    setFileError(null);
    void onSaveModel(nextId);
  };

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
      onNotify('Opened Claude, but could not save default email.');
    }
  };

  const handleNewChat = () => {
    if (streaming) {
      chatAbortRef.current?.abort();
      chatAbortRef.current = null;
      setStreaming(false);
      setStreamingReplyId(null);
    }
    setActiveChatId(null);
    setMessages([]);
    setPromptInput('');
    setChatError(null);
    onPlayTone?.();
  };

  const handleStopChat = () => {
    chatAbortRef.current?.abort();
    chatAbortRef.current = null;
    setStreaming(false);
    setStreamingReplyId(null);
  };

  const streamClaudeSse = async ({
    apiMessages,
    signal,
    onChunk,
    onError,
  }: {
    apiMessages: Array<{
      role: 'user' | 'assistant';
      text: string;
      attachments?: Array<{ kind: 'image' | 'pdf'; mimeType: string; data: string }>;
    }>;
    signal: AbortSignal;
    onChunk: (fullText: string) => void;
    onError: (msg: string, isMissingKey: boolean) => void;
  }): Promise<{ text: string; errored: boolean }> => {
    const currentUser = auth.currentUser;
    if (!currentUser) {
      onError('Please sign in with Google to use Claude.', false);
      return { text: '', errored: true };
    }

    const idToken = await currentUser.getIdToken();
    const res = await fetch('/api/claude/chat', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      signal,
      body: JSON.stringify({
        model: selectedModel,
        systemInstruction: systemInstruction.trim() || undefined,
        temperature,
        messages: apiMessages,
      }),
    });

    const contentType = res.headers.get('content-type') || '';
    if (!res.ok || !contentType.includes('text/event-stream')) {
      let errMsg = 'Claude could not reply right now. Please try again.';
      let errCode = '';
      try {
        const errPayload = (await res.json()) as {
          errorCode?: string;
          message?: string;
        };
        if (errPayload.message) errMsg = errPayload.message;
        if (errPayload.errorCode) errCode = errPayload.errorCode;
      } catch {
        // non-JSON
      }
      onError(errMsg, errCode === 'MISSING_ANTHROPIC_API_KEY');
      return { text: '', errored: true };
    }

    const reader = res.body?.getReader();
    if (!reader) {
      onError('Streaming is unavailable in this browser.', false);
      return { text: '', errored: true };
    }

    const decoder = new TextDecoder();
    let buffer = '';
    let accumulated = '';
    let streamErrored = false;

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
            accumulated += parsed.text;
            onChunk(accumulated);
          } else if (parsed.type === 'error') {
            streamErrored = true;
            onError(
              parsed.message ||
                'Claude stopped generating due to an error. Please try again.',
              parsed.errorCode === 'MISSING_ANTHROPIC_API_KEY'
            );
          }
        } catch {
          // ignore keepalive
        }
      }
    }

    return { text: accumulated, errored: streamErrored };
  };

  const handleSendChat = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (streaming) return;

    const cleanPrompt = promptInput.trim();
    if (!cleanPrompt) return;
    if (!selectedModel) {
      setChatError(
        apiKeyMissing
          ? 'Anthropic API key is missing. Add ANTHROPIC_API_KEY in AI Studio Settings > Secrets.'
          : 'Please select a Claude model above first.'
      );
      return;
    }

    setChatError(null);
    const userMsgId = generateFirestoreId('pmsg');
    const assistantMsgId = generateFirestoreId('pmsg');

    const userTurn: LocalClaudeMessage = {
      id: userMsgId,
      role: 'user',
      text: cleanPrompt,
      hasAttachment: false,
    };

    const placeholderAssistant: LocalClaudeMessage = {
      id: assistantMsgId,
      role: 'assistant',
      text: '',
      hasAttachment: false,
    };

    const nextHistory = [...messages, userTurn];
    const orderBase = messages.length;
    setMessages([...nextHistory, placeholderAssistant]);
    setPromptInput('');
    setStreaming(true);
    setStreamingReplyId(assistantMsgId);

    const controller = new AbortController();
    chatAbortRef.current = controller;

    let finalReply = '';
    let hadError = false;

    try {
      const result = await streamClaudeSse({
        apiMessages: nextHistory.map((m) => ({
          role: m.role,
          text: m.text || (m.hasAttachment ? `[Attached: ${m.attachmentName || 'file'}]` : ''),
        })),
        signal: controller.signal,
        onChunk: (fullText) => {
          finalReply = fullText;
          setMessages((prev) =>
            prev.map((m) =>
              m.id === assistantMsgId ? { ...m, text: fullText } : m
            )
          );
        },
        onError: (msg, missingKey) => {
          hadError = true;
          if (missingKey) setApiKeyMissing(true);
          setChatError(msg);
        },
      });
      finalReply = result.text;
      hadError = result.errored;
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        hadError = true;
        setChatError(
          'Connection interrupted while streaming from Claude. Please try again.'
        );
      }
    } finally {
      chatAbortRef.current = null;
      setStreaming(false);
      setStreamingReplyId(null);

      if (!finalReply.trim() && hadError) {
        setMessages((prev) => prev.filter((m) => m.id !== assistantMsgId));
      } else if (finalReply.trim().length > 0) {
        onPlayTone?.();
        try {
          const savedId = await onSaveChatTurn({
            existingChatId: activeChatId,
            titleSuggestion: cleanPrompt,
            model: selectedModel,
            systemInstruction: systemInstruction.trim(),
            temperature,
            userMessage: {
              id: userMsgId,
              text: cleanPrompt,
              hasAttachment: false,
              orderIndex: orderBase,
            },
            assistantMessage: {
              id: assistantMsgId,
              text: finalReply,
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
    if (streaming) handleStopChat();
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
      if (chat.model && models.some((m) => m.id === chat.model)) {
        userChoseModelRef.current = true;
        setSelectedModel(chat.model);
      }
      setSystemInstruction(chat.systemInstruction || '');
      if (typeof chat.temperature === 'number') {
        setTemperature(Math.min(1, Math.max(0, chat.temperature)));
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

  // Files tab handlers
  const handlePickClaudeFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setFileError(null);
    const detected = detectClaudeAttachment(file);
    if (!detected) {
      setFileError(
        'Unsupported file type. Attach a PNG, JPG, WebP, GIF image or a PDF document.'
      );
      return;
    }
    if (file.size === 0) {
      setFileError('The selected file is empty.');
      return;
    }
    if (file.size > MAX_CLAUDE_FILE_BYTES) {
      setFileError(
        `File is too large (${formatBytes(file.size)}). Maximum allowed size is 10 MB.`
      );
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = dataUrl.indexOf(',');
      if (!dataUrl || commaIdx < 0) {
        setFileError('Could not read the selected file.');
        return;
      }
      setAttachedFile({
        kind: detected.kind,
        name: file.name.slice(0, 140),
        sizeBytes: file.size,
        mimeType: detected.mimeType,
        base64Data: dataUrl.slice(commaIdx + 1),
        previewDataUrl: detected.kind === 'image' ? dataUrl : undefined,
      });
      onPlayTone?.();
    };
    reader.onerror = () => {
      setFileError('Failed to read the selected file from your device.');
    };
    reader.readAsDataURL(file);
  };

  const handleAskAboutFile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (fileStreaming) return;
    if (!attachedFile) {
      setFileError('Attach an image or PDF file first.');
      return;
    }
    if (!selectedModel) {
      setFileError(
        apiKeyMissing
          ? 'Anthropic API key is missing. Add ANTHROPIC_API_KEY in AI Studio Settings > Secrets.'
          : 'Please select a Claude model above first.'
      );
      return;
    }

    const questionText =
      fileQuestion.trim() ||
      (attachedFile.kind === 'pdf'
        ? 'Summarize this PDF document clearly and list the key points.'
        : 'Describe this image in detail and highlight any important text or details.');

    setFileError(null);
    setFileAnswer('');
    setFileStreaming(true);

    const controller = new AbortController();
    fileAbortRef.current = controller;

    try {
      const result = await streamClaudeSse({
        apiMessages: [
          {
            role: 'user',
            text: questionText,
            attachments: [
              {
                kind: attachedFile.kind,
                mimeType: attachedFile.mimeType,
                data: attachedFile.base64Data,
              },
            ],
          },
        ],
        signal: controller.signal,
        onChunk: (fullText) => {
          setFileAnswer(fullText);
        },
        onError: (msg, missingKey) => {
          if (missingKey) setApiKeyMissing(true);
          setFileError(msg);
        },
      });
      if (result.text.trim()) {
        onPlayTone?.();
      }
    } catch (err) {
      if ((err as { name?: string })?.name !== 'AbortError') {
        setFileError(
          'Connection interrupted while analyzing your file with Claude. Please try again.'
        );
      }
    } finally {
      fileAbortRef.current = null;
      setFileStreaming(false);
    }
  };

  const handleStageHelper = async () => {
    const trimmed = helperInput.trim();
    if (!trimmed) return;
    await copyText(trimmed);
    setHelperStaged((prev) => [
      {
        id: `clh_${Date.now()}`,
        model: selectedModel || 'Claude',
        account: optimisticDefaultEmail || 'No default email',
        text: trimmed,
      },
      ...prev,
    ]);
    setHelperInput('');
  };

  return (
    <section
      aria-labelledby="claude-section-heading"
      className="rounded-xl bg-[#181E36] border border-[#424656] p-4 sm:p-5 flex flex-col gap-4"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#FE9400]/20 border border-[#FE9400]/50 flex items-center justify-center shrink-0">
            <Bot className="w-4 h-4 text-[#FFBC7C]" />
          </div>
          <div className="min-w-0">
            <h2
              id="claude-section-heading"
              className="font-display font-bold text-base text-[#DCE1FF] leading-tight"
            >
              Claude
            </h2>
            <p className="text-[11px] text-[#C2C6D8] truncate">
              Chat, File &amp; PDF analysis, and Prompt Helper
            </p>
          </div>
        </div>
      </div>

      {/* Shared Provider Account Bar */}
      <ProviderAccountBar
        provider="claude"
        accounts={optimisticAccounts}
        defaultEmail={optimisticDefaultEmail}
        onSelectDefaultAndOpen={handleSelectDefaultAndOpen}
        onOpenManageAccounts={() => setAccountModalOpen(true)}
        onNotify={onNotify}
        onPlayTone={onPlayTone}
      />

      {/* Segmented 3-Tab Control (Chat | Files | Prompt Helper) */}
      <div
        role="tablist"
        aria-label="Claude tools"
        className="grid grid-cols-3 p-1 rounded-xl bg-[#060D24] border border-[#424656] gap-1"
      >
        {(
          [
            { id: 'chat', label: 'Chat', icon: MessageSquare },
            { id: 'files', label: 'Files', icon: Paperclip },
            { id: 'helper', label: 'Prompt Helper', icon: Wand2 },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const active = claudeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => setClaudeTab(tab.id)}
              className={`min-h-[40px] py-2 px-2 rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#0066FF] text-[#F8F7FF]'
                  : 'text-[#C2C6D8] hover:text-[#DCE1FF]'
              }`}
            >
              <Icon className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{tab.label}</span>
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
            <span>ANTHROPIC_API_KEY Setup Needed</span>
          </div>
          <p className="text-xs leading-relaxed text-[#DCE1FF]">
            Anthropic API key is missing. Add ANTHROPIC_API_KEY in AI Studio
            Settings &gt; Secrets.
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
      {claudeTab === 'chat' && (
        <div className="flex flex-col gap-3.5">
          <ProviderModelBar
            providerLabel="Claude"
            tabLabel="chat"
            allModels={models}
            tabModels={models}
            selectedModel={selectedModel}
            onSelectModel={handleSelectModel}
            modelsLoading={modelsLoading}
            modelError={modelError}
            isOfflineFallback={isOfflineFallback}
            onRefreshModels={() => void fetchModels()}
            userTierMap={claudeTierMap}
            onSaveTierMap={onSaveTierMap}
            getTier={getClaudeEffectiveTier}
            paidBadgeLabel="Paid (API credits)"
            helperNote="Anthropic API usage uses paid API credits unless tagged otherwise."
            onNotify={onNotify}
          />

          {/* Chat Toolbar: History | Tune | New Chat */}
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
                  Saved Claude Chats ({savedChats.length})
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
                  Your Claude chats are saved automatically as soon as Claude
                  replies.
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
                    htmlFor="claude-temp-slider"
                    className="text-xs font-semibold text-[#DCE1FF]"
                  >
                    Temperature
                  </label>
                  <span className="font-mono-studio text-xs font-bold text-[#FFBC7C] tabular-nums">
                    {temperature.toFixed(1)}
                  </span>
                </div>
                <input
                  id="claude-temp-slider"
                  type="range"
                  min={0}
                  max={1}
                  step={0.1}
                  value={temperature}
                  onChange={(e) => setTemperature(Number(e.target.value))}
                  className="w-full accent-[#0066FF] cursor-pointer"
                />
                <div className="flex justify-between text-[10px] text-[#8C90A1]">
                  <span>0.0 Focused</span>
                  <span>0.5 Balanced</span>
                  <span>1.0 Creative</span>
                </div>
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
                  placeholder="e.g. Write crisp documentary narration scripts with clear hooks..."
                  className="w-full rounded-lg bg-[#060D24] border border-[#424656] p-2.5 text-xs text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
                />
              </label>
            </div>
          )}

          {/* Insert Saved Master Prompt Dropdown */}
          {prompts.length > 0 && (
            <select
              defaultValue=""
              aria-label="Insert a saved Master Prompt into Claude"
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

          {/* Chat Thread */}
          <div className="min-h-[260px] max-h-[520px] overflow-y-auto rounded-xl bg-[#060D24] border border-[#424656] p-3.5 sm:p-4 flex flex-col gap-3.5">
            {messages.length === 0 ? (
              <div className="my-auto py-8 text-center flex flex-col items-center gap-2">
                <Bot className="w-6 h-6 text-[#FFBC7C]" />
                <p className="text-sm font-semibold text-[#DCE1FF]">
                  Ask Claude anything
                </p>
                <p className="text-xs text-[#8C90A1] max-w-md">
                  Write long-context scripts, refine video hooks, review outlines,
                  and save your chats automatically to your account.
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
                        {msg.hasAttachment && (
                          <span className="inline-flex items-center gap-1.5 text-[11px] bg-black/20 px-2 py-1 rounded-md w-fit">
                            <Paperclip className="w-3.5 h-3.5" />
                            <span>{msg.attachmentName || 'File attached'}</span>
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
                        <span className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#FFBC7C]">
                          <Bot className="w-3.5 h-3.5" />
                          <span>Claude</span>
                          {isCurrentlyStreaming && (
                            <Loader2 className="w-3 h-3 animate-spin text-[#B3C5FF]" />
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

          {/* Chat Composer */}
          <form
            onSubmit={(e) => void handleSendChat(e)}
            className="flex items-end gap-2"
          >
            <textarea
              rows={2}
              value={promptInput}
              onChange={(e) => setPromptInput(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey) {
                  e.preventDefault();
                  void handleSendChat();
                }
              }}
              placeholder="Message Claude..."
              aria-label="Message Claude"
              className="flex-1 min-h-[48px] max-h-44 rounded-xl bg-[#060D24] border border-[#424656] px-3.5 py-2.5 text-sm text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none resize-y"
            />

            {streaming ? (
              <button
                type="button"
                onClick={handleStopChat}
                className="min-h-[48px] px-4 py-2 rounded-xl bg-[#BA1A1A] hover:brightness-110 text-white text-xs font-semibold inline-flex items-center gap-1.5 shrink-0"
              >
                <Square className="w-3.5 h-3.5" />
                <span>Stop</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!promptInput.trim()}
                className="min-h-[48px] px-4 py-2 rounded-xl bg-[#0066FF] hover:bg-[#0054D6] text-[#F8F7FF] text-xs font-semibold inline-flex items-center gap-1.5 disabled:opacity-50 shrink-0"
              >
                <Send className="w-3.5 h-3.5" />
                <span>Send</span>
              </button>
            )}
          </form>
        </div>
      )}

      {/* TAB 2: Files (Images & PDFs up to 10 MB) */}
      {claudeTab === 'files' && (
        <div className="flex flex-col gap-3.5">
          <ProviderModelBar
            providerLabel="Claude"
            tabLabel="files"
            allModels={models}
            tabModels={models}
            selectedModel={selectedModel}
            onSelectModel={handleSelectModel}
            modelsLoading={modelsLoading}
            modelError={modelError}
            isOfflineFallback={isOfflineFallback}
            onRefreshModels={() => void fetchModels()}
            userTierMap={claudeTierMap}
            onSaveTierMap={onSaveTierMap}
            getTier={getClaudeEffectiveTier}
            paidBadgeLabel="Paid (API credits)"
            onNotify={onNotify}
          />

          <input
            ref={fileInputRef}
            type="file"
            accept=".png,.jpg,.jpeg,.webp,.gif,.pdf,image/png,image/jpeg,image/webp,image/gif,application/pdf"
            onChange={handlePickClaudeFile}
            className="hidden"
          />

          <form
            onSubmit={(e) => void handleAskAboutFile(e)}
            className="rounded-xl bg-[#141A32] border border-[#424656] p-3.5 sm:p-4 flex flex-col gap-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#DCE1FF]">
                  Attach Image or PDF (up to 10 MB)
                </div>
                <div className="text-[11px] text-[#8C90A1]">
                  Supports PNG, JPG, WebP, GIF, and PDF documents
                </div>
              </div>

              <button
                type="button"
                disabled={fileStreaming}
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex items-center gap-2 min-h-[42px] px-4 py-2 rounded-lg bg-[#060D24] border border-[#424656] hover:border-[#B3C5FF] text-xs font-semibold text-[#DCE1FF] disabled:opacity-50"
              >
                <ImagePlus className="w-4 h-4 text-[#FFBC7C]" />
                <span>{attachedFile ? 'Change file' : 'Attach file'}</span>
              </button>
            </div>

            {attachedFile && (
              <div className="rounded-xl bg-[#060D24] border border-[#424656] p-3 flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  {attachedFile.previewDataUrl ? (
                    <img
                      src={attachedFile.previewDataUrl}
                      alt={attachedFile.name}
                      className="w-12 h-12 rounded-lg object-cover border border-[#424656] shrink-0"
                    />
                  ) : (
                    <div className="w-12 h-12 rounded-lg bg-[#141A32] border border-[#424656] flex items-center justify-center shrink-0">
                      <FileText className="w-5 h-5 text-[#FFBC7C]" />
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#DCE1FF] truncate">
                      {attachedFile.name}
                    </div>
                    <div className="text-[11px] text-[#8C90A1] tabular-nums">
                      {attachedFile.kind === 'pdf' ? 'PDF Document' : 'Image'} ·{' '}
                      {formatBytes(attachedFile.sizeBytes)}
                    </div>
                  </div>
                </div>

                <button
                  type="button"
                  disabled={fileStreaming}
                  onClick={() => setAttachedFile(null)}
                  className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg bg-[#181E36] border border-[#424656] hover:border-[#FFB4AB] text-xs font-semibold text-[#FFB4AB] disabled:opacity-50 shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Remove</span>
                </button>
              </div>
            )}

            <label className="flex flex-col gap-1.5">
              <span className="text-xs font-semibold text-[#C2C6D8]">
                Question about this file
              </span>
              <textarea
                rows={3}
                value={fileQuestion}
                onChange={(e) => setFileQuestion(e.target.value)}
                placeholder="e.g. Extract all key dates, summarize the main sections, or critique this thumbnail..."
                className="w-full rounded-xl bg-[#060D24] border border-[#424656] p-3 text-sm text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
              />
            </label>

            <div className="flex items-center gap-2">
              {fileStreaming ? (
                <button
                  type="button"
                  onClick={() => {
                    fileAbortRef.current?.abort();
                    setFileStreaming(false);
                  }}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#BA1A1A] text-white text-xs font-semibold inline-flex items-center justify-center gap-2"
                >
                  <Square className="w-3.5 h-3.5" />
                  <span>Stop analysis</span>
                </button>
              ) : (
                <button
                  type="submit"
                  disabled={!attachedFile || !selectedModel}
                  className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#0066FF] hover:bg-[#0054D6] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
                >
                  <Send className="w-4 h-4" />
                  <span>Ask Claude about file</span>
                </button>
              )}
            </div>
          </form>

          {fileError && (
            <div
              role="alert"
              className="rounded-xl bg-[#93000A]/30 border border-[#FFB4AB]/50 px-3.5 py-2.5 text-xs font-semibold text-[#FFB4AB] flex items-start justify-between gap-2"
            >
              <div className="flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{fileError}</span>
              </div>
              <button
                type="button"
                onClick={() => setFileError(null)}
                aria-label="Dismiss file error"
                className="text-[#FFB4AB]/80 hover:text-[#FFB4AB] shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {(fileAnswer || fileStreaming) && (
            <div className="rounded-xl bg-[#060D24] border border-[#424656] p-4 flex flex-col gap-3">
              <div className="flex items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-bold text-[#FFBC7C]">
                  <Bot className="w-4 h-4" />
                  <span>Claude Reply</span>
                  {fileStreaming && (
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#B3C5FF]" />
                  )}
                </span>

                {fileAnswer.trim().length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      void copyText(fileAnswer);
                      setCopiedFileReply(true);
                      window.setTimeout(() => setCopiedFileReply(false), 1500);
                    }}
                    className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#141A32] border border-[#424656] hover:border-[#B3C5FF] text-xs font-semibold text-[#B3C5FF]"
                  >
                    {copiedFileReply ? (
                      <>
                        <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                        <span className="text-[#7CE8A8]">Copied</span>
                      </>
                    ) : (
                      <>
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </>
                    )}
                  </button>
                )}
              </div>

              {fileAnswer ? (
                <ProviderMarkdown
                  content={fileAnswer}
                  onCopyCode={(codeText) => void copyText(codeText)}
                />
              ) : (
                <p className="text-xs text-[#8C90A1] italic">
                  Reading file and generating answer...
                </p>
              )}
            </div>
          )}
        </div>
      )}

      {/* TAB 3: Prompt Helper (Copy Prompt & Open Claude workflow) */}
      {claudeTab === 'helper' && (
        <div className="flex flex-col gap-3.5">
          {prompts.length > 0 && (
            <select
              defaultValue=""
              aria-label="Insert saved Master Prompt"
              onChange={(e) => {
                const p = prompts.find((item) => item.id === e.target.value);
                if (p) setHelperInput(p.promptText);
                e.target.value = '';
              }}
              className="w-full min-h-[44px] rounded-xl bg-[#060D24] border border-[#424656] px-3 py-2 text-xs text-[#C2C6D8] focus:border-[#B3C5FF] focus:outline-none"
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

          <div className="min-h-[140px] max-h-64 overflow-y-auto rounded-xl bg-[#060D24] border border-[#424656] p-3.5 flex flex-col gap-2.5">
            {helperStaged.length === 0 ? (
              <p className="text-sm text-[#C2C6D8] leading-relaxed">
                Prepare a prompt below, tap{' '}
                <span className="text-[#B3C5FF] font-semibold">Copy Prompt</span>{' '}
                to copy it to your clipboard, then tap{' '}
                <span className="text-[#FFBC7C] font-semibold">Open Claude</span>{' '}
                to paste it straight into claude.ai.
              </p>
            ) : (
              helperStaged.map((item) => (
                <div
                  key={item.id}
                  className="rounded-lg bg-[#141A32] border border-[#424656]/70 p-3 flex items-start justify-between gap-3"
                >
                  <div className="min-w-0">
                    <div className="text-[11px] text-[#8C90A1] mb-1">
                      {item.model} · {item.account}
                    </div>
                    <p className="text-sm text-[#DCE1FF] whitespace-pre-wrap break-words">
                      {item.text}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void copyText(item.text)}
                    className="p-2 rounded-lg bg-[#181E36] border border-[#424656] text-[#B3C5FF] hover:text-[#DCE1FF] shrink-0"
                    aria-label="Copy staged prompt"
                  >
                    <Copy className="w-4 h-4" />
                  </button>
                </div>
              ))
            )}
          </div>

          <textarea
            rows={3}
            value={helperInput}
            onChange={(e) => setHelperInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                void handleStageHelper();
              }
            }}
            placeholder="Write or paste a prompt for Claude..."
            aria-label="Prompt helper for Claude"
            className="w-full min-h-[88px] rounded-xl bg-[#060D24] border border-[#424656] p-3.5 text-sm leading-relaxed text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none resize-y"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => void handleStageHelper()}
              disabled={!helperInput.trim()}
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#0066FF] hover:bg-[#0054D6] active:scale-[0.99] text-[#F8F7FF] text-sm font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-all"
            >
              <Copy className="w-4 h-4" />
              <span>Copy Prompt</span>
            </button>

            <a
              href="https://claude.ai/new"
              target="_blank"
              rel="noopener noreferrer"
              className="w-full min-h-[48px] px-5 py-3 rounded-xl bg-[#141A32] border border-[#424656] hover:border-[#FE9400] text-sm font-semibold text-[#FFBC7C] inline-flex items-center justify-center gap-2 transition-colors"
            >
              <span>Open Claude</span>
              <ExternalLink className="w-4 h-4" />
            </a>
          </div>
        </div>
      )}

      {/* Shared Saved Accounts Dialog */}
      <SavedAccountsModal
        open={accountModalOpen}
        onClose={() => setAccountModalOpen(false)}
        title="Claude Saved Accounts"
        subtitle="Select your default Claude email or save a new email below."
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
