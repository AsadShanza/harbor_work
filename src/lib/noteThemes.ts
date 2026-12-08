import type { NoteColorKey, NoteFontKey } from '../types';

export interface NoteColorTheme {
  key: NoteColorKey;
  label: string;
  swatchHex: string;
  cardBg: string;
  editorBg: string;
  borderClass: string;
  accentText: string;
}

export const NOTE_COLORS: Record<NoteColorKey, NoteColorTheme> = {
  navy: {
    key: 'navy',
    label: 'Harbor Navy',
    swatchHex: '#3B5998',
    cardBg: 'bg-[#181E36]',
    editorBg: 'bg-[#141A32]',
    borderClass: 'border-[#424656]',
    accentText: 'text-[#B3C5FF]',
  },
  blue: {
    key: 'blue',
    label: 'Electric Tide',
    swatchHex: '#0066FF',
    cardBg: 'bg-[#0E2044]',
    editorBg: 'bg-[#0C1B3A]',
    borderClass: 'border-[#1E4A99]',
    accentText: 'text-[#8CB8FF]',
  },
  amber: {
    key: 'amber',
    label: 'Sunset Amber',
    swatchHex: '#FE9400',
    cardBg: 'bg-[#2C1E0B]',
    editorBg: 'bg-[#241808]',
    borderClass: 'border-[#8C5000]',
    accentText: 'text-[#FFBC7C]',
  },
  emerald: {
    key: 'emerald',
    label: 'Harbor Mint',
    swatchHex: '#22C55E',
    cardBg: 'bg-[#0B2920]',
    editorBg: 'bg-[#09211A]',
    borderClass: 'border-[#196348]',
    accentText: 'text-[#7CE8A8]',
  },
  crimson: {
    key: 'crimson',
    label: 'Studio Coral',
    swatchHex: '#E11D48',
    cardBg: 'bg-[#2E131D]',
    editorBg: 'bg-[#250F17]',
    borderClass: 'border-[#7F233F]',
    accentText: 'text-[#FFA8BC]',
  },
  indigo: {
    key: 'indigo',
    label: 'Deep Indigo',
    swatchHex: '#6366F1',
    cardBg: 'bg-[#1B1942]',
    editorBg: 'bg-[#161436]',
    borderClass: 'border-[#45429E]',
    accentText: 'text-[#B8B9FF]',
  },
  slate: {
    key: 'slate',
    label: 'Graphite',
    swatchHex: '#64748B',
    cardBg: 'bg-[#1C2230]',
    editorBg: 'bg-[#161B26]',
    borderClass: 'border-[#465169]',
    accentText: 'text-[#CBD5E1]',
  },
};

export const NOTE_COLOR_LIST: NoteColorTheme[] = Object.values(NOTE_COLORS);

export interface NoteFontOption {
  key: NoteFontKey;
  label: string;
  preview: string;
  className: string;
}

export const NOTE_FONTS: Record<NoteFontKey, NoteFontOption> = {
  instrument: {
    key: 'instrument',
    label: 'Instrument Sans',
    preview: 'Clean Studio',
    className: 'font-note-instrument',
  },
  mulish: {
    key: 'mulish',
    label: 'Mulish',
    preview: 'Geometric Bold',
    className: 'font-note-mulish',
  },
  mono: {
    key: 'mono',
    label: 'Spline Sans Mono',
    preview: 'Script & Code',
    className: 'font-note-mono',
  },
  serif: {
    key: 'serif',
    label: 'Lora Serif',
    preview: 'Editorial Longform',
    className: 'font-note-serif',
  },
  jakarta: {
    key: 'jakarta',
    label: 'Plus Jakarta Sans',
    preview: 'Modern Flow',
    className: 'font-note-jakarta',
  },
};

export const NOTE_FONT_LIST: NoteFontOption[] = Object.values(NOTE_FONTS);
