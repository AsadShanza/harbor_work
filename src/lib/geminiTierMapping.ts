import type {
  GeminiModelOption,
  GeminiModelTier,
  GeminiTabType,
} from '../types';

export type GeminiEffectiveTier = GeminiModelTier | 'unknown';

/**
 * Default Free vs Paid classification for known Gemini API models.
 * Users can override any model's tier in Firestore (users/{uid}.geminiTierMap).
 * Any model not present in either map resolves to 'unknown' ("Paid / Unknown").
 */
export const DEFAULT_GEMINI_TIER_MAP: Record<string, GeminiModelTier> = {
  // Flash, Flash-Lite & Gemma text models (free tier available on Google AI Studio)
  'gemini-2.5-flash': 'free',
  'gemini-2.5-flash-lite': 'free',
  'gemini-2.5-flash-preview-09-2025': 'free',
  'gemini-2.5-flash-lite-preview-09-2025': 'free',
  'gemini-2.0-flash': 'free',
  'gemini-2.0-flash-001': 'free',
  'gemini-2.0-flash-lite': 'free',
  'gemini-2.0-flash-lite-001': 'free',
  'gemini-3-flash-preview': 'free',
  'gemini-3.1-flash-lite-preview': 'free',
  'gemini-3.1-flash-lite': 'free',
  'gemini-3.5-flash': 'free',
  'gemini-3.5-flash-lite': 'free',
  'gemini-3.6-flash': 'free',
  'gemini-3.7-flash': 'free',
  'gemini-3.8-flash': 'free',
  'gemini-4-hydrogen': 'free',
  'gemini-flash-latest': 'free',
  'gemini-flash-lite-latest': 'free',
  'gemma-3-27b-it': 'free',
  'gemma-3-12b-it': 'free',
  'gemma-3-4b-it': 'free',
  'gemma-3-1b-it': 'free',
  'gemma-4-26b-a4b-it': 'free',
  'gemma-4-31b-it': 'free',

  // Pro, Image Generation, and TTS models (often paid or billing-gated)
  'gemini-2.5-pro': 'paid',
  'gemini-2.5-pro-preview-06-05': 'paid',
  'gemini-3-pro-preview': 'paid',
  'gemini-3.1-pro-preview': 'paid',
  'gemini-3.1-pro-preview-customtools': 'paid',
  'gemini-4-neon': 'paid',
  'gemini-4-argon': 'paid',
  'gemini-4-carbon': 'paid',
  'gemini-pro-latest': 'paid',
  'gemini-2.5-flash-image': 'paid',
  'gemini-2.5-flash-image-preview': 'paid',
  'gemini-3-pro-image': 'paid',
  'gemini-3-pro-image-preview': 'paid',
  'nano-banana-pro-preview': 'paid',
  'gemini-3.1-flash-image': 'paid',
  'gemini-3.1-flash-image-preview': 'paid',
  'gemini-3.1-flash-lite-image': 'paid',
  'gemini-3.1-flash-lite-image-preview': 'paid',
  'gemini-nano-banana-2.1': 'paid',
  'imagen-3.0-generate-002': 'paid',
  'imagen-4.0-generate-001': 'paid',
  'imagen-4.0-ultra-generate-001': 'paid',
  'imagen-4.0-fast-generate-001': 'paid',
  'gemini-2.5-flash-preview-tts': 'paid',
  'gemini-2.5-pro-preview-tts': 'paid',
  'gemini-3.1-flash-tts-preview': 'paid',
  'gemini-3.8-flash-tts': 'paid',
  'gemini-3.8-flash-lite-tts': 'paid',
  'gemini-3.8-pro-tts': 'paid',
};

/**
 * Built-in fallback models shown marked as "Offline list" when the live
 * /api/gemini/models call fails or times out, so users can still try Gemini.
 */
