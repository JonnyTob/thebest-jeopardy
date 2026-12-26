import { useEffect, useMemo, useRef, useState } from 'react';
import type { PublicQuestion, Snapshot } from '../../shared/protocol';
import { tileOrder } from '../../shared/game';
import { audioLoopSegment, playbackEnd } from '../../shared/playback';

export function Media({ state, preview = false }: { state: Snapshot; preview?: boolean }) {
  const question = state.question;
  if (!question) return null;
  if (question.type === 'text') return <div className="text-clue">{question.text || question.question}</div>;
  if (question.type === 'image') return <ImageClue key={question.id} question={question} progress={state.revealProgress} />;
  return <Playback key={question.id} state={state} question={question} preview={preview} />;
}

export function containedImageRect(containerWidth: number, containerHeight: number, imageWidth: number, imageHeight: number) {
  if (!containerWidth || !containerHeight || !imageWidth || !imageHeight) return null;
  const scale = Math.min(containerWidth / imageWidth, containerHeight / imageHeight);
  const width = imageWidth * scale;
  const height = imageHeight * scale;
  return { left: (containerWidth - width) / 2, top: (containerHeight - height) / 2, width, height };
}

function ImageClue({ question, progress }: { question: PublicQuestion; progress: number }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [error, setError] = useState(false);
  const [naturalSize, setNaturalSize] = useState<{ width: number; height: number } | null>(null);
  const [imageRect, setImageRect] = useState<ReturnType<typeof containedImageRect>>(null);
  const reveal = question.reveal;
  const columns = reveal?.columns ?? 8;
  const rows = reveal?.rows ?? 6;
  const count = columns * rows;
  const order = useMemo(() => tileOrder(count, reveal?.seed ?? 814), [count, reveal?.seed]);
  const visible = new Set(order.slice(0, Math.floor(progress * count)));
  useEffect(() => {
    const container = containerRef.current;
    if (!container || !naturalSize) return;
    const updateRect = () => {
      const bounds = container.getBoundingClientRect();
      setImageRect(containedImageRect(bounds.width, bounds.height, naturalSize.width, naturalSize.height));
    };
    updateRect();
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateRect);
    observer?.observe(container);
    return () => observer?.disconnect();
  }, [naturalSize]);
  return <div className="image-clue" ref={containerRef}>
    <img src={question.media} alt="Quiz image clue" onLoad={(event) => {
      setError(false);
      setNaturalSize({ width: event.currentTarget.naturalWidth, height: event.currentTarget.naturalHeight });
    }} onError={() => setError(true)} />
    {error ? <div className="media-error" role="alert">Image could not be loaded. Check the local media file.</div>
      : reveal?.effect === 'tiles' && <div className="tile-cover" aria-hidden="true"
        style={{ ...(imageRect ?? {}), gridTemplateColumns: `repeat(${columns}, 1fr)`, gridTemplateRows: `repeat(${rows}, 1fr)` }}>
        {order.map((_, index) => <div key={index} className={visible.has(index) ? 'uncovered' : ''} />)}
      </div>}
  </div>;
}

