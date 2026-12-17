import { useEffect, useRef, useState, type CSSProperties } from "react";
import { Maximize, Minimize, Music2, Pause, Play, Volume2, VolumeX } from "lucide-react";
import { useCopy } from "@/lib/i18n";
import { filenameParts, mediaTime } from "@/lib/recipient";
import type { PreviewFacts } from "@/lib/preview";
import { Action } from "./controls";

// A short recording can use its own waveform. For long recordings the seek
// bar stays usable without decoding the whole file or inventing audio peaks.
function useWaveform(blob: Blob | undefined, duration: number) {
  const [wave, setWave] = useState<number[]>();
  useEffect(() => {
    if (!blob || duration <= 0 || duration > 180 || !globalThis.OfflineAudioContext) return;
    let active = true;
    async function peaks(source: Blob) {
      const context = new OfflineAudioContext(1, 1, 8000);
      const buffer = await context.decodeAudioData(await source.arrayBuffer());
      if (!active) return;
      const samples = buffer.getChannelData(0);
      const stride = Math.ceil(samples.length / 72);
      const values = Array.from({ length: 72 }, (_, i) => {
        let sum = 0;
        for (const v of samples.subarray(i * stride, (i + 1) * stride)) sum += v * v;
        return Math.sqrt(sum / Math.max(1, stride));
      });
      const max = Math.max(0.001, ...values);
      setWave(values.map((v) => 8 + (92 * v) / max));
    }
    void peaks(blob).catch(() => {
      /* The browser's media element may support more formats. */
    });
    return () => {
      active = false;
    };
  }, [blob, duration]);
  return wave;
}

export function Player({
  video,
  url,
  name,
  blob,
  report,
  fail,
}: {
  video: boolean;
  url: string;
  name: string;
  blob?: Blob;
  report: (facts: PreviewFacts) => void;
  fail: () => void;
}) {
  const t = useCopy();
  const [playing, setPlay] = useState(false);
  const [now, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [muted, mute] = useState(false);
  const [large, expand] = useState(false);
  const el = useRef<HTMLMediaElement | null>(null);
  const panel = useRef<HTMLDivElement>(null);
  const wave = useWaveform(!video && blob && blob.size <= 6 * 1024 * 1024 ? blob : undefined, duration);
  const { stem, suffix } = filenameParts(name);
  const toggle = () => {
    const media = el.current;
    if (!media) return;
    if (media.paused) void media.play().catch(() => setPlay(false));
    else media.pause();
  };
  const metadata = () => {
    const media = el.current;
    if (!media) return;
    const length = Number.isFinite(media.duration) ? media.duration : 0;
    setDuration(length);
    report({
      duration: length ? mediaTime(length) : undefined,
      dimensions:
        media instanceof HTMLVideoElement && media.videoWidth
          ? media.videoWidth + " × " + media.videoHeight + " px"
          : undefined,
    });
  };
  const props = {
    ref: (node: HTMLMediaElement | null) => {
      el.current = node;
    },
    // A tiny media fragment asks WebKit for the first frame without eagerly
    // buffering an entire video. It is never sent to the file endpoint.
    src: video ? url + "#t=0.01" : url,
    preload: "metadata",
    muted,
    onPlay: () => setPlay(true),
    onPause: () => setPlay(false),
    onEnded: () => setPlay(false),
    onTimeUpdate: () => setTime(el.current?.currentTime ?? 0),
    onLoadedMetadata: metadata,
    onDurationChange: metadata,
    onError: () => fail(),
  };
  async function fullscreen() {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }
    if (large) {
      expand(false);
      return;
    }
    try {
      if (panel.current?.requestFullscreen) {
        await panel.current.requestFullscreen();
        return;
      }
    } catch {
      /* WebKit may expose only the video-specific method. */
    }
    const media = el.current as HTMLVideoElement & { webkitEnterFullscreen?: () => void };
    if (media?.webkitEnterFullscreen) {
      try {
        media.webkitEnterFullscreen();
        return;
      } catch {
        /* use the inline fallback */
      }
    }
    expand(true);
  }
  useEffect(() => {
    const change = () => expand(!!document.fullscreenElement && document.fullscreenElement === panel.current);
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") expand(false);
    };
    document.addEventListener("fullscreenchange", change);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("fullscreenchange", change);
      document.removeEventListener("keydown", key);
    };
  }, []);
  const percent = duration ? Math.min(100, (now / duration) * 100) : 0;
  const seek = (
    <input
      aria-label={t("seek")}
      type="range"
      min={0}
      step={0.1}
      max={duration || 1}
      disabled={!duration}
      value={Math.min(duration, now)}
      aria-valuetext={mediaTime(now)}
      style={{ "--pos": percent + "%" } as CSSProperties}
      onChange={(e) => {
        const value = Number(e.target.value);
        if (el.current) el.current.currentTime = value;
        setTime(value);
      }}
    />
  );
  return (
    <div className={"preview " + (video ? "video" : "audio")}>
      <div ref={panel} className={"player " + (video ? "film" : "track") + (large ? " cinema" : "")}>
        {video ? (
          <>
            <video playsInline {...props} onClick={toggle} />
            {!playing && (
              <Action className="playbig" label={t("play")} onClick={toggle}>
                <Play fill="currentColor" />
              </Action>
            )}
          </>
        ) : (
          <>
            <audio {...props} />
            <div className="vinyl" aria-hidden>
              <div className={"record " + (playing ? "turning" : "")}>
                <div />
              </div>
              <div className="sleeve">
                <span dir="auto">{stem}</span>
                <div className="sun" />
                <b>{suffix.slice(1).toUpperCase()}</b>
              </div>
            </div>
            <div className={wave ? "wave" : "track-seek"}>
              {wave?.map((v, i) => (
                <i
                  key={i}
                  aria-hidden
                  className={i / wave.length < percent / 100 ? "played" : ""}
                  style={{ height: v + "%" }}
                />
              ))}
              {seek}
            </div>
          </>
        )}
        <div className="player-bar">
          <Action label={t(playing ? "pause" : "play")} onClick={toggle}>
            {playing ? <Pause fill="currentColor" /> : <Play fill="currentColor" />}
          </Action>
          <span>{mediaTime(now)}</span>
          {video ? (
            seek
          ) : (
            <span className="song">
              <Music2 size={15} />
              <bdi>{stem}</bdi>
            </span>
          )}
          <span>{duration ? mediaTime(duration) : "–:––"}</span>
          <Action label={t(muted ? "volume" : "mute")} onClick={() => mute(!muted)}>
            {muted ? <VolumeX /> : <Volume2 />}
          </Action>
          {video && (
            <Action label={t(large ? "close" : "fullscreen")} onClick={() => void fullscreen()}>
              {large ? <Minimize /> : <Maximize />}
            </Action>
          )}
        </div>
      </div>
    </div>
  );
}
