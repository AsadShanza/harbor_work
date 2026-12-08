import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronDown,
  RefreshCw,
  Search,
  Sliders,
  WifiOff,
  X,
} from 'lucide-react';
import { AnimatePresence, motion } from 'motion/react';
import {
  groupProviderModelsByTier,
  type ProviderEffectiveTier,
} from '../lib/providerTierMapping';
import type { GeminiModelTier, ProviderModelOption } from '../types';

function ProviderTierBadge({
  tier,
  paidLabel,
}: {
  tier: ProviderEffectiveTier;
  paidLabel: string;
}) {
  if (tier === 'free') {
    return (
      <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#22C55E]/15 border border-[#22C55E]/40 text-[11px] font-bold text-[#7CE8A8] shrink-0">
        Free
      </span>
    );
  }
  return (
    <span className="inline-flex items-center px-2 py-0.5 rounded-md bg-[#FE9400]/15 border border-[#FE9400]/45 text-[11px] font-bold text-[#FFBC7C] shrink-0">
      {paidLabel}
    </span>
  );
}

interface ProviderModelBarProps {
  providerLabel: string;
  tabLabel: string;
  allModels: ProviderModelOption[];
  tabModels: ProviderModelOption[];
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
  modelsLoading: boolean;
  modelError: string | null;
  isOfflineFallback?: boolean;
  onRefreshModels: () => void;
  userTierMap: Record<string, GeminiModelTier>;
  onSaveTierMap: (nextMap: Record<string, GeminiModelTier>) => Promise<void>;
  getTier: (
    modelId: string,
    tierMap?: Record<string, GeminiModelTier>
  ) => ProviderEffectiveTier;
  paidBadgeLabel?: string;
  helperNote?: string;
  onNotify: (msg: string) => void;
}

