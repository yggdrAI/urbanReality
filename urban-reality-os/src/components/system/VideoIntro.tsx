import { useEffect, useRef, useState } from 'react';

type VideoIntroProps = {
  onFinish: (persistSeen?: boolean) => void;
};

const BASE_URL = import.meta.env.BASE_URL || '/';
const VIDEO_SRCS = [
  `${BASE_URL}assets/intro/Intro.mp4`,
  '/assets/intro/Intro.mp4',
  `${BASE_URL}assets/intro/intro.mp4`,
  '/assets/intro/intro.mp4',
];
const FADE_OUT_MS = 800;
const INTRO_SEEN_KEY = 'introSeen';
const INTRO_VERSION_KEY = 'introVersion';
const INTRO_VERSION = 'v2';

export default function VideoIntro({ onFinish }: VideoIntroProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const finishTimerRef = useRef<number | null>(null);
  const [isFadingOut, setIsFadingOut] = useState(false);
  const [needsManualPlay, setNeedsManualPlay] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [activeSrc, setActiveSrc] = useState(0);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const tryPlay = async () => {
      try {
        await video.play();
        setNeedsManualPlay(false);
      } catch {
        // Some browsers block autoplay until a user gesture.
        setNeedsManualPlay(true);
      }
    };

    tryPlay();

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key.toLowerCase() === 's') {
        event.preventDefault();
        triggerSkip();
      }
    };

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
      if (finishTimerRef.current) {
        window.clearTimeout(finishTimerRef.current);
        finishTimerRef.current = null;
      }
      try {
        video.pause();
      } catch {
        // no-op
      }
    };
  }, [activeSrc]);

  const triggerFinish = (persistSeen = true) => {
    if (finishTimerRef.current) return;
    if (persistSeen) {
      try {
        localStorage.setItem(INTRO_SEEN_KEY, 'true');
        localStorage.setItem(INTRO_VERSION_KEY, INTRO_VERSION);
      } catch {
        // no-op
      }
    }
    setIsFadingOut(true);
    finishTimerRef.current = window.setTimeout(() => {
      try {
        videoRef.current?.pause();
        if (videoRef.current) videoRef.current.currentTime = 0;
      } catch {
        // no-op
      }
      finishTimerRef.current = null;
      onFinish(persistSeen);
    }, FADE_OUT_MS);
  };

  const handleSkip = () => {
    triggerFinish();
  };

  const triggerSkip = () => {
    triggerFinish();
  };

  const handleEnded = () => {
    triggerFinish();
  };

  const handleError = () => {
    if (activeSrc < VIDEO_SRCS.length - 1) {
      setActiveSrc((prev) => prev + 1);
      setLoadError(false);
      return;
    }
    setLoadError(true);
    setNeedsManualPlay(false);
  };

  const handleManualPlay = async () => {
    const video = videoRef.current;
    if (!video) return;
    try {
      await video.play();
      setNeedsManualPlay(false);
    } catch {
      setLoadError(true);
    }
  };

  const handleContinueWithoutVideo = () => {
    // Do not persist seen on playback error so users can retry later.
    triggerFinish(false);
  };

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        background: '#000',
        opacity: isFadingOut ? 0 : 1,
        transform: isFadingOut ? 'scale(1.05)' : 'scale(1)',
        transition: `opacity ${FADE_OUT_MS}ms ease, transform ${FADE_OUT_MS + 200}ms ease`,
        overflow: 'hidden',
      }}
    >
      <video
        ref={videoRef}
        key={VIDEO_SRCS[activeSrc]}
        src={VIDEO_SRCS[activeSrc]}
        autoPlay
        muted
        playsInline
        preload="auto"
        onLoadedData={() => setLoadError(false)}
        onEnded={handleEnded}
        onError={handleError}
        style={{
          position: 'fixed',
          top: 0,
          left: 0,
          width: '100vw',
          height: '100vh',
          objectFit: 'cover',
          zIndex: 9999,
          background: '#000',
          filter: isFadingOut ? 'brightness(0.85) saturate(0.95)' : 'none',
          transition: `filter ${FADE_OUT_MS}ms ease`,
        }}
      />

      <button
        type="button"
        onClick={handleSkip}
        aria-label="Skip intro"
        style={{
          position: 'absolute',
          right: 20,
          bottom: 20,
          zIndex: 10000,
          padding: '10px 14px',
          borderRadius: 999,
          border: '1px solid rgba(255,255,255,0.18)',
          background: 'rgba(10, 14, 26, 0.45)',
          color: '#f8fafc',
          backdropFilter: 'blur(16px)',
          WebkitBackdropFilter: 'blur(16px)',
          boxShadow: '0 10px 24px rgba(0,0,0,0.22)',
          cursor: 'pointer',
          letterSpacing: '0.02em',
          transition: 'transform 180ms ease, background 180ms ease, border-color 180ms ease',
        }}
        onMouseEnter={(event) => {
          event.currentTarget.style.transform = 'translateY(-1px) scale(1.02)';
          event.currentTarget.style.background = 'rgba(18, 24, 42, 0.58)';
          event.currentTarget.style.borderColor = 'rgba(255,255,255,0.28)';
        }}
        onMouseLeave={(event) => {
          event.currentTarget.style.transform = 'translateY(0) scale(1)';
          event.currentTarget.style.background = 'rgba(10, 14, 26, 0.45)';
          event.currentTarget.style.borderColor = 'rgba(255,255,255,0.18)';
        }}
      >
        Skip
      </button>

      {needsManualPlay && !loadError && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 10001,
            display: 'grid',
            placeItems: 'center',
            pointerEvents: 'none',
          }}
        >
          <button
            type="button"
            onClick={handleManualPlay}
            style={{
              pointerEvents: 'auto',
              padding: '12px 18px',
              borderRadius: 999,
              border: '1px solid rgba(255,255,255,0.24)',
              background: 'rgba(8, 12, 22, 0.65)',
              color: '#f8fafc',
              fontSize: 14,
              cursor: 'pointer',
            }}
          >
            Tap to Play Intro
          </button>
        </div>
      )}

      {loadError && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            zIndex: 10001,
            display: 'grid',
            placeItems: 'center',
            background: 'rgba(0,0,0,0.35)',
            padding: 20,
          }}
        >
          <div
            style={{
              width: 'min(460px, 92vw)',
              borderRadius: 16,
              border: '1px solid rgba(255,255,255,0.16)',
              background: 'rgba(8,12,22,0.85)',
              padding: 18,
              color: '#e2e8f0',
              textAlign: 'center',
            }}
          >
            <div style={{ marginBottom: 10, fontWeight: 700 }}>Intro video could not be played.</div>
            <div style={{ marginBottom: 14, fontSize: 13, color: '#cbd5e1' }}>
              You can continue to the app, then retry the intro after replacing the MP4 with a browser-compatible encoding.
            </div>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 10 }}>
              <button
                type="button"
                onClick={handleManualPlay}
                style={{
                  padding: '9px 14px',
                  borderRadius: 10,
                  border: '1px solid rgba(255,255,255,0.24)',
                  background: 'rgba(15, 23, 42, 0.65)',
                  color: '#f8fafc',
                  cursor: 'pointer',
                }}
              >
                Retry
              </button>
              <button
                type="button"
                onClick={handleContinueWithoutVideo}
                style={{
                  padding: '9px 14px',
                  borderRadius: 10,
                  border: '1px solid rgba(255,255,255,0.24)',
                  background: '#1d4ed8',
                  color: '#fff',
                  cursor: 'pointer',
                }}
              >
                Continue
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}