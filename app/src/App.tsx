import { DrawingUtils, FaceLandmarker } from '@mediapipe/tasks-vision'
import { useCallback, useEffect, useRef, useState } from 'react'
import {
  EMOTIONS,
  dominant,
  relativeTo,
  scoreEmotions,
  smooth,
  type Blendshapes,
  type EmotionScores,
} from './lib/emotions'
import { createFaceLandmarker } from './lib/faceTracker'
import { drawMask } from './lib/drawMask'

type Status = 'chargement' | 'camera' | 'pret' | 'erreur'
type View = 'masque' | 'camera'

const CALIBRATION_FRAMES = 30
// Yeux fermés: les deux paupières au-dessus du seuil pendant HOLD ms (un clignement dure ~150 ms)
const EYES_CLOSED_THRESHOLD = 0.5
const EYES_CLOSED_HOLD_MS = 300
const EYES_CLOSED_IMAGE = '/eyes-closed.png'
const DEFAULT_GAIN = 1.4
const DEFAULT_ALPHA = 0.35

let cameraQueue: Promise<unknown> = Promise.resolve()

function waitForFrame(video: HTMLVideoElement, timeoutMs: number) {
  return new Promise<void>((resolve, reject) => {
    if (video.readyState >= 2 && video.videoWidth > 0) return resolve()
    const done = () => {
      clearTimeout(t)
      video.removeEventListener('loadeddata', done)
      resolve()
    }
    const t = setTimeout(() => {
      video.removeEventListener('loadeddata', done)
      reject(new Error('le flux vidéo ne donne aucune image'))
    }, timeoutMs)
    video.addEventListener('loadeddata', done)
  })
}

