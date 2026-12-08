import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookmarkPlus,
  Bot,
  Captions,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileAudio,
  FileText,
  Film,
  Loader2,
  Mic,
  Paperclip,
  Pencil,
  Plus,
  Sparkles,
  Square,
  Tag,
  Trash2,
  Volume2,
  Wand2,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import {
  extractTextFromColabFile,
  formatFileSize,
  type ColabExtractedFile,
} from '../lib/colabFileExtractor';
import { MarkdownReaderSection } from './MarkdownReaderSection';
import { GeminiChatPanel } from './GeminiChatPanel';
import { ClaudePanel } from './ClaudePanel';
import { ClaudeCodeCard } from './ClaudeCodeCard';
import { ChatGptPanel } from './ChatGptPanel';
import {
  SCHEMA_LIMITS,
  type ClaudeCodeCommand,
  type ColabPrompt,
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
  type YouTubeAccountPreset,
} from '../types';

/* -------------------------------------------------------------------------- */
/* 1. SRT Caption Lab                                                         */
/* -------------------------------------------------------------------------- */

interface SrtCue {
  id: number;
  start: string;
  end: string;
  text: string;
}

interface StylePreset {
  id: string;
  label: string;
  summary: string;
  fontClass: string;
  textColor: string;
  strokeShadow: string;
}

const CAPTION_STYLE_PRESETS: StylePreset[] = [
  {
    id: 'amber-pop',
    label: 'Amber Pop (Harbor)',
    summary: 'Mulish ExtraBold 42pt • Amber Pop • 3px Navy Stroke • 120ms Pop-In',
    fontClass: 'font-display font-extrabold text-xl sm:text-2xl tracking-tight',
    textColor: '#FE9400',
    strokeShadow:
      '0 2px 0 #060D24, -2px -2px 0 #060D24, 2px -2px 0 #060D24, -2px 2px 0 #060D24, 2px 2px 0 #060D24',
  },
  {
    id: 'harbor-blue',
    label: 'Harbor Blue Title',
    summary: 'Mulish Bold 38pt • Electric Blue & White • 2px Deep Navy Shadow',
    fontClass: 'font-display font-bold text-xl sm:text-2xl',
    textColor: '#B3C5FF',
    strokeShadow: '0 2px 8px rgba(0, 102, 255, 0.55), 0 2px 0 #060D24',
  },
  {
    id: 'clean-doc',
    label: 'Clean Documentary',
    summary: 'Instrument Sans SemiBold 32pt • Crisp White • Subtle Scrim Pill',
    fontClass: 'font-sans font-semibold text-lg sm:text-xl',
    textColor: '#F8F7FF',
    strokeShadow: '0 2px 4px rgba(0, 0, 0, 0.85)',
  },
];

function formatSrtTimestamp(totalSeconds: number): string {
  const clamped = Math.max(0, totalSeconds);
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
}

function toShortTime(srtTime: string): string {
  // Converts "00:00:02,520" -> "00:02.52"
  const match = srtTime.match(/\d+:(\d+):(\d+),(\d+)/);
  if (!match) return srtTime;
  return `${match[1]}:${match[2]}.${match[3].slice(0, 2)}`;
}

const DEFAULT_COLAB_PROMPT =
  'Align voice audio with script PDF/Word. Output SRT, Style Sheet & Table.';