export function ProviderModelBar({
  providerLabel,
  tabLabel,
  allModels,
  tabModels,
  selectedModel,
  onSelectModel,
  modelsLoading,
  modelError,
  isOfflineFallback = false,
  onRefreshModels,
  userTierMap,
  onSaveTierMap,
  getTier,
  paidBadgeLabel = 'Paid',
  helperNote,
  onNotify,
}: ProviderModelBarProps) {
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const [tierSheetOpen, setTierSheetOpen] = useState(false);
  const [draftTierMap, setDraftTierMap] =
    useState<Record<string, GeminiModelTier>>(userTierMap);
  const [tierSearch, setTierSearch] = useState('');
  const [savingTiers, setSavingTiers] = useState(false);
  const [tierError, setTierError] = useState<string | null>(null);

  const dropdownContainerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setDropdownOpen(false);
  }, [tabLabel]);

  useEffect(() => {
    if (!dropdownOpen) return;
    const handlePointerDown = (evt: MouseEvent | TouchEvent) => {
      const target = evt.target as Node | null;
      if (
        dropdownContainerRef.current &&
        target &&
        !dropdownContainerRef.current.contains(target)
      ) {
        setDropdownOpen(false);
      }
    };
    const handleKeyDown = (evt: KeyboardEvent) => {
      if (evt.key === 'Escape') {
        setDropdownOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('touchstart', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('touchstart', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [dropdownOpen]);

  useEffect(() => {
    if (tierSheetOpen) {
      setDraftTierMap({ ...userTierMap });
      setTierSearch('');
      setTierError(null);
    }
  }, [tierSheetOpen, userTierMap]);

  const { freeModels, paidModels } = useMemo(
    () => groupProviderModelsByTier(tabModels, userTierMap, getTier),
    [tabModels, userTierMap, getTier]
  );

  const selectedModelMeta = useMemo(
    () => tabModels.find((m) => m.id === selectedModel) || null,
    [tabModels, selectedModel]
  );

  const selectedTier = useMemo<ProviderEffectiveTier>(
    () => (selectedModel ? getTier(selectedModel, userTierMap) : 'paid'),
    [selectedModel, userTierMap, getTier]
  );

  const editableModels = useMemo(() => {
    const q = tierSearch.trim().toLowerCase();
    const list = q
      ? allModels.filter(
          (m) =>
            m.id.toLowerCase().includes(q) ||
            m.displayName.toLowerCase().includes(q)
        )
      : allModels;
    return [...list].sort((a, b) => a.id.localeCompare(b.id));
  }, [allModels, tierSearch]);

  const setDraftTier = (modelId: string, tier: GeminiModelTier | 'default') => {
    setDraftTierMap((prev) => {
      const next = { ...prev };
      if (tier === 'default') {
        delete next[modelId];
      } else {
        next[modelId] = tier;
      }
      return next;
    });
  };

  const handleSaveTierSheet = async () => {
    setSavingTiers(true);
    setTierError(null);
    try {
      await onSaveTierMap(draftTierMap);
      setTierSheetOpen(false);
      onNotify('Saved Free / Paid model list');
    } catch (err) {
      setTierError(
        err instanceof Error
          ? err.message
          : 'Could not save your Free / Paid list.'
      );
    } finally {
      setSavingTiers(false);
    }
  };

  const handleSelectOption = (modelId: string) => {
    onSelectModel(modelId);
    setDropdownOpen(false);
  };

  const tabEmptyLabel = `No ${providerLabel} ${tabLabel} models are available`;

  return (
    <div className="flex flex-col gap-2 w-full">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-semibold text-[#C2C6D8]">Model</span>
          {!modelsLoading && selectedModel && (
            <ProviderTierBadge tier={selectedTier} paidLabel={paidBadgeLabel} />
          )}
          {!modelsLoading && isOfflineFallback && tabModels.length > 0 && (
            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#222941] border border-[#FFBC7C]/45 text-[11px] font-semibold text-[#FFBC7C]">
              <WifiOff className="w-3 h-3" />
              <span>Offline list</span>
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setTierSheetOpen(true)}
          disabled={allModels.length === 0 || modelsLoading}
          className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#141A32] border border-[#424656] hover:border-[#B3C5FF] text-[11px] font-semibold text-[#B3C5FF] disabled:opacity-50 transition-colors"
        >
          <Sliders className="w-3 h-3" />
          <span>Edit free/paid list</span>
        </button>
      </div>

      {modelsLoading ? (
        <div
          aria-label={`Loading ${providerLabel} models`}
          className="flex items-center gap-2 w-full"
        >
          <div className="flex-1 min-w-0 h-[44px] rounded-xl bg-[#060D24] border border-[#424656] animate-pulse px-3.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <div className="h-4 w-16 rounded bg-[#222941] shrink-0" />
              <div className="h-3.5 w-36 rounded bg-[#222941]" />
            </div>
            <span className="text-[11px] text-[#8C90A1] shrink-0">
              Loading models...
            </span>
          </div>
          <button
            type="button"
            disabled
            aria-label={`Refreshing ${providerLabel} models`}
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-[#060D24] border border-[#424656] text-[#B3C5FF] shrink-0"
          >
            <RefreshCw className="w-4 h-4 animate-spin" />
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-2 w-full">
          <div ref={dropdownContainerRef} className="relative flex-1 min-w-0">
            <button
              type="button"
              aria-label={`Select ${providerLabel} ${tabLabel} model`}
              aria-haspopup="listbox"
              aria-expanded={dropdownOpen}
              disabled={tabModels.length === 0}
              onClick={() => setDropdownOpen((prev) => !prev)}
              className="w-full min-h-[44px] rounded-xl bg-[#060D24] border border-[#424656] hover:border-[#B3C5FF] px-3 py-2 flex items-center justify-between gap-2 text-left focus:border-[#B3C5FF] focus:outline-none disabled:opacity-65 transition-colors"
            >
              <div className="min-w-0 flex-1 flex items-center gap-2">
                {tabModels.length === 0 ? (
                  <span className="text-xs font-medium text-[#8C90A1] truncate">
                    {tabEmptyLabel}
                  </span>
                ) : selectedModelMeta ? (
                  <>
                    <ProviderTierBadge
                      tier={selectedTier}
                      paidLabel={paidBadgeLabel}
                    />
                    <span className="text-xs font-semibold text-[#DCE1FF] truncate">
                      {selectedModelMeta.displayName !== selectedModelMeta.id
                        ? `${selectedModelMeta.displayName} (${selectedModelMeta.id})`
                        : selectedModelMeta.id}
                    </span>
                  </>
                ) : (
                  <span className="text-xs font-semibold text-[#C2C6D8] truncate">
                    Choose a model...
                  </span>
                )}
              </div>
              <ChevronDown
                className={`w-4 h-4 text-[#C2C6D8] shrink-0 transition-transform ${
                  dropdownOpen ? 'rotate-180' : ''
                }`}
              />
            </button>

            <AnimatePresence>
              {dropdownOpen && tabModels.length > 0 && (
                <motion.div
                  role="listbox"
                  aria-label={`${providerLabel} ${tabLabel} models`}
                  initial={{ opacity: 0, y: -4 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.14, ease: [0.2, 0, 0, 1] }}
                  className="absolute left-0 right-0 top-full mt-1.5 z-40 rounded-xl bg-[#0B122C] border border-[#424656] shadow-2xl max-h-80 overflow-y-auto p-2 flex flex-col gap-2"
                >
                  {isOfflineFallback && (
                    <div className="px-2.5 py-1.5 rounded-lg bg-[#FE9400]/15 border border-[#FE9400]/40 flex items-center gap-2 text-[11px] font-semibold text-[#FFBC7C]">
                      <WifiOff className="w-3.5 h-3.5 shrink-0" />
                      <span>Offline list — built-in fallback models</span>
                    </div>
                  )}

                  {freeModels.length > 0 && (
                    <div className="flex flex-col gap-1">
                      <div className="px-2.5 py-1.5 rounded-lg bg-[#22C55E]/10 border border-[#22C55E]/30 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-[#22C55E]" />
                          <span className="text-[11px] font-bold uppercase tracking-wider text-[#7CE8A8]">
                            {isOfflineFallback ? 'Offline list · Free' : 'Free'}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono-studio text-[#7CE8A8]/90">
                          {freeModels.length}
                        </span>
                      </div>

                      {freeModels.map(({ model, tier }) => {
                        const isSelected = model.id === selectedModel;
                        return (
                          <button
                            key={model.id}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => handleSelectOption(model.id)}
                            className={`w-full min-h-[44px] px-3 py-2 rounded-lg flex items-center justify-between gap-2.5 text-left transition-colors ${
                              isSelected
                                ? 'bg-[#0066FF]/20 border border-[#0066FF]'
                                : 'border border-transparent hover:bg-[#141A32]'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-[#DCE1FF] truncate">
                                {model.displayName}
                              </div>
                              <div className="font-mono-studio text-[11px] text-[#8C90A1] truncate">
                                {model.id}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <ProviderTierBadge
                                tier={tier}
                                paidLabel={paidBadgeLabel}
                              />
                              {isSelected && (
                                <Check className="w-4 h-4 text-[#B3C5FF]" />
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}

                  {paidModels.length > 0 && (
                    <div className="flex flex-col gap-1">
                      <div className="px-2.5 py-1.5 rounded-lg bg-[#FE9400]/10 border border-[#FE9400]/30 flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="w-2 h-2 rounded-full bg-[#FE9400]" />
                          <span className="text-[11px] font-bold uppercase tracking-wider text-[#FFBC7C]">
                            {isOfflineFallback ? 'Offline list · Paid' : 'Paid'}
                          </span>
                        </div>
                        <span className="text-[11px] font-mono-studio text-[#FFBC7C]/90">
                          {paidModels.length}
                        </span>
                      </div>

                      {paidModels.map(({ model, tier }) => {
                        const isSelected = model.id === selectedModel;
                        return (
                          <button
                            key={model.id}
                            type="button"
                            role="option"
                            aria-selected={isSelected}
                            onClick={() => handleSelectOption(model.id)}
                            className={`w-full min-h-[44px] px-3 py-2 rounded-lg flex items-center justify-between gap-2.5 text-left transition-colors ${
                              isSelected
                                ? 'bg-[#0066FF]/20 border border-[#0066FF]'
                                : 'border border-transparent hover:bg-[#141A32]'
                            }`}
                          >
                            <div className="min-w-0 flex-1">
                              <div className="text-xs font-semibold text-[#DCE1FF] truncate">
                                {model.displayName}
                              </div>
                              <div className="font-mono-studio text-[11px] text-[#8C90A1] truncate">
                                {model.id}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <ProviderTierBadge
                                tier={tier}
                                paidLabel={paidBadgeLabel}
                              />
                              {isSelected && (
                                <Check className="w-4 h-4 text-[#B3C5FF]" />
                              )}
                            </div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          <button
            type="button"
            onClick={onRefreshModels}
            disabled={modelsLoading}
            aria-label={`Refresh ${providerLabel} models`}
            title="Refresh model list"
            className="min-h-[44px] min-w-[44px] inline-flex items-center justify-center rounded-xl bg-[#060D24] border border-[#424656] hover:border-[#B3C5FF] text-[#C2C6D8] hover:text-[#DCE1FF] disabled:opacity-50 shrink-0 transition-colors"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>
      )}

      {helperNote && (
        <p className="text-[11px] text-[#8C90A1] leading-snug">{helperNote}</p>
      )}

      {!modelsLoading && selectedModelMeta?.description && (
        <p className="text-[11px] text-[#8C90A1] truncate">
          {selectedModelMeta.description}
        </p>
      )}

      {!modelsLoading && tabModels.length === 0 && !modelError && (
        <div className="rounded-xl bg-[#141A32] border border-[#424656] px-3.5 py-2.5 text-xs text-[#C2C6D8] flex items-center justify-between gap-2">
          <span>{tabEmptyLabel}</span>
          <button
            type="button"
            onClick={onRefreshModels}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#060D24] border border-[#424656] hover:border-[#B3C5FF] text-[11px] font-semibold text-[#B3C5FF] shrink-0"
          >
            <RefreshCw className="w-3 h-3" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {!modelsLoading && modelError && (
        <div
          role="alert"
          className="rounded-xl bg-[#93000A]/30 border border-[#FFB4AB]/50 px-3.5 py-2.5 text-xs text-[#FFB4AB] flex items-center justify-between gap-2.5 flex-wrap"
        >
          <div className="flex items-start gap-2 min-w-0 flex-1">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span className="leading-relaxed">{modelError}</span>
          </div>
          <button
            type="button"
            onClick={onRefreshModels}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#0066FF] hover:bg-[#0054D6] text-white text-xs font-semibold shrink-0"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* Edit Free / Paid List Settings Modal */}
      <AnimatePresence>
        {tierSheetOpen && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              onClick={() => setTierSheetOpen(false)}
              className="fixed inset-0 bg-black/75"
            />
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby={`edit-${providerLabel}-tier-title`}
              initial={{ opacity: 0, scale: 0.96, y: 8 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.96, y: 8 }}
              transition={{ duration: 0.16, ease: [0.2, 0, 0, 1] }}
              className="relative z-10 w-full max-w-xl max-h-[88vh] flex flex-col rounded-2xl bg-[#181E36] border border-[#424656] p-5 gap-3.5"
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3
                    id={`edit-${providerLabel}-tier-title`}
                    className="font-display font-bold text-base text-[#DCE1FF]"
                  >
                    Edit {providerLabel} Free / Paid List
                  </h3>
                  <p className="text-xs text-[#C2C6D8] mt-0.5">
                    Tag models to organize the Free (green) and Paid (gold)
                    sections.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setTierSheetOpen(false)}
                  aria-label="Close settings"
                  className="p-1.5 rounded-lg text-[#C2C6D8] hover:bg-[#222941] hover:text-[#DCE1FF]"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <div className="relative flex items-center">
                <Search className="w-4 h-4 text-[#8C90A1] absolute left-3 pointer-events-none" />
                <input
                  type="text"
                  value={tierSearch}
                  onChange={(e) => setTierSearch(e.target.value)}
                  placeholder="Filter models by name or ID..."
                  className="w-full min-h-[38px] rounded-lg bg-[#060D24] border border-[#424656] pl-9 pr-3 py-1.5 text-xs text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
                />
              </div>

              {tierError && (
                <div
                  role="alert"
                  className="rounded-lg bg-[#93000A]/30 border border-[#FFB4AB]/50 px-3 py-2 text-xs text-[#FFB4AB]"
                >
                  {tierError}
                </div>
              )}

              <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-2 pr-0.5">
                {editableModels.length === 0 ? (
                  <p className="text-xs text-[#8C90A1] py-4 text-center">
                    No models match your filter.
                  </p>
                ) : (
                  editableModels.map((m) => {
                    const effective = getTier(m.id, draftTierMap);
                    const hasCustomOverride = Boolean(draftTierMap[m.id]);

                    return (
                      <div
                        key={m.id}
                        className="rounded-xl bg-[#141A32] border border-[#424656] p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-xs font-bold text-[#DCE1FF] truncate">
                              {m.displayName}
                            </span>
                            <ProviderTierBadge
                              tier={effective}
                              paidLabel={paidBadgeLabel}
                            />
                          </div>
                          <div className="font-mono-studio text-[11px] text-[#8C90A1] truncate mt-0.5">
                            {m.id}
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => setDraftTier(m.id, 'free')}
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                              draftTierMap[m.id] === 'free' ||
                              (!hasCustomOverride && effective === 'free')
                                ? 'bg-[#22C55E]/20 border-[#22C55E] text-[#7CE8A8]'
                                : 'bg-[#060D24] border-[#424656] text-[#C2C6D8] hover:text-[#DCE1FF]'
                            }`}
                          >
                            Free
                          </button>
                          <button
                            type="button"
                            onClick={() => setDraftTier(m.id, 'paid')}
                            className={`px-2.5 py-1.5 rounded-lg text-[11px] font-semibold border transition-colors ${
                              draftTierMap[m.id] === 'paid' ||
                              (!hasCustomOverride && effective !== 'free')
                                ? 'bg-[#FE9400]/20 border-[#FE9400] text-[#FFBC7C]'
                                : 'bg-[#060D24] border-[#424656] text-[#C2C6D8] hover:text-[#DCE1FF]'
                            }`}
                          >
                            {paidBadgeLabel}
                          </button>
                          {hasCustomOverride && (
                            <button
                              type="button"
                              onClick={() => setDraftTier(m.id, 'default')}
                              title="Reset to default"
                              className="px-2 py-1.5 rounded-lg bg-[#060D24] border border-[#424656] text-[11px] text-[#8C90A1] hover:text-[#DCE1FF]"
                            >
                              Reset
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#424656]/70">
                <button
                  type="button"
                  onClick={() => setDraftTierMap({})}
                  className="text-xs font-semibold text-[#8C90A1] hover:text-[#DCE1FF]"
                >
                  Reset all to default
                </button>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setTierSheetOpen(false)}
                    className="px-3.5 py-2 rounded-lg border border-[#424656] text-xs font-semibold text-[#C2C6D8]"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={savingTiers}
                    onClick={() => void handleSaveTierSheet()}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#0066FF] hover:bg-[#0054D6] text-white text-xs font-semibold disabled:opacity-60"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>{savingTiers ? 'Saving...' : 'Save list'}</span>
                  </button>
                </div>
              </div>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
