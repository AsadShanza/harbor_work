import { useState } from 'react';
import { Download, Link2, Loader2, CheckCircle2, AlertCircle, Music2, Video } from 'lucide-react';
import { auth } from '../lib/firebase';

interface Props { onBackHome: () => void; onPlayTone?: () => void }
type Quality = '1080' | '720' | '480' | '360' | 'best';

export function MediaDownloaderView({ onBackHome }: Props) {
  const [url, setUrl] = useState('');
  const [quality, setQuality] = useState<Quality>('720');
  const [mode, setMode] = useState<'video' | 'audio'>('video');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('Paste a supported media link to begin.');
  const [error, setError] = useState(false);

  const handleDownload = async () => {
    const cleanUrl = url.trim();
    try {
      const parsed = new URL(cleanUrl);
      if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('Invalid URL');
    } catch {
      setError(true); setMessage('Please enter a valid http or https media URL.'); return;
    }
    const user = auth.currentUser;
    if (!user) { setError(true); setMessage('Please sign in again before downloading.'); return; }
    setBusy(true); setError(false); setMessage('Cobalt is processing your link…');
    try {
      const token = await user.getIdToken();
      const response = await fetch('/api/cobalt/download', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ url: cleanUrl, quality, mode }),
      });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.message || payload.error || `Download failed (${response.status})`);
      }
      const blob = await response.blob();
      if (!blob.size) throw new Error('Cobalt returned an empty file. Please try again.');
      const disposition = response.headers.get('Content-Disposition') || '';
      const match = disposition.match(/filename="?([^";]+)"?/i);
      const filename = match?.[1] || (mode === 'audio' ? 'cobalt-audio.mp3' : 'cobalt-video.mp4');
      const objectUrl = URL.createObjectURL(blob);
      const anchor = document.createElement('a'); anchor.href = objectUrl; anchor.download = filename;
      document.body.appendChild(anchor); anchor.click(); anchor.remove(); URL.revokeObjectURL(objectUrl);
      setMessage(`Download ready: ${filename} (${(blob.size / 1024 / 1024).toFixed(2)} MB)`);
      setError(false);
    } catch (err) {
      setError(true); setMessage(err instanceof Error ? err.message : 'Unexpected download error.');
    } finally { setBusy(false); }
  };

  return (
    <main className="mx-auto w-full max-w-4xl px-4 py-6 sm:px-6">
      <div className="mb-6 flex items-center justify-between gap-3">
        <div><p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-400">Harbor Work · Media tools</p><h1 className="mt-1 text-2xl font-black text-white sm:text-3xl">Cobalt Downloader</h1><p className="mt-1 text-sm text-slate-400">Download media from supported platforms in one place.</p></div>
        <button onClick={onBackHome} className="rounded-xl border border-slate-700 px-3 py-2 text-sm text-slate-300 hover:bg-slate-800">Back home</button>
      </div>
      <section className="rounded-3xl border border-slate-700/80 bg-slate-900/80 p-4 shadow-2xl sm:p-7">
        <div className="mb-5 flex items-center gap-3"><div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-cyan-500/15 text-cyan-300"><Download /></div><div><h2 className="font-bold text-white">Paste media URL</h2><p className="text-xs text-slate-400">Use links you are authorized to download.</p></div></div>
        <label className="mb-2 block text-sm font-semibold text-slate-300" htmlFor="cobalt-url">Video or audio link</label>
        <div className="flex items-center gap-2 rounded-2xl border border-slate-600 bg-slate-950 px-3"><Link2 className="h-5 w-5 shrink-0 text-slate-500" /><input id="cobalt-url" value={url} onChange={e => setUrl(e.target.value)} onKeyDown={e => { if (e.key === 'Enter') void handleDownload(); }} placeholder="https://…" className="min-h-14 w-full bg-transparent text-sm text-white outline-none placeholder:text-slate-600" /></div>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div><span className="mb-2 block text-sm font-semibold text-slate-300">Download type</span><div className="grid grid-cols-2 gap-2"><button onClick={() => setMode('video')} className={`flex items-center justify-center gap-2 rounded-xl border p-3 text-sm font-semibold ${mode === 'video' ? 'border-cyan-400 bg-cyan-400/10 text-cyan-200' : 'border-slate-700 text-slate-400'}`}><Video size={17}/> Video</button><button onClick={() => setMode('audio')} className={`flex items-center justify-center gap-2 rounded-xl border p-3 text-sm font-semibold ${mode === 'audio' ? 'border-cyan-400 bg-cyan-400/10 text-cyan-200' : 'border-slate-700 text-slate-400'}`}><Music2 size={17}/> Audio</button></div></div>
          <div><label className="mb-2 block text-sm font-semibold text-slate-300" htmlFor="cobalt-quality">Video quality</label><select id="cobalt-quality" value={quality} onChange={e => setQuality(e.target.value as Quality)} disabled={mode === 'audio'} className="min-h-12 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 text-sm text-white disabled:opacity-40"><option value="best">Best available</option><option value="1080">1080p</option><option value="720">720p</option><option value="480">480p</option><option value="360">360p</option></select></div>
        </div>
        <button disabled={busy || !url.trim()} onClick={() => void handleDownload()} className="mt-5 flex min-h-14 w-full items-center justify-center gap-2 rounded-2xl bg-cyan-500 px-5 font-bold text-slate-950 transition hover:bg-cyan-400 disabled:cursor-not-allowed disabled:opacity-50">{busy ? <><Loader2 className="animate-spin"/> Processing…</> : <><Download size={19}/> Download media</>}</button>
        <div role="status" className={`mt-4 flex items-start gap-2 rounded-xl border p-3 text-sm ${error ? 'border-rose-500/40 bg-rose-500/10 text-rose-200' : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-200'}`}>{error ? <AlertCircle className="mt-0.5 h-4 w-4 shrink-0"/> : <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0"/>}<span>{message}</span></div>
      </section>
      <p className="mt-4 text-center text-xs text-slate-500">Cobalt supports only the platforms and formats available on your server. Respect copyright and platform terms.</p>
    </main>
  );
}
