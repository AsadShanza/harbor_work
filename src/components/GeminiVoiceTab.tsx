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
import {
  estimatePcmDurationSec,
  pcmBase64ToWavBlob,
  triggerBlobDownload,
} from '../lib/audioWav';
import { auth } from '../lib/firebase';
import {
  generateFirestoreId,
  SCHEMA_LIMITS,
  type GeminiModelOption,
  type GeminiModelTier,
  type GeminiVoiceItem,
} from '../types';
import { GeminiModelBar } from './GeminiModelBar';

const PREBUILT_VOICES: Array<{ id: string; label: string }> = [
  { id: 'Kore', label: 'Kore · Firm & clear' },
  { id: 'Puck', label: 'Puck · Upbeat & bright' },
  { id: 'Charon', label: 'Charon · Informative & deep' },
  { id: 'Fenrir', label: 'Fenrir · Energetic & bold' },
  { id: 'Zephyr', label: 'Zephyr · Warm & calm' },
  { id: 'Aoede', label: 'Aoede · Smooth & melodic' },
  { id: 'Leda', label: 'Leda · Youthful & crisp' },
  { id: 'Orus', label: 'Orus · Steady narrator' },
];

interface ActiveClip {
  id: string;
  title: string;
  voiceName: string;
  model: string;
  durationSec: number;
  audioUrl: string;
  wavBlob: Blob;
  audioStoredInDb: boolean;
}

interface GeminiVoiceTabProps {
  allModels: GeminiModelOption[];
  voiceModels: GeminiModelOption[];
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
  modelsLoading: boolean;
  modelError: string | null;
  isOfflineFallback?: boolean;
  onRefreshModels: () => void;
  userTierMap: Record<string, GeminiModelTier>;
  onSaveTierMap: (nextMap: Record<string, GeminiModelTier>) => Promise<void>;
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
  onMissingApiKey: () => void;
  onPlayTone?: () => void;
  onNotify: (msg: string) => void;
}