function Playback({ state, question, preview }: { state: Snapshot; question: PublicQuestion; preview: boolean }) {
  const mediaRef = useRef<HTMLVideoElement | HTMLAudioElement | null>(null);
  const cueRef = useRef<HTMLAudioElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const audioRef = useRef<{ context: AudioContext; analyser: AnalyserNode } | null>(null);
  const currentState = useRef(state);
  currentState.current = state;
  const [error, setError] = useState('');
  const [needsUnlock, setNeedsUnlock] = useState(false);
  const [ended, setEnded] = useState(false);
  const [ready, setReady] = useState(false);
  const [previewDuration, setPreviewDuration] = useState<number | null>(null);
  const [visualizerReady, setVisualizerReady] = useState(false);
  const lastMediaVersion = useRef(-1);
  const lastLoopIndex = useRef(-1);
  const lastCueSegment = useRef<string | null>(null);
  const cuePlayed = useRef(false);
  const cuePending = useRef(false);
  // The server reserves the cue file's duration, but browsers can take longer
  // to start it. Compensate for that extra local delay before seeking the clue.
  const cuePositionOffset = useRef(0);
  const cueLogicalElapsed = useRef(0);
  const cueStartPosition = useRef(0);

  function enableVisualizer() {
    if (question.type !== 'audio' || question.visualizer?.enabled === false || !mediaRef.current) return;
    if (!audioRef.current) {
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 128;
      context.createMediaElementSource(mediaRef.current).connect(analyser);
      analyser.connect(context.destination);
      audioRef.current = { context, analyser };
    }
    void audioRef.current.context.resume().then(() => setVisualizerReady(true)).catch((cause: unknown) => {
      setError(`Audio visualization could not start: ${String(cause)}`);
    });
  }

  function playMedia() {
    const media = mediaRef.current;
    if (!media) return;
    void media.play().then(() => {
      if (!currentState.current.displayClockRunning) media.pause();
      setNeedsUnlock(false);
      setError('');
    }).catch((cause: unknown) => {
      const name = typeof cause === 'object' && cause !== null && 'name' in cause ? cause.name : undefined;
      if (name === 'NotAllowedError') setNeedsUnlock(true);
      else if (name !== 'AbortError') {
        const message = typeof cause === 'object' && cause !== null && 'message' in cause ? String(cause.message) : String(cause);
        setError(`Playback failed: ${message}`);
      }
    });
  }

  function play() {
    const cue = cueRef.current;
    const cueSound = question.type === 'audio' ? state.serverSettings.audioCueSound : null;
    if (cueSound && cue && !cuePlayed.current) {
      if (cuePending.current) return;
      cuePending.current = true;
      mediaRef.current?.pause();
      cue.src = cueSound;
      cue.currentTime = 0;
      void cue.play().then(() => {
        cue.onended = () => {
          cuePending.current = false;
          cuePlayed.current = true;
          if (currentState.current.displayClockRunning) {
            // Keep cue time outside the media clock. This is deliberately local:
            // quiz timing and scoring continue on the server while audio pauses.
            const playback = question.playback;
            const start = playback?.startSeconds ?? 0;
            cuePositionOffset.current = Math.max(cuePositionOffset.current,
              currentState.current.mediaPositionSeconds - start - cueLogicalElapsed.current);
            if (mediaRef.current) mediaRef.current.currentTime = cueStartPosition.current;
            playMedia();
          }
        };
      }).catch((cause: unknown) => {
        cuePending.current = false;
        const name = typeof cause === 'object' && cause !== null && 'name' in cause ? cause.name : undefined;
        if (name === 'NotAllowedError') setNeedsUnlock(true);
        else setError('Audio cue could not play. Check the configured sound file and retry.');
      });
      return;
    }
    playMedia();
  }

  useEffect(() => {
    const media = mediaRef.current;
    if (!media || !ready) return;
    const playback = question.playback;
    const looping = question.type === 'audio' && !!playback?.loop;
    const duration = state.mediaDurationSeconds ?? (preview ? previewDuration : null);
    if (state.mediaVersion !== lastMediaVersion.current) cuePositionOffset.current = 0;
    if (looping && (!duration || duration <= (playback?.startSeconds ?? 0))) {
      media.pause();
      setError('Unable to synchronize looping audio: the media duration is unavailable.');
      return;
    }
    const playbackElapsed = Math.max(0, state.mediaPositionSeconds - (playback?.startSeconds ?? 0) - cuePositionOffset.current);
    const segment = looping && playback && duration ? audioLoopSegment(playback, playbackElapsed, duration,
      state.mediaFinishRemainingMs === 0 || (!state.displayClockRunning && state.phase !== 'QUESTION_OPEN')) : null;
    const cueSegment = `${state.mediaVersion}:${segment?.index ?? 0}`;
    if (cueSegment !== lastCueSegment.current) {
      cueRef.current?.pause();
      cuePlayed.current = false;
      cuePending.current = false;
      cueLogicalElapsed.current = playbackElapsed;
      cueStartPosition.current = segment?.position ?? (playback?.startSeconds ?? 0);
      if (question.type === 'audio' && state.serverSettings.audioCueSound) media.pause();
      lastCueSegment.current = cueSegment;
    }
    const end = Math.min(segment?.end ?? playbackEnd(playback), Number.isFinite(media.duration) ? media.duration : Infinity);
    const synchronizedPosition = (playback?.startSeconds ?? 0) + playbackElapsed;
    const target = Math.min(segment?.position ?? synchronizedPosition, end);
    const finishEnd = state.phase === 'MEDIA_FINISH' && state.mediaFinishRemainingMs !== null
      ? target + state.mediaFinishRemainingMs / 1000 : Infinity;
    if (state.mediaVersion !== lastMediaVersion.current || (segment && segment.index !== lastLoopIndex.current)
      || Math.abs(media.currentTime - target) > 0.8
      || (!state.displayClockRunning && Math.abs(media.currentTime - target) > 0.01)) media.currentTime = target;
    lastMediaVersion.current = state.mediaVersion;
    lastLoopIndex.current = segment?.index ?? -1;
    if (media.currentTime > Math.min(end, finishEnd)) media.currentTime = Math.min(end, finishEnd);
    const atEnd = target >= end || media.currentTime >= Math.min(end, finishEnd);
    setEnded(atEnd);
    if (state.displayClockRunning && !atEnd) {
      if (media.paused && !needsUnlock) play();
    } else media.pause();
  }, [state.mediaPositionSeconds, state.mediaDurationSeconds, state.displayClockRunning, state.mediaVersion, state.phase, state.mediaFinishRemainingMs, ready, preview, previewDuration, question.playback, question.type, needsUnlock]);

  useEffect(() => {
    if (question.type !== 'audio') return;
    let frame = 0;
    const values = new Uint8Array(64);
    function draw() {
      const canvas = canvasRef.current;
      const context = canvas?.getContext('2d');
      if (canvas && context) {
        context.clearRect(0, 0, canvas.width, canvas.height);
        const audio = audioRef.current;
        if (audio) audio.analyser.getByteFrequencyData(values);
        for (let i = 0; i < 40; i++) {
          const height = audio && !mediaRef.current?.paused ? Math.max(4, values[i] / 255 * 180) : 4;
          context.fillStyle = i % 3 === 0 ? '#68dcc1' : '#ffe17a';
          context.fillRect(i * 15 + 3, (220 - height) / 2, 9, height);
        }
      }
      frame = requestAnimationFrame(draw);
    }
    draw();
    return () => { cancelAnimationFrame(frame); };
  }, [question.type]);

  useEffect(() => () => {
    if (audioRef.current) {
      void audioRef.current.context.close().catch((cause: unknown) => console.error('Audio context cleanup failed:', cause));
      audioRef.current = null;
    }
  }, []);

  const mediaProps = {
    src: question.media,
    preload: 'auto',
    onLoadedMetadata: () => {
      const duration = mediaRef.current?.duration ?? NaN;
      setPreviewDuration(Number.isFinite(duration) && duration > 0 ? duration : null);
      setReady(true); setError('');
    },
    onError: () => {
      const media = mediaRef.current;
      const code = media?.error?.code;
      setReady(false);
      setError(`Media could not be loaded (${media?.currentSrc || question.media}${code ? `; browser error ${code}` : ''}).`);
    },
    onEnded: () => setEnded(true),
    onPlay: enableVisualizer,
    onTimeUpdate: () => {
      const media = mediaRef.current;
      const playback = question.playback;
      const duration = state.mediaDurationSeconds ?? (preview ? previewDuration : null);
      const playbackElapsed = Math.max(0, state.mediaPositionSeconds - (playback?.startSeconds ?? 0) - cuePositionOffset.current);
      const segment = question.type === 'audio' && playback?.loop && duration
        && duration > (playback.startSeconds ?? 0)
        ? audioLoopSegment(playback, playbackElapsed, duration,
          state.mediaFinishRemainingMs === 0 || (!state.displayClockRunning && state.phase !== 'QUESTION_OPEN')) : null;
      const finishEnd = state.phase === 'MEDIA_FINISH' && state.mediaFinishRemainingMs !== null
        ? (segment?.position ?? state.mediaPositionSeconds) + state.mediaFinishRemainingMs / 1000 : Infinity;
      const end = Math.min(segment?.end ?? playbackEnd(playback), finishEnd);
      if (media && media.currentTime >= end) {
        media.pause();
        if (media.currentTime > end) media.currentTime = end;
        setEnded(true);
      }
    },
  };
  const openEndCaption = question.mode === 'typed' ? 'Clip ended / submissions stay open' : 'Clip ended / buzzing stays open';
  return <div className="playback-clue">
    {question.type === 'audio' && state.serverSettings.audioCueSound && <audio ref={cueRef} preload="auto" />}
    {question.type === 'video'
      ? <video {...mediaProps} playsInline ref={(element) => { mediaRef.current = element; }} />
      : <><audio {...mediaProps} ref={(element) => { mediaRef.current = element; }} />
        <div className="audio-clue"><span className="eyebrow">LISTEN CLOSELY</span>
          <canvas ref={canvasRef} width={600} height={220} aria-label="Audio frequency spectrum" />
          <span>{state.phase === 'MEDIA_FINISH' ? (ended ? 'Clip ended / buzzing closed' : 'Finishing the clue / buzzing closed')
            : ended ? (state.phase === 'QUESTION_OPEN' ? openEndCaption : 'Clip ended')
              : state.displayClockRunning ? 'Listen. Recognize. Buzz.' : 'Playback paused'}</span>
        </div></>}
    {(needsUnlock || (question.type === 'audio' && question.visualizer?.enabled !== false && !visualizerReady)) && <button className="media-unlock primary" onClick={() => {
      enableVisualizer();
      if (state.displayClockRunning && !ended) play();
      else setNeedsUnlock(false);
    }}>Enable TV {question.type === 'audio' ? 'audio & visualizer' : 'playback'}</button>}
    {ended && question.type === 'video' && <span className="media-caption">{state.phase === 'QUESTION_OPEN' ? openEndCaption : 'Clip ended'}</span>}
    {error && <div className="media-error" role="alert">{error}</div>}
  </div>;
}
