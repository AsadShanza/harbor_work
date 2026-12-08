import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  Check,
  CheckCircle2,
  Edit3,
  FileText,
  NotebookPen,
  Pin,
  PinOff,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import {
  SCHEMA_LIMITS,
  type Note,
  type NoteColorKey,
  type NoteFontKey,
} from '../types';
import {
  NOTE_COLORS,
  NOTE_COLOR_LIST,
  NOTE_FONTS,
  NOTE_FONT_LIST,
} from '../lib/noteThemes';

interface ColorfulNotepadProps {
  mode: 'notepad' | 'archive' | 'docs';
  notes: Note[];
  selectedNoteId: string | null;
  onSelectNote: (id: string | null) => void;
  onCreateNote: () => Promise<string | null>;
  onUpdateNote: (
    noteId: string,
    patch: Partial<
      Pick<
        Note,
        'title' | 'content' | 'color' | 'fontFamily' | 'isArchived' | 'isPinned'
      >
    >
  ) => Promise<void>;
  onDeleteNote: (noteId: string) => Promise<void>;
}

export function ColorfulNotepad({
  mode,
  notes,
  selectedNoteId,
  onSelectNote,
  onCreateNote,
  onUpdateNote,
  onDeleteNote,
}: ColorfulNotepadProps) {
  const [workspaceTab, setWorkspaceTab] = useState<'notepad' | 'docs'>(
    mode === 'docs' ? 'docs' : 'notepad'
  );
  const [archiveFilter, setArchiveFilter] = useState<'active' | 'archived'>(
    mode === 'archive' ? 'archived' : 'active'
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [colorFilter, setColorFilter] = useState<NoteColorKey | 'all'>('all');

  const [draftTitle, setDraftTitle] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [savingState, setSavingState] = useState<'idle' | 'saving' | 'saved'>(
    'idle'
  );
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Document Studio state
  const [docTitle, setDocTitle] = useState('Documentary Script — Ep 12');
  const [docBody, setDocBody] = useState(
    'Scene 1: Write or import any note from Colorful Notepad and export cleanly as Word (.doc), PDF, or TXT.'
  );

  const saveTimerRef = useRef<number | null>(null);

  // Sync mode prop changes
  useEffect(() => {
    if (mode === 'docs') {
      setWorkspaceTab('docs');
    } else if (mode === 'archive') {
      setWorkspaceTab('notepad');
      setArchiveFilter('archived');
    } else {
      setWorkspaceTab('notepad');
      setArchiveFilter('active');
    }
  }, [mode]);

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((curr) => (curr === msg ? null : curr));
    }, 1800);
  };

  const filteredNotes = useMemo(() => {
    const wantArchived = archiveFilter === 'archived';
    return notes
      .filter((n) => n.isArchived === wantArchived)
      .filter((n) =>
        colorFilter === 'all' ? true : n.color === colorFilter
      )
      .filter((n) => {
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase();
        return (
          n.title.toLowerCase().includes(q) ||
          n.content.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        if (a.isPinned !== b.isPinned) return a.isPinned ? -1 : 1;
        const tA = a.updatedAt?.toMillis?.() ?? 0;
        const tB = b.updatedAt?.toMillis?.() ?? 0;
        return tB - tA;
      });
  }, [notes, archiveFilter, colorFilter, searchQuery]);

  const activeNote = useMemo(
    () =>
      filteredNotes.find((n) => n.id === selectedNoteId) ||
      filteredNotes[0] ||
      null,
    [filteredNotes, selectedNoteId]
  );

  useEffect(() => {
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    if (activeNote) {
      setDraftTitle(activeNote.title);
      setDraftContent(activeNote.content);
      setSavingState('idle');
    } else {
      setDraftTitle('');
      setDraftContent('');
    }
    setConfirmDeleteId(null);
  }, [activeNote?.id]);

  const scheduleSave = (
    noteId: string,
    nextTitle: string,
    nextContent: string
  ) => {
    setSavingState('saving');
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(async () => {
      const safeTitle =
        nextTitle.trim().slice(0, SCHEMA_LIMITS.NOTE_TITLE_MAX) ||
        'Untitled Note';
      const safeContent = nextContent.slice(0, SCHEMA_LIMITS.NOTE_CONTENT_MAX);
      await onUpdateNote(noteId, {
        title: safeTitle,
        content: safeContent,
      });
      setSavingState('saved');
      window.setTimeout(() => {
        setSavingState((s) => (s === 'saved' ? 'idle' : s));
      }, 1500);
    }, 550);
  };

  const handleTitleChange = (val: string) => {
    if (!activeNote) return;
    const clipped = val.slice(0, SCHEMA_LIMITS.NOTE_TITLE_MAX);
    setDraftTitle(clipped);
    scheduleSave(activeNote.id, clipped, draftContent);
  };

  const handleContentChange = (val: string) => {
    if (!activeNote) return;
    const clipped = val.slice(0, SCHEMA_LIMITS.NOTE_CONTENT_MAX);
    setDraftContent(clipped);
    scheduleSave(activeNote.id, draftTitle, clipped);
  };

  const handleManualSave = async () => {
    if (!activeNote) return;
    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    setSavingState('saving');
    const safeTitle =
      draftTitle.trim().slice(0, SCHEMA_LIMITS.NOTE_TITLE_MAX) ||
      'Untitled Note';
    await onUpdateNote(activeNote.id, {
      title: safeTitle,
      content: draftContent.slice(0, SCHEMA_LIMITS.NOTE_CONTENT_MAX),
    });
    setSavingState('saved');
    showToast('Note saved to Firestore');
    window.setTimeout(() => {
      setSavingState((s) => (s === 'saved' ? 'idle' : s));
    }, 1500);
  };

  const startInlineRename = (note: Note) => {
    setRenamingId(note.id);
    setRenameValue(note.title);
  };

  const commitInlineRename = async (note: Note) => {
    const trimmed =
      renameValue.trim().slice(0, SCHEMA_LIMITS.NOTE_TITLE_MAX) || note.title;
    setRenamingId(null);
    if (trimmed !== note.title) {
      await onUpdateNote(note.id, { title: trimmed });
      if (activeNote?.id === note.id) {
        setDraftTitle(trimmed);
      }
      showToast('Note renamed');
    }
  };

  const wordCount = useMemo(() => {
    const trimmed = draftContent.trim();
    if (!trimmed) return 0;
    return trimmed.split(/\s+/).length;
  }, [draftContent]);

  const activeTheme = activeNote
    ? NOTE_COLORS[activeNote.color] || NOTE_COLORS.navy
    : NOTE_COLORS.navy;
  const activeFont = activeNote
    ? NOTE_FONTS[activeNote.fontFamily] || NOTE_FONTS.instrument
    : NOTE_FONTS.instrument;

  // Document Export helpers
  const downloadBlob = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const exportDoc = (format: 'Word' | 'PDF' | 'TXT') => {
    const safeName = (docTitle.trim() || 'document').replace(
      /[^a-z0-9_\-]+/gi,
      '_'
    );
    if (format === 'TXT') {
      downloadBlob(
        `${docTitle}\n\n${docBody}`,
        `${safeName}.txt`,
        'text/plain;charset=utf-8'
      );
      showToast('Exported as TXT');
    } else if (format === 'Word') {
      const escapedBody = docBody
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\n/g, '<br/>');
      const escapedTitle = docTitle
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${escapedTitle}</title></head><body style="font-family:Arial,sans-serif;line-height:1.6;"><h1>${escapedTitle}</h1><p>${escapedBody}</p></body></html>`;
      downloadBlob(
        html,
        `${safeName}.doc`,
        'application/msword;charset=utf-8'
      );
      showToast('Exported as Word');
    } else {
      window.print();
      showToast('Opened Print / PDF dialog');
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 8 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.2, 0, 0, 1] }}
      className="flex flex-col gap-5 h-full"
    >
      {/* Top Header + Mode Tabs (Stitch Notepad & Docs Parity) */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-extrabold text-[#DCE1FF]">
            Notepad &amp; Docs
          </h1>
          <p className="text-sm text-[#C2C6D8]">
            Unlimited colorful notes with custom fonts &amp; archive, plus Word,
            PDF, and TXT document export.
          </p>
        </div>

        <div
          role="tablist"
          aria-label="Writing mode"
          className="grid grid-cols-2 p-1 rounded-xl bg-[#060D24] border border-[#424656] w-full md:w-80 shrink-0"
        >
          <button
            role="tab"
            type="button"
            aria-selected={workspaceTab === 'notepad'}
            onClick={() => setWorkspaceTab('notepad')}
            className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              workspaceTab === 'notepad'
                ? 'bg-[#0066FF] text-[#F8F7FF]'
                : 'text-[#C2C6D8] hover:text-[#DCE1FF]'
            }`}
          >
            Colorful Notepad
          </button>
          <button
            role="tab"
            type="button"
            aria-selected={workspaceTab === 'docs'}
            onClick={() => {
              if (activeNote) {
                setDocTitle(draftTitle || activeNote.title);
                setDocBody(draftContent || activeNote.content);
              }
              setWorkspaceTab('docs');
            }}
            className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
              workspaceTab === 'docs'
                ? 'bg-[#0066FF] text-[#F8F7FF]'
                : 'text-[#C2C6D8] hover:text-[#DCE1FF]'
            }`}
          >
            Document Studio
          </button>
        </div>
      </div>

      {workspaceTab === 'notepad' ? (
        <div className="flex flex-col gap-4">
          {/* Active / Archived Filter + Sunset Amber + New Button */}
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setArchiveFilter('active');
                  onSelectNote(null);
                }}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  archiveFilter === 'active'
                    ? 'bg-[#0066FF] text-[#F8F7FF]'
                    : 'bg-[#181E36] border border-[#424656] text-[#C2C6D8]'
                }`}
              >
                Active ({notes.filter((n) => !n.isArchived).length})
              </button>
              <button
                type="button"
                onClick={() => {
                  setArchiveFilter('archived');
                  onSelectNote(null);
                }}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  archiveFilter === 'archived'
                    ? 'bg-[#0066FF] text-[#F8F7FF]'
                    : 'bg-[#181E36] border border-[#424656] text-[#C2C6D8]'
                }`}
              >
                Archived ({notes.filter((n) => n.isArchived).length})
              </button>
            </div>

            <button
              type="button"
              onClick={async () => {
                setArchiveFilter('active');
                const id = await onCreateNote();
                if (id) onSelectNote(id);
              }}
              className="inline-flex items-center gap-1.5 px-4 py-1.5 rounded-lg bg-[#FE9400] text-[#4B2800] text-xs font-bold hover:brightness-110 transition-all whitespace-nowrap"
            >
              <Plus className="w-4 h-4" />
              <span>New</span>
            </button>
          </div>

          {/* Mobile Horizontal Note Switcher */}
          {filteredNotes.length > 0 && (
            <div className="flex lg:hidden items-center gap-2 overflow-x-auto pb-1">
              {filteredNotes.map((n) => {
                const selected = n.id === activeNote?.id;
                const theme = NOTE_COLORS[n.color] || NOTE_COLORS.navy;
                return (
                  <button
                    key={n.id}
                    type="button"
                    onClick={() => onSelectNote(n.id)}
                    className={`shrink-0 inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition-colors ${
                      selected
                        ? 'bg-[#0066FF] border-[#B3C5FF] text-[#F8F7FF]'
                        : `${theme.cardBg} ${theme.borderClass} text-[#DCE1FF]`
                    }`}
                  >
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: theme.swatchHex }}
                    />
                    <span className="truncate max-w-[140px]">{n.title}</span>
                  </button>
                );
              })}
            </div>
          )}

          {/* Desktop Split Layout + Mobile Editor */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch min-h-[540px]">
            {/* Desktop Notes Sidebar */}
            <section className="hidden lg:flex lg:col-span-4 flex-col gap-3 rounded-2xl bg-[#141A32] border border-[#424656] p-4">
              <div className="relative flex items-center">
                <Search className="w-4 h-4 text-[#8C90A1] absolute left-3 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search notes..."
                  className="w-full rounded-xl bg-[#060D24] border border-[#424656] pl-9 pr-3 py-2 text-sm text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1.5 flex-wrap">
                <button
                  type="button"
                  onClick={() => setColorFilter('all')}
                  className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition-colors ${
                    colorFilter === 'all'
                      ? 'bg-[#0066FF] text-[#F8F7FF]'
                      : 'bg-[#181E36] text-[#C2C6D8]'
                  }`}
                >
                  All
                </button>
                {NOTE_COLOR_LIST.map((theme) => (
                  <button
                    key={theme.key}
                    type="button"
                    title={theme.label}
                    aria-label={`Filter by ${theme.label}`}
                    onClick={() =>
                      setColorFilter((prev) =>
                        prev === theme.key ? 'all' : theme.key
                      )
                    }
                    className={`w-5 h-5 rounded-full border-2 transition-transform ${
                      colorFilter === theme.key
                        ? 'border-[#DCE1FF] scale-110'
                        : 'border-transparent opacity-80 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: theme.swatchHex }}
                  />
                ))}
              </div>

              <div className="flex-1 overflow-y-auto flex flex-col gap-2.5 pr-0.5 max-h-[480px]">
                {filteredNotes.length === 0 ? (
                  <div className="flex-1 flex flex-col items-center justify-center text-center py-10 px-4 gap-2">
                    <NotebookPen className="w-7 h-7 text-[#8C90A1]" />
                    <p className="text-sm font-semibold text-[#DCE1FF]">
                      {archiveFilter === 'archived'
                        ? 'No archived notes'
                        : 'No notes yet'}
                    </p>
                  </div>
                ) : (
                  filteredNotes.map((note) => {
                    const theme = NOTE_COLORS[note.color] || NOTE_COLORS.navy;
                    const font =
                      NOTE_FONTS[note.fontFamily] || NOTE_FONTS.instrument;
                    const isSelected = note.id === activeNote?.id;

                    return (
                      <div
                        key={note.id}
                        className={`rounded-xl ${theme.cardBg} border p-3.5 transition-all ${
                          isSelected
                            ? 'border-[#B3C5FF] ring-1 ring-[#B3C5FF]/50'
                            : `${theme.borderClass} hover:border-[#8C90A1]`
                        }`}
                      >
                        {renamingId === note.id ? (
                          <form
                            onSubmit={(e) => {
                              e.preventDefault();
                              void commitInlineRename(note);
                            }}
                          >
                            <input
                              type="text"
                              autoFocus
                              maxLength={SCHEMA_LIMITS.NOTE_TITLE_MAX}
                              value={renameValue}
                              onChange={(e) => setRenameValue(e.target.value)}
                              onBlur={() => void commitInlineRename(note)}
                              className="w-full rounded-lg bg-[#060D24] border border-[#B3C5FF] px-2.5 py-1 text-sm text-[#DCE1FF] focus:outline-none"
                            />
                          </form>
                        ) : (
                          <button
                            type="button"
                            onClick={() => onSelectNote(note.id)}
                            className="w-full text-left flex flex-col gap-1"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <span
                                className={`text-[11px] font-medium ${theme.accentText} truncate`}
                              >
                                {font.label}
                                {note.isPinned ? ' · Pinned' : ''}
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
                          </button>
                        )}

                        <div className="flex items-center justify-between gap-2 mt-2 pt-2 border-t border-white/10">
                          <span className="text-[11px] font-mono-studio text-[#8C90A1] tabular-nums">
                            {note.content.length} chars
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => startInlineRename(note)}
                              title="Rename note"
                              className="p-1 rounded text-[#C2C6D8] hover:text-[#DCE1FF]"
                            >
                              <Edit3 className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void onUpdateNote(note.id, {
                                  isArchived: !note.isArchived,
                                })
                              }
                              title={
                                note.isArchived ? 'Restore note' : 'Archive note'
                              }
                              className="p-1 rounded text-[#C2C6D8] hover:text-[#FFBC7C]"
                            >
                              {note.isArchived ? (
                                <ArchiveRestore className="w-3.5 h-3.5" />
                              ) : (
                                <Archive className="w-3.5 h-3.5" />
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </section>

            {/* Colorful Editor Card (Stitch Parity) */}
            <section
              className={`lg:col-span-8 rounded-2xl border ${activeTheme.borderClass} ${activeTheme.editorBg} p-5 flex flex-col gap-4 transition-colors duration-200`}
            >
              {!activeNote ? (
                <div className="flex-1 flex flex-col items-center justify-center text-center gap-4 py-14">
                  <NotebookPen className="w-9 h-9 text-[#B3C5FF]" />
                  <div className="max-w-sm">
                    <h2 className="font-display font-bold text-lg text-[#DCE1FF]">
                      {archiveFilter === 'archived'
                        ? 'No archived notes'
                        : 'Create your first colorful note'}
                    </h2>
                    <p className="text-sm text-[#C2C6D8] mt-1">
                      Write unlimited words, switch between 7 studio colors and
                      5 typography presets, rename, and archive anytime.
                    </p>
                  </div>
                  {archiveFilter === 'active' && (
                    <button
                      type="button"
                      onClick={async () => {
                        const id = await onCreateNote();
                        if (id) onSelectNote(id);
                      }}
                      className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-[#0066FF] text-[#F8F7FF] text-sm font-semibold hover:bg-[#0054D6]"
                    >
                      <Plus className="w-4 h-4" />
                      <span>New Note</span>
                    </button>
                  )}
                </div>
              ) : (
                <>
                  {/* Title + Pin / Archive / Delete Row */}
                  <div className="flex items-center justify-between gap-2">
                    <input
                      id="note-title-input"
                      type="text"
                      maxLength={SCHEMA_LIMITS.NOTE_TITLE_MAX}
                      value={draftTitle}
                      onChange={(e) => handleTitleChange(e.target.value)}
                      placeholder="Note title..."
                      aria-label="Note title"
                      className={`w-full bg-transparent border-none p-0 text-xl font-bold text-[#DCE1FF] placeholder:text-[#8C90A1] focus:outline-none ${activeFont.className}`}
                    />

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() =>
                          void onUpdateNote(activeNote.id, {
                            isPinned: !activeNote.isPinned,
                          })
                        }
                        title={activeNote.isPinned ? 'Unpin' : 'Pin'}
                        aria-label={activeNote.isPinned ? 'Unpin note' : 'Pin note'}
                        className="p-2 rounded-lg bg-black/25 text-[#C2C6D8] hover:text-[#FFBC7C]"
                      >
                        {activeNote.isPinned ? (
                          <PinOff className="w-4 h-4 text-[#FFBC7C]" />
                        ) : (
                          <Pin className="w-4 h-4" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={async () => {
                          await onUpdateNote(activeNote.id, {
                            isArchived: !activeNote.isArchived,
                          });
                          showToast(
                            activeNote.isArchived
                              ? 'Restored to Active'
                              : 'Moved to Archive'
                          );
                        }}
                        title={activeNote.isArchived ? 'Restore note' : 'Archive note'}
                        aria-label={
                          activeNote.isArchived ? 'Restore note' : 'Archive note'
                        }
                        className="p-2 rounded-lg bg-black/25 text-[#C2C6D8] hover:text-[#DCE1FF]"
                      >
                        {activeNote.isArchived ? (
                          <ArchiveRestore className="w-4 h-4 text-[#22C55E]" />
                        ) : (
                          <Archive className="w-4 h-4" />
                        )}
                      </button>

                      {confirmDeleteId === activeNote.id ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={async () => {
                              const idToDelete = activeNote.id;
                              setConfirmDeleteId(null);
                              await onDeleteNote(idToDelete);
                              showToast('Note deleted');
                            }}
                            className="px-2.5 py-1.5 rounded-lg bg-[#BA1A1A] text-white text-xs font-semibold"
                          >
                            Confirm
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="px-2 py-1.5 rounded-lg bg-black/30 text-xs font-semibold text-[#C2C6D8]"
                          >
                            Cancel
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(activeNote.id)}
                          aria-label="Delete note"
                          className="p-2 rounded-lg bg-black/25 text-[#FFB4AB] hover:bg-[#93000A]/30"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Color Swatches + Font Selector Row (Stitch Parity) */}
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div
                      className="flex items-center gap-2"
                      role="group"
                      aria-label="Note color"
                    >
                      {NOTE_COLOR_LIST.map((theme) => (
                        <button
                          key={theme.key}
                          type="button"
                          title={theme.label}
                          aria-label={theme.label}
                          onClick={() =>
                            void onUpdateNote(activeNote.id, {
                              color: theme.key,
                            })
                          }
                          className={`w-5 h-5 rounded-full border-2 transition-transform ${
                            activeNote.color === theme.key
                              ? 'border-[#DCE1FF] scale-115'
                              : 'border-transparent opacity-80 hover:opacity-100'
                          }`}
                          style={{ backgroundColor: theme.swatchHex }}
                        />
                      ))}
                    </div>

                    <select
                      aria-label="Font"
                      value={activeNote.fontFamily}
                      onChange={(e) =>
                        void onUpdateNote(activeNote.id, {
                          fontFamily: e.target.value as NoteFontKey,
                        })
                      }
                      className="rounded-lg bg-[#060D24] border border-[#424656] px-3 py-1.5 text-xs font-semibold text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
                    >
                      {NOTE_FONT_LIST.map((font) => (
                        <option key={font.key} value={font.key}>
                          {font.label}
                        </option>
                      ))}
                    </select>
                  </div>

                  {/* Unlimited Note Textarea */}
                  <textarea
                    value={draftContent}
                    onChange={(e) => handleContentChange(e.target.value)}
                    maxLength={SCHEMA_LIMITS.NOTE_CONTENT_MAX}
                    rows={12}
                    aria-label="Note content"
                    placeholder="Start writing unlimited notes, scripts, or brainstorms..."
                    className={`w-full flex-1 min-h-[340px] rounded-xl bg-[#060D24]/85 border border-[#424656]/80 p-4 text-sm leading-relaxed text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none ${activeFont.className}`}
                  />

                  {/* Footer Word Count + Save Button */}
                  <div className="flex items-center justify-between gap-4">
                    <span className="font-mono-studio text-xs text-[#C2C6D8] tabular-nums">
                      {wordCount} {wordCount === 1 ? 'word' : 'words'} ·{' '}
                      {draftContent.length} chars · Unlimited
                    </span>

                    <button
                      type="button"
                      onClick={() => void handleManualSave()}
                      className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6] transition-colors whitespace-nowrap"
                    >
                      <Check className="w-3.5 h-3.5" />
                      <span>
                        {savingState === 'saving'
                          ? 'Saving...'
                          : savingState === 'saved'
                            ? 'Saved'
                            : 'Save'}
                      </span>
                    </button>
                  </div>
                </>
              )}
            </section>
          </div>
        </div>
      ) : (
        /* Document Studio Tab (Stitch Parity) */
        <section className="rounded-2xl bg-[#181E36] border border-[#424656] p-5 flex flex-col gap-4 max-w-4xl">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <input
              type="text"
              value={docTitle}
              onChange={(e) => setDocTitle(e.target.value)}
              aria-label="Document title"
              className="w-full bg-transparent border-none p-0 font-display text-xl font-bold text-[#DCE1FF] focus:outline-none"
            />

            {notes.length > 0 && (
              <select
                defaultValue=""
                aria-label="Import note into Document Studio"
                onChange={(e) => {
                  const found = notes.find((n) => n.id === e.target.value);
                  if (found) {
                    setDocTitle(found.title);
                    setDocBody(found.content);
                    showToast(`Loaded "${found.title}"`);
                  }
                }}
                className="rounded-xl bg-[#060D24] border border-[#424656] px-3 py-2 text-xs font-semibold text-[#DCE1FF] shrink-0"
              >
                <option value="" disabled>
                  Import from Notepad...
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
            rows={13}
            value={docBody}
            onChange={(e) => setDocBody(e.target.value)}
            aria-label="Document content"
            className="w-full rounded-xl bg-[#060D24] border border-[#424656] p-4 text-sm leading-relaxed text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
          />

          <div className="grid grid-cols-3 gap-3">
            <button
              type="button"
              onClick={() => exportDoc('Word')}
              className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-[#424656] bg-[#141A32] text-[#DCE1FF] text-xs font-semibold hover:bg-[#222941]"
            >
              <FileText className="w-3.5 h-3.5 text-[#B3C5FF]" />
              <span>Word</span>
            </button>
            <button
              type="button"
              onClick={() => exportDoc('PDF')}
              className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-[#424656] bg-[#141A32] text-[#DCE1FF] text-xs font-semibold hover:bg-[#222941]"
            >
              <span>PDF</span>
            </button>
            <button
              type="button"
              onClick={() => exportDoc('TXT')}
              className="inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl border border-[#424656] bg-[#141A32] text-[#DCE1FF] text-xs font-semibold hover:bg-[#222941]"
            >
              <span>TXT</span>
            </button>
          </div>
        </section>
      )}

      {/* Toast Feedback */}
      <AnimatePresence>
        {toastMsg && (
          <motion.div
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            role="status"
            aria-live="polite"
            className="rounded-xl bg-[#222941] border border-[#424656] px-4 py-2.5 flex items-center gap-2.5 max-w-md"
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
