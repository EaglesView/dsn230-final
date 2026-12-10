# app — démo émotions (MediaPipe)

Page web qui lit la webcam, trouve le visage avec MediaPipe Face Landmarker et en
déduit une émotion de base: joie, surprise, tristesse, colère, dégoût, neutre.

## Lancer

```bash
cd app
npm install      # copie aussi le wasm MediaPipe dans public/mediapipe (postinstall)
npm run dev      # http://localhost:5173
```

Tout est local (wasm + `public/models/face_landmarker.task`): pas besoin d'Internet
une fois installé. La webcam ne peut pas être ouverte par deux programmes à la fois:
arrêter `tools/camera/server.py` avant.

## Comment ça marche

- MediaPipe donne 52 *blendshapes* (0..1): sourire, sourcils baissés, mâchoire
  ouverte, etc.
- `src/lib/emotions.ts` les combine avec des règles simples (pas de modèle appris).
  Ex. joie = sourire + joues; colère = sourcils baissés + lèvres pincées.
- **Calibrer neutre**: garder un visage au repos ~1 s; cette pose est soustraite
  ensuite. Ça aide beaucoup (chaque visage au repos est différent).
- **Sensibilité** multiplie les scores, **Réactivité** règle le lissage.

Les règles sont à ajuster à l'oeil: changer les coefficients dans `scoreEmotions()`.
