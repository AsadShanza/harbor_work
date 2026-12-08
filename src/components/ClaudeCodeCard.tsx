import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  ExternalLink,
  Info,
  Pencil,
  Plus,
  Smartphone,
  Terminal,
  Trash2,
  X,
} from 'lucide-react';
import { ProviderAccountBar } from './ProviderAccountBar';
import { SavedAccountsModal } from './SavedAccountsModal';
import {
  SCHEMA_LIMITS,
  type ClaudeCodeCommand,
  type YouTubeAccountPreset,
} from '../types';

const CLAUDE_CODE_WEB_URL = 'https://claude.ai/code';
const CLAUDE_APP_INTENT_URL =
  'intent://claude.ai/#Intent;scheme=https;package=com.anthropic.claude;S.browser_fallback_url=https%3A%2F%2Fclaude.ai;end';

interface ClaudeCodeCardProps {
  savedDefaultEmail?: string;
  savedAccounts?: YouTubeAccountPreset[];
  onSaveAccountSettings: (payload: {
    defaultEmail?: string | null;
    accounts?: YouTubeAccountPreset[];
  }) => Promise<void>;
  commands: ClaudeCodeCommand[];
  onCreateCommand: (data: { name: string; commandText: string }) => Promise<void>;
  onUpdateCommand: (
    commandId: string,
    data: { name?: string; commandText?: string }
  ) => Promise<void>;
  onDeleteCommand: (commandId: string) => Promise<void>;
  onCopyCommand: (command: ClaudeCodeCommand) => Promise<void>;
  onPlayTone?: () => void;
  onNotify: (msg: string) => void;
}

