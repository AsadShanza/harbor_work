import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Image as ImageIcon,
  Loader2,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { decodeBase64ToBytes, triggerBlobDownload } from '../lib/audioWav';
import { auth } from '../lib/firebase';
import { getOpenAiEffectiveTier } from '../lib/providerTierMapping';
import { ProviderModelBar } from './ProviderModelBar';
import type {
  GeminiModelTier,
  OpenAIGeneratedImage,
  ProviderModelOption,
} from '../types';

const IMAGE_SIZES: Array<{ value: string; label: string }> = [
  { value: '1024x1024', label: 'Square (1024×1024)' },
  { value: '1024x1536', label: 'Portrait' },
  { value: '1536x1024', label: 'Landscape' },
];

interface ChatGptImagesTabProps {
  allModels: ProviderModelOption[];
  imageModels: ProviderModelOption[];
  selectedModel: string;
  onSelectModel: (modelId: string) => void;
  modelsLoading: boolean;
  modelError: string | null;
  isOfflineFallback?: boolean;
  onRefreshModels: () => void;
  userTierMap: Record<string, GeminiModelTier>;
  onSaveTierMap: (nextMap: Record<string, GeminiModelTier>) => Promise<void>;
  sharedStyle: string;
  sharedNegativePrompt: string;
  onMissingApiKey: () => void;
  onPlayTone?: () => void;
  onNotify: (msg: string) => void;
}

