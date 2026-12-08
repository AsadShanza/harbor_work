import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Download,
  Info,
  Loader2,
  Pencil,
  Play,
  Trash2,
  Volume2,
  X,
} from 'lucide-react';
import { decodeBase64ToBytes, triggerBlobDownload } from '../lib/audioWav';
import { auth } from '../lib/firebase';
import { getOpenAiEffectiveTier } from '../lib/providerTierMapping';
import { ProviderModelBar } from './ProviderModelBar';
import {
  generateFirestoreId,
  SCHEMA_LIMITS,
  type GeminiModelTier,
  type OpenAIVoiceItem,
  type ProviderModelOption,
} from '../types';

const OPENAI_VOICES: Array<{ id: string; label: string }> = [
  { id: 'alloy', label: 'Alloy · Balanced & neutral' },
  { id: 'ash', label: 'Ash · Clear & grounded' },
  { id: 'ballad', label: 'Ballad · Warm & melodic' },
  { id: 'coral', label: 'Coral · Expressive & natural' },
  { id: 'echo', label: 'Echo · Smooth & resonant' },
  { id: 'fable', label: 'Fable · Storytelling narrator' },
  { id: 'nova', label: 'Nova · Bright & engaging' },
  { id: 'onyx', label: 'Onyx · Deep documentary' },
  { id: 'sage', label: 'Sage · Calm & measured' },
  { id: 'shimmer', label: 'Shimmer · Light & crisp' },
];

function mp3Base64ToBlob(base64Audio: string, mimeType = 'audio/mpeg'): Blob {
  const bytes = decodeBase64ToBytes(base64Audio);
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: mimeType || 'audio/mpeg' });
}

interface ActiveMp3Clip {
  id: string;
  title: string;
  voiceName: string;
  model: string;
  audioUrl: string;
  mp3Blob: Blob;
  audioStoredInDb: boolean;
}

interface ChatGptVoiceTabProps {
  allModels: ProviderModelOption[];
  voiceModels: ProviderModelOption[];
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
  modelsLoading: boolean;
  modelError: string | null;
  isOfflineFallback?: boolean;
  onRefreshModels: () => void;
  userTierMap: Record<string, GeminiModelTier>;
  onSaveTierMap: (nextMap: Record<string, GeminiModelTier>) => Promise<void>;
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
  onMissingApiKey: () => void;
  onPlayTone?: () => void;
  onNotify: (msg: string) => void;
}

