import { useEffect, useRef, useState } from 'react';
import {
  Check,
  ChevronDown,
  Globe,
  Loader2,
  Plus,
  Smartphone,
  UserCog,
  X,
} from 'lucide-react';
import type { ProviderAccountKey, YouTubeAccountPreset } from '../types';

interface ProviderLaunchConfig {
  label: string;
  defaultHeader: string;
  webUrl: string;
  openWebLabel: string;
  openAppLabel: string;
  appIntentUrl: string;
  accentText: string;
}

const PROVIDER_LAUNCH_CONFIG: Record<ProviderAccountKey, ProviderLaunchConfig> = {
  claude: {
    label: 'Claude',
    defaultHeader: 'Default Claude Email',
    webUrl: 'https://claude.ai',
    openWebLabel: 'Open Website',
    openAppLabel: 'Open Claude App',
    appIntentUrl:
      'intent://claude.ai/#Intent;scheme=https;package=com.anthropic.claude;S.browser_fallback_url=https%3A%2F%2Fclaude.ai;end',
    accentText: 'text-[#FFBC7C]',
  },
  claudeCode: {
    label: 'Claude Code',
    defaultHeader: 'Default Claude Code Email',
    webUrl: 'https://claude.ai',
    openWebLabel: 'Open Website',
    openAppLabel: 'Open Claude App',
    appIntentUrl:
      'intent://claude.ai/#Intent;scheme=https;package=com.anthropic.claude;S.browser_fallback_url=https%3A%2F%2Fclaude.ai;end',
    accentText: 'text-[#FFBC7C]',
  },
  chatgpt: {
    label: 'ChatGPT',
    defaultHeader: 'Default ChatGPT Email',
    webUrl: 'https://chatgpt.com',
    openWebLabel: 'Open Website',
    openAppLabel: 'Open ChatGPT App',
    appIntentUrl:
      'intent://chatgpt.com/#Intent;scheme=https;package=com.openai.chatgpt;S.browser_fallback_url=https%3A%2F%2Fchatgpt.com;end',
    accentText: 'text-[#B3C5FF]',
  },
};

function openExternalTab(url: string) {
  const opened = window.open(url, '_blank', 'noopener,noreferrer');
  if (!opened) {
    const link = document.createElement('a');
    link.href = url;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  }
}

async function copyEmailToClipboard(email: string) {
  try {
    await navigator.clipboard.writeText(email);
  } catch {
    const el = document.createElement('textarea');
    el.value = email;
    document.body.appendChild(el);
    el.select();
    document.execCommand('copy');
    document.body.removeChild(el);
  }
}

