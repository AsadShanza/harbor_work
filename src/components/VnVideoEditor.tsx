import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Captions,
  CheckCircle2,
  Download,
  Music,
  Palette,
  Pause,
  Play,
  Subtitles,
} from 'lucide-react';
import { motion } from 'motion/react';
import { BrandEmblem } from './BrandEmblem';

interface TimelineCaptionCue {
  id: number;
  startSec: number;
  endSec: number;
  text: string;
}

interface EditorFilter {
  id: string;
  label: string;
  cssFilter: string;
}

const EDITOR_FILTERS: EditorFilter[] = [
  { id: 'none', label: 'Natural', cssFilter: 'none' },
  {
    id: 'moody-35mm',
    label: 'Moody 35mm',
    cssFilter: 'contrast(1.12) saturate(0.88) brightness(0.95)',
  },
  {
    id: 'golden-analog',
    label: 'Golden Analog',
    cssFilter: 'sepia(0.22) saturate(1.18) contrast(1.06)',
  },
  {
    id: 'high-contrast',
    label: 'High Contrast',
    cssFilter: 'contrast(1.26) saturate(1.08)',
  },
];

function formatEditorTime(sec: number, withMillis = true): string {
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const secs = Math.floor(clamped % 60);
  if (!withMillis) {
    return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  const hundredths = Math.floor((clamped - Math.floor(clamped)) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}

function parseSrtTimeToSec(srtTime: string): number {
  const match = srtTime.trim().match(/(\d+):(\d+):(\d+)[,.](\d+)/);
  if (!match) return 0;
  return (
    Number(match[1]) * 3600 +
    Number(match[2]) * 60 +
    Number(match[3]) +
    Number(match[4].padEnd(3, '0').slice(0, 3)) / 1000
  );
}

function parseSrtContent(raw: string): TimelineCaptionCue[] {
  const blocks = raw.trim().split(/\r?\n\r?\n+/);
  const cues: TimelineCaptionCue[] = [];
  blocks.forEach((block, idx) => {
    const lines = block.split(/\r?\n/).map((l) => l.trim());
    const timingLineIdx = lines.findIndex((l) => l.includes('-->'));
    if (timingLineIdx === -1) return;
    const [startRaw, endRaw] = lines[timingLineIdx].split('-->');
    const text = lines
      .slice(timingLineIdx + 1)
      .join(' ')
      .trim();
    if (!text) return;
    cues.push({
      id: Date.now() + idx,
      startSec: parseSrtTimeToSec(startRaw),
      endSec: parseSrtTimeToSec(endRaw),
      text,
    });
  });
  return cues;
}

function formatSrtTimestamp(sec: number): string {
  const clamped = Math.max(0, sec);
  const hrs = Math.floor(clamped / 3600);
  const mins = Math.floor((clamped % 3600) / 60);
  const secs = Math.floor(clamped % 60);
  const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms % 1000).padStart(3, '0')}`;
}

export function VnVideoEditorView({
  onPlayTone,
}: {
  onPlayTone?: () => void;
}) {
  const [playing, setPlaying] = useState(false);
  const [currentTimeSec, setCurrentTimeSec] = useState(8.14);
  const [durationSec, setDurationSec] = useState(84);

  const [captionsEnabled, setCaptionsEnabled] = useState(true);
  const [cues, setCues] = useState<TimelineCaptionCue[]>([
    {
      id: 1,
      startSec: 0.12,
      endSec: 12.0,
      text: 'In 1999, nobody believed',
    },
    {
      id: 2,
      startSec: 12.1,
      endSec: 26.0,
      text: 'a small graphics chip maker',
    },
    {
      id: 3,
      startSec: 26.1,
      endSec: 45.0,
      text: 'could reshape modern computing.',
    },
  ]);

  const [filterIdx, setFilterIdx] = useState(0);
  const [videoName, setVideoName] = useState('garage_1999_flow.mp4');
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [voiceName, setVoiceName] = useState('speaksay_hook.wav');
  const [voiceUrl, setVoiceUrl] = useState<string | null>(null);
  const [musicName, setMusicName] = useState('ambient_pulse.mp3');
  const [musicUrl, setMusicUrl] = useState<string | null>(null);

  const [toastMsg, setToastMsg] = useState<string | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const voiceAudioRef = useRef<HTMLAudioElement | null>(null);
  const musicAudioRef = useRef<HTMLAudioElement | null>(null);

  const videoInputRef = useRef<HTMLInputElement | null>(null);
  const srtInputRef = useRef<HTMLInputElement | null>(null);
  const voiceInputRef = useRef<HTMLInputElement | null>(null);
  const musicInputRef = useRef<HTMLInputElement | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const activeFilter = EDITOR_FILTERS[filterIdx];

  const activeCue = useMemo(() => {
    const match = cues.find(
      (c) => currentTimeSec >= c.startSec && currentTimeSec <= c.endSec
    );
    return match || cues[0] || null;
  }, [cues, currentTimeSec]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (videoUrl) URL.revokeObjectURL(videoUrl);
      if (voiceUrl) URL.revokeObjectURL(voiceUrl);
      if (musicUrl) URL.revokeObjectURL(musicUrl);
    };
  }, [videoUrl, voiceUrl, musicUrl]);

  useEffect(() => {
    if (!playing) return;
    const interval = window.setInterval(() => {
      if (videoRef.current && videoUrl) {
        setCurrentTimeSec(videoRef.current.currentTime);
        if (videoRef.current.ended) {
          setPlaying(false);
        }
      } else {
        setCurrentTimeSec((prev) => {
          const next = prev + 0.1;
          if (next >= durationSec) {
            setPlaying(false);
            return 0;
          }
          return next;
        });
      }
    }, 100);
    return () => window.clearInterval(interval);
  }, [playing, durationSec, videoUrl]);

  const showToast = (msg: string) => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToastMsg(msg);
    toastTimerRef.current = window.setTimeout(() => {
      setToastMsg(null);
    }, 1800);
  };

  const togglePlayPause = async () => {
    const next = !playing;
    setPlaying(next);

    if (next) {
      if (videoRef.current && videoUrl) {
        videoRef.current.currentTime = currentTimeSec;
        await videoRef.current.play().catch(() => undefined);
      }
      if (voiceAudioRef.current && voiceUrl) {
        voiceAudioRef.current.currentTime = currentTimeSec;
        await voiceAudioRef.current.play().catch(() => undefined);
      }
      if (musicAudioRef.current && musicUrl) {
        musicAudioRef.current.currentTime = currentTimeSec;
        await musicAudioRef.current.play().catch(() => undefined);
      }
    } else {
      videoRef.current?.pause();
      voiceAudioRef.current?.pause();
      musicAudioRef.current?.pause();
    }
  };

  const handleSeek = (nextSec: number) => {
    setCurrentTimeSec(nextSec);
    if (videoRef.current && videoUrl) {
      videoRef.current.currentTime = nextSec;
    }
    if (voiceAudioRef.current && voiceUrl) {
      voiceAudioRef.current.currentTime = nextSec;
    }
    if (musicAudioRef.current && musicUrl) {
      musicAudioRef.current.currentTime = nextSec;
    }
  };

  const handleVideoPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (videoUrl) URL.revokeObjectURL(videoUrl);
    const url = URL.createObjectURL(file);
    setVideoUrl(url);
    setVideoName(file.name);
    setCurrentTimeSec(0);
    setPlaying(false);
    showToast(`Loaded video: ${file.name}`);
  };

  const handleVoicePick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (voiceUrl) URL.revokeObjectURL(voiceUrl);
    setVoiceUrl(URL.createObjectURL(file));
    setVoiceName(file.name);
    showToast(`Loaded voiceover: ${file.name}`);
  };

  const handleMusicPick = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (musicUrl) URL.revokeObjectURL(musicUrl);
    setMusicUrl(URL.createObjectURL(file));
    setMusicName(file.name);
    showToast(`Music track added: ${file.name}`);
  };

  const handleSrtImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const content = await file.text();
      const parsed = parseSrtContent(content);
      if (parsed.length > 0) {
        setCues(parsed);
        setCaptionsEnabled(true);
        onPlayTone?.();
        showToast(`Imported ${parsed.length} SRT cues`);
      } else {
        showToast('No valid SRT cues found in file');
      }
    } catch {
      showToast('Could not read SRT file');
    }
  };

  const handleCycleFilter = () => {
    const nextIdx = (filterIdx + 1) % EDITOR_FILTERS.length;
    setFilterIdx(nextIdx);
    onPlayTone?.();
    showToast(`Filter: ${EDITOR_FILTERS[nextIdx].label}`);
  };

  const handleExport1080p60 = () => {
    const srtContent = cues
      .map(
        (c, idx) =>
          `${idx + 1}\n${formatSrtTimestamp(c.startSec)} --> ${formatSrtTimestamp(c.endSec)}\n${c.text}`
      )
      .join('\n\n');
    const projectBundle = {
      project: 'Harbor Work VN Timeline',
      exportPreset: '1080p 60fps',
      durationSec,
      filter: activeFilter.label,
      tracks: {
        T1_SRT: cues,
        V1_Video: videoName,
        A1_Voice: voiceName,
        A2_Music: musicName,
      },
      srt: srtContent,
    };

    const blob = new Blob([JSON.stringify(projectBundle, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'harbor_vn_1080p60_project.json';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
    onPlayTone?.();
    showToast('Exported 1080p 60fps timeline & SRT');
  };

  return (
    <motion.div
      initial={{ opacity: 0, y: 6 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.22, ease: [0.2, 0, 0, 1] }}
      className="flex flex-col gap-4 max-w-4xl mx-auto w-full"
    >
      {/* Top Export Bar */}
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="font-display font-bold text-xl text-[#DCE1FF]">
            VN Video Editor
          </h1>
          <p className="text-xs text-[#C2C6D8]">
            60fps timeline preview with local video, voiceover, music, filters
            and SRT captions.
          </p>
        </div>

        <button
          type="button"
          onClick={handleExport1080p60}
          className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#0066FF] text-[#F8F7FF] text-xs font-semibold hover:bg-[#0054D6] active:scale-[0.98] transition-all whitespace-nowrap shrink-0"
        >
          <Download className="w-3.5 h-3.5" />
          <span>1080p 60fps</span>
        </button>
      </div>

      {/* Hidden Real Media Pickers */}
      <input
        ref={videoInputRef}
        type="file"
        accept="video/*,.mp4,.mov,.webm"
        onChange={handleVideoPick}
        className="hidden"
      />
      <input
        ref={srtInputRef}
        type="file"
        accept=".srt,.txt"
        onChange={(e) => void handleSrtImport(e)}
        className="hidden"
      />
      <input
        ref={voiceInputRef}
        type="file"
        accept="audio/*,.wav,.mp3,.m4a"
        onChange={handleVoicePick}
        className="hidden"
      />
      <input
        ref={musicInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a"
        onChange={handleMusicPick}
        className="hidden"
      />

      {voiceUrl && (
        <audio ref={voiceAudioRef} src={voiceUrl} className="hidden" />
      )}
      {musicUrl && (
        <audio ref={musicAudioRef} src={musicUrl} className="hidden" />
      )}

      {/* Video Preview Card */}
      <section className="rounded-xl bg-[#181E36] border border-[#424656] p-3 flex flex-col gap-3">
        <div
          className="relative w-full aspect-video rounded-lg bg-[#060D24] border border-[#424656] overflow-hidden flex flex-col items-center justify-end p-3"
          style={{ filter: activeFilter.cssFilter }}
        >
          {videoUrl ? (
            <video
              ref={videoRef}
              src={videoUrl}
              playsInline
              onLoadedMetadata={() => {
                if (
                  videoRef.current &&
                  Number.isFinite(videoRef.current.duration)
                ) {
                  setDurationSec(videoRef.current.duration);
                }
              }}
              className="absolute inset-0 w-full h-full object-contain bg-[#060D24]"
            />
          ) : (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 pointer-events-none">
              <div className="opacity-85">
                <BrandEmblem size="lg" />
              </div>
              <span className="text-[11px] text-[#8C90A1]">
                Click V1 Video below to load a local clip
              </span>
            </div>
          )}

          {captionsEnabled && activeCue && (
            <span className="relative z-10 px-3 py-1 rounded bg-[#181E36]/95 border border-[#FFBC7C] font-display font-bold text-xs sm:text-sm text-[#FFBC7C] text-center max-w-[92%]">
              {activeCue.text}
            </span>
          )}
        </div>

        {/* Scrubber & Play/Pause Controls */}
        <div className="flex flex-col gap-2">
          <input
            type="range"
            aria-label="Timeline scrubber"
            min={0}
            max={Math.max(1, durationSec)}
            step={0.1}
            value={Math.min(currentTimeSec, durationSec)}
            onChange={(e) => handleSeek(Number(e.target.value))}
            className="w-full accent-[#0066FF] cursor-pointer"
          />

          <div className="flex items-center justify-between">
            <span className="font-mono-studio text-xs text-[#B3C5FF] tabular-nums">
              {formatEditorTime(currentTimeSec, true)} /{' '}
              {formatEditorTime(durationSec, false)}
            </span>

            <div className="flex items-center gap-2">
              <span className="text-[11px] text-[#8C90A1]">
                Filter: {activeFilter.label}
              </span>
              <button
                type="button"
                onClick={() => void togglePlayPause()}
                aria-label={playing ? 'Pause preview' : 'Play preview'}
                className="w-9 h-9 rounded-lg bg-[#0066FF] text-[#F8F7FF] flex items-center justify-center hover:bg-[#0054D6] transition-colors"
              >
                {playing ? (
                  <Pause className="w-4 h-4" />
                ) : (
                  <Play className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Multi-Track Timeline */}
      <section className="rounded-xl bg-[#181E36] border border-[#424656] p-3 flex flex-col gap-1.5">
        <button
          type="button"
          onClick={() => srtInputRef.current?.click()}
          className="w-full text-left rounded-lg bg-[#FE9400] text-[#633700] px-3 py-1.5 font-mono-studio text-xs font-semibold truncate hover:opacity-95"
        >
          T1 SRT: {activeCue?.text || 'Click to import .SRT'}
        </button>

        <button
          type="button"
          onClick={() => videoInputRef.current?.click()}
          className="w-full text-left rounded-lg bg-[#0066FF] text-[#F8F7FF] px-3 py-2 text-xs font-semibold truncate hover:bg-[#0054D6]"
        >
          V1 Video: {videoName}
        </button>

        <button
          type="button"
          onClick={() => voiceInputRef.current?.click()}
          className="w-full text-left rounded-lg bg-[#222941] border border-[#22C55E] px-3 py-1.5 text-xs font-semibold text-[#DCE1FF] truncate hover:bg-[#2D344C]"
        >
          A1 Voice: {voiceName}
        </button>

        <button
          type="button"
          onClick={() => musicInputRef.current?.click()}
          className="w-full text-left rounded-lg bg-[#141A32] border border-[#424656] px-3 py-1.5 text-xs font-semibold text-[#C2C6D8] truncate hover:border-[#B3C5FF]"
        >
          A2 Music: {musicName}
        </button>
      </section>

      {/* VN Tools Dock (Captions | SRT | Filters | Music) */}
      <section className="grid grid-cols-4 gap-2">
        <button
          type="button"
          onClick={() => {
            const next = !captionsEnabled;
            setCaptionsEnabled(next);
            onPlayTone?.();
            showToast(next ? 'Auto-captions shown' : 'Captions hidden');
          }}
          className={`p-2.5 rounded-xl border flex flex-col items-center gap-1 text-xs font-semibold transition-colors ${
            captionsEnabled
              ? 'bg-[#181E36] border-[#FE9400] text-[#FFBC7C]'
              : 'bg-[#141A32] border-[#424656] text-[#C2C6D8]'
          }`}
        >
          <Captions className="w-4 h-4 text-[#FFBC7C]" />
          <span>Captions</span>
        </button>

        <button
          type="button"
          onClick={() => srtInputRef.current?.click()}
          className="p-2.5 rounded-xl bg-[#181E36] border border-[#424656] hover:border-[#B3C5FF] flex flex-col items-center gap-1 text-xs font-semibold text-[#DCE1FF] transition-colors"
        >
          <Subtitles className="w-4 h-4 text-[#B3C5FF]" />
          <span>SRT</span>
        </button>

        <button
          type="button"
          onClick={handleCycleFilter}
          className="p-2.5 rounded-xl bg-[#181E36] border border-[#424656] hover:border-[#FE9400] flex flex-col items-center gap-1 text-xs font-semibold text-[#DCE1FF] transition-colors"
        >
          <Palette className="w-4 h-4 text-[#FFBC7C]" />
          <span>Filters</span>
        </button>

        <button
          type="button"
          onClick={() => musicInputRef.current?.click()}
          className="p-2.5 rounded-xl bg-[#181E36] border border-[#424656] hover:border-[#B3C5FF] flex flex-col items-center gap-1 text-xs font-semibold text-[#DCE1FF] transition-colors"
        >
          <Music className="w-4 h-4 text-[#B3C5FF]" />
          <span>Music</span>
        </button>
      </section>

      {/* Studio Status Toast */}
      {toastMsg && (
        <div
          role="status"
          aria-live="polite"
          className="rounded-xl bg-[#222941] border border-[#424656] px-4 py-2.5 flex items-center gap-2"
        >
          <CheckCircle2 className="w-4 h-4 text-[#22C55E] shrink-0" />
          <span className="text-xs font-semibold text-[#DCE1FF]">
            {toastMsg}
          </span>
        </div>
      )}
    </motion.div>
  );
}
