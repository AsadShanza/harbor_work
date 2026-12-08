import { useState } from 'react';
import { signInWithPopup } from 'firebase/auth';
import { motion } from 'motion/react';
import {
  AlertCircle,
  FileText,
  Sparkles,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { auth, googleProvider } from '../lib/firebase';
import { playStudioTone } from '../lib/sfx';
import { BrandEmblem } from './BrandEmblem';

interface AuthScreenProps {
  sfxEnabled: boolean;
  onToggleSfx: () => void;
}

export function AuthScreen({ sfxEnabled, onToggleSfx }: AuthScreenProps) {
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const formatAuthError = (err: unknown): string => {
    const code =
      typeof err === 'object' && err !== null && 'code' in err
        ? String((err as { code: unknown }).code)
        : '';
    switch (code) {
      case 'auth/popup-closed-by-user':
        return 'Google sign-in popup was closed before completing.';
      case 'auth/popup-blocked':
        return 'Sign-in popup was blocked by your browser. Please allow popups and try again.';
      case 'auth/too-many-requests':
        return 'Too many attempts. Please wait a moment and try again.';
      default:
        return err instanceof Error
          ? err.message
          : 'Google sign-in failed. Please try again.';
    }
  };

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setBusy(true);
    try {
      await signInWithPopup(auth, googleProvider);
      playStudioTone(sfxEnabled, 740, 0.14);
    } catch (err) {
      setErrorMsg(formatAuthError(err));
      playStudioTone(sfxEnabled, 280, 0.12);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#0B1229] text-[#DCE1FF] flex flex-col justify-between px-4 py-6 lg:px-10 lg:py-8">
      {/* Top Brand Header */}
      <header className="w-full max-w-6xl mx-auto flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <BrandEmblem size="sm" />
          <span className="font-display font-bold text-xl text-[#DCE1FF] whitespace-nowrap shrink-0">
            Harbor Work
          </span>
        </div>
        <button
          type="button"
          onClick={() => {
            onToggleSfx();
            playStudioTone(!sfxEnabled, 640, 0.08);
          }}
          aria-pressed={sfxEnabled}
          aria-label="Toggle studio sound effects"
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#181E36] border border-[#424656] text-[#C2C6D8] text-xs font-semibold hover:border-[#8C90A1] hover:text-[#DCE1FF] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B3C5FF] whitespace-nowrap shrink-0"
        >
          {sfxEnabled ? (
            <Volume2 className="w-4 h-4 text-[#B3C5FF]" />
          ) : (
            <VolumeX className="w-4 h-4 text-[#8C90A1]" />
          )}
          <span>SFX</span>
        </button>
      </header>

      {/* Main Content: Responsive Split on Desktop, Centered Card on Mobile */}
      <main className="w-full max-w-6xl mx-auto my-8 grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-center">
        {/* Desktop Studio Showcase Column */}
        <motion.section
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, ease: [0.2, 0, 0, 1] }}
          className="hidden lg:flex lg:col-span-6 flex-col gap-6"
        >
          <div className="flex items-center gap-4">
            <BrandEmblem size="lg" />
            <div>
              <p className="text-sm font-semibold text-[#FFBC7C]">
                Creator &amp; AI Production Studio
              </p>
              <h1 className="font-display text-4xl font-extrabold text-[#DCE1FF] leading-tight tracking-tight text-balance">
                Write, organize, and ship prompts from one calm workspace.
              </h1>
            </div>
          </div>

          <p className="text-base text-[#C2C6D8] leading-relaxed max-w-xl">
            Harbor Work unifies long-form notes, customizable fonts and color
            themes, and an instant one-click Master Prompts library synced
            directly to your private cloud workspace.
          </p>

          <div className="grid grid-cols-1 gap-4 max-w-xl">
            <div className="rounded-2xl bg-[#141A32] border border-[#424656] p-5 flex items-start gap-4">
              <div className="w-10 h-10 rounded-xl bg-[#0066FF]/15 border border-[#0066FF]/40 flex items-center justify-center shrink-0 text-[#B3C5FF]">
                <FileText className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display font-bold text-base text-[#DCE1FF]">
                  Colorful Notepad
                </h2>
                <p className="text-sm text-[#C2C6D8] mt-1">
                  Unlimited long-form writing with 7 studio color palettes, 5
                  curated typography presets, rename, pin, and archive workflows.
                </p>
              </div>
            </div>

            <div className="rounded-2xl bg-[#141A32] border border-[#424656] p-5 flex items-start gap-4">
              <div className="w-10 h-10 rounded-xl bg-[#FE9400]/15 border border-[#FE9400]/40 flex items-center justify-center shrink-0 text-[#FFBC7C]">
                <Sparkles className="w-5 h-5" />
              </div>
              <div>
                <h2 className="font-display font-bold text-base text-[#DCE1FF]">
                  Master Prompts Library
                </h2>
                <p className="text-sm text-[#C2C6D8] mt-1">
                  Save named production prompts by model and category with
                  instant one-click clipboard copy and usage tracking.
                </p>
              </div>
            </div>
          </div>
        </motion.section>

        {/* Auth Card Column (Google Sign-In Only) */}
        <motion.section
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.24, ease: [0.2, 0, 0, 1] }}
          className="lg:col-span-6 w-full max-w-md mx-auto flex flex-col gap-6"
        >
          {/* Mobile Hero Header */}
          <div className="flex flex-col items-center text-center gap-2 lg:hidden">
            <BrandEmblem size="lg" />
            <h1 className="font-display text-[28px] leading-[34px] font-bold text-[#DCE1FF] text-balance mt-2">
              Welcome to Harbor Work
            </h1>
            <p className="text-sm text-[#C2C6D8]">
              Your free creator &amp; AI production studio
            </p>
          </div>

          <article className="w-full rounded-2xl bg-[#181E36] border border-[#424656] p-6 sm:p-7 flex flex-col gap-5">
            <div className="flex flex-col gap-1.5">
              <h2 className="font-display text-2xl font-bold text-[#DCE1FF]">
                Sign in to Studio
              </h2>
              <p className="text-sm text-[#C2C6D8]">
                Continue with your Google account to access your saved notes,
                Master Prompts, and YouTube tracker instantly.
              </p>
            </div>

            {errorMsg && (
              <div
                role="alert"
                className="rounded-xl bg-[#93000A]/30 border border-[#FFB4AB]/40 px-4 py-3 flex items-start gap-2.5 text-sm text-[#FFDAD6]"
              >
                <AlertCircle className="w-4 h-4 text-[#FFB4AB] shrink-0 mt-0.5" />
                <span>{errorMsg}</span>
              </div>
            )}

            <button
              type="button"
              disabled={busy}
              onClick={handleGoogleSignIn}
              className="w-full inline-flex items-center justify-center gap-3 px-6 py-3.5 rounded-xl bg-[#0066FF] text-[#F8F7FF] text-sm font-semibold hover:bg-[#0054D6] active:scale-[0.98] disabled:opacity-60 transition-all duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B3C5FF] whitespace-nowrap"
            >
              <span className="w-6 h-6 rounded-full bg-white flex items-center justify-center shrink-0">
                <svg
                  className="w-4 h-4"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <path
                    fill="#4285F4"
                    d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
                  />
                  <path
                    fill="#34A853"
                    d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
                  />
                  <path
                    fill="#FBBC05"
                    d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
                  />
                  <path
                    fill="#EA4335"
                    d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
                  />
                </svg>
              </span>
              <span>{busy ? 'Connecting...' : 'Continue with Google'}</span>
            </button>
          </article>
        </motion.section>
      </main>

      <footer className="text-center py-2">
        <span className="text-xs font-semibold tracking-wider text-[#8C90A1]">
          CREATE · PLAN · COLLABORATE · GROW
        </span>
      </footer>
    </div>
  );
}
