import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  Edit3,
  Plus,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { motion } from 'motion/react';
import { SCHEMA_LIMITS, type MasterPrompt } from '../types';

interface MasterPromptsProps {
  mode?: 'prompts' | 'styler';
  prompts: MasterPrompt[];
  forceOpenForm?: boolean;
  onConsumeForceOpen?: () => void;
  onCreatePrompt: (data: {
    name: string;
    promptText: string;
    category: string;
    targetModel: string;
  }) => Promise<void>;
  onUpdatePrompt: (
    promptId: string,
    data: {
      name: string;
      promptText: string;
      category: string;
      targetModel: string;
    }
  ) => Promise<void>;
  onDeletePrompt: (promptId: string) => Promise<void>;
  onCopyPrompt: (prompt: MasterPrompt) => Promise<void>;
  onPlayCopyTone?: () => void;
  sharedStyleText?: string;
  onChangeSharedStyleText?: (value: string) => void;
  sharedNegativePrompt?: string;
  onChangeSharedNegativePrompt?: (value: string) => void;
}

const PROMPT_CATEGORIES = [
  'Scriptwriting',
  'Video AI',
  'Image Gen',
  'SEO & Titles',
  'Audio / SFX',
  'General',
];

const TARGET_MODELS = [
  'Gemini',
  'Veo',
  'Midjourney',
  'ChatGPT',
  'Claude',
  'General',
];

const GOOGLE_DOCS_INTENT_URL =
  'intent://docs.google.com/document/#Intent;scheme=https;package=com.google.android.apps.docs.editors.docs;S.browser_fallback_url=https%3A%2F%2Fdocs.google.com%2Fdocument%2F;end';

const GOOGLE_DRIVE_INTENT_URL =
  'intent://drive.google.com/#Intent;scheme=https;package=com.google.android.apps.docs;S.browser_fallback_url=https%3A%2F%2Fdrive.google.com%2F;end';

function GoogleDocsIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M6 2h8l5 5v13a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2Z"
        fill="#4285F4"
      />
      <path d="M14 2l5 5h-4a1 1 0 0 1-1-1V2Z" fill="#A8C7FA" />
      <path
        d="M8 11.5h8M8 14.5h8M8 17.5h5"
        stroke="#FFFFFF"
        strokeWidth="1.7"
        strokeLinecap="round"
      />
    </svg>
  );
}

function GoogleDriveIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path d="M8.5 3.5h7l6 10.5h-7l-6-10.5Z" fill="#FBBC04" />
      <path d="M2.5 14l3.5 6 6-10.5-3.5-6L2.5 14Z" fill="#0F9D58" />
      <path d="M6 20h12.5l3-6H9.5L6 20Z" fill="#4285F4" />
    </svg>
  );
}

