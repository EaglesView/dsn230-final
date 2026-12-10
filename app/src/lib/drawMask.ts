import { FaceLandmarker, type NormalizedLandmark } from '@mediapipe/tasks-vision'

// Masque d'ogre vert dessiné à partir des 478 points MediaPipe.
// Contours fermés (indices du maillage canonique): bas puis haut à l'envers.
const FACE_OVAL = [
  10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377, 152, 148, 176, 149,
  150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109,
]
const LEFT_EYE = [263, 249, 390, 373, 374, 380, 381, 382, 362, 398, 384, 385, 386, 387, 388, 466]
const RIGHT_EYE = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246]
const LIPS_OUTER = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
const LIPS_INNER = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191]
const LEFT_BROW = [276, 283, 282, 295, 285, 336, 296, 334, 293, 300]
const RIGHT_BROW = [46, 53, 52, 65, 55, 107, 66, 105, 63, 70]
const NOSE_TIP = 1
const NOSTRILS = [98, 327]
const IRIS = [468, 473] // centres d'iris (droit, gauche)

export const MASK_BG = '#0e0e17'

export function drawMask(
  ctx: CanvasRenderingContext2D,
  face: NormalizedLandmark[] | undefined,
  w: number,
  h: number,
  showMesh: boolean,
) {
  ctx.fillStyle = MASK_BG
  ctx.fillRect(0, 0, w, h)
  if (!face) return

  const P = (i: number) => [face[i].x * w, face[i].y * h] as const
  const path = (idx: number[]) => {
    const p = new Path2D()
    idx.forEach((i, n) => (n ? p.lineTo(...P(i)) : p.moveTo(...P(i))))
    p.closePath()
    return p
  }
  const dist = (a: number, b: number) => Math.hypot(P(a)[0] - P(b)[0], P(a)[1] - P(b)[1])

  const faceW = dist(234, 454) // tempe à tempe
  const [nx, ny] = P(NOSE_TIP)
  const oval = path(FACE_OVAL)

  // Peau: dégradé radial centré sur le nez (fausse lumière de face)
  ctx.save()
  ctx.shadowColor = 'rgba(140, 200, 40, 0.35)'
  ctx.shadowBlur = faceW * 0.25
  const skin = ctx.createRadialGradient(nx, ny - faceW * 0.15, faceW * 0.05, nx, ny, faceW * 0.75)
  skin.addColorStop(0, '#F5F5D5')
  skin.addColorStop(0.55, '#F5F5D5')
  skin.addColorStop(1, '#F5F5D5')
  ctx.fillStyle = skin
  ctx.fill(oval)
  ctx.restore()

  // Tout le reste reste à l'intérieur du visage
  ctx.save()
  ctx.clip(oval)

  if (showMesh) {
    ctx.strokeStyle = 'rgba(20, 40, 0, 0.18)'
    ctx.lineWidth = 0.6
    ctx.beginPath()
    for (const { start, end } of FaceLandmarker.FACE_LANDMARKS_TESSELATION) {
      ctx.moveTo(...P(start))
      ctx.lineTo(...P(end))
    }
    ctx.stroke()
  }

  // Sourcils: épais, vert foncé
  ctx.fillStyle = '#2c3f0c'
  ctx.strokeStyle = '#2c3f0c'
  ctx.lineJoin = 'round'
  ctx.lineWidth = faceW * 0.025
  for (const brow of [LEFT_BROW, RIGHT_BROW]) {
    const b = path(brow)
    ctx.fill(b)
    ctx.stroke(b)
  }

  // Narines
  ctx.fillStyle = 'rgba(30, 45, 5, 0.75)'
  for (const i of NOSTRILS) {
    const [x, y] = P(i)
    ctx.beginPath()
    ctx.ellipse(x, y, faceW * 0.022, faceW * 0.014, 0, 0, Math.PI * 2)
    ctx.fill()
  }

  // Lèvres puis bouche (trou)
  ctx.fillStyle = '#5b7a18'
  ctx.fill(path(LIPS_OUTER))
  ctx.fillStyle = '#120a06'
  ctx.fill(path(LIPS_INNER))

  // Yeux: trous noirs avec une petite pupille lumineuse (se ferment au clignement)
  for (const [eye, iris] of [
    [LEFT_EYE, IRIS[1]],
    [RIGHT_EYE, IRIS[0]],
  ] as const) {
    const e = path(eye)
    ctx.fillStyle = '#05040a'
    ctx.fill(e)
    ctx.save()
    ctx.clip(e)
    const [ix, iy] = P(iris)
    const r = faceW * 0.03
    const glow = ctx.createRadialGradient(ix, iy, 0, ix, iy, r)
    glow.addColorStop(0, 'rgba(255, 230, 140, 0.95)')
    glow.addColorStop(1, 'rgba(255, 200, 60, 0)')
    ctx.fillStyle = glow
    ctx.fillRect(ix - r, iy - r, r * 2, r * 2)
    ctx.restore()
    ctx.strokeStyle = '#2c3f0c'
    ctx.lineWidth = faceW * 0.008
    ctx.stroke(e)
  }

  ctx.restore()

  // Contour du masque
  ctx.strokeStyle = '#2c3f0c'
  ctx.lineWidth = faceW * 0.01
  ctx.stroke(oval)
}