export default function App() {
  const videoRef = useRef<HTMLVideoElement>(null)
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const landmarkerRef = useRef<FaceLandmarker | null>(null)

  // Réglages lus dans la boucle: refs pour ne pas relancer la boucle à chaque changement.
  const gainRef = useRef(DEFAULT_GAIN)
  const alphaRef = useRef(DEFAULT_ALPHA)
  const meshRef = useRef(true)
  const viewRef = useRef<View>('masque')
  const baselineRef = useRef<Blendshapes | null>(null)
  const calibRef = useRef<Blendshapes[] | null>(null)
  const latestRef = useRef<Blendshapes>({})
  const smoothRef = useRef<EmotionScores | null>(null)

  const [status, setStatus] = useState<Status>('chargement')
  const [error, setError] = useState('')
  const [delegate, setDelegate] = useState('')
  const [devices, setDevices] = useState<MediaDeviceInfo[]>([])
  const [deviceId, setDeviceId] = useState('')
  const [scores, setScores] = useState<EmotionScores | null>(null)
  const [blend, setBlend] = useState<Blendshapes>({})
  const [fps, setFps] = useState(0)
  const [faceFound, setFaceFound] = useState(false)
  const [camSlow, setCamSlow] = useState(false)
  const [eyesClosed, setEyesClosed] = useState(false)
  const [eyeLid, setEyeLid] = useState(0)
  const [imgMissing, setImgMissing] = useState(false)
  const [calibrating, setCalibrating] = useState(false)
  const [calibrated, setCalibrated] = useState(false)
  const [gain, setGain] = useState(DEFAULT_GAIN)
  const [alpha, setAlpha] = useState(DEFAULT_ALPHA)
  const [mesh, setMesh] = useState(true)
  const [view, setView] = useState<View>('masque')

  // 1. Modèle
  useEffect(() => {
    let cancelled = false
    createFaceLandmarker()
      .then(({ landmarker, delegate }) => {
        if (cancelled) return landmarker.close()
        landmarkerRef.current = landmarker
        setDelegate(delegate)
        setStatus('camera')
      })
      .catch((e) => {
        setError(`Modèle MediaPipe: ${e?.message ?? e}`)
        setStatus('erreur')
      })
    return () => {
      cancelled = true
      landmarkerRef.current?.close()
      landmarkerRef.current = null
    }
  }, [])

  // 2. Caméra
  useEffect(() => {
    if (status === 'chargement' || status === 'erreur') return
    const video = videoRef.current!
    let stream: MediaStream | null = null
    let cancelled = false
    const slow = setTimeout(() => setCamSlow(true), 4000)

    // Une seule ouverture à la fois: en dev, StrictMode lance cet effet deux fois et
    // Firefox coupe le 2e flux quand on arrête le 1er pendant qu'il s'ouvre.
    const run = cameraQueue.then(async () => {
      if (cancelled) return
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          video: { width: { ideal: 640 }, height: { ideal: 480 }, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) },
          audio: false,
        })
        if (cancelled) return s.getTracks().forEach((t) => t.stop())
        stream = s
        video.srcObject = s
        // play() peut rester en attente sans erreur (Firefox): on attend la 1re image.
        video.play().catch(() => {})
        await waitForFrame(video, 8000)
        if (cancelled) return
        const all = await navigator.mediaDevices.enumerateDevices()
        setDevices(all.filter((d) => d.kind === 'videoinput'))
        setStatus('pret')
      } catch (e) {
        if (cancelled) return
        const err = e as Error
        const why =
          err.name === 'NotAllowedError'
            ? 'accès refusé — autorisez la caméra dans la barre d’adresse puis rechargez'
            : err.name === 'NotReadableError'
              ? 'caméra déjà utilisée (tools/camera/server.py, autre onglet ?)'
              : err.name === 'NotFoundError'
                ? 'aucune caméra trouvée'
                : err.message
        setError(`Caméra: ${why}`)
        setStatus('erreur')
      } finally {
        clearTimeout(slow)
        setCamSlow(false)
      }
    })
    cameraQueue = run
    return () => {
      cancelled = true
      clearTimeout(slow)
      stream?.getTracks().forEach((t) => t.stop())
      video.srcObject = null
    }
    // status ne sert qu'à attendre le modèle; on ne relance que si la caméra change
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deviceId, status === 'chargement' || status === 'erreur'])

  // 3. Boucle de détection
  useEffect(() => {
    if (status !== 'pret') return
    const video = videoRef.current!
    const canvas = canvasRef.current!
    const ctx = canvas.getContext('2d')!
    const draw = new DrawingUtils(ctx)
    let raf = 0
    let lastVideoTime = -1
    let frames = 0
    let fpsT = performance.now()
    let closedSince: number | null = null

    const tick = () => {
      raf = requestAnimationFrame(tick)
      const lm = landmarkerRef.current
      if (!lm || video.readyState < 2 || video.currentTime === lastVideoTime) return
      lastVideoTime = video.currentTime

      if (canvas.width !== video.videoWidth) {
        canvas.width = video.videoWidth
        canvas.height = video.videoHeight
      }

      const res = lm.detectForVideo(video, performance.now())
      ctx.clearRect(0, 0, canvas.width, canvas.height)

      const face = res.faceLandmarks[0]
      const cats = res.faceBlendshapes[0]?.categories
      setFaceFound(!!face)

      // Paupières: valeurs brutes (pas la calibration), la plus ouverte des deux décide
      const lid = cats
        ? Math.min(
            cats.find((c) => c.categoryName === 'eyeBlinkLeft')?.score ?? 0,
            cats.find((c) => c.categoryName === 'eyeBlinkRight')?.score ?? 0,
          )
        : 0
      setEyeLid(lid)
      const t = performance.now()
      if (lid > EYES_CLOSED_THRESHOLD) closedSince ??= t
      else closedSince = null
      setEyesClosed(closedSince !== null && t - closedSince >= EYES_CLOSED_HOLD_MS)

      if (viewRef.current === 'masque') {
        drawMask(ctx, face, canvas.width, canvas.height, meshRef.current)
      } else if (face && meshRef.current) {
        draw.drawConnectors(face, FaceLandmarker.FACE_LANDMARKS_TESSELATION, {
          color: 'rgba(94,246,255,0.18)',
          lineWidth: 0.5,
        })
        for (const [set, color] of [
          [FaceLandmarker.FACE_LANDMARKS_LEFT_EYE, '#5ef6ff'],
          [FaceLandmarker.FACE_LANDMARKS_RIGHT_EYE, '#5ef6ff'],
          [FaceLandmarker.FACE_LANDMARKS_LEFT_EYEBROW, '#f75049'],
          [FaceLandmarker.FACE_LANDMARKS_RIGHT_EYEBROW, '#f75049'],
          [FaceLandmarker.FACE_LANDMARKS_LIPS, '#1ded83'],
          [FaceLandmarker.FACE_LANDMARKS_FACE_OVAL, 'rgba(255,255,255,0.4)'],
        ] as const) {
          draw.drawConnectors(face, set, { color, lineWidth: 1.5 })
        }
      }

      if (cats) {
        const raw: Blendshapes = {}
        for (const c of cats) raw[c.categoryName] = c.score
        latestRef.current = raw

        // Calibration: moyenne de N images de visage au repos
        if (calibRef.current) {
          calibRef.current.push(raw)
          if (calibRef.current.length >= CALIBRATION_FRAMES) {
            const base: Blendshapes = {}
            for (const k in raw)
              base[k] = calibRef.current.reduce((s, f) => s + (f[k] ?? 0), 0) / calibRef.current.length
            baselineRef.current = base
            calibRef.current = null
            setCalibrating(false)
            setCalibrated(true)
          }
        }

        const rel = relativeTo(raw, baselineRef.current)
        const next = scoreEmotions(rel, gainRef.current)
        smoothRef.current = smooth(smoothRef.current, next, alphaRef.current)
        setScores(smoothRef.current)
        setBlend(rel)
      } else {
        // Personne: on retombe doucement vers neutre
        const idle = { joie: 0, surprise: 0, tristesse: 0, colere: 0, degout: 0, neutre: 1 }
        smoothRef.current = smooth(smoothRef.current, idle, 0.1)
        setScores(smoothRef.current)
      }

      frames++
      const now = performance.now()
      if (now - fpsT > 500) {
        setFps(Math.round((frames * 1000) / (now - fpsT)))
        frames = 0
        fpsT = now
      }
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [status])

  const startCalibration = useCallback(() => {
    calibRef.current = []
    setCalibrating(true)
  }, [])
  const resetCalibration = useCallback(() => {
    baselineRef.current = null
    calibRef.current = null
    setCalibrating(false)
    setCalibrated(false)
  }, [])

  const top = scores ? dominant(scores) : 'neutre'
  const topInfo = EMOTIONS.find((e) => e.id === top)!
  const topBlend = Object.entries(blend)
    .filter(([k]) => k !== '_neutral')
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)

  return (
    <div className="bg-grid relative flex min-h-full flex-col gap-4 p-4 md:p-6">
      <header className="flex flex-wrap items-end justify-between gap-2 border-b border-primary/40 pb-3">
        <div>
          <p className="font-mono text-xs uppercase tracking-[0.3em] text-secondary">DSN230 // démo</p>
          <h1 className="font-sans text-2xl font-bold uppercase tracking-wider text-primary">
            Détection d'émotions
          </h1>
        </div>
        <div className="flex gap-4 font-mono text-xs uppercase text-common">
          <span>MediaPipe {delegate && `· ${delegate}`}</span>
          <span>{fps} i/s</span>
          <span className={faceFound ? 'text-success' : 'text-primary animate-blink'}>
            {faceFound ? '● visage' : '○ aucun visage'}
          </span>
        </div>
      </header>

      <main className="grid flex-1 gap-4 lg:grid-cols-[minmax(0,1fr)_22rem]">
        {/* Vidéo */}
        <section className="relative self-start overflow-hidden border border-secondary/40 bg-black">
          <div className="relative aspect-[4/3] w-full -scale-x-100">
            <video
              ref={videoRef}
              className={`absolute inset-0 h-full w-full object-cover ${view === 'masque' ? 'opacity-0' : ''}`}
              playsInline
              muted
            />
            <canvas ref={canvasRef} className="absolute inset-0 h-full w-full object-cover" />
          </div>
          <div className="scanlines absolute inset-0" />

          {status !== 'pret' && (
            <div className="absolute inset-0 grid place-items-center bg-background/80 p-6 text-center">
              {status === 'erreur' ? (
                <p className="max-w-md font-mono text-sm text-primary">{error}</p>
              ) : (
                <div className="flex flex-col gap-2">
                  <p className="animate-blink font-mono text-sm uppercase tracking-widest text-secondary">
                    {status === 'chargement' ? 'Chargement du modèle…' : 'Ouverture de la caméra…'}
                  </p>
                  {status === 'camera' && camSlow && (
                    <p className="font-mono text-xs text-common">
                      Une demande d’accès à la caméra attend peut-être dans la barre d’adresse.
                    </p>
                  )}
                </div>
              )}
            </div>
          )}

          {status === 'pret' && (
            <div className="absolute bottom-0 left-0 right-0 flex items-end justify-between bg-gradient-to-t from-background/90 to-transparent p-4">
              <div>
                <p className="font-mono text-xs uppercase tracking-widest text-common">émotion</p>
                <p
                  className="font-sans text-4xl font-black uppercase tracking-wider md:text-5xl"
                  style={{ color: topInfo.color }}
                >
                  {topInfo.label}
                </p>
              </div>
              <p className="font-mono text-3xl" style={{ color: topInfo.color }}>
                {Math.round((scores?.[top] ?? 0) * 100)}%
              </p>
            </div>
          )}
        </section>

        {/* Panneau */}
        <aside className="flex flex-col gap-4">
          <Panel title="Émotions">
            <ul className="flex flex-col gap-2">
              {EMOTIONS.map((e) => {
                const v = scores?.[e.id] ?? 0
                return (
                  <li key={e.id}>
                    <div className="flex justify-between font-mono text-xs uppercase">
                      <span style={{ color: e.id === top ? e.color : undefined }}>{e.label}</span>
                      <span className="text-common">{Math.round(v * 100)}</span>
                    </div>
                    <div className="h-2 bg-white/10">
                      <div className="h-full transition-[width] duration-75" style={{ width: `${v * 100}%`, background: e.color }} />
                    </div>
                  </li>
                )
              })}
            </ul>
          </Panel>

          <Panel title="Réglages">
            <div className="flex flex-col gap-3">
              <div className="flex gap-2">
                {(['masque', 'camera'] as const).map((v) => (
                  <Button
                    key={v}
                    variant={view === v ? 'solid' : 'ghost'}
                    onClick={() => ((viewRef.current = v), setView(v))}
                  >
                    {v === 'masque' ? 'Masque' : 'Caméra'}
                  </Button>
                ))}
              </div>
              <div className="flex gap-2">
                <Button onClick={startCalibration} disabled={status !== 'pret' || calibrating}>
                  {calibrating ? 'Gardez un visage neutre…' : calibrated ? 'Recalibrer neutre' : 'Calibrer neutre'}
                </Button>
                {calibrated && (
                  <Button onClick={resetCalibration} variant="ghost">
                    Effacer
                  </Button>
                )}
              </div>
              <Slider
                label="Sensibilité"
                min={0.5}
                max={3}
                step={0.1}
                value={gain}
                onChange={(v) => ((gainRef.current = v), setGain(v))}
              />
              <Slider
                label="Réactivité"
                min={0.05}
                max={1}
                step={0.05}
                value={alpha}
                onChange={(v) => ((alphaRef.current = v), setAlpha(v))}
              />
              <label className="flex items-center gap-2 font-mono text-xs uppercase">
                <input
                  type="checkbox"
                  checked={mesh}
                  onChange={(e) => ((meshRef.current = e.target.checked), setMesh(e.target.checked))}
                  className="accent-[var(--secondary)]"
                />
                Afficher le maillage
              </label>
              <div className="font-mono text-xs uppercase">
                <div className="flex justify-between">
                  <span className={eyesClosed ? 'text-accent' : undefined}>Paupières {eyesClosed && '· fermées'}</span>
                  <span className="text-common">{Math.round(eyeLid * 100)}</span>
                </div>
                <div className="relative h-2 bg-white/10">
                  <div className="h-full bg-accent" style={{ width: `${eyeLid * 100}%` }} />
                  <div className="absolute top-0 h-full w-px bg-foreground" style={{ left: `${EYES_CLOSED_THRESHOLD * 100}%` }} />
                </div>
              </div>
              {devices.length > 1 && (
                <select
                  value={deviceId}
                  onChange={(e) => setDeviceId(e.target.value)}
                  className="border border-secondary/40 bg-background p-1 font-mono text-xs"
                >
                  <option value="">Caméra par défaut</option>
                  {devices.map((d, i) => (
                    <option key={d.deviceId} value={d.deviceId}>
                      {d.label || `Caméra ${i + 1}`}
                    </option>
                  ))}
                </select>
              )}
            </div>
          </Panel>

          <Panel title="Blendshapes (top 10)">
            <ul className="flex flex-col gap-1 font-mono text-[11px]">
              {topBlend.map(([k, v]) => (
                <li key={k} className="grid grid-cols-[9rem_1fr_2rem] items-center gap-2">
                  <span className="truncate text-common">{k}</span>
                  <div className="h-1 bg-white/10">
                    <div className="h-full bg-accent" style={{ width: `${v * 100}%` }} />
                  </div>
                  <span className="text-right">{Math.round(v * 100)}</span>
                </li>
              ))}
              {topBlend.length === 0 && <li className="text-common">—</li>}
            </ul>
          </Panel>
        </aside>
      </main>

      {/* Image quand les yeux sont fermés */}
      <div
        className={`pointer-events-none fixed inset-0 z-50 grid place-items-center transition-all duration-200 ${
          eyesClosed ? 'scale-100 opacity-100' : 'scale-75 opacity-0'
        }`}
      >
        {imgMissing ? (
          <div className="border-2 border-accent bg-background/90 px-10 py-8 text-center">
            <p className="font-sans text-4xl font-black uppercase tracking-wider text-accent">Yeux fermés</p>
            <p className="mt-2 font-mono text-xs text-common">mettre une image dans app/public/eyes-closed.png</p>
          </div>
        ) : (
          <img
            src={EYES_CLOSED_IMAGE}
            alt="Yeux fermés"
            onError={() => setImgMissing(true)}
            className="max-h-[70vh] max-w-[70vw] object-contain drop-shadow-[0_0_30px_rgba(157,43,245,0.6)]"
          />
        )}
      </div>
    </div>
  )
}

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="border border-primary/40 bg-background/80 p-3">
      <h2 className="mb-3 font-sans text-xs font-bold uppercase tracking-[0.25em] text-primary">{title}</h2>
      {children}
    </section>
  )
}

function Button({
  variant = 'solid',
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'solid' | 'ghost' }) {
  return (
    <button
      {...props}
      className={`flex-1 border px-3 py-1.5 font-sans text-xs font-bold uppercase tracking-wider transition-colors disabled:opacity-50 ${
        variant === 'solid'
          ? 'border-secondary bg-secondary/15 text-secondary hover:bg-secondary/30'
          : 'border-common/40 text-common hover:border-primary hover:text-primary'
      }`}
    />
  )
}

function Slider({
  label,
  value,
  onChange,
  ...rest
}: { label: string; value: number; onChange: (v: number) => void; min: number; max: number; step: number }) {
  const pct = ((value - rest.min) / (rest.max - rest.min)) * 100
  return (
    <label className="flex flex-col gap-1 font-mono text-xs uppercase">
      <span className="flex justify-between">
        {label} <span className="text-secondary">{value.toFixed(2)}</span>
      </span>
      <input
        type="range"
        className="cyber-range"
        style={{ '--range-color': 'var(--secondary)', '--fill-percent': `${pct}%` } as React.CSSProperties}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        {...rest}
      />
    </label>
  )
}