export function MasterPrompts({
  mode = 'prompts',
  prompts,
  forceOpenForm,
  onConsumeForceOpen,
  onCreatePrompt,
  onUpdatePrompt,
  onDeletePrompt,
  onCopyPrompt,
  onPlayCopyTone,
  sharedStyleText,
  onChangeSharedStyleText,
  sharedNegativePrompt,
  onChangeSharedNegativePrompt,
}: MasterPromptsProps) {
  const [activeTab, setActiveTab] = useState<'prompts' | 'styler'>(mode);
  const [searchQuery, setSearchQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<string>('All');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  // Quick-save composer state
  const [newName, setNewName] = useState('');
  const [newPromptText, setNewPromptText] = useState('');
  const [newCategory, setNewCategory] = useState('Scriptwriting');
  const [newTargetModel, setNewTargetModel] = useState('Gemini');
  const [savingNew, setSavingNew] = useState(false);

  // Inline card edit state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editPromptText, setEditPromptText] = useState('');
  const [editCategory, setEditCategory] = useState('Scriptwriting');
  const [editTargetModel, setEditTargetModel] = useState('Gemini');
  const [savingEdit, setSavingEdit] = useState(false);

  // Style + Era Combiner state (reused by Gemini Images tab when lifted to App)
  const [localStyleText, setLocalStyleText] = useState(
    '35mm documentary photography, dramatic lighting'
  );
  const [localNegativePrompt, setLocalNegativePrompt] = useState(
    'blurry, deformed hands, watermark'
  );
  const styleText = sharedStyleText ?? localStyleText;
  const setStyleText = onChangeSharedStyleText ?? setLocalStyleText;
  const negativePrompt = sharedNegativePrompt ?? localNegativePrompt;
  const setNegativePrompt =
    onChangeSharedNegativePrompt ?? setLocalNegativePrompt;

  const [eraText, setEraText] = useState('Late 1990s analog film');
  const [basePrompt, setBasePrompt] = useState('Engineer soldering at 2 AM');
  const [stylerSaveName, setStylerSaveName] = useState('');
  const [savingStyler, setSavingStyler] = useState(false);

  // Toast feedback
  const [toastMsg, setToastMsg] = useState<string | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const nameInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setActiveTab(mode);
  }, [mode]);

  useEffect(() => {
    if (forceOpenForm) {
      setActiveTab('prompts');
      window.setTimeout(() => {
        nameInputRef.current?.focus();
      }, 60);
      onConsumeForceOpen?.();
    }
  }, [forceOpenForm, onConsumeForceOpen]);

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

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const safeName = newName.trim().slice(0, SCHEMA_LIMITS.PROMPT_NAME_MAX);
    const safeText = newPromptText
      .trim()
      .slice(0, SCHEMA_LIMITS.PROMPT_TEXT_MAX);
    if (!safeName || !safeText) return;

    setSavingNew(true);
    try {
      await onCreatePrompt({
        name: safeName,
        promptText: safeText,
        category:
          newCategory.trim().slice(0, SCHEMA_LIMITS.PROMPT_CATEGORY_MAX) ||
          'General',
        targetModel:
          newTargetModel.trim().slice(0, SCHEMA_LIMITS.PROMPT_MODEL_MAX) ||
          'Gemini',
      });
      setNewName('');
      setNewPromptText('');
      showToast(`Saved: ${safeName}`);
    } finally {
      setSavingNew(false);
    }
  };

  const startInlineEdit = (prompt: MasterPrompt) => {
    setEditingId(prompt.id);
    setEditName(prompt.name);
    setEditPromptText(prompt.promptText);
    setEditCategory(prompt.category);
    setEditTargetModel(prompt.targetModel);
    setConfirmDeleteId(null);
  };

  const handleSaveInlineEdit = async (
    e: React.FormEvent,
    promptId: string
  ) => {
    e.preventDefault();
    const safeName = editName.trim().slice(0, SCHEMA_LIMITS.PROMPT_NAME_MAX);
    const safeText = editPromptText
      .trim()
      .slice(0, SCHEMA_LIMITS.PROMPT_TEXT_MAX);
    if (!safeName || !safeText) return;

    setSavingEdit(true);
    try {
      await onUpdatePrompt(promptId, {
        name: safeName,
        promptText: safeText,
        category:
          editCategory.trim().slice(0, SCHEMA_LIMITS.PROMPT_CATEGORY_MAX) ||
          'General',
        targetModel:
          editTargetModel.trim().slice(0, SCHEMA_LIMITS.PROMPT_MODEL_MAX) ||
          'Gemini',
      });
      setEditingId(null);
      showToast(`Updated: ${safeName}`);
    } finally {
      setSavingEdit(false);
    }
  };

  const handleCopy = async (prompt: MasterPrompt) => {
    await onCopyPrompt(prompt);
    setCopiedId(prompt.id);
    showToast('Copied');
    window.setTimeout(() => {
      setCopiedId((curr) => (curr === prompt.id ? null : curr));
    }, 1600);
  };

  const combinedPrompt = useMemo(() => {
    const core = [basePrompt.trim(), eraText.trim(), styleText.trim()]
      .filter(Boolean)
      .join(', ');
    const neg = negativePrompt.trim();
    if (!core && !neg) return '';
    return neg ? `${core} --no ${neg}` : core;
  }, [basePrompt, eraText, styleText, negativePrompt]);

  const handleCopyCombined = async () => {
    if (!combinedPrompt) return;
    try {
      await navigator.clipboard.writeText(combinedPrompt);
    } catch {
      const el = document.createElement('textarea');
      el.value = combinedPrompt;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    onPlayCopyTone?.();
    showToast('Combined prompt copied');
  };

  const handleSaveCombinedToLibrary = async () => {
    if (!combinedPrompt) return;
    const title = (
      stylerSaveName.trim() ||
      [eraText.trim(), styleText.trim()].filter(Boolean).join(' · ') ||
      'Styled Prompt'
    ).slice(0, SCHEMA_LIMITS.PROMPT_NAME_MAX);

    setSavingStyler(true);
    try {
      await onCreatePrompt({
        name: title,
        promptText: combinedPrompt.slice(0, SCHEMA_LIMITS.PROMPT_TEXT_MAX),
        category: 'Image Gen',
        targetModel: 'Midjourney',
      });
      setStylerSaveName('');
      showToast(`Saved: ${title}`);
    } finally {
      setSavingStyler(false);
    }
  };

  const filteredPrompts = useMemo(() => {
    return prompts
      .filter((p) =>
        categoryFilter === 'All' ? true : p.category === categoryFilter
      )
      .filter((p) => {
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase();
        return (
          p.name.toLowerCase().includes(q) ||
          p.promptText.toLowerCase().includes(q) ||
          p.targetModel.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const tA = a.updatedAt?.toMillis?.() ?? 0;
        const tB = b.updatedAt?.toMillis?.() ?? 0;
        return tB - tA;
      });
  }, [prompts, categoryFilter, searchQuery]);

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.2, 0, 0, 1] }}
      className="flex flex-col gap-4 max-w-5xl mx-auto w-full"
    >
      {/* Mode Switcher Tabs (Master Prompts | Style + Era) */}
      <div
        role="tablist"
        aria-label="Prompt mode"
        className="grid grid-cols-2 p-1 rounded-xl bg-[#060D24] border border-[#424656]"
      >
        <button
          role="tab"
          type="button"
          aria-selected={activeTab === 'prompts'}
          onClick={() => setActiveTab('prompts')}
          className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
            activeTab === 'prompts'
              ? 'bg-[#0066FF] text-[#F8F7FF]'
              : 'text-[#C2C6D8] hover:text-[#DCE1FF]'
          }`}
        >
          Master Prompts
        </button>
        <button
          role="tab"
          type="button"
          aria-selected={activeTab === 'styler'}
          onClick={() => setActiveTab('styler')}
          className={`py-2 px-3 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
            activeTab === 'styler'
              ? 'bg-[#0066FF] text-[#F8F7FF]'
              : 'text-[#C2C6D8] hover:text-[#DCE1FF]'
          }`}
        >
          Style + Era
        </button>
      </div>

      {/* PANEL 1: Master Prompts Library */}
      {activeTab === 'prompts' && (
        <section className="flex flex-col gap-4">
          {/* Compact Quick Open Row */}
          <div className="rounded-xl bg-[#141A32] border border-[#424656] px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
            <span className="text-xs font-semibold text-[#C2C6D8]">
              Quick Open
            </span>
            <div className="flex items-center gap-2 flex-1 sm:flex-initial justify-end">
              <button
                type="button"
                onClick={() => {
                  window.location.href = GOOGLE_DOCS_INTENT_URL;
                }}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 min-h-[40px] px-3.5 py-2 rounded-lg bg-[#181E36] border border-[#424656] text-xs font-semibold text-[#DCE1FF] hover:border-[#B3C5FF] hover:bg-[#222941] active:scale-[0.98] transition-all whitespace-nowrap"
              >
                <GoogleDocsIcon className="w-4 h-4 shrink-0" />
                <span>Google Docs</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  window.location.href = GOOGLE_DRIVE_INTENT_URL;
                }}
                className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-2 min-h-[40px] px-3.5 py-2 rounded-lg bg-[#181E36] border border-[#424656] text-xs font-semibold text-[#DCE1FF] hover:border-[#B3C5FF] hover:bg-[#222941] active:scale-[0.98] transition-all whitespace-nowrap"
              >
                <GoogleDriveIcon className="w-4 h-4 shrink-0" />
                <span>Google Drive</span>
              </button>
            </div>
          </div>

          {/* Quick Save Composer Card (Stitch Layout) */}
          <form
            onSubmit={handleCreate}
            className="rounded-xl bg-[#181E36] border border-[#424656] p-4 sm:p-5 flex flex-col gap-3"
          >
            <div className="grid grid-cols-1 md:grid-cols-12 gap-2.5">
              <input
                ref={nameInputRef}
                type="text"
                required
                maxLength={SCHEMA_LIMITS.PROMPT_NAME_MAX}
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                placeholder="Prompt name (e.g. Script Hook)"
                aria-label="Prompt name"
                className="md:col-span-6 w-full rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 text-sm text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
              />

              <div className="md:col-span-6 grid grid-cols-2 gap-2.5">
                <select
                  aria-label="Category"
                  value={newCategory}
                  onChange={(e) => setNewCategory(e.target.value)}
                  className="w-full rounded-lg bg-[#060D24] border border-[#424656] px-2.5 py-2 text-xs font-medium text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
                >
                  {PROMPT_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Target Model"
                  value={newTargetModel}
                  onChange={(e) => setNewTargetModel(e.target.value)}
                  className="w-full rounded-lg bg-[#060D24] border border-[#424656] px-2.5 py-2 text-xs font-medium text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
                >
                  {TARGET_MODELS.map((m) => (
                    <option key={m} value={m}>
                      {m}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <textarea
              required
              rows={3}
              maxLength={SCHEMA_LIMITS.PROMPT_TEXT_MAX}
              value={newPromptText}
              onChange={(e) => setNewPromptText(e.target.value)}
              placeholder="Paste master prompt..."
              aria-label="Master prompt text"
              className="w-full rounded-lg bg-[#060D24] border border-[#424656] p-3 font-mono-studio text-[13px] leading-5 text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
            />

            <div className="flex items-center justify-between gap-3">
              <span className="font-mono-studio text-[11px] text-[#8C90A1] tabular-nums">
                {newPromptText.length.toLocaleString()} chars
              </span>
              <button
                type="submit"
                disabled={
                  savingNew || !newName.trim() || !newPromptText.trim()
                }
                className="flex-1 sm:flex-none inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6] active:scale-[0.98] disabled:opacity-50 transition-all whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>
                  {savingNew ? 'Saving...' : 'Save Master Prompt'}
                </span>
              </button>
            </div>
          </form>

          {/* Search & Category Filter Row */}
          {prompts.length > 0 && (
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
              <div className="relative flex items-center w-full md:max-w-xs">
                <Search className="w-4 h-4 text-[#8C90A1] absolute left-3 pointer-events-none" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search saved prompts..."
                  className="w-full rounded-lg bg-[#141A32] border border-[#424656] pl-9 pr-3 py-2 text-sm text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
                />
              </div>

              <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
                {['All', ...PROMPT_CATEGORIES].map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => setCategoryFilter(cat)}
                    className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                      categoryFilter === cat
                        ? 'bg-[#0066FF] text-[#F8F7FF]'
                        : 'bg-[#141A32] border border-[#424656] text-[#C2C6D8] hover:text-[#DCE1FF]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Prompt Cards List */}
          {filteredPrompts.length === 0 ? (
            <div className="rounded-xl bg-[#141A32] border border-[#424656] p-8 flex flex-col items-center text-center gap-2.5">
              <Sparkles className="w-7 h-7 text-[#FFBC7C]" />
              <h2 className="font-display font-bold text-base text-[#DCE1FF]">
                {prompts.length === 0
                  ? 'No Master Prompts saved yet'
                  : 'No prompts match your filter'}
              </h2>
              <p className="text-xs text-[#C2C6D8] max-w-md">
                {prompts.length === 0
                  ? 'Add a prompt name and paste your instructions above to save it to your Firestore library.'
                  : 'Clear your search query or select All categories.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
              {filteredPrompts.map((prompt) => {
                const isCopied = copiedId === prompt.id;
                const isEditing = editingId === prompt.id;

                if (isEditing) {
                  return (
                    <form
                      key={prompt.id}
                      onSubmit={(e) => void handleSaveInlineEdit(e, prompt.id)}
                      className="rounded-xl bg-[#181E36] border border-[#0066FF] p-4 flex flex-col gap-2.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-[#B3C5FF]">
                          Editing Prompt
                        </span>
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          aria-label="Cancel edit"
                          className="p-1 rounded text-[#C2C6D8] hover:text-[#DCE1FF]"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>

                      <input
                        type="text"
                        required
                        maxLength={SCHEMA_LIMITS.PROMPT_NAME_MAX}
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="w-full rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 text-sm text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
                      />

                      <div className="grid grid-cols-2 gap-2">
                        <select
                          value={editCategory}
                          onChange={(e) => setEditCategory(e.target.value)}
                          className="rounded-lg bg-[#060D24] border border-[#424656] px-2.5 py-1.5 text-xs text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
                        >
                          {PROMPT_CATEGORIES.map((cat) => (
                            <option key={cat} value={cat}>
                              {cat}
                            </option>
                          ))}
                        </select>
                        <select
                          value={editTargetModel}
                          onChange={(e) => setEditTargetModel(e.target.value)}
                          className="rounded-lg bg-[#060D24] border border-[#424656] px-2.5 py-1.5 text-xs text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
                        >
                          {TARGET_MODELS.map((m) => (
                            <option key={m} value={m}>
                              {m}
                            </option>
                          ))}
                        </select>
                      </div>

                      <textarea
                        required
                        rows={4}
                        maxLength={SCHEMA_LIMITS.PROMPT_TEXT_MAX}
                        value={editPromptText}
                        onChange={(e) => setEditPromptText(e.target.value)}
                        className="w-full rounded-lg bg-[#060D24] border border-[#424656] p-3 font-mono-studio text-[13px] leading-5 text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
                      />

                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingId(null)}
                          className="px-3 py-1.5 rounded-lg border border-[#424656] text-xs font-semibold text-[#C2C6D8]"
                        >
                          Cancel
                        </button>
                        <button
                          type="submit"
                          disabled={
                            savingEdit ||
                            !editName.trim() ||
                            !editPromptText.trim()
                          }
                          className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6] disabled:opacity-50"
                        >
                          <Check className="w-3.5 h-3.5" />
                          <span>{savingEdit ? 'Saving...' : 'Update'}</span>
                        </button>
                      </div>
                    </form>
                  );
                }

                return (
                  <article
                    key={prompt.id}
                    className="rounded-xl bg-[#141A32] border border-[#424656] p-4 flex flex-col justify-between gap-2.5"
                  >
                    <div className="flex flex-col gap-2">
                      <div className="flex items-center justify-between gap-3">
                        <h2 className="font-title font-semibold text-base text-[#DCE1FF] truncate">
                          {prompt.name}
                        </h2>
                        <button
                          type="button"
                          onClick={() => void handleCopy(prompt)}
                          className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg text-xs font-semibold transition-all duration-150 shrink-0 whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B3C5FF] ${
                            isCopied
                              ? 'bg-[#22C55E]/20 border border-[#22C55E]/60 text-[#7CE8A8]'
                              : 'bg-[#0066FF] text-[#F8F7FF] hover:bg-[#0054D6] active:scale-95'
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

                      <p className="font-mono-studio text-[13px] leading-5 text-[#C2C6D8] whitespace-pre-wrap break-words max-h-44 overflow-y-auto">
                        {prompt.promptText}
                      </p>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#424656]/50">
                      <div className="flex items-center gap-1.5 text-[11px] text-[#8C90A1] min-w-0 truncate">
                        <span className="font-semibold text-[#FFBC7C]">
                          {prompt.targetModel}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{prompt.category}</span>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono-studio tabular-nums">
                          {prompt.copyCount} copies
                        </span>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => startInlineEdit(prompt)}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-semibold text-[#C2C6D8] hover:bg-[#222941] hover:text-[#DCE1FF]"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>Edit</span>
                        </button>

                        {confirmDeleteId === prompt.id ? (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={async () => {
                                setConfirmDeleteId(null);
                                await onDeletePrompt(prompt.id);
                                showToast(`Deleted: ${prompt.name}`);
                              }}
                              className="px-2 py-1 rounded bg-[#BA1A1A] text-white text-xs font-semibold hover:bg-[#93000A]"
                            >
                              Delete
                            </button>
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteId(null)}
                              className="px-2 py-1 rounded bg-[#222941] text-xs font-semibold text-[#C2C6D8]"
                            >
                              Cancel
                            </button>
                          </div>
                        ) : (
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(prompt.id)}
                            aria-label={`Delete ${prompt.name}`}
                            className="inline-flex items-center gap-1 px-2 py-1 rounded text-xs font-semibold text-[#FFB4AB] hover:bg-[#93000A]/30"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                            <span>Delete</span>
                          </button>
                        )}
                      </div>
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* PANEL 2: Style + Negative + Era Combiner */}
      {activeTab === 'styler' && (
        <section className="flex flex-col gap-4">
          <article className="rounded-xl bg-[#181E36] border border-[#424656] p-4 sm:p-5 flex flex-col gap-3.5">
            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-[#FFBC7C]">
                Style Text
              </span>
              <input
                type="text"
                value={styleText}
                onChange={(e) => setStyleText(e.target.value)}
                className="w-full rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 font-mono-studio text-[13px] text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-[#FFB4AB]">
                Negative Prompt
              </span>
              <input
                type="text"
                value={negativePrompt}
                onChange={(e) => setNegativePrompt(e.target.value)}
                className="w-full rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 font-mono-studio text-[13px] text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-[#B3C5FF]">Era</span>
              <input
                type="text"
                value={eraText}
                onChange={(e) => setEraText(e.target.value)}
                className="w-full rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 font-mono-studio text-[13px] text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
              />
            </label>

            <label className="flex flex-col gap-1">
              <span className="text-xs font-semibold text-[#DCE1FF]">
                Your Image Prompt
              </span>
              <textarea
                rows={2}
                value={basePrompt}
                onChange={(e) => setBasePrompt(e.target.value)}
                className="w-full rounded-lg bg-[#060D24] border border-[#424656] p-3 text-sm text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
              />
            </label>

            <div className="rounded-lg bg-[#060D24] border border-[#B3C5FF] p-3 font-mono-studio text-[13px] leading-5 text-[#DCE1FF] whitespace-pre-wrap break-words min-h-[56px]">
              {combinedPrompt || 'Enter prompt details above...'}
            </div>

            <button
              type="button"
              onClick={() => void handleCopyCombined()}
              disabled={!combinedPrompt}
              className="w-full py-2.5 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6] active:scale-[0.99] disabled:opacity-50 transition-all"
            >
              Copy Combined Prompt
            </button>

            <div className="pt-3 border-t border-[#424656]/60 flex flex-col sm:flex-row gap-2">
              <input
                type="text"
                maxLength={SCHEMA_LIMITS.PROMPT_NAME_MAX}
                value={stylerSaveName}
                onChange={(e) => setStylerSaveName(e.target.value)}
                placeholder="Save as Master Prompt name (optional)..."
                className="flex-1 rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 text-xs text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
              />
              <button
                type="button"
                disabled={savingStyler || !combinedPrompt}
                onClick={() => void handleSaveCombinedToLibrary()}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-lg bg-[#141A32] border border-[#424656] text-xs font-semibold text-[#FFBC7C] hover:border-[#FE9400] disabled:opacity-50 whitespace-nowrap"
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>
                  {savingStyler ? 'Saving...' : 'Save to Master Prompts'}
                </span>
              </button>
            </div>
          </article>
        </section>
      )}

      {/* Studio Status Toast */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="fixed bottom-20 lg:bottom-6 left-1/2 -translate-x-1/2 z-50 rounded-xl bg-[#222941] border border-[#424656] shadow-lg px-4 py-2.5 flex items-center gap-2"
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