function getEmailInitials(email?: string | null, name?: string | null): string {
  const source = (name || email || '').trim();
  if (!source) return 'AI';
  const parts = source.split(/[\s@._\-]+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

interface ProviderAccountBarProps {
  provider: ProviderAccountKey;
  accounts: YouTubeAccountPreset[];
  defaultEmail: string | null;
  onSelectDefaultAndOpen: (account: YouTubeAccountPreset) => Promise<void>;
  onOpenManageAccounts: () => void;
  onNotify: (msg: string) => void;
  onPlayTone?: () => void;
  hideQuickLaunchButtons?: boolean;
}

export function ProviderAccountBar({
  provider,
  accounts,
  defaultEmail,
  onSelectDefaultAndOpen,
  onOpenManageAccounts,
  onNotify,
  onPlayTone,
  hideQuickLaunchButtons = false,
}: ProviderAccountBarProps) {
  const [switchOpen, setSwitchOpen] = useState(false);
  const [switchingId, setSwitchingId] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const cfg = PROVIDER_LAUNCH_CONFIG[provider];

  useEffect(() => {
    if (!switchOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setSwitchOpen(false);
      }
    };
    const handleEsc = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSwitchOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    document.addEventListener('keydown', handleEsc);
    return () => {
      document.removeEventListener('mousedown', handleOutside);
      document.removeEventListener('keydown', handleEsc);
    };
  }, [switchOpen]);

  const activeAccount = accounts.find(
    (a) =>
      defaultEmail && a.email.toLowerCase() === defaultEmail.toLowerCase()
  );
  const avatarText = getEmailInitials(defaultEmail, activeAccount?.name);

  const handlePickSwitchAccount = async (acc: YouTubeAccountPreset) => {
    // Open provider website immediately inside user gesture and copy email
    void copyEmailToClipboard(acc.email);
    onPlayTone?.();
    onNotify('Email copied, paste it on the login page');
    openExternalTab(cfg.webUrl);

    setSwitchOpen(false);
    setSwitchingId(acc.id);
    try {
      await onSelectDefaultAndOpen(acc);
    } finally {
      setSwitchingId(null);
    }
  };

  return (
    <div
      ref={containerRef}
      className="relative rounded-xl bg-[#141A32] border border-[#424656] p-3 sm:p-3.5 flex flex-col gap-3"
    >
      {/* Top Identity Row: Avatar + Current Default Email + Switch / Change */}
      <div className="flex flex-wrap items-center justify-between gap-2.5">
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <div
            aria-hidden="true"
            className="w-9 h-9 rounded-full bg-[#0066FF]/25 border border-[#B3C5FF]/40 text-xs font-bold text-[#DCE1FF] flex items-center justify-center shrink-0"
          >
            {avatarText}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[#8C90A1]">
              {activeAccount?.name || cfg.defaultHeader}
            </div>
            <div className="text-xs sm:text-sm font-semibold text-[#DCE1FF] truncate">
              {defaultEmail || 'No default email selected'}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setSwitchOpen((prev) => !prev)}
            aria-expanded={switchOpen}
            className={`inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
              switchOpen
                ? 'bg-[#222941] border-[#B3C5FF] text-[#DCE1FF]'
                : 'bg-[#060D24] border-[#424656] hover:border-[#B3C5FF] text-[#DCE1FF]'
            }`}
          >
            <span>Switch</span>
            <ChevronDown
              className={`w-3.5 h-3.5 text-[#B3C5FF] transition-transform ${
                switchOpen ? 'rotate-180' : ''
              }`}
            />
          </button>

          <button
            type="button"
            onClick={() => {
              setSwitchOpen(false);
              onOpenManageAccounts();
            }}
            className="inline-flex items-center gap-1.5 min-h-[38px] px-3 py-1.5 rounded-lg bg-[#060D24] border border-[#424656] hover:border-[#B3C5FF] text-xs font-semibold text-[#B3C5FF] transition-colors"
          >
            <UserCog className="w-3.5 h-3.5" />
            <span>Change</span>
          </button>
        </div>
      </div>

      {/* Quick Website & Android App Launch Buttons */}
      {!hideQuickLaunchButtons && (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => openExternalTab(cfg.webUrl)}
              className="inline-flex items-center justify-center gap-2 min-h-[42px] px-3.5 py-2 rounded-lg bg-[#060D24] border border-[#424656] hover:border-[#B3C5FF] text-xs font-semibold text-[#DCE1FF] transition-colors"
            >
              <Globe className={`w-4 h-4 shrink-0 ${cfg.accentText}`} />
              <span>{cfg.openWebLabel}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                window.location.href = cfg.appIntentUrl;
              }}
              className="inline-flex items-center justify-center gap-2 min-h-[42px] px-3.5 py-2 rounded-lg bg-[#060D24] border border-[#424656] hover:border-[#FFBC7C] text-xs font-semibold text-[#DCE1FF] transition-colors"
            >
              <Smartphone className="w-4 h-4 text-[#FFBC7C] shrink-0" />
              <span>{cfg.openAppLabel}</span>
            </button>
          </div>

          <p className="text-[11px] text-[#8C90A1] leading-snug px-0.5">
            The app uses its own active account. Change it inside the app.
          </p>
        </>
      )}

      {/* Switch Account Dropdown / Mobile Bottom Sheet */}
      {switchOpen && (
        <>
          <div
            onClick={() => setSwitchOpen(false)}
            className="sm:hidden fixed inset-0 z-40 bg-black/65"
          />
          <div
            role="dialog"
            aria-label={`Switch ${cfg.label} email`}
            className="fixed inset-x-0 bottom-0 z-50 rounded-t-2xl sm:rounded-xl sm:absolute sm:inset-x-auto sm:right-3 sm:top-14 sm:bottom-auto sm:w-80 bg-[#181E36] border border-[#424656] shadow-2xl p-4 flex flex-col gap-2.5"
          >
            <div className="flex items-center justify-between gap-2 pb-1 border-b border-[#424656]/70">
              <span className="text-xs font-bold text-[#DCE1FF]">
                Switch &amp; Open {cfg.label}
              </span>
              <button
                type="button"
                onClick={() => setSwitchOpen(false)}
                aria-label="Close account switcher"
                className="p-1 rounded-lg text-[#8C90A1] hover:text-[#DCE1FF]"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {accounts.length === 0 ? (
              <div className="py-2 flex flex-col gap-2">
                <p className="text-xs text-[#C2C6D8]">
                  No saved emails yet.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSwitchOpen(false);
                    onOpenManageAccounts();
                  }}
                  className="inline-flex items-center justify-center gap-1.5 min-h-[40px] px-3 py-2 rounded-lg bg-[#0066FF] text-white text-xs font-semibold"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add email</span>
                </button>
              </div>
            ) : (
              <div className="flex flex-col gap-1.5 max-h-60 overflow-y-auto">
                {accounts.map((acc) => {
                  const isDefault =
                    defaultEmail !== null &&
                    acc.email.toLowerCase() === defaultEmail.toLowerCase();
                  const isBusy = switchingId === acc.id;
                  return (
                    <button
                      key={acc.id}
                      type="button"
                      disabled={isBusy}
                      onClick={() => void handlePickSwitchAccount(acc)}
                      className={`w-full rounded-lg border px-3 py-2.5 flex items-center justify-between gap-2.5 text-left transition-colors ${
                        isDefault
                          ? 'bg-[#222941] border-[#0066FF]'
                          : 'bg-[#060D24] border-[#424656] hover:border-[#B3C5FF]'
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-7 h-7 rounded-full bg-[#141A32] border border-[#424656] text-[11px] font-bold text-[#B3C5FF] flex items-center justify-center shrink-0">
                          {getEmailInitials(acc.email, acc.name)}
                        </span>
                        <div className="min-w-0">
                          <div className="text-xs font-semibold text-[#DCE1FF] truncate">
                            {acc.name}
                          </div>
                          <div className="text-[11px] text-[#8C90A1] truncate">
                            {acc.email}
                          </div>
                        </div>
                      </div>
                      {isBusy ? (
                        <Loader2 className="w-4 h-4 animate-spin text-[#B3C5FF] shrink-0" />
                      ) : isDefault ? (
                        <Check className="w-4 h-4 text-[#22C55E] shrink-0" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
