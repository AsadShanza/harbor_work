import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Bot,
  Captions,
  Check,
  ChevronRight,
  Copy,
  Download,
  FileText,
  Film,
  Mic,
  NotebookPen,
  Palette,
  Plus,
  Search,
  Sparkles,
  Tv,
  Wand2,
  Zap,
} from 'lucide-react';
import { motion } from 'motion/react';
import type { AppView, MasterPrompt, Note, YouTubeChannel } from '../types';
import { NOTE_COLORS, NOTE_FONTS } from '../lib/noteThemes';

interface HomeDashboardProps {
  userName: string;
  notes: Note[];
  prompts: MasterPrompt[];
  channels: YouTubeChannel[];
  onNavigate: (view: AppView) => void;
  onCreateNoteAndOpen: () => void;
  onOpenNote: (noteId: string) => void;
  onOpenNewPrompt: () => void;
  onCopyPrompt: (prompt: MasterPrompt) => Promise<void>;
}

interface StudioModuleItem {
  id: string;
  title: string;
  subtitle: string;
  keywords: string;
  targetView: AppView;
  icon: typeof Tv;
  accent: 'blue' | 'amber';
}

const STUDIO_MODULES: StudioModuleItem[] = [
  {
    id: 'youtube-tracker',
    title: 'YouTube Tracker',
    subtitle: 'Competitors, index & URL copy',
    keywords: 'youtube competitor channel video tracker',
    targetView: 'youtube',
    icon: Tv,
    accent: 'amber',
  },
  {
    id: 'media-downloader',
    title: 'Cobalt Downloader',
    subtitle: 'Download video & audio via Cobalt',
    keywords:
      'cobalt media downloader youtube instagram tiktok reel short video audio mp3 mp4',
    targetView: 'downloader',
    icon: Download,
    accent: 'blue',
  },
  {
    id: 'colorful-notepad',
    title: 'Colorful Notepad',
    subtitle: 'Unlimited words, fonts & archive',
    keywords: 'notepad colorful fonts unlimited notes archive',
    targetView: 'notepad',
    icon: NotebookPen,
    accent: 'amber',
  },
  {
    id: 'master-prompts',
    title: 'Master Prompts',
    subtitle: '1-click copy saved prompts',
    keywords: 'master prompts copy saved library',
    targetView: 'prompts',
    icon: Zap,
    accent: 'blue',
  },
  {
    id: 'prompt-styler',
    title: 'Prompt Styler',
    subtitle: 'Style + Negative + Era combiner',
    keywords: 'style negative prompt era combiner',
    targetView: 'styler',
    icon: Palette,
    accent: 'blue',
  },
  {
    id: 'document-studio',
    title: 'Document Studio',
    subtitle: 'Export to Word, PDF & TXT',
    keywords: 'documents editor word pdf text export',
    targetView: 'docs',
    icon: FileText,
    accent: 'blue',
  },
  {
    id: 'srt-caption-lab',
    title: 'SRT Caption Lab',
    subtitle: 'Colab SRT, styles & tables',
    keywords: 'srt caption lab colab subtitles',
    targetView: 'srt',
    icon: Captions,
    accent: 'amber',
  },
  {
    id: 'vn-video-editor',
    title: 'VN Video Editor',
    subtitle: '1080p 60fps, captions & SRT',
    keywords: 'vn video editor 1080p 60fps timeline',
    targetView: 'editor',
    icon: Film,
    accent: 'amber',
  },
  {
    id: 'google-flow',
    title: 'Google Flow',
    subtitle: 'Nano Banana & batch agent',
    keywords: 'google flow nano banana video image',
    targetView: 'aihub',
    icon: Wand2,
    accent: 'blue',
  },
  {
    id: 'claude-ai',
    title: 'Claude AI',
    subtitle: 'All models & script workspace',
    keywords: 'claude ai models scriptwriting',
    targetView: 'aihub',
    icon: Bot,
    accent: 'amber',
  },
  {
    id: 'chatgpt',
    title: 'ChatGPT',
    subtitle: 'Full access to all models',
    keywords: 'chatgpt openai models chat',
    targetView: 'aihub',
    icon: Sparkles,
    accent: 'blue',
  },
  {
    id: 'speaksay-ai',
    title: 'Speaksay AI',
    subtitle: 'Voiceover audition & TTS studio',
    keywords: 'speaksay ai voice text to speech',
    targetView: 'aihub',
    icon: Mic,
    accent: 'amber',
  },
];

