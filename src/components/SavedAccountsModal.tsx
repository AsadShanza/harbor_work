import React, { useEffect, useState } from 'react';
import { Check, Mail, Plus, Trash2, X } from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import { formatFriendlyFirestoreError } from '../lib/firebase';
import {
  generateFirestoreId,
  SCHEMA_LIMITS,
  type YouTubeAccountPreset,
} from '../types';

interface SavedAccountsModalProps {
  open: boolean;
  onClose: () => void;
  accounts: YouTubeAccountPreset[];
  defaultEmail: string | null;
  onSaveYouTubeSettings?: (payload: {
    youtubeAuthEmail?: string | null;
    youtubeAccounts?: YouTubeAccountPreset[];
  }) => Promise<void>;
  onSaveProviderAccounts?: (payload: {
    defaultEmail?: string | null;
    accounts?: YouTubeAccountPreset[];
  }) => Promise<void>;
  onOptimisticSync?: (
    nextAccounts: YouTubeAccountPreset[],
    nextDefaultEmail: string | null
  ) => void;
  onNotify?: (message: string) => void;
  title?: string;
  subtitle?: string;
  emailLabel?: string;
  emailPlaceholder?: string;
}

export function SavedAccountsModal({
  open,
  onClose,
  accounts,
  defaultEmail,
  onSaveYouTubeSettings,
  onSaveProviderAccounts,
  onOptimisticSync,
  onNotify,
  title = 'Chrome Google Accounts',
  subtitle = 'Select a default Gmail for Chrome account selection or save a new account below.',
  emailLabel = 'Gmail address',
  emailPlaceholder = 'example@gmail.com',
}: SavedAccountsModalProps) {
  const [localAccounts, setLocalAccounts] =
    useState<YouTubeAccountPreset[]>(accounts);
  const [localDefaultEmail, setLocalDefaultEmail] = useState<string | null>(
    defaultEmail
  );
  const [dialogName, setDialogName] = useState('');
  const [dialogEmail, setDialogEmail] = useState('');
  const [saveAsDefault, setSaveAsDefault] = useState(true);
  const [dialogError, setDialogError] = useState<string | null>(null);
  const [savingAccount, setSavingAccount] = useState(false);
  const [confirmDeleteAccountId, setConfirmDeleteAccountId] = useState<
    string | null
  >(null);

  useEffect(() => {
    setLocalAccounts(accounts);
  }, [accounts]);

  useEffect(() => {
    setLocalDefaultEmail(defaultEmail);
  }, [defaultEmail]);

  useEffect(() => {
    if (open) {
      setDialogName('');
      setDialogEmail('');
      setSaveAsDefault(true);
      setDialogError(null);
      setConfirmDeleteAccountId(null);
    }
  }, [open]);

  const persistAccountChanges = async (payload: {
    defaultEmail?: string | null;
    accounts?: YouTubeAccountPreset[];
  }) => {
    if (onSaveProviderAccounts) {
      await onSaveProviderAccounts(payload);
      return;
    }
    if (onSaveYouTubeSettings) {
      await onSaveYouTubeSettings({
        ...(payload.defaultEmail !== undefined
          ? { youtubeAuthEmail: payload.defaultEmail }
          : {}),
        ...(payload.accounts !== undefined
          ? { youtubeAccounts: payload.accounts }
          : {}),
      });
    }
  };

  const handleSelectSavedDefault = async (account: YouTubeAccountPreset) => {
    const prevDefault = localDefaultEmail;
    setDialogError(null);
    setLocalDefaultEmail(account.email);
    onOptimisticSync?.(localAccounts, account.email);
    setSavingAccount(true);
    try {
      await persistAccountChanges({
        defaultEmail: account.email,
        accounts: localAccounts,
      });
      onNotify?.(`Default account set to ${account.email}`);
    } catch (err) {
      setLocalDefaultEmail(prevDefault);
      onOptimisticSync?.(localAccounts, prevDefault);
      setDialogError(
        `Could not update default account: ${formatFriendlyFirestoreError(err, 'update default account')}`
      );
    } finally {
      setSavingAccount(false);
    }
  };

  const handleConfirmDeleteAccount = async (account: YouTubeAccountPreset) => {
    const prevAccounts = localAccounts;
    const prevDefault = localDefaultEmail;

    const nextAccounts = prevAccounts.filter((a) => a.id !== account.id);
    const wasDefault =
      prevDefault !== null &&
      prevDefault.toLowerCase() === account.email.toLowerCase();

    const nextDefault: string | null = wasDefault
      ? (nextAccounts[0]?.email ?? null)
      : prevDefault;

    setConfirmDeleteAccountId(null);
    setDialogError(null);
    setLocalAccounts(nextAccounts);
    setLocalDefaultEmail(nextDefault);
    onOptimisticSync?.(nextAccounts, nextDefault);

    setSavingAccount(true);
    try {
      await persistAccountChanges({
        accounts: nextAccounts,
        ...(wasDefault ? { defaultEmail: nextDefault } : {}),
      });
      onNotify?.(
        wasDefault
          ? nextDefault
            ? `Deleted ${account.email}. New default: ${nextDefault}`
            : `Deleted ${account.email}. No default account set.`
          : `Deleted ${account.email}`
      );
    } catch (err) {
      setLocalAccounts(prevAccounts);
      setLocalDefaultEmail(prevDefault);
      onOptimisticSync?.(prevAccounts, prevDefault);
      setDialogError(
        `Could not delete account: ${formatFriendlyFirestoreError(err, 'delete account')}`
      );
    } finally {
      setSavingAccount(false);
    }
  };

  const handleSaveNewAccount = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanEmail = dialogEmail.trim().slice(0, SCHEMA_LIMITS.EMAIL_MAX);
    if (!cleanEmail || !cleanEmail.includes('@') || cleanEmail.length < 3) {
      setDialogError(
        emailLabel.toLowerCase().includes('gmail')
          ? 'Please enter a valid Gmail address.'
          : 'Please enter a valid email address.'
      );
      return;
    }

    const derivedName = (
      dialogName.trim() ||
      cleanEmail.split('@')[0] ||
      'Account'
    ).slice(0, SCHEMA_LIMITS.YT_ACCOUNT_NAME_MAX);

    const prevAccounts = localAccounts;
    const prevDefault = localDefaultEmail;
    const prevNameInput = dialogName;
    const prevEmailInput = dialogEmail;

    const existingIdx = prevAccounts.findIndex(
      (a) => a.email.toLowerCase() === cleanEmail.toLowerCase()
    );

    let nextAccounts: YouTubeAccountPreset[];
    if (existingIdx >= 0) {
      nextAccounts = prevAccounts.map((item, idx) =>
        idx === existingIdx ? { ...item, name: derivedName } : item
      );
    } else {
      const newPreset: YouTubeAccountPreset = {
        id: generateFirestoreId('ytacc'),
        name: derivedName,
        email: cleanEmail,
      };
      nextAccounts = [...prevAccounts, newPreset].slice(
        -SCHEMA_LIMITS.YT_ACCOUNTS_MAX
      );
    }

    const nextDefault = saveAsDefault ? cleanEmail : prevDefault;

    setDialogError(null);
    setLocalAccounts(nextAccounts);
    setLocalDefaultEmail(nextDefault);
    onOptimisticSync?.(nextAccounts, nextDefault);
    setDialogName('');
    setDialogEmail('');

    setSavingAccount(true);
    try {
      await persistAccountChanges(
        saveAsDefault
          ? {
              defaultEmail: cleanEmail,
              accounts: nextAccounts,
            }
          : {
              accounts: nextAccounts,
            }
      );
      onNotify?.(
        saveAsDefault
          ? `Saved ${derivedName} (${cleanEmail}) as default`
          : `Saved ${derivedName} (${cleanEmail})`
      );
    } catch (err) {
      setLocalAccounts(prevAccounts);
      setLocalDefaultEmail(prevDefault);
      onOptimisticSync?.(prevAccounts, prevDefault);
      setDialogName(prevNameInput);
      setDialogEmail(prevEmailInput);
      setDialogError(
        `Failed to save account: ${formatFriendlyFirestoreError(err, 'save account')}`
      );
    } finally {
      setSavingAccount(false);
    }
  };

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
            className="fixed inset-0 bg-black/70"
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby="saved-account-dialog-title"
            initial={{ opacity: 0, scale: 0.96, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.96, y: 8 }}
            transition={{ duration: 0.18, ease: [0.2, 0, 0, 1] }}
            className="relative z-10 w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl bg-[#181E36] border border-[#424656] p-5 sm:p-6 flex flex-col gap-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="saved-account-dialog-title"
                  className="font-display font-bold text-lg text-[#DCE1FF]"
                >
                  {title}
                </h2>
                <p className="text-xs text-[#C2C6D8] mt-0.5">{subtitle}</p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close dialog"
                className="p-1.5 rounded-lg text-[#C2C6D8] hover:bg-[#222941] hover:text-[#DCE1FF]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {dialogError && (
              <div
                role="alert"
                className="rounded-xl bg-[#93000A]/30 border border-[#FFB4AB]/50 px-3.5 py-2.5 text-xs font-semibold text-[#FFB4AB]"
              >
                {dialogError}
              </div>
            )}

            {/* Saved Accounts List */}
            {localAccounts.length > 0 && (
              <div className="flex flex-col gap-2">
                <span className="text-xs font-semibold text-[#C2C6D8]">
                  Saved Accounts ({localAccounts.length})
                </span>
                <div className="flex flex-col gap-2 max-h-56 overflow-y-auto pr-0.5">
                  {localAccounts.map((acc) => {
                    const isCurrentDefault =
                      localDefaultEmail !== null &&
                      acc.email.toLowerCase() ===
                        localDefaultEmail.toLowerCase();
                    const confirmingDelete =
                      confirmDeleteAccountId === acc.id;

                    return (
                      <div
                        key={acc.id}
                        className={`rounded-xl px-3.5 py-2.5 border flex flex-col gap-2 ${
                          isCurrentDefault
                            ? 'bg-[#222941] border-[#FE9400]'
                            : 'bg-[#141A32] border-[#424656]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5 min-w-0">
                            <span className="w-8 h-8 rounded-lg bg-[#060D24] border border-[#424656] text-xs font-bold text-[#B3C5FF] flex items-center justify-center shrink-0">
                              <Mail className="w-3.5 h-3.5" />
                            </span>
                            <div className="flex flex-col min-w-0">
                              <span className="text-xs font-bold text-[#DCE1FF] truncate">
                                {acc.name}
                              </span>
                              <span className="text-[11px] text-[#C2C6D8] truncate">
                                {acc.email}
                              </span>
                            </div>
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            {isCurrentDefault ? (
                              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-[#FE9400]/20 text-[#FFBC7C] text-[11px] font-bold">
                                <Check className="w-3 h-3" />
                                <span>Default</span>
                              </span>
                            ) : (
                              <button
                                type="button"
                                disabled={savingAccount}
                                onClick={() =>
                                  void handleSelectSavedDefault(acc)
                                }
                                className="px-2.5 py-1 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-[11px] font-semibold hover:bg-[#0054D6] disabled:opacity-60"
                              >
                                Set default
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={savingAccount}
                              onClick={() =>
                                setConfirmDeleteAccountId(
                                  confirmingDelete ? null : acc.id
                                )
                              }
                              aria-label={`Delete ${acc.name}`}
                              className="p-1.5 rounded-lg text-[#8C90A1] hover:text-[#FFB4AB] disabled:opacity-50"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>

                        {confirmingDelete && (
                          <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#424656]/60">
                            <span className="text-[11px] text-[#FFB4AB] font-medium">
                              Remove {acc.email}
                              {isCurrentDefault ? ' (default)' : ''}?
                            </span>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                disabled={savingAccount}
                                onClick={() =>
                                  void handleConfirmDeleteAccount(acc)
                                }
                                className="px-2.5 py-1 rounded-lg bg-[#BA1A1A] text-white text-[11px] font-semibold hover:brightness-110 disabled:opacity-60"
                              >
                                Confirm Delete
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteAccountId(null)}
                                className="px-2.5 py-1 rounded-lg bg-[#222941] text-[#C2C6D8] text-[11px] font-semibold hover:text-[#DCE1FF]"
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
              </div>
            )}

            {/* Add New Account Form */}
            <form
              onSubmit={(e) => void handleSaveNewAccount(e)}
              className="rounded-xl bg-[#141A32] border border-[#424656] p-4 flex flex-col gap-3.5"
            >
              <span className="text-xs font-bold text-[#DCE1FF]">
                Add New Account
              </span>

              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-[#C2C6D8]">
                  {emailLabel}
                </span>
                <input
                  type="email"
                  required
                  maxLength={SCHEMA_LIMITS.EMAIL_MAX}
                  value={dialogEmail}
                  onChange={(e) => {
                    setDialogEmail(e.target.value);
                    setDialogError(null);
                  }}
                  placeholder={emailPlaceholder}
                  className="w-full rounded-xl bg-[#060D24] border border-[#424656] px-3.5 py-2 text-sm text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
                />
              </label>

              <label className="flex flex-col gap-1">
                <span className="text-xs font-semibold text-[#C2C6D8]">
                  Account name (optional)
                </span>
                <input
                  type="text"
                  maxLength={SCHEMA_LIMITS.YT_ACCOUNT_NAME_MAX}
                  value={dialogName}
                  onChange={(e) => setDialogName(e.target.value)}
                  placeholder="e.g. Main Channel, Studio"
                  className="w-full rounded-xl bg-[#060D24] border border-[#424656] px-3.5 py-2 text-sm text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
                />
              </label>

              <label className="flex items-center gap-2.5 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={saveAsDefault}
                  onChange={(e) => setSaveAsDefault(e.target.checked)}
                  className="w-4 h-4 rounded bg-[#060D24] border-[#424656] text-[#0066FF] focus:ring-[#B3C5FF]"
                />
                <span className="text-xs font-semibold text-[#DCE1FF]">
                  Save as default
                </span>
              </label>

              <div className="flex items-center justify-end gap-2.5 pt-2 border-t border-[#424656]/60">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-4 py-2 rounded-xl border border-[#424656] text-xs font-semibold text-[#C2C6D8] hover:text-[#DCE1FF]"
                >
                  Close
                </button>
                <button
                  type="submit"
                  disabled={savingAccount}
                  className="inline-flex items-center gap-1.5 px-5 py-2 rounded-xl bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6] disabled:opacity-60 transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>{savingAccount ? 'Saving...' : 'Save Account'}</span>
                </button>
              </div>
            </form>
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}
