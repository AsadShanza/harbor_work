import type { OpenAITabType, ProviderModelOption } from '../types';

export type ProviderEffectiveTier = 'free' | 'paid';

export const CLAUDE_OFFLINE_FALLBACK_MODELS: ProviderModelOption[] = [
  {
    id: 'claude-sonnet-4-5',
    displayName: 'Claude Sonnet 4.5',
    description: 'Balanced speed and strong coding / writing quality',
  },
  {
    id: 'claude-haiku-4-5',
    displayName: 'Claude Haiku 4.5',
    description: 'Fast, lightweight Claude model for quick tasks',
  },
  {
    id: 'claude-opus-4-1',
    displayName: 'Claude Opus 4.1',
    description: 'Deep reasoning and complex long-context writing',
  },
  {
    id: 'claude-3-7-sonnet-latest',
    displayName: 'Claude 3.7 Sonnet',
    description: 'General-purpose Claude 3.7 Sonnet release',
  },
];

export const OPENAI_OFFLINE_FALLBACK_MODELS: ProviderModelOption[] = [
  {
    id: 'gpt-4o-mini',
    displayName: 'GPT-4o Mini',
    description: 'Fast, low-cost multimodal model for everyday chat',
    purposes: ['chat'],
  },
  {
    id: 'gpt-4o',
    displayName: 'GPT-4o',
    description: 'Versatile flagship model with vision and coding support',
    purposes: ['chat'],
  },
  {
    id: 'gpt-4.1-mini',
    displayName: 'GPT-4.1 Mini',
    description: 'Fast instruction-following and structured writing',
    purposes: ['chat'],
  },
  {
    id: 'o3-mini',
    displayName: 'o3 Mini',
    description: 'Compact reasoning model for logic and code',
    purposes: ['chat'],
  },
  {
    id: 'gpt-4o-mini-tts',
    displayName: 'GPT-4o Mini TTS',
    description: 'Expressive speech synthesis with optional style directions',
    purposes: ['voice'],
  },
  {
    id: 'tts-1',
    displayName: 'TTS-1',
    description: 'Low-latency text-to-speech MP3 voice model',
    purposes: ['voice'],
  },
  {
    id: 'tts-1-hd',
    displayName: 'TTS-1 HD',
    description: 'High-definition speech synthesis model',
    purposes: ['voice'],
  },
  {
    id: 'gpt-image-1',
    displayName: 'GPT Image 1',
    description: 'High-detail image generation with clean text rendering',
    purposes: ['images'],
  },
  {
    id: 'dall-e-3',
    displayName: 'DALL-E 3',
    description: 'Creative image generation from detailed prompts',
    purposes: ['images'],
  },
];

/**
 * Anthropic API credits apply to all Claude API models by default unless
 * overridden by the user in the "Edit free/paid list" settings.
 */
export function getClaudeEffectiveTier(
  modelId: string,
  userTierMap?: Record<string, 'free' | 'paid'>
): ProviderEffectiveTier {
  const override = userTierMap?.[modelId];
  if (override === 'free' || override === 'paid') return override;
  return 'paid';
}

export function getOpenAiEffectiveTier(
  modelId: string,
  userTierMap?: Record<string, 'free' | 'paid'>
): ProviderEffectiveTier {
  const override = userTierMap?.[modelId];
  if (override === 'free' || override === 'paid') return override;
  return 'paid';
}

export function groupProviderModelsByTier(
  models: ProviderModelOption[],
  userTierMap: Record<string, 'free' | 'paid'> | undefined,
  getTier: (
    modelId: string,
    tierMap?: Record<string, 'free' | 'paid'>
  ) => ProviderEffectiveTier
): {
  freeModels: Array<{ model: ProviderModelOption; tier: ProviderEffectiveTier }>;
  paidModels: Array<{ model: ProviderModelOption; tier: ProviderEffectiveTier }>;
} {
  const freeModels: Array<{
    model: ProviderModelOption;
    tier: ProviderEffectiveTier;
  }> = [];
  const paidModels: Array<{
    model: ProviderModelOption;
    tier: ProviderEffectiveTier;
  }> = [];

  for (const model of models) {
    const tier = getTier(model.id, userTierMap);
    if (tier === 'free') {
      freeModels.push({ model, tier });
    } else {
      paidModels.push({ model, tier });
    }
  }

  return { freeModels, paidModels };
}

export function filterOpenAiModelsForTab(
  models: ProviderModelOption[],
  tab: OpenAITabType
): ProviderModelOption[] {
  return models.filter((m) => Array.isArray(m.purposes) && m.purposes.includes(tab));
}

export function pickDefaultProviderModel(
  models: ProviderModelOption[],
  savedPreference: string | undefined,
  preferredIds: string[]
): string {
  if (models.length === 0) return '';
  if (savedPreference && models.some((m) => m.id === savedPreference)) {
    return savedPreference;
  }
  for (const candidate of preferredIds) {
    const exact = models.find((m) => m.id === candidate);
    if (exact) return exact.id;
    const prefix = models.find((m) => m.id.startsWith(candidate));
    if (prefix) return prefix.id;
  }
  return models[0].id;
}
