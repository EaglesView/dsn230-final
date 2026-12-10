import { FaceLandmarker, FilesetResolver } from '@mediapipe/tasks-vision'

// Tout est servi depuis public/ (wasm copié au postinstall, modèle dans le dépôt):
// la démo marche sans Internet, ce qui compte pour l'installation.
const WASM = '/mediapipe/wasm'
const MODEL = '/models/face_landmarker.task'

export async function createFaceLandmarker(): Promise<{ landmarker: FaceLandmarker; delegate: 'GPU' | 'CPU' }> {
  const fileset = await FilesetResolver.forVisionTasks(WASM)
  for (const delegate of ['GPU', 'CPU'] as const) {
    try {
      const landmarker = await FaceLandmarker.createFromOptions(fileset, {
        baseOptions: { modelAssetPath: MODEL, delegate },
        runningMode: 'VIDEO',
        numFaces: 1,
        outputFaceBlendshapes: true,
      })
      return { landmarker, delegate }
    } catch (err) {
      if (delegate === 'CPU') throw err
      console.warn('MediaPipe: GPU indisponible, passage au CPU', err)
    }
  }
  throw new Error('unreachable')
}