export function ClaudeCodeCard({
  savedDefaultEmail,
  savedAccounts,
  onSaveAccountSettings,
  commands,
  onCreateCommand,
  onUpdateCommand,
  onDeleteCommand,
  onCopyCommand,
  onPlayTone,
  onNotify,
}: ClaudeCodeCardProps) {
  const derivedAccounts = useMemo<YouTubeAccountPreset[]>(() => {
    if (savedAccounts && savedAccounts.length > 0) return savedAccounts;
    if (savedDefaultEmail) {
      return [
        {
          id: 'ytacc_claudecode_default',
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

  const [guideOpen, setGuideOpen] = useState(false);
  const [newName, setNewName] = useState('');
  const [newText, setNewText] = useState('');
  const [creating, setCreating] = useState(false);
  const [cmdError, setCmdError] = useState<string | null>(null);

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [editText, setEditText] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const copyPlain = async (text: string, label = 'Copied') => {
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
    onNotify(label);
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
      onNotify('Opened Claude Code, but could not save default email.');
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = newName.trim();
    const cleanText = newText.trim();
    if (!cleanName || !cleanText) {
      setCmdError('Enter both a name and command or prompt.');
      return;
    }

    setCmdError(null);
    setCreating(true);
    try {
      await onCreateCommand({ name: cleanName, commandText: cleanText });
      setNewName('');
      setNewText('');
      onNotify(`Saved ${cleanName}`);
    } catch (err) {
      setCmdError(
        err instanceof Error ? err.message : 'Could not save command.'
      );
    } finally {
      setCreating(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent, commandId: string) => {
    e.preventDefault();
    const cleanName = editName.trim();
    const cleanText = editText.trim();
    if (!cleanName || !cleanText) {
      setCmdError('Both name and command text are required.');
      return;
    }

    setCmdError(null);
    setSavingEdit(true);
    try {
      await onUpdateCommand(commandId, {
        name: cleanName,
        commandText: cleanText,
      });
      setEditingId(null);
      onNotify(`Updated ${cleanName}`);
    } catch (err) {
      setCmdError(
        err instanceof Error ? err.message : 'Could not update command.'
      );
    } finally {
      setSavingEdit(false);
    }
  };

  const handleConfirmDelete = async (commandId: string) => {
    setCmdError(null);
    setDeletingId(commandId);
    try {
      await onDeleteCommand(commandId);
      setConfirmDeleteId(null);
      if (editingId === commandId) setEditingId(null);
      onNotify('Deleted saved command');
    } catch (err) {
      setCmdError(
        err instanceof Error ? err.message : 'Could not delete command.'
      );
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <section
      aria-labelledby="claude-code-heading"
      className="rounded-xl bg-[#181E36] border border-[#424656] p-4 sm:p-5 flex flex-col gap-4"
    >
      {/* Header */}
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-[#FE9400]/20 border border-[#FE9400]/50 flex items-center justify-center shrink-0">
            <Terminal className="w-4 h-4 text-[#FFBC7C]" />
          </div>
          <div className="min-w-0">
            <h2
              id="claude-code-heading"
              className="font-display font-bold text-base text-[#DCE1FF] leading-tight"
            >
              Claude Code
            </h2>
            <p className="text-[11px] text-[#C2C6D8] truncate">
              Quick launcher, setup guide &amp; saved coding prompts
            </p>
          </div>
        </div>
      </div>

      {/* Shared Provider Account Bar (identity + switcher; launch buttons below) */}
      <ProviderAccountBar
        provider="claudeCode"
        accounts={optimisticAccounts}
        defaultEmail={optimisticDefaultEmail}
        onSelectDefaultAndOpen={handleSelectDefaultAndOpen}
        onOpenManageAccounts={() => setAccountModalOpen(true)}
        onNotify={onNotify}
        onPlayTone={onPlayTone}
        hideQuickLaunchButtons
      />

      {/* Explicit Notice */}
      <div className="rounded-xl bg-[#141A32] border border-[#424656] px-3.5 py-2.5 flex items-start gap-2.5 text-xs text-[#C2C6D8] leading-relaxed">
        <Info className="w-4 h-4 text-[#FFBC7C] shrink-0 mt-0.5" />
        <span>
          Claude Code runs in the terminal, the desktop app or the Claude mobile
          app, not inside this app.
        </span>
      </div>

      {/* Prominent Launch Buttons */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
        <button
          type="button"
          onClick={() =>
            window.open(CLAUDE_CODE_WEB_URL, '_blank', 'noopener,noreferrer')
          }
          className="min-h-[46px] px-4 py-2.5 rounded-xl bg-[#0066FF] hover:bg-[#0054D6] text-white text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors"
        >
          <Terminal className="w-4 h-4 shrink-0" />
          <span>Open Claude Code</span>
          <ExternalLink className="w-3.5 h-3.5 shrink-0" />
        </button>

        <button
          type="button"
          onClick={() => {
            window.location.href = CLAUDE_APP_INTENT_URL;
          }}
          className="min-h-[46px] px-4 py-2.5 rounded-xl bg-[#141A32] border border-[#424656] hover:border-[#FFBC7C] text-xs font-semibold text-[#DCE1FF] inline-flex items-center justify-center gap-2 transition-colors"
        >
          <Smartphone className="w-4 h-4 text-[#FFBC7C] shrink-0" />
          <span>Open Claude App</span>
        </button>
      </div>
      <p className="text-[11px] text-[#8C90A1] -mt-2 px-0.5">
        The app uses its own active account. Change it inside the app.
      </p>

      {/* Setup Guide */}
      <div className="rounded-xl bg-[#141A32] border border-[#424656] overflow-hidden">
        <button
          type="button"
          onClick={() => setGuideOpen((prev) => !prev)}
          aria-expanded={guideOpen}
          className="w-full px-3.5 py-3 flex items-center justify-between gap-2 text-left hover:bg-[#222941]/40 transition-colors"
        >
          <span className="text-xs font-bold text-[#DCE1FF]">
            Setup guide (Terminal, Desktop &amp; Mobile)
          </span>
          {guideOpen ? (
            <ChevronUp className="w-4 h-4 text-[#B3C5FF] shrink-0" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[#B3C5FF] shrink-0" />
          )}
        </button>

        {guideOpen && (
          <div className="px-3.5 pb-3.5 pt-1 border-t border-[#424656]/70 flex flex-col gap-2.5 text-xs text-[#C2C6D8]">
            <div className="flex flex-col gap-1.5">
              <span className="font-semibold text-[#DCE1FF]">
                1. Install Claude Code CLI
              </span>
              <div className="rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 flex items-center justify-between gap-2">
                <code className="font-mono-studio text-[11px] text-[#FFBC7C] overflow-x-auto">
                  npm install -g @anthropic-ai/claude-code
                </code>
                <button
                  type="button"
                  onClick={() =>
                    void copyPlain(
                      'npm install -g @anthropic-ai/claude-code',
                      'Install command copied'
                    )
                  }
                  className="px-2 py-1 rounded bg-[#181E36] border border-[#424656] text-[11px] font-semibold text-[#B3C5FF] shrink-0"
                >
                  Copy
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-1">
              <span className="font-semibold text-[#DCE1FF]">
                2. Start &amp; sign in inside your project folder
              </span>
              <p className="text-[11px] text-[#8C90A1] leading-relaxed">
                Open your project directory in terminal, run{' '}
                <code className="font-mono-studio text-[#DCE1FF]">claude</code>,
                and sign in with your Anthropic account.
              </p>
            </div>

            <div className="flex flex-col gap-1">
              <span className="font-semibold text-[#DCE1FF]">
                3. Or launch from Claude Web / Mobile
              </span>
              <p className="text-[11px] text-[#8C90A1] leading-relaxed">
                Tap <strong className="text-[#DCE1FF]">Open Claude Code</strong>{' '}
                for claude.ai/code in your browser, or{' '}
                <strong className="text-[#DCE1FF]">Open Claude App</strong> on
                Android.
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Saved Commands & Prompts CRUD */}
      <div className="flex flex-col gap-3 pt-1">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-xs font-bold text-[#DCE1FF]">
            Saved Commands &amp; Prompts ({commands.length})
          </h3>
          <span className="text-[11px] text-[#8C90A1]">
            Saved privately to your account
          </span>
        </div>

        <form
          onSubmit={(e) => void handleCreate(e)}
          className="rounded-xl bg-[#141A32] border border-[#424656] p-3 flex flex-col gap-2.5"
        >
          <input
            type="text"
            maxLength={SCHEMA_LIMITS.CLAUDE_CODE_NAME_MAX}
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Command or prompt name (e.g. Review PR diff)"
            aria-label="Command name"
            className="w-full min-h-[40px] rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 text-xs text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
          />
          <textarea
            rows={2}
            maxLength={SCHEMA_LIMITS.CLAUDE_CODE_COMMAND_MAX}
            value={newText}
            onChange={(e) => setNewText(e.target.value)}
            placeholder="Paste a CLI command, slash command, or reusable prompt..."
            aria-label="Command or prompt text"
            className="w-full rounded-lg bg-[#060D24] border border-[#424656] p-2.5 font-mono-studio text-xs leading-relaxed text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
          />
          <button
            type="submit"
            disabled={creating || !newName.trim() || !newText.trim()}
            className="min-h-[42px] px-4 py-2 rounded-lg bg-[#0066FF] hover:bg-[#0054D6] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>{creating ? 'Saving...' : 'Save command / prompt'}</span>
          </button>
        </form>

        {cmdError && (
          <div
            role="alert"
            className="rounded-lg bg-[#93000A]/30 border border-[#FFB4AB]/50 px-3 py-2 text-xs text-[#FFB4AB] flex items-center justify-between gap-2"
          >
            <span>{cmdError}</span>
            <button
              type="button"
              onClick={() => setCmdError(null)}
              aria-label="Dismiss error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {commands.length === 0 ? (
          <div className="rounded-xl bg-[#060D24] border border-[#424656] p-4 text-center text-xs text-[#8C90A1]">
            Save your frequent Claude Code terminal commands and prompts here
            for 1-tap copying.
          </div>
        ) : (
          <div className="flex flex-col gap-2">
            {commands.map((cmd) => {
              const isEditing = editingId === cmd.id;
              const isConfirmDelete = confirmDeleteId === cmd.id;
              const isCopied = copiedId === cmd.id;

              if (isEditing) {
                return (
                  <form
                    key={cmd.id}
                    onSubmit={(e) => void handleSaveEdit(e, cmd.id)}
                    className="rounded-xl bg-[#060D24] border border-[#0066FF] p-3 flex flex-col gap-2.5"
                  >
                    <input
                      type="text"
                      required
                      maxLength={SCHEMA_LIMITS.CLAUDE_CODE_NAME_MAX}
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      aria-label="Edit command name"
                      className="w-full rounded-lg bg-[#141A32] border border-[#424656] px-3 py-2 text-xs text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
                    />
                    <textarea
                      required
                      rows={3}
                      maxLength={SCHEMA_LIMITS.CLAUDE_CODE_COMMAND_MAX}
                      value={editText}
                      onChange={(e) => setEditText(e.target.value)}
                      aria-label="Edit command text"
                      className="w-full rounded-lg bg-[#141A32] border border-[#424656] p-2.5 font-mono-studio text-xs text-[#DCE1FF] focus:border-[#B3C5FF] focus:outline-none"
                    />
                    <div className="flex items-center justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="px-3 py-1.5 rounded-lg border border-[#424656] text-xs text-[#C2C6D8]"
                      >
                        Cancel
                      </button>
                      <button
                        type="submit"
                        disabled={
                          savingEdit || !editName.trim() || !editText.trim()
                        }
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#0066FF] text-white text-xs font-semibold disabled:opacity-50"
                      >
                        <Check className="w-3.5 h-3.5" />
                        <span>{savingEdit ? 'Saving...' : 'Save'}</span>
                      </button>
                    </div>
                  </form>
                );
              }

              return (
                <div
                  key={cmd.id}
                  className="rounded-xl bg-[#060D24] border border-[#424656] p-3 flex flex-col gap-2"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#DCE1FF] truncate">
                      {cmd.name}
                    </span>
                    <span className="text-[11px] text-[#8C90A1] tabular-nums shrink-0">
                      Copies: {cmd.copyCount}
                    </span>
                  </div>

                  <pre className="rounded-lg bg-[#141A32] border border-[#424656]/70 px-3 py-2 font-mono-studio text-xs leading-5 text-[#FFBC7C] whitespace-pre-wrap break-words">
                    {cmd.commandText}
                  </pre>

                  <div className="flex items-center flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        void onCopyCommand(cmd);
                        setCopiedId(cmd.id);
                        onNotify('Copied');
                        window.setTimeout(() => {
                          setCopiedId((curr) =>
                            curr === cmd.id ? null : curr
                          );
                        }, 1500);
                      }}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg bg-[#0066FF] hover:bg-[#0054D6] text-white text-xs font-semibold"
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

                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(cmd.id);
                        setEditName(cmd.name);
                        setEditText(cmd.commandText);
                        setConfirmDeleteId(null);
                      }}
                      className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg bg-[#141A32] border border-[#424656] hover:border-[#B3C5FF] text-xs font-semibold text-[#DCE1FF]"
                    >
                      <Pencil className="w-3.5 h-3.5 text-[#B3C5FF]" />
                      <span>Edit</span>
                    </button>

                    {isConfirmDelete ? (
                      <div className="inline-flex items-center gap-1.5 ml-auto">
                        <button
                          type="button"
                          disabled={deletingId === cmd.id}
                          onClick={() => void handleConfirmDelete(cmd.id)}
                          className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#BA1A1A] text-white text-xs font-semibold disabled:opacity-50"
                        >
                          {deletingId === cmd.id
                            ? 'Deleting...'
                            : 'Confirm Delete'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="min-h-[36px] px-2.5 py-1.5 rounded-lg border border-[#424656] text-xs text-[#C2C6D8]"
                        >
                          Cancel
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(cmd.id)}
                        className="inline-flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-lg bg-[#141A32] border border-[#424656] hover:border-[#FFB4AB] text-xs font-semibold text-[#FFB4AB] ml-auto"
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
        )}
      </div>

      {/* Shared Saved Accounts Dialog */}
      <SavedAccountsModal
        open={accountModalOpen}
        onClose={() => setAccountModalOpen(false)}
        title="Claude Code Saved Accounts"
        subtitle="Select your default Claude Code email or save a new email below."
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
