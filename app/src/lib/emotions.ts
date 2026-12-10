// Blendshapes MediaPipe (52 valeurs 0..1) -> émotions de base.
// Pas de modèle appris: des règles simples sur les muscles du visage (FACS).
// Ça suffit pour une démo; la calibration "neutre" enlève le visage au repos.

export type Blendshapes = Record<string, number>

export const EMOTIONS = [
  { id: 'joie', label: 'Joie', color: 'var(--success)' },
  { id: 'surprise', label: 'Surprise', color: 'var(--secondary)' },
  { id: 'tristesse', label: 'Tristesse', color: 'var(--rare)' },
  { id: 'colere', label: 'Colère', color: 'var(--primary)' },
  { id: 'degout', label: 'Dégoût', color: 'var(--legendary)' },
  { id: 'neutre', label: 'Neutre', color: 'var(--common)' },
] as const

export type EmotionId = (typeof EMOTIONS)[number]['id']
export type EmotionScores = Record<EmotionId, number>

const clamp = (v: number) => Math.min(1, Math.max(0, v))

/** Moyenne gauche/droite d'un blendshape symétrique. */
function lr(b: Blendshapes, name: string) {
  return ((b[`${name}Left`] ?? 0) + (b[`${name}Right`] ?? 0)) / 2
}

/** Soustrait la pose de repos (calibration) et remet à l'échelle. */
export function relativeTo(b: Blendshapes, base: Blendshapes | null): Blendshapes {
  if (!base) return b
  const out: Blendshapes = {}
  for (const k in b) {
    const r = base[k] ?? 0
    out[k] = clamp((b[k] - r) / Math.max(0.15, 1 - r))
  }
  return out
}

export function scoreEmotions(b: Blendshapes, gain = 1): EmotionScores {
  const smile = lr(b, 'mouthSmile')
  const frown = lr(b, 'mouthFrown')
  const browDown = lr(b, 'browDown')
  const browOuterUp = lr(b, 'browOuterUp')
  const browInnerUp = b.browInnerUp ?? 0
  const eyeWide = lr(b, 'eyeWide')
  const eyeSquint = lr(b, 'eyeSquint')
  const cheekSquint = lr(b, 'cheekSquint')
  const sneer = lr(b, 'noseSneer')
  const upperUp = lr(b, 'mouthUpperUp')
  const press = lr(b, 'mouthPress')
  const jawOpen = b.jawOpen ?? 0

  const g = (v: number) => clamp(v * gain)

  const joie = g(smile * 1.3 + cheekSquint * 0.3)
  const surprise = g(
    (eyeWide * 0.9 + jawOpen * 0.7 + browInnerUp * 0.4 + browOuterUp * 0.5) * 0.8 - smile * 0.6,
  )
  const tristesse = g(frown * 1.4 + browInnerUp * 0.6 * (1 - jawOpen) - smile - browOuterUp * 0.3)
  const colere = g(browDown * 1.2 + press * 0.4 + eyeSquint * 0.2 - smile * 0.8)
  const degout = g(sneer * 1.4 + upperUp * 0.6 - smile * 0.5)

  const strongest = Math.max(joie, surprise, tristesse, colere, degout)
  const neutre = clamp(1 - strongest * 1.6)

  return { joie, surprise, tristesse, colere, degout, neutre }
}

export function dominant(s: EmotionScores): EmotionId {
  let best: EmotionId = 'neutre'
  for (const e of EMOTIONS) if (s[e.id] > s[best]) best = e.id
  return best
}

/** Lissage exponentiel pour éviter le scintillement. alpha = part de la nouvelle valeur. */
export function smooth(prev: EmotionScores | null, next: EmotionScores, alpha: number): EmotionScores {
  if (!prev) return next
  const out = { ...next }
  for (const e of EMOTIONS) out[e.id] = prev[e.id] + (next[e.id] - prev[e.id]) * alpha
  return out
}