export function ChatGptVoiceTab({
  allModels,
  voiceModels,
  selectedModel,
  onSelectModel,
  modelsLoading,
  modelError,
  isOfflineFallback = false,
  onRefreshModels,
  userTierMap,
  onSaveTierMap,
  savedVoices,
  onSaveVoiceItem,
  onRenameVoiceItem,
  onDeleteVoiceItem,
  onMissingApiKey,
  onPlayTone,
  onNotify,
}: ChatGptVoiceTabProps) {
  const [textInput, setTextInput] = useState(
    'In 1999, nobody believed a small graphics chip maker could reshape modern computing.'
  );
  const [voiceName, setVoiceName] = useState('alloy');
  const [styleInstruction, setStyleInstruction] = useState('');
  const [generating, setGenerating] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [sizeNotice, setSizeNotice] = useState<string | null>(null);

  const [activeClip, setActiveClip] = useState<ActiveMp3Clip | null>(null);
  const [sessionAudioMap, setSessionAudioMap] = useState<
    Record<string, { base64: string; mimeType: string }>
  >({});

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [savingRename, setSavingRename] = useState(false);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const audioRef = useRef<HTMLAudioElement | null>(null);
  const activeUrlRef = useRef<string | null>(null);

  useEffect(() => {
    return () => {
      if (activeUrlRef.current) {
        URL.revokeObjectURL(activeUrlRef.current);
        activeUrlRef.current = null;
      }
    };
  }, []);

  const loadAudioIntoPlayer = (
    item: {
      id: string;
      title: string;
      voiceName: string;
      model: string;
      mimeType: string;
      audioStoredInDb: boolean;
    },
    base64Audio: string,
    autoPlay = true
  ) => {
    const mp3Blob = mp3Base64ToBlob(base64Audio, item.mimeType || 'audio/mpeg');
    const nextUrl = URL.createObjectURL(mp3Blob);
    if (activeUrlRef.current) {
      URL.revokeObjectURL(activeUrlRef.current);
    }
    activeUrlRef.current = nextUrl;

    setActiveClip({
      id: item.id,
      title: item.title,
      voiceName: item.voiceName,
      model: item.model,
      audioUrl: nextUrl,
      mp3Blob,
      audioStoredInDb: item.audioStoredInDb,
    });

    if (autoPlay) {
      window.setTimeout(() => {
        audioRef.current?.play().catch(() => {
          // User can tap play directly if autoplay is restricted
        });
      }, 40);
    }
  };

  const handleGenerateVoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (generating) return;

    const cleanText = textInput
      .trim()
      .slice(0, SCHEMA_LIMITS.GEMINI_VOICE_TEXT_MAX);
    if (!cleanText) {
      setVoiceError('Enter text to generate spoken audio.');
      return;
    }
    if (!selectedModel) {
      setVoiceError('Select an OpenAI TTS voice model above first.');
      return;
    }

    const currentUser = auth.currentUser;
    if (!currentUser) {
      setVoiceError('Please sign in with Google to generate voice audio.');
      return;
    }

    setVoiceError(null);
    setSizeNotice(null);
    setGenerating(true);

    try {
      const idToken = await currentUser.getIdToken();
      const res = await fetch('/api/openai/voice', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          model: selectedModel,
          text: cleanText,
          voiceName,
          styleInstruction: styleInstruction
            .trim()
            .slice(0, SCHEMA_LIMITS.GEMINI_VOICE_STYLE_MAX),
        }),
      });

      const payload = (await res.json()) as {
        errorCode?: string;
        message?: string;
        audioBase64?: string;
        mimeType?: string;
      };

      if (!res.ok || !payload.audioBase64) {
        if (payload.errorCode === 'MISSING_OPENAI_API_KEY') {
          onMissingApiKey();
        }
        setVoiceError(
          payload.message ||
            'OpenAI could not generate voice audio. Try another voice or model.'
        );
        return;
      }

      const audioBase64 = payload.audioBase64;
      const mimeType = payload.mimeType || 'audio/mpeg';
      const clipId = generateFirestoreId('oavoice');
      const title =
        cleanText
          .replace(/\s+/g, ' ')
          .slice(0, 64)
          .trim() || `${voiceName} voice clip`;
      const fitsInFirestore =
        audioBase64.length <= SCHEMA_LIMITS.GEMINI_VOICE_AUDIO_MAX_CHARS;

      if (!fitsInFirestore) {
        setSessionAudioMap((prev) => ({
          ...prev,
          [clipId]: { base64: audioBase64, mimeType },
        }));
        setSizeNotice(
          'This MP3 clip is large, so its metadata was saved to history while the audio stays in this browser session only. Download the MP3 file to keep it permanently.'
        );
      }

      loadAudioIntoPlayer(
        {
          id: clipId,
          title,
          voiceName,
          model: selectedModel,
          mimeType,
          audioStoredInDb: fitsInFirestore,
        },
        audioBase64,
        true
      );
      onPlayTone?.();

      try {
        await onSaveVoiceItem({
          id: clipId,
          title,
          text: cleanText,
          voiceName,
          styleInstruction: styleInstruction.trim(),
          model: selectedModel,
          audioStoredInDb: fitsInFirestore,
          ...(fitsInFirestore ? { audioBase64 } : {}),
          mimeType,
        });
      } catch (saveErr) {
        setVoiceError(
          saveErr instanceof Error
            ? saveErr.message
            : 'Audio generated, but saving to history failed.'
        );
      }
    } catch {
      setVoiceError(
        'Could not reach the server to generate voice audio. Check your connection and retry.'
      );
    } finally {
      setGenerating(false);
    }
  };

  const resolveItemAudio = (
    item: OpenAIVoiceItem
  ): { base64: string; mimeType: string } | null => {
    if (item.audioBase64) {
      return { base64: item.audioBase64, mimeType: item.mimeType || 'audio/mpeg' };
    }
    return sessionAudioMap[item.id] || null;
  };

  const handlePlayHistoryItem = (item: OpenAIVoiceItem) => {
    const resolved = resolveItemAudio(item);
    if (!resolved) {
      setVoiceError(
        'Audio for this older long clip was not stored permanently due to Firestore size limits and is no longer in session memory.'
      );
      return;
    }
    setVoiceError(null);
    loadAudioIntoPlayer(item, resolved.base64, true);
    onPlayTone?.();
  };

  const handleDownloadHistoryMp3 = (item: OpenAIVoiceItem) => {
    const resolved = resolveItemAudio(item);
    if (!resolved) {
      setVoiceError(
        'Audio for this clip is no longer in session memory. Generate it again to download MP3.'
      );
      return;
    }
    const blob = mp3Base64ToBlob(resolved.base64, resolved.mimeType);
    triggerBlobDownload(blob, `${item.title || item.voiceName}.mp3`);
    onPlayTone?.();
    onNotify('Downloaded MP3');
  };

  const handleSubmitRename = async (voiceId: string) => {
    const clean = renameValue.trim();
    if (!clean) return;
    setSavingRename(true);
    setVoiceError(null);
    try {
      await onRenameVoiceItem(voiceId, clean);
      setRenamingId(null);
      setRenameValue('');
      onNotify('Voice clip renamed');
    } catch (err) {
      setVoiceError(
        err instanceof Error ? err.message : 'Could not rename voice clip.'
      );
    } finally {
      setSavingRename(false);
    }
  };

  const handleConfirmDelete = async (voiceId: string) => {
    setDeletingId(voiceId);
    setVoiceError(null);
    try {
      await onDeleteVoiceItem(voiceId);
      setConfirmDeleteId(null);
      if (activeClip?.id === voiceId) {
        if (activeUrlRef.current) {
          URL.revokeObjectURL(activeUrlRef.current);
          activeUrlRef.current = null;
        }
        setActiveClip(null);
      }
      setSessionAudioMap((prev) => {
        if (!(voiceId in prev)) return prev;
        const next = { ...prev };
        delete next[voiceId];
        return next;
      });
      onNotify('Voice clip deleted');
    } catch (err) {
      setVoiceError(
        err instanceof Error ? err.message : 'Could not delete voice clip.'
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <ProviderModelBar
        providerLabel="ChatGPT"
        tabLabel="voice"
        allModels={allModels}
        tabModels={voiceModels}
        selectedModel={selectedModel}
        onSelectModel={onSelectModel}
        modelsLoading={modelsLoading}
        modelError={modelError}
        isOfflineFallback={isOfflineFallback}
        onRefreshModels={onRefreshModels}
        userTierMap={userTierMap}
        onSaveTierMap={onSaveTierMap}
        getTier={getOpenAiEffectiveTier}
        paidBadgeLabel="Paid"
        onNotify={onNotify}
      />

      {/* Voice Script & Controls Form */}
      <form
        onSubmit={(e) => void handleGenerateVoice(e)}
        className="rounded-xl bg-[#141A32] border border-[#424656] p-3.5 sm:p-4 flex flex-col gap-3"
      >
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="openai-voice-text"
              className="text-xs font-semibold text-[#DCE1FF]"
            >
              Script to speak
            </label>
            <span className="font-mono-studio text-[11px] text-[#8C90A1] tabular-nums">
              {textInput.length.toLocaleString()} /{' '}
              {SCHEMA_LIMITS.GEMINI_VOICE_TEXT_MAX.toLocaleString()}
            </span>
          </div>
          <textarea
            id="openai-voice-text"
            rows={4}
            maxLength={SCHEMA_LIMITS.GEMINI_VOICE_TEXT_MAX}
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            placeholder="Type or paste narration text for OpenAI TTS..."
            className="w-full rounded-xl bg-[#060D24] border border-[#424656] p-3 text-sm leading-relaxed text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold text-[#C2C6D8]">
              OpenAI voice
            </span>
            <select
              aria-label="OpenAI voice"
              value={voiceName}
              onChange={(e) => setVoiceName(e.target.value)}
              className="w-full min-h-[42px] rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 text-xs font-semibold text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
            >
              {OPENAI_VOICES.map((v) => (
                <option key={v.id} value={v.id}>
                  {v.label}
                </option>
              ))}
            </select>
          </label>

          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold text-[#C2C6D8]">
              Style instruction (optional)
            </span>
            <input
              type="text"
              maxLength={SCHEMA_LIMITS.GEMINI_VOICE_STYLE_MAX}
              value={styleInstruction}
              onChange={(e) => setStyleInstruction(e.target.value)}
              placeholder="Applied by gpt-4o-mini-tts (e.g. calm narrator)"
              className="w-full min-h-[42px] rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 text-xs text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
            />
          </label>
        </div>

        <button
          type="submit"
          disabled={generating || !textInput.trim() || !selectedModel}
          className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#0066FF] hover:bg-[#0054D6] text-[#F8F7FF] text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
        >
          {generating ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Generating voice...</span>
            </>
          ) : (
            <>
              <Volume2 className="w-4 h-4" />
              <span>Generate voice</span>
            </>
          )}
        </button>
      </form>

      {voiceError && (
        <div
          role="alert"
          className="rounded-xl bg-[#93000A]/30 border border-[#FFB4AB]/50 px-3.5 py-2.5 text-xs font-semibold text-[#FFB4AB] flex items-start justify-between gap-2"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{voiceError}</span>
          </div>
          <button
            type="button"
            onClick={() => setVoiceError(null)}
            aria-label="Dismiss voice error"
            className="text-[#FFB4AB]/80 hover:text-[#FFB4AB] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {sizeNotice && (
        <div
          role="status"
          className="rounded-xl bg-[#FE9400]/15 border border-[#FE9400]/50 px-3.5 py-2.5 text-xs text-[#FFBC7C] flex items-start gap-2"
        >
          <Info className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{sizeNotice}</span>
        </div>
      )}

      {/* Active MP3 Player & Download MP3 */}
      {activeClip && (
        <div className="rounded-xl bg-[#060D24] border border-[#0066FF]/60 p-3.5 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-[#DCE1FF] truncate">
                {activeClip.title}
              </div>
              <div className="text-[11px] text-[#8C90A1] truncate">
                {activeClip.voiceName} · {activeClip.model} · MP3
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                triggerBlobDownload(
                  activeClip.mp3Blob,
                  `${activeClip.title || activeClip.voiceName}.mp3`
                );
                onPlayTone?.();
                onNotify('Downloaded MP3');
              }}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0066FF] hover:bg-[#0054D6] text-white text-xs font-semibold shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download MP3</span>
            </button>
          </div>

          <audio
            ref={audioRef}
            controls
            src={activeClip.audioUrl}
            className="w-full h-10"
          />
        </div>
      )}

      {/* Saved MP3 Voice History */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-[#DCE1FF]">
            Voice History ({savedVoices.length})
          </h3>
          <span className="text-[11px] text-[#8C90A1]">MP3 · OpenAI TTS</span>
        </div>

        {savedVoices.length === 0 ? (
          <div className="rounded-xl bg-[#060D24] border border-[#424656] p-5 text-center text-xs text-[#8C90A1]">
            Generated voice clips appear here for playback, renaming, and MP3
            download.
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {savedVoices.map((item) => {
              const hasAudio = Boolean(resolveItemAudio(item));
              const isPlayingThis = activeClip?.id === item.id;
              const isRenaming = renamingId === item.id;
              const isConfirmDelete = confirmDeleteId === item.id;
              const isDeleting = deletingId === item.id;

              return (
                <div
                  key={item.id}
                  className={`rounded-xl border p-3 flex flex-col gap-2.5 ${
                    isPlayingThis
                      ? 'bg-[#222941] border-[#0066FF]'
                      : 'bg-[#060D24] border-[#424656]'
                  }`}
                >
                  {isRenaming ? (
                    <div className="flex items-center gap-2">
                      <input
                        type="text"
                        value={renameValue}
                        maxLength={SCHEMA_LIMITS.GEMINI_VOICE_TITLE_MAX}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') {
                            e.preventDefault();
                            void handleSubmitRename(item.id);
                          }
                        }}
                        aria-label="Rename voice clip"
                        className="flex-1 min-h-[36px] rounded-lg bg-[#141A32] border border-[#424656] px-2.5 py-1 text-xs text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
                      />
                      <button
                        type="button"
                        disabled={savingRename || !renameValue.trim()}
                        onClick={() => void handleSubmitRename(item.id)}
                        className="px-3 py-1.5 rounded-lg bg-[#0066FF] text-white text-xs font-semibold disabled:opacity-50"
                      >
                        {savingRename ? 'Saving...' : 'Save'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setRenamingId(null)}
                        className="px-2.5 py-1.5 rounded-lg bg-[#181E36] text-[#C2C6D8] text-xs"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-bold text-[#DCE1FF] truncate">
                            {item.title}
                          </span>
                          {!item.audioStoredInDb && (
                            <span className="px-1.5 py-0.5 rounded bg-[#FE9400]/20 text-[10px] font-semibold text-[#FFBC7C]">
                              Session only
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-[#8C90A1] mt-0.5">
                          {item.voiceName} · {item.model}
                          {item.styleInstruction
                            ? ` · "${item.styleInstruction}"`
                            : ''}
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0 flex-wrap">
                        <button
                          type="button"
                          disabled={!hasAudio}
                          onClick={() => handlePlayHistoryItem(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0066FF] hover:bg-[#0054D6] text-white text-[11px] font-semibold disabled:opacity-40"
                        >
                          <Play className="w-3 h-3" />
                          <span>Play</span>
                        </button>

                        <button
                          type="button"
                          disabled={!hasAudio}
                          onClick={() => handleDownloadHistoryMp3(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#181E36] border border-[#424656] hover:border-[#B3C5FF] text-[#B3C5FF] text-[11px] font-semibold disabled:opacity-40"
                        >
                          <Download className="w-3 h-3" />
                          <span>MP3</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            setRenamingId(item.id);
                            setRenameValue(item.title);
                            setConfirmDeleteId(null);
                          }}
                          aria-label={`Rename ${item.title}`}
                          className="p-1.5 rounded-lg text-[#8C90A1] hover:text-[#DCE1FF]"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>

                        <button
                          type="button"
                          onClick={() =>
                            setConfirmDeleteId(
                              isConfirmDelete ? null : item.id
                            )
                          }
                          aria-label={`Delete ${item.title}`}
                          className="p-1.5 rounded-lg text-[#8C90A1] hover:text-[#FFB4AB]"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  )}

                  {!hasAudio && !isRenaming && (
                    <p className="text-[11px] text-[#8C90A1]">
                      Audio exceeded database size cap when created; re-generate
                      if needed again.
                    </p>
                  )}

                  {isConfirmDelete && (
                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#424656]/60">
                      <span className="text-[11px] text-[#FFB4AB] font-medium">
                        Delete this saved voice clip?
                      </span>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={() => void handleConfirmDelete(item.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md bg-[#BA1A1A] text-white text-[11px] font-semibold disabled:opacity-50"
                        >
                          <Check className="w-3 h-3" />
                          <span>
                            {isDeleting ? 'Deleting...' : 'Confirm Delete'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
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
    </div>
  );
}