export function ChatGptImagesTab({
  allModels,
  imageModels,
  selectedModel,
  onSelectModel,
  modelsLoading,
  modelError,
  isOfflineFallback = false,
  onRefreshModels,
  userTierMap,
  onSaveTierMap,
  sharedStyle,
  sharedNegativePrompt,
  onMissingApiKey,
  onPlayTone,
  onNotify,
}: ChatGptImagesTabProps) {
  const [prompt, setPrompt] = useState('');
  const [style, setStyle] = useState(sharedStyle);
  const [negativePrompt, setNegativePrompt] = useState(sharedNegativePrompt);
  const [styleCustomized, setStyleCustomized] = useState(false);
  const [negCustomized, setNegCustomized] = useState(false);

  const [size, setSize] = useState<string>('1024x1024');
  const [generating, setGenerating] = useState(false);
  const [imageError, setImageError] = useState<string | null>(null);
  const [gallery, setGallery] = useState<OpenAIGeneratedImage[]>([]);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  useEffect(() => {
    if (!styleCustomized) {
      setStyle(sharedStyle);
    }
  }, [sharedStyle, styleCustomized]);

  useEffect(() => {
    if (!negCustomized) {
      setNegativePrompt(sharedNegativePrompt);
    }
  }, [sharedNegativePrompt, negCustomized]);

  const handleGenerateImage = async (e: React.FormEvent) => {
    e.preventDefault();
    if (generating) return;

    const cleanPrompt = prompt.trim();
    if (!cleanPrompt) {
      setImageError('Enter an image prompt before generating.');
      return;
    }
    if (!selectedModel) {
      setImageError('Select an OpenAI image model above first.');
      return;
    }

    const currentUser = auth.currentUser;
    if (!currentUser) {
      setImageError('Please sign in with Google to generate images.');
      return;
    }

    setImageError(null);
    setGenerating(true);

    try {
      const idToken = await currentUser.getIdToken();
      const res = await fetch('/api/openai/image', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          model: selectedModel,
          prompt: cleanPrompt,
          style: style.trim(),
          negativePrompt: negativePrompt.trim(),
          size,
        }),
      });

      const payload = (await res.json()) as {
        errorCode?: string;
        message?: string;
        imageBase64?: string;
        mimeType?: string;
        effectivePrompt?: string;
        size?: string;
      };

      if (!res.ok || !payload.imageBase64) {
        if (payload.errorCode === 'MISSING_OPENAI_API_KEY') {
          onMissingApiKey();
        }
        setImageError(
          payload.message ||
            'OpenAI could not generate that image. Try rephrasing or selecting another model.'
        );
        return;
      }

      const nextItem: OpenAIGeneratedImage = {
        id: `oaimg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        prompt: cleanPrompt,
        effectivePrompt: payload.effectivePrompt || cleanPrompt,
        style: style.trim(),
        negativePrompt: negativePrompt.trim(),
        size: payload.size || size,
        model: selectedModel,
        mimeType: payload.mimeType || 'image/png',
        imageBase64: payload.imageBase64,
        createdAtMs: Date.now(),
      };

      setGallery((prev) => [nextItem, ...prev]);
      onPlayTone?.();
      onNotify('Image generated');
    } catch {
      setImageError(
        'Could not reach the server to generate your image. Check your connection and retry.'
      );
    } finally {
      setGenerating(false);
    }
  };

  const handleDownloadImage = (img: OpenAIGeneratedImage) => {
    const bytes = decodeBase64ToBytes(img.imageBase64);
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const blob = new Blob([copy.buffer], { type: img.mimeType });
    const ext = img.mimeType.includes('jpeg')
      ? 'jpg'
      : img.mimeType.includes('webp')
        ? 'webp'
        : 'png';
    const baseName = img.prompt.slice(0, 36).trim() || 'chatgpt_image';
    triggerBlobDownload(blob, `${baseName}.${ext}`);
    onPlayTone?.();
    onNotify('Image downloaded');
  };

  const handleCopyPrompt = async (img: OpenAIGeneratedImage) => {
    try {
      await navigator.clipboard.writeText(img.effectivePrompt);
    } catch {
      const el = document.createElement('textarea');
      el.value = img.effectivePrompt;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
    }
    onPlayTone?.();
    setCopiedId(img.id);
    onNotify('Copied');
    window.setTimeout(() => {
      setCopiedId((curr) => (curr === img.id ? null : curr));
    }, 1500);
  };

  const hasSavedDefaults =
    Boolean(sharedStyle.trim()) || Boolean(sharedNegativePrompt.trim());

  return (
    <div className="flex flex-col gap-4">
      <ProviderModelBar
        providerLabel="ChatGPT"
        tabLabel="images"
        allModels={allModels}
        tabModels={imageModels}
        selectedModel={selectedModel}
        onSelectModel={onSelectModel}
        modelsLoading={modelsLoading}
        modelError={modelError}
        isOfflineFallback={isOfflineFallback}
        onRefreshModels={onRefreshModels}
        userTierMap={userTierMap}
        onSaveTierMap={onSaveTierMap}
        getTier={getOpenAiEffectiveTier}
        paidBadgeLabel="Paid"
        onNotify={onNotify}
      />

      <form
        onSubmit={(e) => void handleGenerateImage(e)}
        className="rounded-xl bg-[#141A32] border border-[#424656] p-3.5 sm:p-4 flex flex-col gap-3"
      >
        <label className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-[#DCE1FF]">
            Image prompt
          </span>
          <textarea
            rows={3}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Describe the scene, subject, lighting, and framing..."
            className="w-full rounded-xl bg-[#060D24] border border-[#424656] p-3 text-sm text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
          />
        </label>

        {/* Master Prompts Synced Style & Negative Prompt */}
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <span className="text-[11px] font-semibold text-[#B3C5FF] inline-flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[#FFBC7C]" />
            <span>
              {hasSavedDefaults
                ? 'Style & negative prompt reused from Master Prompts'
                : 'Optional style & negative prompt'}
            </span>
          </span>
          {(styleCustomized || negCustomized) && hasSavedDefaults && (
            <button
              type="button"
              onClick={() => {
                setStyle(sharedStyle);
                setNegativePrompt(sharedNegativePrompt);
                setStyleCustomized(false);
                setNegCustomized(false);
              }}
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#FFBC7C] hover:underline"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset to Master Prompts</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-[#FFBC7C]">
              Style (optional)
            </span>
            <input
              type="text"
              value={style}
              onChange={(e) => {
                setStyle(e.target.value);
                setStyleCustomized(true);
              }}
              placeholder="e.g. 35mm documentary photography"
              className="w-full min-h-[40px] rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 text-xs text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
            />
          </label>

          <label className="flex flex-col gap-1">
            <span className="text-xs font-semibold text-[#FFB4AB]">
              Negative prompt (optional)
            </span>
            <input
              type="text"
              value={negativePrompt}
              onChange={(e) => {
                setNegativePrompt(e.target.value);
                setNegCustomized(true);
              }}
              placeholder="e.g. blurry, watermark, text"
              className="w-full min-h-[40px] rounded-lg bg-[#060D24] border border-[#424656] px-3 py-2 text-xs text-[#DCE1FF] placeholder:text-[#8C90A1] focus:border-[#B3C5FF] focus:outline-none"
            />
          </label>
        </div>

        {/* Size Selector */}
        <div className="flex flex-col gap-1.5">
          <span className="text-xs font-semibold text-[#C2C6D8]">
            Image size
          </span>
          <div
            role="radiogroup"
            aria-label="Image size"
            className="grid grid-cols-3 gap-2"
          >
            {IMAGE_SIZES.map((item) => {
              const active = size === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  role="radio"
                  aria-checked={active}
                  onClick={() => setSize(item.value)}
                  className={`min-h-[40px] px-2 rounded-lg border text-xs font-semibold transition-colors ${
                    active
                      ? 'bg-[#0066FF] border-[#0066FF] text-white'
                      : 'bg-[#060D24] border-[#424656] text-[#C2C6D8] hover:border-[#B3C5FF] hover:text-[#DCE1FF]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <button
          type="submit"
          disabled={generating || !prompt.trim() || !selectedModel}
          className="w-full min-h-[46px] px-4 py-2.5 rounded-xl bg-[#0066FF] hover:bg-[#0054D6] text-[#F8F7FF] text-xs font-semibold inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-colors"
        >
          {generating ? (
            <>
              <Loader2 className="w-4 h-4 animate-spin" />
              <span>Generating image...</span>
            </>
          ) : (
            <>
              <ImageIcon className="w-4 h-4" />
              <span>Generate image</span>
            </>
          )}
        </button>
      </form>

      {imageError && (
        <div
          role="alert"
          className="rounded-xl bg-[#93000A]/30 border border-[#FFB4AB]/50 px-3.5 py-2.5 text-xs font-semibold text-[#FFB4AB] flex items-start justify-between gap-2"
        >
          <div className="flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{imageError}</span>
          </div>
          <button
            type="button"
            onClick={() => setImageError(null)}
            aria-label="Dismiss image error"
            className="text-[#FFB4AB]/80 hover:text-[#FFB4AB] shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Result Gallery */}
      <div className="flex flex-col gap-2.5">
        <h3 className="text-xs font-bold text-[#DCE1FF]">
          Generated Gallery ({gallery.length})
        </h3>

        {gallery.length === 0 ? (
          <div className="rounded-xl bg-[#060D24] border border-[#424656] p-6 text-center text-xs text-[#8C90A1]">
            Generated images appear here with download and prompt copy actions.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
            {gallery.map((img) => {
              const isCopied = copiedId === img.id;
              return (
                <article
                  key={img.id}
                  className="rounded-xl bg-[#060D24] border border-[#424656] overflow-hidden flex flex-col"
                >
                  <div className="bg-black/40 flex items-center justify-center p-2">
                    <img
                      src={`data:${img.mimeType};base64,${img.imageBase64}`}
                      alt={img.prompt}
                      className="w-full max-h-80 object-contain rounded-lg"
                    />
                  </div>
                  <div className="p-3.5 flex flex-col gap-2.5 border-t border-[#424656]/70">
                    <p className="text-xs text-[#DCE1FF] line-clamp-3 leading-relaxed">
                      {img.effectivePrompt}
                    </p>
                    <div className="text-[11px] font-mono-studio text-[#8C90A1] flex items-center justify-between gap-2">
                      <span className="truncate">{img.model}</span>
                      <span className="shrink-0">{img.size}</span>
                    </div>
                    <div className="grid grid-cols-2 gap-2 pt-0.5">
                      <button
                        type="button"
                        onClick={() => handleDownloadImage(img)}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#0066FF] hover:bg-[#0054D6] text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>Download</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => void handleCopyPrompt(img)}
                        className="min-h-[38px] px-3 py-1.5 rounded-lg bg-[#141A32] border border-[#424656] hover:border-[#B3C5FF] text-xs font-semibold text-[#B3C5FF] inline-flex items-center justify-center gap-1.5"
                      >
                        {isCopied ? (
                          <>
                            <Check className="w-3.5 h-3.5 text-[#22C55E]" />
                            <span className="text-[#7CE8A8]">Copied</span>
                          </>
                        ) : (
                          <>
                            <Copy className="w-3.5 h-3.5" />
                            <span>Copy prompt</span>
                          </>
                        )}
                      </button>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
