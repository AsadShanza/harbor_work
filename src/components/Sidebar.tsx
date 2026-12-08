import {
  Archive,
  Captions,
  Download,
  FileText,
  Film,
  Home,
  LogOut,
  NotebookPen,
  Palette,
  Sparkles,
  Tv,
  Wand2,
  X,
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import type { AppView } from '../types';
import { BrandEmblem } from './BrandEmblem';

interface SidebarProps {
  activeView: AppView;
  onSelectView: (view: AppView) => void;
  activeNotesCount: number;
  archivedNotesCount: number;
  promptsCount: number;
  channelsCount: number;
  userName: string;
  userEmail: string;
  userPhoto?: string;
  onSignOut: () => void;
  mobileOpen: boolean;
  onCloseMobile: () => void;
}

export function Sidebar({
  activeView,
  onSelectView,
  activeNotesCount,
  archivedNotesCount,
  promptsCount,
  channelsCount,
  userName,
  userEmail,
  userPhoto,
  onSignOut,
  mobileOpen,
  onCloseMobile,
}: SidebarProps) {
  const primaryItems: {
    id: AppView;
    label: string;
    icon: typeof Home;
    count?: number;
  }[] = [
    { id: 'home', label: 'Studio Home', icon: Home },
    {
      id: 'notepad',
      label: 'Colorful Notepad',
      icon: NotebookPen,
      count: activeNotesCount,
    },
    {
      id: 'prompts',
      label: 'Master Prompts',
      icon: Sparkles,
      count: promptsCount,
    },
    {
      id: 'youtube',
      label: 'YouTube Tracker',
      icon: Tv,
      count: channelsCount,
    },
    {
      id: 'downloader',
      label: 'Cobalt Downloader',
      icon: Download,
    },
  ];

  const studioTools: {
    id: AppView;
    label: string;
    icon: typeof Home;
  }[] = [
    { id: 'styler', label: 'Prompt Styler', icon: Palette },
    { id: 'docs', label: 'Document Studio', icon: FileText },
    { id: 'srt', label: 'SRT Caption Lab', icon: Captions },
    { id: 'editor', label: 'VN Editor', icon: Film },
    { id: 'aihub', label: 'AI Models Hub', icon: Wand2 },
    { id: 'archive', label: 'Archive', icon: Archive },
  ];

  const handleNav = (view: AppView) => {
    onSelectView(view);
    onCloseMobile();
  };

  const initials =
    userName
      .split(' ')
      .filter(Boolean)
      .slice(0, 2)
      .map((p) => p[0]?.toUpperCase())
      .join('') || 'HW';

  const renderNavButton = (item: {
    id: AppView;
    label: string;
    icon: typeof Home;
    count?: number;
  }) => {
    const Icon = item.icon;
    const active = activeView === item.id;
    return (
      <button
        key={item.id}
        type="button"
        onClick={() => handleNav(item.id)}
        className={`w-full flex items-center justify-between gap-3 px-3.5 py-2.5 rounded-xl text-sm font-semibold transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B3C5FF] whitespace-nowrap ${
          active
            ? 'bg-[#0066FF] text-[#F8F7FF]'
            : 'text-[#C2C6D8] hover:bg-[#141A32] hover:text-[#DCE1FF]'
        }`}
      >
        <span className="flex items-center gap-3 min-w-0">
          <Icon
            className={`w-4 h-4 shrink-0 ${
              active ? 'text-[#F8F7FF]' : 'text-[#8C90A1]'
            }`}
          />
          <span className="truncate">{item.label}</span>
        </span>
        {typeof item.count === 'number' && (
          <span
            className={`font-mono-studio text-xs tabular-nums ${
              active ? 'text-[#DCE1FF]' : 'text-[#8C90A1]'
            }`}
          >
            {item.count}
          </span>
        )}
        {item.id === 'archive' && archivedNotesCount > 0 && (
          <span
            className={`font-mono-studio text-xs tabular-nums ${
              active ? 'text-[#DCE1FF]' : 'text-[#8C90A1]'
            }`}
          >
            {archivedNotesCount}
          </span>
        )}
      </button>
    );
  };

  const sidebarContent = (
    <div className="h-full flex flex-col justify-between bg-[#060D24] border-r border-[#424656]/70 w-[264px] p-4 select-none overflow-y-auto">
      <div className="flex flex-col gap-5">
        {/* Brand Row */}
        <div className="flex items-center justify-between gap-2 px-1 pt-1">
          <div className="flex items-center gap-3 min-w-0">
            <BrandEmblem size="sm" />
            <span className="font-display font-bold text-lg text-[#DCE1FF] truncate">
              Harbor Work
            </span>
          </div>
          <button
            type="button"
            onClick={onCloseMobile}
            aria-label="Close navigation menu"
            className="lg:hidden inline-flex items-center justify-center w-9 h-9 rounded-lg text-[#C2C6D8] hover:bg-[#181E36]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Core Modules */}
        <nav aria-label="Core studio modules" className="flex flex-col gap-1">
          {primaryItems.map(renderNavButton)}
        </nav>

        {/* Production Tools */}
        <div className="flex flex-col gap-1.5 pt-2 border-t border-[#424656]/40">
          <span className="px-3.5 text-xs font-semibold text-[#8C90A1]">
            Production Tools
          </span>
          <nav aria-label="Production tools" className="flex flex-col gap-1">
            {studioTools.map(renderNavButton)}
          </nav>
        </div>
      </div>

      {/* Bottom Creator Profile & Sign Out */}
      <div className="pt-4 mt-4 border-t border-[#424656]/60 flex flex-col gap-3">
        <div className="flex items-center gap-3 px-2">
          {userPhoto ? (
            <img
              src={userPhoto}
              alt={userName}
              referrerPolicy="no-referrer"
              className="w-9 h-9 rounded-full object-cover border border-[#424656] shrink-0"
            />
          ) : (
            <div className="w-9 h-9 rounded-full bg-[#181E36] border border-[#424656] flex items-center justify-center text-xs font-bold text-[#B3C5FF] shrink-0">
              {initials}
            </div>
          )}
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-[#DCE1FF] truncate">
              {userName}
            </p>
            <p className="text-xs text-[#8C90A1] truncate">{userEmail}</p>
          </div>
        </div>

        <button
          type="button"
          onClick={onSignOut}
          className="w-full inline-flex items-center justify-center gap-2 px-3.5 py-2.5 rounded-xl border border-[#424656] bg-[#141A32] text-[#C2C6D8] text-sm font-semibold hover:bg-[#222941] hover:text-[#DCE1FF] transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#B3C5FF] whitespace-nowrap"
        >
          <LogOut className="w-4 h-4 text-[#FFBC7C]" />
          <span>Sign Out</span>
        </button>
      </div>
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block shrink-0 h-screen sticky top-0">
        {sidebarContent}
      </aside>

      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-50 lg:hidden flex">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.16 }}
              onClick={onCloseMobile}
              className="fixed inset-0 bg-black/60"
            />
            <motion.div
              initial={{ x: -264 }}
              animate={{ x: 0 }}
              exit={{ x: -264 }}
              transition={{ duration: 0.22, ease: [0.2, 0, 0, 1] }}
              className="relative z-10 h-full"
            >
              {sidebarContent}
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </>
  );
}
