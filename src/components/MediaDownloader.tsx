import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  ClipboardPaste,
  Download,
  Image as ImageIcon,
  Link2,
  Loader2,
  Music2,
  Video,
  X,
} from 'lucide-react';
import { auth } from '../lib/firebase';
import { detectPlatformHint, parseMediaLink } from '../lib/linkParse';

export const PENDING_SHARE_STORAGE_KEY = 'hw.pendingShareUrl';

interface Props {
  onBackHome: () => void;
  onPlayTone?: () => void;
}

type Quality = '1080' | '720' | '480' | '360' | 'best';

interface PickerItem {
  type: 'photo' | 'video' | 'gif';
  url: string;
  thumb?: string;
}

function isHtmlStartupOrErrorText(text: string): boolean {
  const sample = text.slice(0, 1024).trim().toLowerCase();
  if (!sample) return false;
  return (
    sample.startsWith('<!doctype html') ||
    sample.startsWith('<html') ||
    sample.startsWith('<head') ||
    sample.startsWith('<body') ||
    sample.startsWith('<?xml') ||
    sample.includes('please wait while your application starts') ||
    /<html[\s>]/i.test(sample)
  );
}

function isAllowedMediaContentType(contentTypeRaw: string): boolean {
  const ct = contentTypeRaw.split(';')[0].trim().toLowerCase();
  if (!ct) return true;
  if (
    ct.includes('text/html') ||
    ct.includes('application/xhtml') ||
    ct.startsWith('text/') ||
    ct.includes('xml') ||
    ct.includes('application/json')
  ) {
    return false;
  }
  return (
    ct.startsWith('video/') ||
    ct.startsWith('audio/') ||
    ct.startsWith('image/') ||
    ct === 'application/octet-stream' ||
    ct === 'binary/octet-stream'
  );
}

function extensionForContentType(contentTypeRaw: string, fallbackExt: string): string {
  const ct = contentTypeRaw.split(';')[0].trim().toLowerCase();
  if (ct === 'video/mp4') return 'mp4';
  if (ct === 'video/webm') return 'webm';
  if (ct === 'video/quicktime') return 'mov';
  if (ct === 'video/x-matroska') return 'mkv';
  if (ct === 'audio/mpeg' || ct === 'audio/mp3') return 'mp3';
  if (ct === 'audio/mp4' || ct === 'audio/aac') return 'm4a';
  if (ct === 'audio/ogg' || ct === 'audio/opus') return 'ogg';
  if (ct === 'audio/wav' || ct === 'audio/x-wav') return 'wav';
  if (ct === 'image/jpeg') return 'jpg';
  if (ct === 'image/png') return 'png';
  if (ct === 'image/webp') return 'webp';
  if (ct === 'image/gif') return 'gif';
  return fallbackExt;
}