export function GeminiVoiceTab({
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
}: GeminiVoiceTabProps) {
  const [textInput, setTextInput] = useState(
    'In 1999, nobody believed a small graphics chip maker could reshape modern computing.'
  );
  const [voiceName, setVoiceName] = useState('Kore');
  const [styleInstruction, setStyleInstruction] = useState('');
  const [generating, setGenerating] = useState(false);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [sizeNotice, setSizeNotice] = useState<string | null>(null);

  const [activeClip, setActiveClip] = useState<ActiveClip | null>(null);
  // Session-only audio cache when generated audio exceeds Firestore 700k-char cap
  const [sessionAudioMap, setSessionAudioMap] = useState<Record<string, string>>(
    {}
  );

  // History inline rename & delete states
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
      durationSec: number;
      audioStoredInDb: boolean;
    },
    base64Audio: string,
    autoPlay = true
  ) => {
    const wavBlob = pcmBase64ToWavBlob(base64Audio, 24000, 1, 16);
    const nextUrl = URL.createObjectURL(wavBlob);
    if (activeUrlRef.current) {
      URL.revokeObjectURL(activeUrlRef.current);
    }
    activeUrlRef.current = nextUrl;

    setActiveClip({
      id: item.id,
      title: item.title,
      voiceName: item.voiceName,
      model: item.model,
      durationSec: item.durationSec,
      audioUrl: nextUrl,
      wavBlob,
      audioStoredInDb: item.audioStoredInDb,
    });

    if (autoPlay) {
      window.setTimeout(() => {
        audioRef.current?.play().catch(() => {
          // User can press play directly if autoplay is restricted
        });
      }, 40);
    }
  };

  const handleGenerateVoice = async (e: React.FormEvent) => {
    e.preventDefault();
    if (generating) return;

    const cleanText = textInput.trim().slice(0, SCHEMA_LIMITS.GEMINI_VOICE_TEXT_MAX);
    if (!cleanText) {
      setVoiceError('Enter text to generate spoken audio.');
      return;
    }
    if (!selectedModel) {
      setVoiceError('Select a Gemini TTS voice model above first.');
      return;
    }

    const currentUser = auth.currentUser;
    if (!currentUser) {
      setVoiceError('Please sign in with Google to generate Gemini voice.');
      return;
    }

    setVoiceError(null);
    setSizeNotice(null);
    setGenerating(true);

    try {
      const idToken = await currentUser.getIdToken();
      const res = await fetch('/api/gemini/voice', {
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
        sampleRate?: number;
        channels?: number;
        bitsPerSample?: number;
      };

      if (!res.ok || !payload.audioBase64) {
        if (payload.errorCode === 'MISSING_GEMINI_API_KEY') {
          onMissingApiKey();
        }
        setVoiceError(
          payload.message ||
            'Gemini could not generate voice audio. Try another voice or model.'
        );
        return;
      }

      const audioBase64 = payload.audioBase64;
      const sampleRate = payload.sampleRate || 24000;
      const channels = payload.channels || 1;
      const bitsPerSample = payload.bitsPerSample || 16;
      const durationSec = estimatePcmDurationSec(
        audioBase64,
        sampleRate,
        channels,
        bitsPerSample
      );

      const clipId = generateFirestoreId('gvoice');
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
          [clipId]: audioBase64,
        }));
        setSizeNotice(
          'This voice clip is large, so its metadata was saved to history while the audio stays in this browser session only. Download the WAV file to keep it permanently.'
        );
      }

      loadAudioIntoPlayer(
        {
          id: clipId,
          title,
          voiceName,
          model: selectedModel,
          durationSec,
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
          durationSec,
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

  const resolveItemAudioBase64 = (item: GeminiVoiceItem): string | null => {
    if (item.audioBase64) return item.audioBase64;
    return sessionAudioMap[item.id] || null;
  };

  const handlePlayHistoryItem = (item: GeminiVoiceItem) => {
    const b64 = resolveItemAudioBase64(item);
    if (!b64) {
      setVoiceError(
        'Audio for this older long clip was not stored permanently due to Firestore size limits and is no longer in session memory.'
      );
      return;
    }
    setVoiceError(null);
    loadAudioIntoPlayer(item, b64, true);
    onPlayTone?.();
  };

  const handleDownloadHistoryWav = (item: GeminiVoiceItem) => {
    const b64 = resolveItemAudioBase64(item);
    if (!b64) {
      setVoiceError(
        'Audio for this clip is no longer in session memory. Generate it again to download WAV.'
      );
      return;
    }
    const blob = pcmBase64ToWavBlob(b64, 24000, 1, 16);
    triggerBlobDownload(blob, `${item.title || item.voiceName}.wav`);
    onPlayTone?.();
    onNotify('Downloaded WAV');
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
      <GeminiModelBar
        tab="voice"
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
              htmlFor="gemini-voice-text"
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
            id="gemini-voice-text"
            rows={4}
            maxLength={SCHEMA_LIMITS.GEMINI_VOICE_TEXT_MAX}
            value={textInput}
            onChange={(e) => setTextInput(e.target.value)}
            placeholder="Type or paste narration text for Gemini TTS..."
            className="w-full rounded-xl bg-[#060D24] border border-[#424656] p-3 text-sm leading-relaxed text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1.5">
            <span className="text-xs font-semibold text-[#C2C6D8]">
              Prebuilt Gemini voice
            </span>
            <select
              aria-label="Prebuilt Gemini voice"
              value={voiceName}
              onChange={(e) => setVoiceName(e.target.value)}
              className="w-full min-h-[42px] rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 text-xs font-semibold text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
            >
              {PREBUILT_VOICES.map((v) => (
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
              placeholder='e.g. say cheerfully, documentary tone'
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

      {/* Active Audio Player & Download WAV */}
      {activeClip && (
        <div className="rounded-xl bg-[#060D24] border border-[#0066FF]/60 p-3.5 flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="min-w-0 flex-1">
              <div className="text-xs font-bold text-[#DCE1FF] truncate">
                {activeClip.title}
              </div>
              <div className="text-[11px] text-[#8C90A1] truncate">
                {activeClip.voiceName} · {activeClip.model} ·{' '}
                {activeClip.durationSec.toFixed(1)}s
              </div>
            </div>

            <button
              type="button"
              onClick={() => {
                triggerBlobDownload(
                  activeClip.wavBlob,
                  `${activeClip.title || activeClip.voiceName}.wav`
                );
                onPlayTone?.();
                onNotify('Downloaded WAV');
              }}
              className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0066FF] hover:bg-[#0054D6] text-white text-xs font-semibold shrink-0"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download WAV</span>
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

      {/* Voice History List */}
      <div className="flex flex-col gap-2.5">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-[#DCE1FF]">
            Voice History ({savedVoices.length})
          </h3>
          <span className="text-[11px] text-[#8C90A1]">
            WAV ready · 24 kHz PCM
          </span>
        </div>

        {savedVoices.length === 0 ? (
          <div className="rounded-xl bg-[#060D24] border border-[#424656] p-5 text-center text-xs text-[#8C90A1]">
            Generated voice clips appear here for playback, renaming, and WAV
            download.
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {savedVoices.map((item) => {
              const hasAudio = Boolean(resolveItemAudioBase64(item));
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
                          {item.voiceName} · {item.model} ·{' '}
                          {item.durationSec.toFixed(1)}s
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
                          onClick={() => handleDownloadHistoryWav(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#181E36] border border-[#424656] hover:border-[#B3C5FF] text-[#B3C5FF] text-[11px] font-semibold disabled:opacity-40"
                        >
                          <Download className="w-3 h-3" />
                          <span>WAV</span>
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