export function HomeDashboard({
  userName,
  notes,
  prompts,
  channels,
  onNavigate,
  onCreateNoteAndOpen,
  onOpenNote,
  onOpenNewPrompt,
  onCopyPrompt,
}: HomeDashboardProps) {
  const [moduleSearch, setModuleSearch] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const activeNotes = notes.filter((n) => !n.isArchived);
  const recentNotes = activeNotes.slice(0, 4);
  const recentPrompts = prompts.slice(0, 4);

  const filteredModules = useMemo(() => {
    const q = moduleSearch.trim().toLowerCase();
    if (!q) return STUDIO_MODULES;
    return STUDIO_MODULES.filter(
      (m) =>
        m.title.toLowerCase().includes(q) ||
        m.subtitle.toLowerCase().includes(q) ||
        m.keywords.toLowerCase().includes(q)
    );
  }, [moduleSearch]);

  const handleCopy = async (prompt: MasterPrompt) => {
    await onCopyPrompt(prompt);
    setCopiedId(prompt.id);
    window.setTimeout(() => {
      setCopiedId((curr) => (curr === prompt.id ? null : curr));
    }, 1800);
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.2, 0, 0, 1] }}
      className="flex flex-col gap-7"
    >
      {/* Welcome & Search Header (Matching Stitch Studio Home) */}
      <section className="flex flex-col lg:flex-row lg:items-end justify-between gap-4">
        <div className="flex flex-col gap-1.5">
          <h1 className="font-display text-[28px] leading-[34px] lg:text-4xl font-bold text-[#DCE1FF] text-balance">
            Welcome back, {userName.split(' ')[0] || 'Creator'}
          </h1>
          <p className="text-sm text-[#C2C6D8]">
            Your Harbor Work creator &amp; AI production studio synced to
            Firestore.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onCreateNoteAndOpen}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#0066FF] text-[#F8F7FF] text-sm font-semibold hover:bg-[#0054D6] active:scale-[0.98] transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B3C5FF] whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>New Note</span>
          </button>
          <button
            type="button"
            onClick={onOpenNewPrompt}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl border border-[#424656] bg-[#181E36] text-[#DCE1FF] text-sm font-semibold hover:bg-[#222941] hover:border-[#8C90A1] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B3C5FF] whitespace-nowrap"
          >
            <Zap className="w-4 h-4 text-[#FFBC7C]" />
            <span>Save Prompt</span>
          </button>
        </div>
      </section>

      {/* Search Tools Input */}
      <div className="relative flex items-center w-full">
        <Search className="w-4 h-4 text-[#8C90A1] absolute left-3.5 pointer-events-none" />
        <input
          type="search"
          value={moduleSearch}
          onChange={(e) => setModuleSearch(e.target.value)}
          placeholder="Search tools or AI models..."
          aria-label="Search studio tools"
          className="w-full rounded-xl bg-[#060D24] border border-[#424656] pl-10 pr-4 py-3 text-sm text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:ring-2 focus:ring-[#B3C5FF]/40 focus:outline-none transition-colors"
        />
      </div>

      {/* Compact Metrics Strip (Live Firestore Numbers) */}
      <section
        aria-label="Studio metrics"
        className="grid grid-cols-2 lg:grid-cols-4 gap-3 items-stretch"
      >
        <button
          type="button"
          onClick={() => onNavigate('youtube')}
          className="text-left rounded-xl bg-[#181E36] border border-[#424656] p-4 flex flex-col gap-1 hover:border-[#8C90A1] transition-colors"
        >
          <span className="text-xs font-semibold text-[#C2C6D8]">
            YouTube Channels
          </span>
          <span className="font-display font-bold text-xl text-[#DCE1FF] tabular-nums">
            {channels.length} Tracked
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('prompts')}
          className="text-left rounded-xl bg-[#181E36] border border-[#424656] p-4 flex flex-col gap-1 hover:border-[#8C90A1] transition-colors"
        >
          <span className="text-xs font-semibold text-[#C2C6D8]">
            Master Prompts
          </span>
          <span className="font-display font-bold text-xl text-[#DCE1FF] tabular-nums">
            {prompts.length} Saved
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('notepad')}
          className="text-left rounded-xl bg-[#181E36] border border-[#424656] p-4 flex flex-col gap-1 hover:border-[#8C90A1] transition-colors"
        >
          <span className="text-xs font-semibold text-[#C2C6D8]">
            Active Notes
          </span>
          <span className="font-display font-bold text-xl text-[#B3C5FF] tabular-nums">
            {activeNotes.length} Notes
          </span>
        </button>

        <button
          type="button"
          onClick={() => onNavigate('archive')}
          className="text-left rounded-xl bg-[#181E36] border border-[#424656] p-4 flex flex-col gap-1 hover:border-[#8C90A1] transition-colors"
        >
          <span className="text-xs font-semibold text-[#C2C6D8]">
            Archived Notes
          </span>
          <span className="font-display font-bold text-xl text-[#FFBC7C] tabular-nums">
            {notes.length - activeNotes.length} Stored
          </span>
        </button>
      </section>

      {/* Studio Modules Grid (Matching Stitch Studio Home) */}
      <section aria-label="Creator modules" className="flex flex-col gap-3">
        <div className="flex items-center justify-between">
          <h2 className="font-body text-base font-semibold text-[#DCE1FF]">
            Studio Modules
          </h2>
          <span className="text-xs font-semibold text-[#8C90A1] tabular-nums">
            {filteredModules.length}{' '}
            {filteredModules.length === 1 ? 'tool' : 'tools'}
          </span>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
          {filteredModules.map((mod) => {
            const Icon = mod.icon;
            return (
              <button
                key={mod.id}
                type="button"
                onClick={() => onNavigate(mod.targetView)}
                className="w-full text-left rounded-xl bg-[#141A32] border border-[#424656] p-4 flex items-center justify-between gap-4 hover:bg-[#181E36] hover:border-[#8C90A1] active:scale-[0.99] transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B3C5FF]"
              >
                <div className="flex items-center gap-3.5 min-w-0">
                  <Icon
                    className={`w-5 h-5 shrink-0 ${
                      mod.accent === 'amber'
                        ? 'text-[#FFBC7C]'
                        : 'text-[#B3C5FF]'
                    }`}
                  />
                  <div className="flex flex-col min-w-0">
                    <h3 className="text-base font-semibold text-[#DCE1FF] truncate">
                      {mod.title}
                    </h3>
                    <p className="text-xs text-[#C2C6D8] truncate">
                      {mod.subtitle}
                    </p>
                  </div>
                </div>
                <ChevronRight className="w-4 h-4 text-[#8C90A1] shrink-0" />
              </button>
            );
          })}
        </div>
      </section>

      {/* Recent Notes & Quick-Copy Master Prompts */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start pt-2">
        <div className="lg:col-span-6 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-4">
            <h2 className="font-display text-lg font-bold text-[#DCE1FF]">
              Recent Notes
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('notepad')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B3C5FF] hover:underline whitespace-nowrap"
            >
              <span>Open Notepad</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {recentNotes.length === 0 ? (
            <div className="rounded-2xl bg-[#141A32] border border-[#424656] p-6 flex flex-col items-start gap-3">
              <p className="text-sm text-[#C2C6D8]">
                No active notes yet. Start a colorful note to write scripts or
                ideas.
              </p>
              <button
                type="button"
                onClick={onCreateNoteAndOpen}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6]"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Create First Note</span>
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {recentNotes.map((note) => {
                const theme = NOTE_COLORS[note.color] || NOTE_COLORS.navy;
                const font =
                  NOTE_FONTS[note.fontFamily] || NOTE_FONTS.instrument;
                return (
                  <button
                    key={note.id}
                    type="button"
                    onClick={() => onOpenNote(note.id)}
                    className={`text-left rounded-xl ${theme.cardBg} border ${theme.borderClass} p-4 flex flex-col justify-between gap-2.5 hover:brightness-110 transition-all duration-150 min-h-[120px]`}
                  >
                    <div className="flex flex-col gap-1">
                      <div className="flex items-center justify-between gap-2">
                        <span
                          className={`text-[11px] font-medium ${theme.accentText} truncate`}
                        >
                          {theme.label} · {font.label}
                        </span>
                        <span
                          className="w-2.5 h-2.5 rounded-full shrink-0"
                          style={{ backgroundColor: theme.swatchHex }}
                        />
                      </div>
                      <h3
                        className={`font-bold text-sm text-[#DCE1FF] line-clamp-1 ${font.className}`}
                      >
                        {note.title}
                      </h3>
                      <p
                        className={`text-xs text-[#C2C6D8] line-clamp-2 ${font.className}`}
                      >
                        {note.content.trim() || 'Empty note...'}
                      </p>
                    </div>
                    <span className="text-[11px] font-mono-studio text-[#8C90A1] tabular-nums">
                      {note.content.length} chars
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </div>

        <div className="lg:col-span-6 flex flex-col gap-3">
          <div className="flex items-center justify-between gap-4">
            <h2 className="font-display text-lg font-bold text-[#DCE1FF]">
              Quick-Copy Master Prompts
            </h2>
            <button
              type="button"
              onClick={() => onNavigate('prompts')}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#B3C5FF] hover:underline whitespace-nowrap"
            >
              <span>All Prompts</span>
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {recentPrompts.length === 0 ? (
            <div className="rounded-2xl bg-[#141A32] border border-[#424656] p-6 flex flex-col items-start gap-3">
              <p className="text-sm text-[#C2C6D8]">
                No Master Prompts saved yet. Save your go-to prompts for
                one-click copying.
              </p>
              <button
                type="button"
                onClick={onOpenNewPrompt}
                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6]"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Save First Prompt</span>
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              {recentPrompts.map((prompt) => {
                const isCopied = copiedId === prompt.id;
                return (
                  <div
                    key={prompt.id}
                    className="rounded-xl bg-[#141A32] border border-[#424656] p-3.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 text-[11px] text-[#8C90A1]">
                        <span className="text-[#FFBC7C] font-semibold">
                          {prompt.targetModel}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{prompt.category}</span>
                      </div>
                      <h3 className="font-semibold text-sm text-[#DCE1FF] truncate">
                        {prompt.name}
                      </h3>
                    </div>

                    <button
                      type="button"
                      onClick={() => void handleCopy(prompt)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all duration-150 shrink-0 whitespace-nowrap ${
                        isCopied
                          ? 'bg-[#22C55E]/20 border border-[#22C55E]/60 text-[#7CE8A8]'
                          : 'bg-[#0066FF] text-[#F8F7FF] hover:bg-[#0054D6]'
                      }`}
                    >
                      {isCopied ? (
                        <>
                          <Check className="w-3.5 h-3.5" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3.5 h-3.5" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
    </motion.div>
  );
}