function extractFilenameFromHeaders(
  disposition: string,
  contentType: string,
  fallbackBase: string,
  fallbackExt: string
): string {
  let rawName = '';
  const utf8Match = disposition.match(/filename\*=UTF-8''([^;\r\n]+)/i);
  if (utf8Match?.[1]) {
    try {
      rawName = decodeURIComponent(utf8Match[1]).replace(/["\\/]/g, '_').trim();
    } catch {
      rawName = '';
    }
  }
  if (!rawName) {
    const match = disposition.match(/filename="?([^";\r\n]+)"?/i);
    rawName = match?.[1]?.replace(/["\\/]/g, '_').trim() || '';
  }

  let clean = rawName.replace(/\.html?$/i, '').trim();
  if (!clean) clean = fallbackBase;

  if (!/\.[a-z0-9]{2,5}$/i.test(clean)) {
    clean = `${clean}.${extensionForContentType(contentType, fallbackExt)}`;
  }
  return clean;
}

async function readErrorFromResponse(response: Response): Promise<string> {
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (contentType.includes('application/json')) {
    const payload = (await response.json().catch(() => ({}))) as {
      message?: unknown;
      detail?: unknown;
      error?: unknown;
    };
    return (
      (typeof payload.message === 'string' && payload.message) ||
      (typeof payload.detail === 'string' && payload.detail) ||
      (typeof payload.error === 'string' && payload.error) ||
      `Download failed (${response.status})`
    );
  }
  const text = await response.text().catch(() => '');
  if (
    /please wait while your application starts/i.test(text) ||
    contentType.includes('text/html') ||
    isHtmlStartupOrErrorText(text)
  ) {
    return /please wait while your application starts/i.test(text)
      ? 'The server is still starting up ("Please wait while your application starts"). Wait a few seconds and tap Download again.'
      : `The server returned an HTML page instead of media (HTTP ${response.status}). Wait a moment and retry.`;
  }
  return `Download failed (${response.status})`;
}

async function readAndValidateMediaBlob(
  response: Response,
  fallbackBase: string,
  fallbackExt: string
): Promise<{ blob: Blob; filename: string }> {
  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  if (!isAllowedMediaContentType(contentType)) {
    const text = await response.text().catch(() => '');
    if (/please wait while your application starts/i.test(text)) {
      throw new Error(
        'The server returned the "Please wait while your application starts" startup page instead of the video. Wait a few seconds and try again.'
      );
    }
    throw new Error(
      `Server returned unexpected content (${contentType || 'unknown type'}) instead of a media file.`
    );
  }

  const blob = await response.blob();
  if (!blob.size) {
    throw new Error('The server returned an empty file. Please try again.');
  }

  const headText = await blob.slice(0, 1024).text().catch(() => '');
  if (isHtmlStartupOrErrorText(headText)) {
    if (/please wait while your application starts/i.test(headText)) {
      throw new Error(
        'The server is still starting up ("Please wait while your application starts"). Wait a few seconds and retry.'
      );
    }
    throw new Error(
      'Received an HTML error page instead of video bytes. Download cancelled.'
    );
  }

  const disposition = response.headers.get('Content-Disposition') || '';
  const filename = extractFilenameFromHeaders(
    disposition,
    contentType,
    fallbackBase,
    fallbackExt
  );

  return { blob, filename };
}

function triggerBrowserDownload(blob: Blob, filename: string) {
  const objectUrl = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = objectUrl;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export function MediaDownloaderView({ onBackHome, onPlayTone }: Props) {
  const [url, setUrl] = useState('');
  const [quality, setQuality] = useState<Quality>('720');
  const [mode, setMode] = useState<'video' | 'audio'>('video');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('Paste a supported media link to begin.');
  const [error, setError] = useState(false);
  const [pickerItems, setPickerItems] = useState<PickerItem[]>([]);
  const [pickerAudioUrl, setPickerAudioUrl] = useState<string | null>(null);
  const [downloadingItemIndex, setDownloadingItemIndex] = useState<
    number | 'audio' | null
  >(null);

  useEffect(() => {
    try {
      const pending = window.sessionStorage.getItem(PENDING_SHARE_STORAGE_KEY);
      if (pending) {
        window.sessionStorage.removeItem(PENDING_SHARE_STORAGE_KEY);
        setUrl(pending);
        setMessage('Shared link loaded. Choose quality and tap Download media.');
      }
    } catch {
      // Ignore sessionStorage errors
    }

    let cancelled = false;
    void (async () => {
      try {
        const [cobaltRes, ytdlpRes] = await Promise.all([
          fetch('/api/cobalt/status'),
          fetch('/api/ytdlp/status').catch(() => null),
        ]);
        const ct = (cobaltRes.headers.get('content-type') || '').toLowerCase();
        if (cancelled) return;
        if (!ct.includes('application/json')) {
          const text = await cobaltRes.text().catch(() => '');
          if (/please wait while your application starts/i.test(text)) {
            setError(true);
            setMessage(
              'App backend is waking up ("Please wait while your application starts"). Wait a few seconds before downloading.'
            );
          }
          return;
        }
        const cobaltStatus = (await cobaltRes.json()) as { configured?: boolean };
        const ytdlpStatus =
          ytdlpRes && (ytdlpRes.headers.get('content-type') || '').toLowerCase().includes('application/json')
            ? ((await ytdlpRes.json()) as { configured?: boolean })
            : null;
        if (!cancelled && cobaltStatus.configured === false && ytdlpStatus?.configured === false) {
          setMessage(
            'Downloader secrets are not configured yet on the backend.'
          );
        }
      } catch {
        // Ignore transient startup checks
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  const handlePaste = async () => {
    if (!navigator.clipboard?.readText) {
      setError(true);
      setMessage('Clipboard read is unavailable here. Long-press the box to paste.');
      return;
    }
    try {
      const text = (await navigator.clipboard.readText()).trim();
      if (!text) {
        setError(true);
        setMessage('Your clipboard is empty.');
        return;
      }
      setUrl(text);
      setError(false);
      setPickerItems([]);
      setPickerAudioUrl(null);
      setMessage('Link pasted from clipboard.');
      onPlayTone?.();
    } catch {
      setError(true);
      setMessage('Clipboard access was denied. Long-press the box to paste.');
    }
  };

  const handleClear = () => {
    setUrl('');
    setError(false);
    setPickerItems([]);
    setPickerAudioUrl(null);
    setMessage('Paste a supported media link to begin.');
    onPlayTone?.();
  };

  const handleDownload = async () => {
    const cleanUrl = url.trim();
    try {
      const parsed = new URL(cleanUrl);
      if (!['http:', 'https:'].includes(parsed.protocol)) {
        throw new Error('Invalid URL');
      }
    } catch {
      setError(true);
      setMessage('Please enter a valid http or https media URL.');
      return;
    }

    await auth.authStateReady();
    const user = auth.currentUser;
    if (!user) {
      setError(true);
      setMessage('Please sign in again before downloading.');
      return;
    }

    const parsedLink = parseMediaLink(cleanUrl);
    const isYouTubeLink =
      (parsedLink.valid && parsedLink.platform === 'youtube') ||
      detectPlatformHint(cleanUrl) === 'youtube';

    if (isYouTubeLink && !parsedLink.valid) {
      setError(true);
      setMessage(parsedLink.error);
      return;
    }

    setBusy(true);
    setError(false);
    setPickerItems([]);
    setPickerAudioUrl(null);
    setMessage(
      isYouTubeLink
        ? 'YouTube download is being processed (cold start may take up to 60s)…'
        : 'Your media is being processed…'
    );
    onPlayTone?.();

    try {
      const token = await user.getIdToken(true);
      if (!token) {
        throw new Error('Could not obtain a Firebase authentication token. Please sign in again.');
      }
      const response = await fetch(
        isYouTubeLink ? '/api/ytdlp/download' : '/api/cobalt/download',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ url: cleanUrl, quality, mode }),
        }
      );

      if (!response.ok) {
        throw new Error(await readErrorFromResponse(response));
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('application/json')) {
        const json = (await response.json().catch(() => ({}))) as {
          status?: string;
          items?: PickerItem[];
          audioUrl?: string | null;
          message?: string;
        };
        if (json.status === 'picker' && Array.isArray(json.items) && json.items.length > 0) {
          setPickerItems(json.items);
          setPickerAudioUrl(typeof json.audioUrl === 'string' ? json.audioUrl : null);
          setError(false);
          setMessage(
            `Found ${json.items.length} media item${json.items.length === 1 ? '' : 's'} in this post. Pick one below to download.`
          );
          onPlayTone?.();
          return;
        }
        throw new Error(json.message || 'Cobalt did not return a downloadable media stream.');
      }

      const { blob, filename } = await readAndValidateMediaBlob(
        response,
        mode === 'audio' ? 'download-audio' : 'download-video',
        mode === 'audio' ? 'mp3' : 'mp4'
      );

      triggerBrowserDownload(blob, filename);
      setMessage(`Download ready: ${filename} (${(blob.size / 1024 / 1024).toFixed(2)} MB)`);
      setError(false);
      onPlayTone?.();
    } catch (err) {
      setError(true);
      setMessage(err instanceof Error ? err.message : 'Unexpected download error.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadPickerItem = async (
    itemUrl: string,
    index: number | 'audio',
    defaultExt: string
  ) => {
    const user = auth.currentUser;
    if (!user) {
      setError(true);
      setMessage('Please sign in again before downloading.');
      return;
    }

    setDownloadingItemIndex(index);
    setError(false);
    setMessage('Downloading selected item…');

    try {
      const token = await user.getIdToken();
      const response = await fetch('/api/cobalt/download', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify({
          pickerUrl: itemUrl,
          mode: index === 'audio' ? 'audio' : mode,
        }),
      });

      if (!response.ok) {
        throw new Error(await readErrorFromResponse(response));
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (contentType.includes('application/json')) {
        const json = (await response.json().catch(() => ({}))) as {
          message?: string;
        };
        throw new Error(json.message || 'Server returned JSON instead of media bytes.');
      }

      const fallbackBase =
        index === 'audio' ? 'cobalt-audio' : `cobalt-item-${Number(index) + 1}`;
      const { blob, filename } = await readAndValidateMediaBlob(
        response,
        fallbackBase,
        defaultExt
      );

      triggerBrowserDownload(blob, filename);
      setMessage(`Download ready: ${filename} (${(blob.size / 1024 / 1024).toFixed(2)} MB)`);
      setError(false);
      onPlayTone?.();
    } catch (err) {
      setError(true);
      setMessage(err instanceof Error ? err.message : 'Could not download selected item.');
    } finally {
      setDownloadingItemIndex(null);
    }
  };

  return (
    <div className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-[#B3C5FF]">
            Harbor Work · Media tools
          </p>
          <h1 className="mt-1 font-display text-2xl font-black text-[#DCE1FF] sm:text-3xl">
            Cobalt Downloader
          </h1>
          <p className="mt-1 text-sm text-[#8C90A1]">
            Download media from supported platforms in one place.
          </p>
        </div>
        <button
          type="button"
          onClick={onBackHome}
          className="min-h-11 rounded-xl border border-[#424656] bg-[#111A2E] px-4 py-2 text-sm font-semibold text-[#C2C6D8] transition hover:bg-[#18223A] hover:text-[#DCE1FF]"
        >
          Back home
        </button>
      </div>

      <section className="rounded-3xl border border-[#424656]/80 bg-[#111A2E]/95 p-4 shadow-2xl sm:p-7">
        <div className="mb-5 flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-[#0066FF]/15 text-[#B3C5FF]">
            <Download className="h-5 w-5" />
          </div>
          <div>
            <h2 className="font-bold text-[#DCE1FF]">Paste media URL</h2>
            <p className="text-xs text-[#8C90A1]">
              Use links you are authorized to download.
            </p>
          </div>
        </div>

        <label
          className="mb-2 block text-sm font-semibold text-[#C2C6D8]"
          htmlFor="cobalt-url"
        >
          Video or audio link
        </label>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-2 rounded-2xl border border-[#424656] bg-[#060D24] px-3 focus-within:border-[#0066FF]">
            <Link2 className="h-5 w-5 shrink-0 text-[#8C90A1]" />
            <input
              id="cobalt-url"
              type="url"
              inputMode="url"
              value={url}
              onChange={(e) => {
                setUrl(e.target.value);
                if (pickerItems.length > 0) {
                  setPickerItems([]);
                  setPickerAudioUrl(null);
                }
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !busy && url.trim()) {
                  void handleDownload();
                }
              }}
              placeholder="https://…"
              className="min-h-14 w-full bg-transparent text-sm text-[#DCE1FF] outline-none placeholder:text-[#666B7F]"
            />
            {url && (
              <button
                type="button"
                onClick={handleClear}
                aria-label="Clear link"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-[#8C90A1] transition hover:bg-[#18223A] hover:text-[#DCE1FF]"
              >
                <X className="h-4 w-4" />
              </button>
            )}
          </div>

          <div className="grid grid-cols-2 gap-2 sm:flex sm:shrink-0">
            <button
              type="button"
              onClick={() => void handlePaste()}
              className="flex min-h-12 items-center justify-center gap-1.5 rounded-2xl border border-[#424656] bg-[#060D24] px-4 text-sm font-semibold text-[#DCE1FF] transition hover:bg-[#18223A]"
            >
              <ClipboardPaste className="h-4 w-4 text-[#B3C5FF]" />
              <span>Paste</span>
            </button>
            <button
              type="button"
              onClick={handleClear}
              disabled={!url}
              className="flex min-h-12 items-center justify-center gap-1.5 rounded-2xl border border-[#424656] bg-[#060D24] px-4 text-sm font-semibold text-[#C2C6D8] transition hover:bg-[#18223A] disabled:cursor-not-allowed disabled:opacity-40"
            >
              <X className="h-4 w-4" />
              <span>Clear</span>
            </button>
          </div>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <span className="mb-2 block text-sm font-semibold text-[#C2C6D8]">
              Download type
            </span>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => {
                  setMode('video');
                  onPlayTone?.();
                }}
                className={`flex min-h-12 items-center justify-center gap-2 rounded-xl border p-3 text-sm font-semibold transition ${
                  mode === 'video'
                    ? 'border-[#0066FF] bg-[#0066FF]/15 text-[#DCE1FF]'
                    : 'border-[#424656] bg-[#060D24] text-[#8C90A1] hover:text-[#DCE1FF]'
                }`}
              >
                <Video size={17} /> Video
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('audio');
                  onPlayTone?.();
                }}
                className={`flex min-h-12 items-center justify-center gap-2 rounded-xl border p-3 text-sm font-semibold transition ${
                  mode === 'audio'
                    ? 'border-[#0066FF] bg-[#0066FF]/15 text-[#DCE1FF]'
                    : 'border-[#424656] bg-[#060D24] text-[#8C90A1] hover:text-[#DCE1FF]'
                }`}
              >
                <Music2 size={17} /> Audio
              </button>
            </div>
          </div>

          <div>
            <label
              className="mb-2 block text-sm font-semibold text-[#C2C6D8]"
              htmlFor="cobalt-quality"
            >
              Video quality
            </label>
            <select
              id="cobalt-quality"
              value={quality}
              onChange={(e) => setQuality(e.target.value as Quality)}
              disabled={mode === 'audio'}
              className="min-h-12 w-full rounded-xl border border-[#424656] bg-[#060D24] px-3 text-sm text-[#DCE1FF] outline-none focus:border-[#0066FF] disabled:opacity-40"
            >
              <option value="best">Best available</option>
              <option value="1080">1080p</option>
              <option value="720">720p</option>
              <option value="480">480p</option>
              <option value="360">360p</option>
            </select>
          </div>
        </div>

        <button
          type="button"
          disabled={busy || !url.trim()}
          onClick={() => void handleDownload()}
          className="mt-5 flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-[#0066FF] px-5 font-bold text-[#F8F7FF] transition hover:bg-[#1975FF] disabled:cursor-not-allowed disabled:opacity-50"
        >
          {busy ? (
            <>
              <Loader2 className="h-5 w-5 animate-spin" /> Processing…
            </>
          ) : (
            <>
              <Download size={19} /> Download media
            </>
          )}
        </button>

        <div
          role="status"
          className={`mt-4 flex items-start gap-2 rounded-xl border p-3 text-sm ${
            error
              ? 'border-rose-500/40 bg-rose-500/10 text-rose-200'
              : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'
          }`}
        >
          {error ? (
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
          ) : (
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          )}
          <span>{message}</span>
        </div>

        {pickerItems.length > 0 && (
          <div className="mt-5 border-t border-[#424656]/70 pt-5">
            <h3 className="mb-3 text-sm font-bold text-[#DCE1FF]">
              Post items ({pickerItems.length})
            </h3>
            <div className="grid gap-3 sm:grid-cols-2">
              {pickerItems.map((item, index) => {
                const isDownloading = downloadingItemIndex === index;
                const ext = item.type === 'photo' ? 'jpg' : item.type === 'gif' ? 'gif' : 'mp4';
                return (
                  <div
                    key={`${item.url}-${index}`}
                    className="flex items-center justify-between gap-3 rounded-2xl border border-[#424656] bg-[#060D24] p-3"
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="flex h-11 w-11 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-[#111A2E] text-[#B3C5FF]">
                        {item.type === 'photo' ? (
                          <ImageIcon className="h-5 w-5" />
                        ) : (
                          <Video className="h-5 w-5" />
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold capitalize text-[#DCE1FF]">
                          {item.type} #{index + 1}
                        </p>
                        <p className="text-xs text-[#8C90A1]">Ready to save</p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={downloadingItemIndex !== null}
                      onClick={() => void handleDownloadPickerItem(item.url, index, ext)}
                      className="flex min-h-11 shrink-0 items-center gap-1.5 rounded-xl bg-[#0066FF] px-3.5 text-xs font-bold text-[#F8F7FF] transition hover:bg-[#1975FF] disabled:opacity-50"
                    >
                      {isDownloading ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Download className="h-4 w-4" />
                      )}
                      <span>Download</span>
                    </button>
                  </div>
                );
              })}
            </div>

            {pickerAudioUrl && (
              <button
                type="button"
                disabled={downloadingItemIndex !== null}
                onClick={() => void handleDownloadPickerItem(pickerAudioUrl, 'audio', 'mp3')}
                className="mt-3 flex min-h-12 w-full items-center justify-center gap-2 rounded-xl border border-[#424656] bg-[#060D24] px-4 text-sm font-semibold text-[#DCE1FF] transition hover:bg-[#18223A] disabled:opacity-50"
              >
                {downloadingItemIndex === 'audio' ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <Music2 className="h-4 w-4 text-[#FFBC7C]" />
                )}
                <span>Download post audio track</span>
              </button>
            )}
          </div>
        )}
      </section>

      <p className="mt-4 text-center text-xs text-[#8C90A1]">
        Cobalt supports only the platforms and formats available on your server. Respect copyright and platform terms.
      </p>
    </div>
  );
}