export const OFFLINE_FALLBACK_MODELS: GeminiModelOption[] = [
  {
    id: 'gemini-flash-latest',
    displayName: 'Gemini Flash Latest',
    description: 'Fast, balanced model for everyday prompts and chat.',
    group: 'flash_lite',
    purposes: ['chat'],
    supportedActions: ['generateContent'],
  },
  {
    id: 'gemini-flash-lite-latest',
    displayName: 'Gemini Flash-Lite Latest',
    description: 'Lightweight high-speed model for quick replies.',
    group: 'flash_lite',
    purposes: ['chat'],
    supportedActions: ['generateContent'],
  },
  {
    id: 'gemini-2.5-flash',
    displayName: 'Gemini 2.5 Flash',
    description: 'Versatile Flash model for reasoning and multimodal chat.',
    group: 'flash_lite',
    purposes: ['chat'],
    supportedActions: ['generateContent'],
  },
  {
    id: 'gemini-pro-latest',
    displayName: 'Gemini Pro Latest',
    description: 'Advanced Pro model for deep writing and complex tasks.',
    group: 'pro',
    purposes: ['chat'],
    supportedActions: ['generateContent'],
  },
  {
    id: 'gemini-3.8-flash-lite-tts',
    displayName: 'Gemini 3.8 Flash Lite TTS',
    description: 'Fast text-to-speech voice generation model.',
    group: 'flash_lite',
    purposes: ['voice'],
    supportedActions: ['generateContent'],
  },
  {
    id: 'gemini-2.5-flash-preview-tts',
    displayName: 'Gemini 2.5 Flash Preview TTS',
    description: 'Preview text-to-speech model with natural pacing.',
    group: 'flash_lite',
    purposes: ['voice'],
    supportedActions: ['generateContent'],
  },
  {
    id: 'gemini-3.1-flash-lite-image',
    displayName: 'Nano Banana 2 Lite',
    description: 'Fast Gemini image generation model.',
    group: 'flash_lite',
    purposes: ['images'],
    supportedActions: ['generateContent'],
  },
  {
    id: 'gemini-2.5-flash-image',
    displayName: 'Nano Banana',
    description: 'Gemini Flash image generation model.',
    group: 'flash_lite',
    purposes: ['images'],
    supportedActions: ['generateContent'],
  },
];

export function normalizeModelId(rawId: string): string {
  return rawId.trim().replace(/^models\//i, '');
}

export function getEffectiveModelTier(
  modelId: string,
  userTierMap?: Record<string, GeminiModelTier>
): GeminiEffectiveTier {
  const cleanId = normalizeModelId(modelId);
  if (!cleanId) return 'unknown';

  const override = userTierMap?.[cleanId];
  if (override === 'free' || override === 'paid') {
    return override;
  }

  const preset = DEFAULT_GEMINI_TIER_MAP[cleanId];
  if (preset === 'free' || preset === 'paid') {
    return preset;
  }

  return 'unknown';
}

export function filterModelsForTab(
  models: GeminiModelOption[],
  tab: GeminiTabType
): GeminiModelOption[] {
  return models.filter((m) => Array.isArray(m.purposes) && m.purposes.includes(tab));
}

export interface TieredModelEntry {
  model: GeminiModelOption;
  tier: GeminiEffectiveTier;
}

export function groupModelsByTier(
  models: GeminiModelOption[],
  userTierMap?: Record<string, GeminiModelTier>
): {
  freeModels: TieredModelEntry[];
  paidModels: TieredModelEntry[];
} {
  const freeModels: TieredModelEntry[] = [];
  const paidModels: TieredModelEntry[] = [];

  for (const model of models) {
    const tier = getEffectiveModelTier(model.id, userTierMap);
    if (tier === 'free') {
      freeModels.push({ model, tier });
    } else {
      paidModels.push({ model, tier });
    }
  }

  return { freeModels, paidModels };
}

export function pickDefaultModelForTab(
  models: GeminiModelOption[],
  tab: GeminiTabType,
  preferredModelId?: string,
  userTierMap?: Record<string, GeminiModelTier>
): string {
  const tabModels = filterModelsForTab(models, tab);
  if (tabModels.length === 0) return '';

  if (preferredModelId && tabModels.some((m) => m.id === preferredModelId)) {
    return preferredModelId;
  }

  const { freeModels, paidModels } = groupModelsByTier(tabModels, userTierMap);

  if (tab === 'chat') {
    const preferredFreeFlash = freeModels.find(
      (e) =>
        e.model.id.toLowerCase().includes('flash') &&
        !e.model.id.toLowerCase().includes('lite')
    );
    if (preferredFreeFlash) return preferredFreeFlash.model.id;
  }

  if (tab === 'voice') {
    const flashTts = tabModels.find((m) => m.id.toLowerCase().includes('flash'));
    if (flashTts) return flashTts.id;
  }

  if (tab === 'images') {
    const flashImg = tabModels.find(
      (m) =>
        m.id.toLowerCase().includes('flash-image') ||
        m.id.toLowerCase().includes('nano-banana')
    );
    if (flashImg) return flashImg.id;
  }

  if (freeModels.length > 0) return freeModels[0].model.id;
  if (paidModels.length > 0) return paidModels[0].model.id;
  return tabModels[0].id;
}