export function SrtCaptionLabView({
  notes = [],
  colabPrompts = [],
  onCreateColabPrompt,
  onUpdateColabPrompt,
  onDeleteColabPrompt,
  onCopyColabPrompt,
  markdownDocs = [],
  onCreateMarkdownDoc,
  onUpdateMarkdownDoc,
  onDeleteMarkdownDoc,
  onCopyMarkdownDoc,
  onPlayTone,
}: {
  notes?: Note[];
  colabPrompts?: ColabPrompt[];
  onCreateColabPrompt?: (data: {
    name: string;
    promptText: string;
  }) => Promise<void>;
  onUpdateColabPrompt?: (
    colabPromptId: string,
    data: { name?: string; promptText?: string }
  ) => Promise<void>;
  onDeleteColabPrompt?: (colabPromptId: string) => Promise<void>;
  onCopyColabPrompt?: (colabPrompt: ColabPrompt) => Promise<void>;
  markdownDocs?: MarkdownDocument[];
  onCreateMarkdownDoc?: (data: {
    name: string;
    content: string;
  }) => Promise<void>;
  onUpdateMarkdownDoc?: (
    docId: string,
    data: { name?: string; content?: string }
  ) => Promise<void>;
  onDeleteMarkdownDoc?: (docId: string) => Promise<void>;
  onCopyMarkdownDoc?: (docItem: MarkdownDocument) => Promise<void>;
  onPlayTone?: () => void;
}) {
  const [colabPrompt, setColabPrompt] = useState(DEFAULT_COLAB_PROMPT);
  const [colabSaveName, setColabSaveName] = useState('');
  const [colabError, setColabError] = useState<string | null>(null);
  const [colabSaving, setColabSaving] = useState(false);
  const [extractingFile, setExtractingFile] = useState(false);
  const [attachedFile, setAttachedFile] = useState<ColabExtractedFile | null>(
    null
  );
  const [ipynbMode, setIpynbMode] = useState<'cells' | 'json'>('cells');
  const lastExtractedTextRef = useRef<string | null>(null);

  // Saved Colab Prompts inline actions state
  const [editingColabId, setEditingColabId] = useState<string | null>(null);
  const [editColabName, setEditColabName] = useState('');
  const [editColabText, setEditColabText] = useState('');
  const [savingColabEdit, setSavingColabEdit] = useState(false);

  const [renamingColabId, setRenamingColabId] = useState<string | null>(null);
  const [renameColabValue, setRenameColabValue] = useState('');
  const [savingColabRename, setSavingColabRename] = useState(false);

  const [confirmDeleteColabId, setConfirmDeleteColabId] = useState<
    string | null
  >(null);
  const [deletingColabId, setDeletingColabId] = useState<string | null>(null);

  const [scriptText, setScriptText] = useState(
    'In 1999, nobody believed\na small graphics chip maker\ncould reshape modern computing.'
  );
  const [audioFileName, setAudioFileName] = useState('voice.wav');
  const [audioDurationSec, setAudioDurationSec] = useState<number | null>(null);
  const [scriptFileName, setScriptFileName] = useState('script.docx');
  const [activeTab, setActiveTab] = useState<'srt' | 'style' | 'table'>('srt');
  const [selectedStyleId, setSelectedStyleId] = useState<string>('amber-pop');

  const [cues, setCues] = useState<SrtCue[]>([
    {
      id: 1,
      start: '00:00:00,120',
      end: '00:00:02,480',
      text: 'In 1999, nobody believed',
    },
    {
      id: 2,
      start: '00:00:02,520',
      end: '00:00:05,140',
      text: 'a small graphics chip maker',
    },
  ]);

  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const colabFileInputRef = useRef<HTMLInputElement | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);
  const scriptInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = (msg: string) => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastMsg(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
    }, 1800);
  };

  const handleColabFilePick = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    // Reset input value so picking the same file again triggers onChange
    e.target.value = '';
    if (!file) return;

    setColabError(null);
    setExtractingFile(true);
    try {
      const extracted = await extractTextFromColabFile(file);
      setAttachedFile(extracted);

      if (extracted.kind === 'ipynb') {
        setIpynbMode('cells');
        setColabPrompt(extracted.cellsText);
        lastExtractedTextRef.current = extracted.cellsText;
      } else {
        setColabPrompt(extracted.extractedText);
        lastExtractedTextRef.current = extracted.extractedText;
      }

      if (!colabSaveName.trim()) {
        const baseName = file.name
          .replace(/\.ipynb\.json$/i, '')
          .replace(/\.[^.]+$/, '')
          .trim();
        if (baseName) {
          setColabSaveName(
            baseName.slice(0, SCHEMA_LIMITS.COLAB_PROMPT_NAME_MAX)
          );
        }
      }

      onPlayTone?.();
      showToast(`Extracted text from ${file.name}`);
    } catch (err) {
      setColabError(
        err instanceof Error
          ? err.message
          : 'Could not extract text from the selected file.'
      );
    } finally {
      setExtractingFile(false);
    }
  };

  const handleSwitchIpynbMode = (mode: 'cells' | 'json') => {
    if (!attachedFile || attachedFile.kind !== 'ipynb') return;
    setIpynbMode(mode);
    const nextText =
      mode === 'cells' ? attachedFile.cellsText : attachedFile.prettyJson;
    setColabPrompt(nextText);
    lastExtractedTextRef.current = nextText;
    setColabError(null);
  };

  const handleRemoveAttachedFile = () => {
    setAttachedFile(null);
    setColabError(null);
    if (colabFileInputRef.current) {
      colabFileInputRef.current.value = '';
    }
    if (
      lastExtractedTextRef.current !== null &&
      colabPrompt === lastExtractedTextRef.current
    ) {
      setColabPrompt(DEFAULT_COLAB_PROMPT);
    }
    lastExtractedTextRef.current = null;
    showToast('File removed');
  };

  const handleSaveColabPrompt = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!onCreateColabPrompt) return;
    const trimmedName = colabSaveName.trim();
    const trimmedPrompt = colabPrompt.trim();

    if (!trimmedName) {
      setColabError('Enter a name before saving this Colab prompt.');
      return;
    }
    if (!trimmedPrompt) {
      setColabError('Prompt text cannot be empty.');
      return;
    }
    if (trimmedPrompt.length > SCHEMA_LIMITS.COLAB_PROMPT_TEXT_MAX) {
      setColabError(
        `Prompt text exceeds the ${SCHEMA_LIMITS.COLAB_PROMPT_TEXT_MAX.toLocaleString()} character limit (${trimmedPrompt.length.toLocaleString()} chars). Shorten it before saving.`
      );
      return;
    }

    setColabError(null);
    setColabSaving(true);
    try {
      await onCreateColabPrompt({
        name: trimmedName,
        promptText: trimmedPrompt,
      });
      setColabSaveName('');
      showToast(`Saved: ${trimmedName}`);
    } catch (err) {
      setColabError(
        err instanceof Error ? err.message : 'Failed to save Colab prompt.'
      );
    } finally {
      setColabSaving(false);
    }
  };

  const startEditColabPrompt = (item: ColabPrompt) => {
    setEditingColabId(item.id);
    setEditColabName(item.name);
    setEditColabText(item.promptText);
    setRenamingColabId(null);
    setConfirmDeleteColabId(null);
    setColabError(null);
  };

  const handleSaveEditColabPrompt = async (
    e: React.FormEvent,
    colabPromptId: string
  ) => {
    e.preventDefault();
    if (!onUpdateColabPrompt) return;
    const trimmedName = editColabName.trim();
    const trimmedText = editColabText.trim();
    if (!trimmedName || !trimmedText) {
      setColabError('Both prompt name and prompt text are required.');
      return;
    }
    if (trimmedText.length > SCHEMA_LIMITS.COLAB_PROMPT_TEXT_MAX) {
      setColabError(
        `Prompt text exceeds the ${SCHEMA_LIMITS.COLAB_PROMPT_TEXT_MAX.toLocaleString()} character limit.`
      );
      return;
    }

    setColabError(null);
    setSavingColabEdit(true);
    try {
      await onUpdateColabPrompt(colabPromptId, {
        name: trimmedName,
        promptText: trimmedText,
      });
      setEditingColabId(null);
      showToast(`Updated: ${trimmedName}`);
    } catch (err) {
      setColabError(
        err instanceof Error ? err.message : 'Failed to update Colab prompt.'
      );
    } finally {
      setSavingColabEdit(false);
    }
  };

  const startRenameColabPrompt = (item: ColabPrompt) => {
    setRenamingColabId(item.id);
    setRenameColabValue(item.name);
    setEditingColabId(null);
    setConfirmDeleteColabId(null);
    setColabError(null);
  };

  const handleSaveRenameColabPrompt = async (
    e: React.FormEvent,
    colabPromptId: string
  ) => {
    e.preventDefault();
    if (!onUpdateColabPrompt) return;
    const trimmedName = renameColabValue.trim();
    if (!trimmedName) {
      setColabError('Prompt name cannot be empty.');
      return;
    }

    setColabError(null);
    setSavingColabRename(true);
    try {
      await onUpdateColabPrompt(colabPromptId, { name: trimmedName });
      setRenamingColabId(null);
      showToast(`Renamed to ${trimmedName}`);
    } catch (err) {
      setColabError(
        err instanceof Error ? err.message : 'Failed to rename Colab prompt.'
      );
    } finally {
      setSavingColabRename(false);
    }
  };

  const handleConfirmDeleteColabPrompt = async (colabPromptId: string) => {
    if (!onDeleteColabPrompt) return;
    setColabError(null);
    setDeletingColabId(colabPromptId);
    try {
      await onDeleteColabPrompt(colabPromptId);
      setConfirmDeleteColabId(null);
      if (editingColabId === colabPromptId) setEditingColabId(null);
      if (renamingColabId === colabPromptId) setRenamingColabId(null);
      showToast('Prompt deleted');
    } catch (err) {
      setColabError(
        err instanceof Error ? err.message : 'Failed to delete Colab prompt.'
      );
    } finally {
      setDeletingColabId(null);
    }
  };

  const handleOpenColab = () => {
    window.open(
      'https://colab.research.google.com/',
      '_blank',
      'noopener,noreferrer'
    );
  };

  const srtOutput = useMemo(
    () =>
      cues
        .map((c, idx) => `${idx + 1}\n${c.start} --> ${c.end}\n${c.text}`)
        .join('\n\n'),
    [cues]
  );

  const activeStyle = useMemo(
    () =>
      CAPTION_STYLE_PRESETS.find((s) => s.id === selectedStyleId) ||
      CAPTION_STYLE_PRESETS[0],
    [selectedStyleId]
  );

  const handleAudioPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setAudioFileName(file.name);
    const objectUrl = URL.createObjectURL(file);
    const audio = new Audio(objectUrl);
    audio.addEventListener('loadedmetadata', () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setAudioDurationSec(audio.duration);
        showToast(
          `Loaded ${file.name} (${audio.duration.toFixed(1)}s)`
        );
      }
      URL.revokeObjectURL(objectUrl);
    });
    audio.addEventListener('error', () => {
      URL.revokeObjectURL(objectUrl);
      showToast(`Selected audio: ${file.name}`);
    });
  };

  const handleScriptPick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setScriptFileName(file.name);
    if (/\.(txt|md|srt|csv)$/i.test(file.name)) {
      try {
        const text = await file.text();
        if (text.trim()) {
          setScriptText(text.trim());
          showToast(`Imported script from ${file.name}`);
          return;
        }
      } catch {
        // ignore read fallback
      }
    }
    showToast(`Attached script: ${file.name}`);
  };

  const generateFromScript = () => {
    const lines = scriptText
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean);

    if (lines.length === 0) {
      showToast('Add script lines to generate SRT cues');
      return;
    }

    const totalWords = lines.reduce(
      (sum, line) => sum + Math.max(1, line.split(/\s+/).length),
      0
    );
    const totalSec =
      audioDurationSec && audioDurationSec > 1
        ? audioDurationSec
        : Math.max(lines.length * 2.4, totalWords * 0.42);

    let cursor = 0.12;
    const generated: SrtCue[] = lines.map((line, idx) => {
      const weight = Math.max(1, line.split(/\s+/).length) / totalWords;
      const sliceDuration = Math.max(1.2, weight * totalSec);
      const startSec = cursor;
      const endSec = Math.max(startSec + 0.8, startSec + sliceDuration - 0.06);
      cursor = endSec + 0.06;
      return {
        id: Date.now() + idx,
        start: formatSrtTimestamp(startSec),
        end: formatSrtTimestamp(endSec),
        text: line,
      };
    });

    setCues(generated);
    onPlayTone?.();
    showToast(`Generated ${generated.length} SRT cues, Style Sheet & Table`);
  };

  const addCue = () => {
    const nextIdx = cues.length + 1;
    setCues((prev) => [
      ...prev,
      {
        id: Date.now(),
        start: `00:00:${String(nextIdx * 3).padStart(2, '0')},000`,
        end: `00:00:${String(nextIdx * 3 + 3).padStart(2, '0')},000`,
        text: 'New caption line...',
      },
    ]);
  };

  const updateCue = (id: number, patch: Partial<SrtCue>) => {
    setCues((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  };

  const removeCue = (id: number) => {
    setCues((prev) => prev.filter((c) => c.id !== id));
  };

  const copyText = async (content: string, msg: string) => {
    try {
      await navigator.clipboard.writeText(content);
    } catch {
      const el = document.createElement('textarea');
      el.value = content;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    onPlayTone?.();
    showToast(msg);
  };

  const downloadSrt = () => {
    const blob = new Blob([srtOutput], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'harbor_work_captions.srt';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onPlayTone?.();
    showToast('Downloaded harbor_work_captions.srt');
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.2, 0, 0, 1] }}
      className="flex flex-col gap-4 max-w-5xl mx-auto w-full"
    >
      {/* Top Colab Notebook Prompt & File Extractor Card */}
      <article className="rounded-xl bg-[#181E36] border border-[#424656] p-4 sm:p-5 flex flex-col gap-3.5">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex flex-col gap-0.5">
            <span className="text-sm font-semibold text-[#FFBC7C]">
              Colab Notebook Prompt
            </span>
            <span className="text-[11px] text-[#8C90A1]">
              Attach .docx, .txt, .md, .pdf, .ipynb, .json, or .ipynb.json (up to 10 MB) — extracted locally
            </span>
          </div>

          <input
            ref={colabFileInputRef}
            type="file"
            accept=".docx,.txt,.md,.pdf,.ipynb,.json,.ipynb.json,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/pdf,application/json,application/x-ipynb+json,text/plain,text/markdown"
            onChange={(e) => void handleColabFilePick(e)}
            className="hidden"
          />

          <button
            type="button"
            disabled={extractingFile}
            onClick={() => colabFileInputRef.current?.click()}
            className="inline-flex items-center justify-center gap-2 min-h-[44px] px-4 py-2 rounded-lg bg-[#141A32] border border-[#424656] hover:border-[#B3C5FF] active:scale-[0.99] text-xs font-semibold text-[#DCE1FF] transition-all disabled:opacity-60"
          >
            {extractingFile ? (
              <Loader2 className="w-4 h-4 text-[#B3C5FF] animate-spin" />
            ) : (
              <Paperclip className="w-4 h-4 text-[#B3C5FF]" />
            )}
            <span>{extractingFile ? 'Extracting text...' : 'Attach file'}</span>
          </button>
        </div>

        <p className="text-[11px] leading-relaxed text-[#C2C6D8] bg-[#141A32]/70 border border-[#424656]/70 rounded-lg px-3 py-2">
          Google Docs files cannot be attached directly. In Google Docs use
          File &gt; Download &gt; Microsoft Word (.docx), then attach it here.
        </p>

        {colabError && (
          <div
            role="alert"
            className="rounded-lg bg-[#93000A]/25 border border-[#FFB4AB]/50 px-3 py-2.5 flex items-start gap-2 text-xs text-[#FFB4AB]"
          >
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="flex-1">{colabError}</span>
            <button
              type="button"
              onClick={() => setColabError(null)}
              aria-label="Dismiss error"
              className="p-0.5 rounded hover:bg-[#93000A]/40"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {attachedFile && (
          <div className="rounded-lg bg-[#141A32] border border-[#424656] p-3 flex flex-col gap-2.5">
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div className="flex items-center gap-2 min-w-0">
                <FileText className="w-4 h-4 text-[#FFBC7C] shrink-0" />
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-[#DCE1FF] truncate">
                    {attachedFile.fileName}
                  </p>
                  <p className="text-[11px] text-[#8C90A1] tabular-nums">
                    {formatFileSize(attachedFile.fileSize)}
                    {attachedFile.kind === 'ipynb'
                      ? ` • ${attachedFile.cellCount} extracted cells`
                      : ''}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={handleRemoveAttachedFile}
                className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#060D24] border border-[#424656] hover:border-[#FFB4AB] text-xs font-semibold text-[#FFB4AB] transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Remove file</span>
              </button>
            </div>

            {attachedFile.kind === 'ipynb' && (
              <div className="flex flex-col gap-1.5 pt-2 border-t border-[#424656]/60">
                <span className="text-[11px] font-semibold text-[#C2C6D8]">
                  Notebook (.ipynb) import mode:
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => handleSwitchIpynbMode('cells')}
                    className={`min-h-[40px] px-3 py-2 rounded-lg border text-xs font-semibold text-left transition-colors ${
                      ipynbMode === 'cells'
                        ? 'bg-[#0066FF]/20 border-[#0066FF] text-[#DCE1FF]'
                        : 'bg-[#060D24] border-[#424656] text-[#C2C6D8] hover:text-[#DCE1FF]'
                    }`}
                  >
                    Extract code and markdown cells as text
                  </button>
                  <button
                    type="button"
                    onClick={() => handleSwitchIpynbMode('json')}
                    className={`min-h-[40px] px-3 py-2 rounded-lg border text-xs font-semibold text-left transition-colors ${
                      ipynbMode === 'json'
                        ? 'bg-[#0066FF]/20 border-[#0066FF] text-[#DCE1FF]'
                        : 'bg-[#060D24] border-[#424656] text-[#C2C6D8] hover:text-[#DCE1FF]'
                    }`}
                  >
                    Keep full notebook JSON
                  </button>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="flex flex-col gap-1">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="colab-prompt-editor"
              className="text-xs font-semibold text-[#C2C6D8]"
            >
              Prompt Editor (review or edit before copying/saving)
            </label>
            <span className="text-[11px] font-mono-studio text-[#8C90A1] tabular-nums">
              {colabPrompt.length.toLocaleString()} chars
            </span>
          </div>
          <textarea
            id="colab-prompt-editor"
            rows={6}
            aria-label="Colab prompt"
            value={colabPrompt}
            onChange={(e) => setColabPrompt(e.target.value)}
            placeholder="Write your Colab prompt or attach a .docx, .txt, .md, .pdf, or .ipynb file above..."
            className="w-full rounded-lg bg-[#060D24] border border-[#424656] p-3 font-mono-studio text-[13px] leading-5 text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
          />
        </div>

        {/* Large Copy Prompt & Open Colab Action Row */}
        <div className="flex flex-col sm:flex-row gap-2.5">
          <button
            type="button"
            disabled={!colabPrompt.trim()}
            onClick={() => void copyText(colabPrompt, 'Copied')}
            className="flex-1 inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-3 rounded-xl bg-[#0066FF] hover:bg-[#0054D6] active:scale-[0.99] text-[#F8F7FF] text-sm font-semibold transition-all disabled:opacity-50"
          >
            <Copy className="w-4 h-4" />
            <span>Copy prompt</span>
          </button>

          <button
            type="button"
            onClick={handleOpenColab}
            className="sm:w-auto inline-flex items-center justify-center gap-2 min-h-[48px] px-5 py-3 rounded-xl bg-[#141A32] border border-[#424656] hover:border-[#B3C5FF] active:scale-[0.99] text-sm font-semibold text-[#B3C5FF] transition-all"
          >
            <span>Open Colab</span>
            <ExternalLink className="w-4 h-4" />
          </button>
        </div>

        {/* Save Prompt with Custom Name to Firestore */}
        <form
          onSubmit={(e) => void handleSaveColabPrompt(e)}
          className="rounded-lg bg-[#141A32]/80 border border-[#424656]/80 p-3 flex flex-col sm:flex-row items-stretch sm:items-center gap-2"
        >
          <input
            type="text"
            maxLength={SCHEMA_LIMITS.COLAB_PROMPT_NAME_MAX}
            aria-label="Custom name for Colab prompt"
            value={colabSaveName}
            onChange={(e) => setColabSaveName(e.target.value)}
            placeholder="Custom prompt name to save (e.g. Docu SRT v2)"
            className="flex-1 min-h-[44px] rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 text-xs text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
          />
          <button
            type="submit"
            disabled={
              colabSaving || !colabSaveName.trim() || !colabPrompt.trim()
            }
            className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-4 py-2 rounded-lg bg-[#222941] border border-[#424656] hover:border-[#FFBC7C] text-xs font-semibold text-[#FFBC7C] transition-colors disabled:opacity-50 shrink-0"
          >
            <BookmarkPlus className="w-4 h-4" />
            <span>{colabSaving ? 'Saving...' : 'Save prompt'}</span>
          </button>
        </form>

        {/* Saved Colab Prompts List */}
        {colabPrompts.length > 0 && (
          <div className="flex flex-col gap-2.5 pt-2 border-t border-[#424656]/70">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-[#DCE1FF]">
                Saved Colab Prompts ({colabPrompts.length})
              </span>
              <span className="text-[11px] text-[#8C90A1]">
                Saved privately under your account
              </span>
            </div>

            <div className="flex flex-col gap-2">
              {colabPrompts.map((item) => {
                const isEditing = editingColabId === item.id;
                const isRenaming = renamingColabId === item.id;
                const isConfirmingDelete = confirmDeleteColabId === item.id;

                if (isEditing) {
                  return (
                    <form
                      key={item.id}
                      onSubmit={(e) =>
                        void handleSaveEditColabPrompt(e, item.id)
                      }
                      className="rounded-lg bg-[#060D24] border border-[#0066FF] p-3 flex flex-col gap-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#B3C5FF]">
                          Edit Saved Prompt
                        </span>
                        <button
                          type="button"
                          onClick={() => setEditingColabId(null)}
                          aria-label="Cancel edit"
                          className="p-1 rounded text-[#C2C6D8] hover:text-[#DCE1FF]"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                      <input
                        type="text"
                        required
                        maxLength={SCHEMA_LIMITS.COLAB_PROMPT_NAME_MAX}
                        value={editColabName}
                        onChange={(e) => setEditColabName(e.target.value)}
                        aria-label="Edit prompt name"
                        className="w-full rounded-lg bg-[#141A32] border border-[#424656] px-3 py-2 text-xs text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
                      />
                      <textarea
                        required
                        rows={5}
                        value={editColabText}
                        onChange={(e) => setEditColabText(e.target.value)}
                        aria-label="Edit prompt text"
                        className="w-full rounded-lg bg-[#141A32] border border-[#424656] p-2.5 font-mono-studio text-xs leading-5 text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
                      />
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingColabId(null)}
                          className="min-h-[38px] px-3 py-1.5 rounded-lg border border-[#424656] text-xs font-semibold text-[#C2C6D8]"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={
                            savingColabEdit ||
                            !editColabName.trim() ||
                            !editColabText.trim()
                          }
                          className="inline-flex items-center gap-1.5 min-h-[38px] px-3.5 py-1.5 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6] disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>
                            {savingColabEdit ? 'Saving...' : 'Save changes'}
                          </span>
                        </button>
                      </div>
                    </form>
                  );
                }

                return (
                  <div
                    key={item.id}
                    className="rounded-lg bg-[#141A32] border border-[#424656] p-3 flex flex-col gap-2"
                  >
                    <div className="flex items-start justify-between gap-2 flex-wrap">
                      {isRenaming ? (
                        <form
                          onSubmit={(e) =>
                            void handleSaveRenameColabPrompt(e, item.id)
                          }
                          className="flex-1 flex items-center gap-2 min-w-[220px]"
                        >
                          <input
                            type="text"
                            required
                            maxLength={SCHEMA_LIMITS.COLAB_PROMPT_NAME_MAX}
                            value={renameColabValue}
                            onChange={(e) =>
                              setRenameColabValue(e.target.value)
                            }
                            aria-label="Rename saved prompt"
                            className="flex-1 min-h-[38px] rounded-lg bg-[#060D24] border border-[#B3C5FF] px-2.5 py-1.5 text-xs text-[#DCE1FF] focus:outline-none"
                          />
                          <button
                            type="submit"
                            disabled={
                              savingColabRename || !renameColabValue.trim()
                            }
                            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold disabled:opacity-50"
                          >
                            {savingColabRename ? '...' : 'Save'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setRenamingColabId(null)}
                            className="min-h-[38px] px-2.5 py-1.5 rounded-lg border border-[#424656] text-xs text-[#C2C6D8]"
                          >
                            Cancel
                          </button>
                        </form>
                      ) : (
                        <div className="min-w-0 flex-1">
                          <h3 className="text-xs font-semibold text-[#DCE1FF] truncate">
                            {item.name}
                          </h3>
                          <p className="text-[11px] text-[#8C90A1] tabular-nums">
                            {item.promptText.length.toLocaleString()} chars •
                            Copies: {item.copyCount}
                          </p>
                        </div>
                      )}
                    </div>

                    <p className="font-mono-studio text-[12px] leading-5 text-[#C2C6D8] bg-[#060D24]/70 rounded-md px-2.5 py-2 line-clamp-2 whitespace-pre-wrap break-words">
                      {item.promptText}
                    </p>

                    <div className="flex items-center flex-wrap gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (onCopyColabPrompt) {
                            void onCopyColabPrompt(item);
                            showToast('Copied');
                          } else {
                            void copyText(item.promptText, 'Copied');
                          }
                        }}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0066FF] hover:bg-[#0054D6] text-xs font-semibold text-[#F8F7FF] transition-colors"
                      >
                        <Copy className="w-3.5 h-3.5" />
                        <span>Copy</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => startEditColabPrompt(item)}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#060D24] border border-[#424656] hover:border-[#B3C5FF] text-xs font-semibold text-[#DCE1FF] transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5 text-[#B3C5FF]" />
                        <span>Edit</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => startRenameColabPrompt(item)}
                        className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#060D24] border border-[#424656] hover:border-[#FFBC7C] text-xs font-semibold text-[#DCE1FF] transition-colors"
                      >
                        <Tag className="w-3.5 h-3.5 text-[#FFBC7C]" />
                        <span>Rename</span>
                      </button>

                      {isConfirmingDelete ? (
                        <div className="inline-flex items-center gap-1.5 ml-auto">
                          <button
                            type="button"
                            disabled={deletingColabId === item.id}
                            onClick={() =>
                              void handleConfirmDeleteColabPrompt(item.id)
                            }
                            className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#93000A] text-[#FFB4AB] text-xs font-semibold hover:bg-[#B3000E] disabled:opacity-50"
                          >
                            {deletingColabId === item.id
                              ? 'Deleting...'
                              : 'Confirm Delete'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteColabId(null)}
                            className="min-h-[38px] px-2.5 py-1.5 rounded-lg border border-[#424656] text-xs text-[#C2C6D8]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setConfirmDeleteColabId(item.id);
                            setRenamingColabId(null);
                          }}
                          className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#060D24] border border-[#424656] hover:border-[#FFB4AB] text-xs font-semibold text-[#FFB4AB] transition-colors ml-auto"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete</span>
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </article>

      {/* Markdown Reader Section (below Colab Notebook Prompt) */}
      <MarkdownReaderSection
        markdownDocs={markdownDocs}
        onCreateMarkdownDoc={onCreateMarkdownDoc}
        onUpdateMarkdownDoc={onUpdateMarkdownDoc}
        onDeleteMarkdownDoc={onDeleteMarkdownDoc}
        onCopyMarkdownDoc={onCopyMarkdownDoc}
        onCopySuccess={showToast}
        onPlayTone={onPlayTone}
      />

      {/* Audio & Script Alignment Card */}
      <article className="rounded-xl bg-[#181E36] border border-[#424656] p-4 sm:p-5 flex flex-col gap-3.5">
        {/* Hidden real file pickers */}
        <input
          ref={audioInputRef}
          type="file"
          accept="audio/*,.wav,.mp3,.m4a"
          onChange={handleAudioPick}
          className="hidden"
        />
        <input
          ref={scriptInputRef}
          type="file"
          accept=".txt,.md,.srt,.doc,.docx,.pdf"
          onChange={(e) => void handleScriptPick(e)}
          className="hidden"
        />

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => audioInputRef.current?.click()}
            className="rounded-lg bg-[#141A32] border border-[#424656] hover:border-[#FE9400] px-3 py-2 flex items-center gap-2 text-left transition-colors min-w-0"
          >
            <FileAudio className="w-4 h-4 text-[#FFBC7C] shrink-0" />
            <span className="text-xs font-semibold text-[#DCE1FF] truncate">
              {audioFileName}
              {audioDurationSec ? ` (${audioDurationSec.toFixed(1)}s)` : ''}
            </span>
          </button>

          <button
            type="button"
            onClick={() => scriptInputRef.current?.click()}
            className="rounded-lg bg-[#141A32] border border-[#424656] hover:border-[#B3C5FF] px-3 py-2 flex items-center gap-2 text-left transition-colors min-w-0"
          >
            <FileText className="w-4 h-4 text-[#B3C5FF] shrink-0" />
            <span className="text-xs font-semibold text-[#DCE1FF] truncate">
              {scriptFileName}
            </span>
          </button>
        </div>

        {/* Script lines to generate SRT from */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-semibold text-[#C2C6D8]">
              Script Lines (1 caption cue per line)
            </span>
            {notes.length > 0 && (
              <select
                defaultValue=""
                aria-label="Import script from Colorful Notepad"
                onChange={(e) => {
                  const found = notes.find((n) => n.id === e.target.value);
                  if (found) {
                    setScriptFileName(`${found.title}.txt`);
                    setScriptText(found.content);
                    showToast(`Loaded note: ${found.title}`);
                  }
                  e.target.value = '';
                }}
                className="rounded-lg bg-[#060D24] border border-[#424656] px-2.5 py-1 text-[11px] text-[#B3C5FF] focus:border-[#B3C5FF] focus:outline-none"
              >
                <option value="" disabled>
                  Load from Notepad...
                </option>
                {notes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.title}
                  </option>
                ))}
              </select>
            )}
          </div>
          <textarea
            rows={3}
            aria-label="Script lines for SRT generation"
            value={scriptText}
            onChange={(e) => setScriptText(e.target.value)}
            placeholder="Paste voiceover script lines..."
            className="w-full rounded-lg bg-[#060D24] border border-[#424656] p-2.5 text-sm text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
          />
        </div>

        <button
          type="button"
          onClick={generateFromScript}
          className="w-full py-2.5 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6] active:scale-[0.99] transition-all"
        >
          Generate SRT &amp; Captions
        </button>
      </article>

      {/* Output Mode Tabs (SRT | Style | Table) */}
      <div
        role="tablist"
        aria-label="Caption outputs"
        className="grid grid-cols-3 p-1 rounded-xl bg-[#060D24] border border-[#424656] gap-1"
      >
        {(
          [
            { id: 'srt', label: 'SRT' },
            { id: 'style', label: 'Style' },
            { id: 'table', label: 'Table' },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`py-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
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

      {/* PANEL 1: SRT Output + Download */}
      {activeTab === 'srt' && (
        <section className="rounded-xl bg-[#181E36] border border-[#424656] p-4 sm:p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <span className="text-xs font-semibold text-[#B3C5FF] flex items-center gap-1.5">
              <Captions className="w-4 h-4" />
              <span>SRT Output ({cues.length} cues)</span>
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void copyText(srtOutput, 'SRT copied')}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141A32] border border-[#424656] text-xs font-semibold text-[#DCE1FF] hover:border-[#B3C5FF]"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy SRT</span>
              </button>
              <button
                type="button"
                onClick={downloadSrt}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0066FF] text-xs font-semibold text-[#F8F7FF] hover:bg-[#0054D6]"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Download .SRT</span>
              </button>
            </div>
          </div>

          <pre className="rounded-lg bg-[#060D24] border border-[#424656] p-3.5 font-mono-studio text-[13px] leading-5 text-[#DCE1FF] whitespace-pre-wrap break-words max-h-72 overflow-y-auto">
            {srtOutput}
          </pre>
        </section>
      )}

      {/* PANEL 2: Style Sheet + Visual Preview */}
      {activeTab === 'style' && (
        <section className="rounded-xl bg-[#181E36] border border-[#424656] p-4 sm:p-5 flex flex-col gap-3.5">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="flex items-center gap-1.5 flex-wrap">
              {CAPTION_STYLE_PRESETS.map((preset) => (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setSelectedStyleId(preset.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                    selectedStyleId === preset.id
                      ? 'bg-[#0066FF] text-[#F8F7FF]'
                      : 'bg-[#141A32] border border-[#424656] text-[#C2C6D8] hover:text-[#DCE1FF]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() =>
                void copyText(activeStyle.summary, 'Style sheet copied')
              }
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141A32] border border-[#424656] text-xs font-semibold text-[#FFBC7C] hover:border-[#FE9400]"
            >
              <Copy className="w-3.5 h-3.5" />
              <span>Copy Style Sheet</span>
            </button>
          </div>

          <div className="rounded-lg bg-[#060D24] border border-[#424656] p-3.5 text-sm text-[#DCE1FF]">
            {activeStyle.summary}
          </div>

          <div className="rounded-lg bg-[#060D24] border border-[#424656] h-32 flex items-center justify-center px-4 text-center">
            <span
              className={activeStyle.fontClass}
              style={{
                color: activeStyle.textColor,
                textShadow: activeStyle.strokeShadow,
              }}
            >
              {cues[0]?.text || 'In 1999, nobody believed'}
            </span>
          </div>
        </section>
      )}

      {/* PANEL 3: Interactive Timecode Table */}
      {activeTab === 'table' && (
        <section className="rounded-xl bg-[#181E36] border border-[#424656] p-4 sm:p-5 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#C2C6D8]">
              Cue Table (Editable)
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={addCue}
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#141A32] border border-[#424656] text-xs font-semibold text-[#DCE1FF]"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Add Cue</span>
              </button>
              <button
                type="button"
                onClick={() =>
                  void copyText(
                    cues
                      .map(
                        (c, i) =>
                          `#${i + 1} ${toShortTime(c.start)} — ${c.text}`
                      )
                      .join('\n'),
                    'Cue table copied'
                  )
                }
                className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#0066FF] text-xs font-semibold text-[#F8F7FF]"
              >
                <Copy className="w-3.5 h-3.5" />
                <span>Copy Table</span>
              </button>
            </div>
          </div>

          <div className="flex flex-col gap-2">
            {cues.map((cue, idx) => (
              <div
                key={cue.id}
                className="rounded-lg bg-[#060D24] border border-[#424656] p-3 flex flex-col sm:flex-row sm:items-center gap-2"
              >
                <div className="flex items-center gap-2 shrink-0">
                  <span className="font-mono-studio text-xs font-semibold text-[#FFBC7C] tabular-nums">
                    #{idx + 1}
                  </span>
                  <input
                    type="text"
                    aria-label={`Cue ${idx + 1} start`}
                    value={cue.start}
                    onChange={(e) =>
                      updateCue(cue.id, { start: e.target.value })
                    }
                    className="w-28 rounded bg-[#141A32] border border-[#424656] px-2 py-1 font-mono-studio text-xs text-[#DCE1FF] tabular-nums"
                  />
                  <input
                    type="text"
                    aria-label={`Cue ${idx + 1} end`}
                    value={cue.end}
                    onChange={(e) => updateCue(cue.id, { end: e.target.value })}
                    className="w-28 rounded bg-[#141A32] border border-[#424656] px-2 py-1 font-mono-studio text-xs text-[#DCE1FF] tabular-nums"
                  />
                </div>
                <input
                  type="text"
                  aria-label={`Cue ${idx + 1} text`}
                  value={cue.text}
                  onChange={(e) => updateCue(cue.id, { text: e.target.value })}
                  className="flex-1 rounded bg-[#141A32] border border-[#424656] px-2.5 py-1 text-xs text-[#DCE1FF]"
                />
                <button
                  type="button"
                  onClick={() => removeCue(cue.id)}
                  aria-label={`Remove cue ${idx + 1}`}
                  className="p-1.5 rounded text-[#FFB4AB] hover:bg-[#93000A]/30 self-end sm:self-center shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Floating Studio Status Toast */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 rounded-xl bg-[#222941] border border-[#424656] shadow-xl px-4 py-2.5 flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0" />
          <span className="text-xs font-semibold text-[#DCE1FF] whitespace-nowrap">
            {toastMsg}
          </span>
        </div>
      )}
    </motion.div>
  );
}

/* -------------------------------------------------------------------------- */
/* 2. AI Models Hub (Claude, ChatGPT, Speaksay Voiceover, Google Flow, VN)    */
/* -------------------------------------------------------------------------- */

type EngineTab = 'claude' | 'chatgpt' | 'speaksay' | 'flow';

interface AiHubViewProps {
  prompts: MasterPrompt[];
  savedYouTubeEmail?: string;
  savedYouTubeAccounts?: YouTubeAccountPreset[];
  onSaveYouTubeSettings: (payload: {
    youtubeAuthEmail?: string | null;
    youtubeAccounts?: YouTubeAccountPreset[];
  }) => Promise<void>;
  preferredChatModel?: string;
  preferredVoiceModel?: string;
  preferredImageModel?: string;
  onSaveGeminiTabModel: (tab: GeminiTabType, modelId: string) => Promise<void>;
  geminiTierMap?: Record<string, GeminiModelTier>;
  onSaveGeminiTierMap: (
    nextMap: Record<string, GeminiModelTier>
  ) => Promise<void>;
  geminiChats: GeminiChat[];
  onLoadGeminiChatMessages: (chatId: string) => Promise<GeminiChatMessage[]>;
  onSaveGeminiChatTurn: (params: {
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
  onRenameGeminiChat: (chatId: string, newTitle: string) => Promise<void>;
  onDeleteGeminiChat: (chatId: string) => Promise<void>;
  geminiVoices: GeminiVoiceItem[];
  onSaveGeminiVoice: (params: {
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
  onRenameGeminiVoice: (voiceId: string, newTitle: string) => Promise<void>;
  onDeleteGeminiVoice: (voiceId: string) => Promise<void>;
  claudeDefaultEmail?: string;
  claudeCodeDefaultEmail?: string;
  chatgptDefaultEmail?: string;
  onSaveProviderAccountSettings: (
    providerKey: ProviderAccountKey,
    payload: {
      defaultEmail?: string | null;
      accounts?: YouTubeAccountPreset[];
    }
  ) => Promise<void>;
  preferredClaudeModel?: string;
  onSaveClaudeModel: (modelId: string) => Promise<void>;
  claudeTierMap?: Record<string, GeminiModelTier>;
  onSaveClaudeTierMap: (
    nextMap: Record<string, GeminiModelTier>
  ) => Promise<void>;
  preferredOpenAiChatModel?: string;
  preferredOpenAiVoiceModel?: string;
  preferredOpenAiImageModel?: string;
  onSaveOpenAiTabModel: (tab: OpenAITabType, modelId: string) => Promise<void>;
  openaiTierMap?: Record<string, GeminiModelTier>;
  onSaveOpenAiTierMap: (
    nextMap: Record<string, GeminiModelTier>
  ) => Promise<void>;
  providerChats: ProviderChat[];
  onLoadProviderChatMessages: (
    chatId: string
  ) => Promise<ProviderChatMessage[]>;
  onSaveProviderChatTurn: (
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
  ) => Promise<string | null>;
  onRenameProviderChat: (chatId: string, newTitle: string) => Promise<void>;
  onDeleteProviderChat: (chatId: string) => Promise<void>;
  openaiVoices: OpenAIVoiceItem[];
  onSaveOpenAiVoice: (params: {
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
  onRenameOpenAiVoice: (voiceId: string, newTitle: string) => Promise<void>;
  onDeleteOpenAiVoice: (voiceId: string) => Promise<void>;
  claudeCodeCommands: ClaudeCodeCommand[];
  onCreateClaudeCodeCommand: (data: {
    name: string;
    commandText: string;
  }) => Promise<void>;
  onUpdateClaudeCodeCommand: (
    commandId: string,
    data: { name?: string; commandText?: string }
  ) => Promise<void>;
  onDeleteClaudeCodeCommand: (commandId: string) => Promise<void>;
  onCopyClaudeCodeCommand: (command: ClaudeCodeCommand) => Promise<void>;
  sharedImageStyle: string;
  sharedNegativePrompt: string;
  onPlayTone?: () => void;
}

export function AiHubView({
  prompts,
  savedYouTubeEmail,
  savedYouTubeAccounts,
  onSaveYouTubeSettings,
  preferredChatModel,
  preferredVoiceModel,
  preferredImageModel,
  onSaveGeminiTabModel,
  geminiTierMap,
  onSaveGeminiTierMap,
  geminiChats,
  onLoadGeminiChatMessages,
  onSaveGeminiChatTurn,
  onRenameGeminiChat,
  onDeleteGeminiChat,
  geminiVoices,
  onSaveGeminiVoice,
  onRenameGeminiVoice,
  onDeleteGeminiVoice,
  claudeDefaultEmail,
  claudeCodeDefaultEmail,
  chatgptDefaultEmail,
  onSaveProviderAccountSettings,
  preferredClaudeModel,
  onSaveClaudeModel,
  claudeTierMap,
  onSaveClaudeTierMap,
  preferredOpenAiChatModel,
  preferredOpenAiVoiceModel,
  preferredOpenAiImageModel,
  onSaveOpenAiTabModel,
  openaiTierMap,
  onSaveOpenAiTierMap,
  providerChats,
  onLoadProviderChatMessages,
  onSaveProviderChatTurn,
  onRenameProviderChat,
  onDeleteProviderChat,
  openaiVoices,
  onSaveOpenAiVoice,
  onRenameOpenAiVoice,
  onDeleteOpenAiVoice,
  claudeCodeCommands,
  onCreateClaudeCodeCommand,
  onUpdateClaudeCodeCommand,
  onDeleteClaudeCodeCommand,
  onCopyClaudeCodeCommand,
  sharedImageStyle,
  sharedNegativePrompt,
  onPlayTone,
}: AiHubViewProps) {
  const [activeTab, setActiveTab] = useState<EngineTab>('claude');

  const claudeChats = useMemo(
    () => providerChats.filter((c) => c.provider === 'claude'),
    [providerChats]
  );
  const openaiChats = useMemo(
    () => providerChats.filter((c) => c.provider === 'openai'),
    [providerChats]
  );

  // Speaksay (Web SpeechSynthesis) state
  const [ttsText, setTtsText] = useState(
    'In 1999, nobody believed a small graphics chip maker could reshape modern computing.'
  );
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [selectedVoiceURI, setSelectedVoiceURI] = useState('');
  const [speechRate, setSpeechRate] = useState(1);
  const [speaking, setSpeaking] = useState(false);

  // Google Flow batch state
  const [flowModel, setFlowModel] = useState('Nano Banana (Full Quality)');
  const [flowBatchText, setFlowBatchText] = useState(
    '1999 Silicon Valley garage\n\nGlowing silicon wafer macro'
  );
  const [copiedFlowIdx, setCopiedFlowIdx] = useState<number | null>(null);

  // Toast feedback
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
    const loadVoices = () => {
      const available = window.speechSynthesis.getVoices();
      setVoices(available);
      if (available.length > 0 && !selectedVoiceURI) {
        const english = available.find((v) => v.lang.startsWith('en'));
        setSelectedVoiceURI((english || available[0]).voiceURI);
      }
    };
    loadVoices();
    window.speechSynthesis.onvoiceschanged = loadVoices;
    return () => {
      window.speechSynthesis.cancel();
      window.speechSynthesis.onvoiceschanged = null;
    };
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const showToast = (msg: string) => {
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    setToastMsg(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
    }, 1800);
  };

  const copyToClipboard = async (text: string) => {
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
  };

  const speakPreview = () => {
    if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
      showToast('Speech synthesis unavailable in this browser');
      return;
    }
    if (!ttsText.trim()) return;
    window.speechSynthesis.cancel();
    const utterance = new SpeechSynthesisUtterance(ttsText);
    const chosen = voices.find((v) => v.voiceURI === selectedVoiceURI);
    if (chosen) utterance.voice = chosen;
    utterance.rate = speechRate;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    setSpeaking(true);
    window.speechSynthesis.speak(utterance);
    onPlayTone?.();
    showToast('Playing Speaksay voiceover');
  };

  const stopSpeaking = () => {
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
    setSpeaking(false);
    showToast('Voiceover stopped');
  };

  const flowPrompts = useMemo(
    () =>
      flowBatchText
        .split(/\n+/)
        .map((line) => line.trim())
        .filter(Boolean),
    [flowBatchText]
  );

  const handleCopyFlowAll = async () => {
    if (flowPrompts.length === 0) return;
    await copyToClipboard(flowPrompts.join('\n\n'));
    showToast(`Copied ${flowPrompts.length} prompts for ${flowModel}`);
  };

  const handleCopyFlowItem = async (text: string, idx: number) => {
    await copyToClipboard(text);
    setCopiedFlowIdx(idx);
    showToast(`Copied scene #${idx + 1}`);
    window.setTimeout(() => {
      setCopiedFlowIdx((curr) => (curr === idx ? null : curr));
    }, 1500);
  };

  const externalWorkspaces = [
    {
      name: 'Claude AI',
      desc: 'Long-context scriptwriting',
      url: 'https://claude.ai/new',
      icon: Bot,
      accent: 'text-[#FFBC7C]',
    },
    {
      name: 'ChatGPT',
      desc: 'Ideation & hooks',
      url: 'https://chatgpt.com',
      icon: Sparkles,
      accent: 'text-[#B3C5FF]',
    },
    {
      name: 'Google Flow',
      desc: 'Nano Banana & Veo studio',
      url: 'https://labs.google/fx/tools/flow',
      icon: Wand2,
      accent: 'text-[#B3C5FF]',
    },
    {
      name: 'VN Video Editor',
      desc: '60fps timeline & SRT',
      url: 'https://www.vlognow.me',
      icon: Film,
      accent: 'text-[#FFBC7C]',
    },
  ];

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.2, 0, 0, 1] }}
      className="flex flex-col gap-4 max-w-5xl mx-auto w-full"
    >
      {/* Gemini Studio Section (Chat | Voice | Images) */}
      <GeminiChatPanel
        savedDefaultEmail={savedYouTubeEmail}
        savedAccounts={savedYouTubeAccounts}
        onSaveYouTubeSettings={onSaveYouTubeSettings}
        preferredChatModel={preferredChatModel}
        preferredVoiceModel={preferredVoiceModel}
        preferredImageModel={preferredImageModel}
        onSaveTabModel={onSaveGeminiTabModel}
        geminiTierMap={geminiTierMap}
        onSaveGeminiTierMap={onSaveGeminiTierMap}
        savedChats={geminiChats}
        onLoadChatMessages={onLoadGeminiChatMessages}
        onSaveChatTurn={onSaveGeminiChatTurn}
        onRenameChat={onRenameGeminiChat}
        onDeleteChat={onDeleteGeminiChat}
        savedVoices={geminiVoices}
        onSaveVoiceItem={onSaveGeminiVoice}
        onRenameVoiceItem={onRenameGeminiVoice}
        onDeleteVoiceItem={onDeleteGeminiVoice}
        sharedImageStyle={sharedImageStyle}
        sharedNegativePrompt={sharedNegativePrompt}
        onPlayTone={onPlayTone}
        onNotify={showToast}
      />

      {/* 4-Tab Engine Switcher (Claude | ChatGPT | Speaksay | Flow) */}
      <div
        role="tablist"
        aria-label="AI engines"
        className="grid grid-cols-4 p-1 rounded-xl bg-[#060D24] border border-[#424656] gap-1"
      >
        {(
          [
            { id: 'claude', label: 'Claude' },
            { id: 'chatgpt', label: 'ChatGPT' },
            { id: 'speaksay', label: 'Speaksay' },
            { id: 'flow', label: 'Flow' },
          ] as const
        ).map((tab) => {
          const active = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              role="tab"
              type="button"
              aria-selected={active}
              onClick={() => setActiveTab(tab.id)}
              className={`py-2 px-2 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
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

      {/* PANEL 1: Claude */}
      {activeTab === 'claude' && (
        <ClaudePanel
          prompts={prompts}
          savedDefaultEmail={claudeDefaultEmail}
          savedAccounts={savedYouTubeAccounts}
          onSaveAccountSettings={(payload) =>
            onSaveProviderAccountSettings('claude', payload)
          }
          preferredModel={preferredClaudeModel}
          onSaveModel={onSaveClaudeModel}
          claudeTierMap={claudeTierMap}
          onSaveTierMap={onSaveClaudeTierMap}
          savedChats={claudeChats}
          onLoadChatMessages={onLoadProviderChatMessages}
          onSaveChatTurn={(params) => onSaveProviderChatTurn('claude', params)}
          onRenameChat={onRenameProviderChat}
          onDeleteChat={onDeleteProviderChat}
          onPlayTone={onPlayTone}
          onNotify={showToast}
        />
      )}

      {/* PANEL 2: ChatGPT */}
      {activeTab === 'chatgpt' && (
        <ChatGptPanel
          prompts={prompts}
          savedDefaultEmail={chatgptDefaultEmail}
          savedAccounts={savedYouTubeAccounts}
          onSaveAccountSettings={(payload) =>
            onSaveProviderAccountSettings('chatgpt', payload)
          }
          preferredChatModel={preferredOpenAiChatModel}
          preferredVoiceModel={preferredOpenAiVoiceModel}
          preferredImageModel={preferredOpenAiImageModel}
          onSaveTabModel={onSaveOpenAiTabModel}
          openaiTierMap={openaiTierMap}
          onSaveTierMap={onSaveOpenAiTierMap}
          savedChats={openaiChats}
          onLoadChatMessages={onLoadProviderChatMessages}
          onSaveChatTurn={(params) => onSaveProviderChatTurn('openai', params)}
          onRenameChat={onRenameProviderChat}
          onDeleteChat={onDeleteProviderChat}
          savedVoices={openaiVoices}
          onSaveVoiceItem={onSaveOpenAiVoice}
          onRenameVoiceItem={onRenameOpenAiVoice}
          onDeleteVoiceItem={onDeleteOpenAiVoice}
          sharedImageStyle={sharedImageStyle}
          sharedNegativePrompt={sharedNegativePrompt}
          onPlayTone={onPlayTone}
          onNotify={showToast}
        />
      )}

      {/* PANEL 3: Speaksay Voiceover (Browser SpeechSynthesis) */}
      {activeTab === 'speaksay' && (
        <section className="rounded-xl bg-[#181E36] border border-[#424656] p-4 sm:p-5 flex flex-col gap-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Mic className="w-4 h-4 text-[#FFBC7C]" />
              <span className="text-xs font-semibold text-[#FFBC7C]">
                Speaksay Voice Preview
              </span>
            </div>

            <div className="flex items-center gap-2 flex-wrap">
              {voices.length > 0 && (
                <select
                  aria-label="Voice selection"
                  value={selectedVoiceURI}
                  onChange={(e) => setSelectedVoiceURI(e.target.value)}
                  className="rounded-lg bg-[#060D24] border border-[#424656] px-2.5 py-1.5 text-xs text-[#DCE1FF] max-w-[190px] focus:border-[#B3C5FF] focus:outline-none"
                >
                  {voices.map((v) => (
                    <option key={v.voiceURI} value={v.voiceURI}>
                      {v.name} ({v.lang})
                    </option>
                  ))}
                </select>
              )}

              <select
                aria-label="Playback speed"
                value={speechRate}
                onChange={(e) => setSpeechRate(Number(e.target.value))}
                className="rounded-lg bg-[#060D24] border border-[#424656] px-2 py-1.5 font-mono-studio text-xs text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
              >
                <option value={0.9}>0.9x</option>
                <option value={1}>1.0x</option>
                <option value={1.15}>1.15x</option>
                <option value={1.3}>1.3x</option>
              </select>
            </div>
          </div>

          <textarea
            rows={4}
            aria-label="Voice script"
            value={ttsText}
            onChange={(e) => setTtsText(e.target.value)}
            className="w-full rounded-lg bg-[#060D24] border border-[#424656] p-3 text-sm leading-relaxed text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
          />

          <div className="flex items-center gap-2">
            {speaking ? (
              <button
                type="button"
                onClick={stopSpeaking}
                className="w-full py-2.5 rounded-lg bg-[#BA1A1A] text-white text-xs font-semibold inline-flex items-center justify-center gap-2"
              >
                <Square className="w-3.5 h-3.5" />
                <span>Stop Voiceover</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={speakPreview}
                disabled={!ttsText.trim()}
                className="w-full py-2.5 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6] disabled:opacity-50 inline-flex items-center justify-center gap-2"
              >
                <Volume2 className="w-4 h-4" />
                <span>Generate Voiceover</span>
              </button>
            )}
          </div>
        </section>
      )}

      {/* PANEL 4: Google Flow Batch Prep */}
      {activeTab === 'flow' && (
        <section className="rounded-xl bg-[#181E36] border border-[#424656] p-4 sm:p-5 flex flex-col gap-3.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <select
              aria-label="Flow model"
              value={flowModel}
              onChange={(e) => setFlowModel(e.target.value)}
              className="rounded-lg bg-[#060D24] border border-[#424656] px-2.5 py-1.5 text-xs font-semibold text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
            >
              <option>Nano Banana (Full Quality)</option>
              <option>Veo 3 Video</option>
            </select>

            <a
              href="https://labs.google/fx/tools/flow"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#141A32] border border-[#424656] text-xs font-semibold text-[#B3C5FF] hover:border-[#B3C5FF] whitespace-nowrap"
            >
              <span>Open Google Flow</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>

          <textarea
            rows={4}
            aria-label="Batch prompts"
            value={flowBatchText}
            onChange={(e) => setFlowBatchText(e.target.value)}
            placeholder="Enter one scene prompt per line..."
            className="w-full rounded-lg bg-[#060D24] border border-[#424656] p-3 font-mono-studio text-[13px] leading-5 text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
          />

          <button
            type="button"
            onClick={() => void handleCopyFlowAll()}
            disabled={flowPrompts.length === 0}
            className="w-full py-2.5 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6] disabled:opacity-50"
          >
            Copy All Batch Prompts ({flowPrompts.length})
          </button>

          {flowPrompts.length > 0 && (
            <div className="flex flex-col gap-2 pt-2 border-t border-[#424656]/60">
              <span className="text-[11px] font-semibold text-[#8C90A1]">
                Scene Queue ({flowModel})
              </span>
              {flowPrompts.map((line, idx) => {
                const isCopied = copiedFlowIdx === idx;
                return (
                  <div
                    key={`${idx}_${line.slice(0, 12)}`}
                    className="rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex items-center gap-2.5">
                      <span className="font-mono-studio text-xs text-[#FFBC7C] tabular-nums shrink-0">
                        #{idx + 1}
                      </span>
                      <span className="font-mono-studio text-xs text-[#DCE1FF] truncate">
                        {line}
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleCopyFlowItem(line, idx)}
                      className={`px-2.5 py-1 rounded text-xs font-semibold shrink-0 ${
                        isCopied
                          ? 'bg-[#22C55E]/20 text-[#7CE8A8]'
                          : 'bg-[#181E36] text-[#B3C5FF] hover:bg-[#222941]'
                      }`}
                    >
                      {isCopied ? 'Copied' : 'Copy'}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* Standalone Claude Code Card (separate from the Claude panel) */}
      <ClaudeCodeCard
        savedDefaultEmail={claudeCodeDefaultEmail}
        savedAccounts={savedYouTubeAccounts}
        onSaveAccountSettings={(payload) =>
          onSaveProviderAccountSettings('claudeCode', payload)
        }
        commands={claudeCodeCommands}
        onCreateCommand={onCreateClaudeCodeCommand}
        onUpdateCommand={onUpdateClaudeCodeCommand}
        onDeleteCommand={onDeleteClaudeCodeCommand}
        onCopyCommand={onCopyClaudeCodeCommand}
        onPlayTone={onPlayTone}
        onNotify={showToast}
      />

      {/* Quick Studio Workspace Launchers */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {externalWorkspaces.map((ws) => {
          const Icon = ws.icon;
          return (
            <a
              key={ws.name}
              href={ws.url}
              target="_blank"
              rel="noopener noreferrer"
              className="rounded-xl bg-[#141A32] border border-[#424656] p-3.5 flex items-center justify-between gap-2.5 hover:border-[#B3C5FF] transition-colors"
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <Icon className={`w-4 h-4 shrink-0 ${ws.accent}`} />
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#DCE1FF] truncate">
                    {ws.name}
                  </div>
                  <div className="text-[11px] text-[#8C90A1] truncate">
                    {ws.desc}
                  </div>
                </div>
              </div>
              <ExternalLink className="w-3.5 h-3.5 text-[#8C90A1] shrink-0" />
            </a>
          );
        })}
      </div>

      {/* Studio Status Toast */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl bg-[#222941] border border-[#424656] px-4 py-2.5 flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0" />
          <span className="text-xs font-semibold text-[#DCE1FF]">
            {toastMsg}
          </span>
        </div>
      )}
    </motion.div>
  );
}
