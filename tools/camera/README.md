# tools/camera — suivi des gens par caméra

Petit serveur Python: OpenCV repère les visages devant la caméra, choisit la personne
la plus proche et envoie à l'oeil où regarder, en WebSocket, dans le même JSON que le
pont ESP32 (`{"x", "y"}` entre -1 et 1). Personne → il envoie le centre.

## Pourquoi sur le PC et pas sur l'ESP32

L'ESP32 classique n'a pas d'hôte USB (il ne peut pas lire une webcam USB), il a
~520 Ko de RAM, et il est déjà occupé par le Bluetooth de la Wiimote. Un ESP32-S3
avec son propre module caméra peut faire une détection de visage basique, mais à
basse résolution et peu d'images/s. Le PC fait 18–20 images/s en 640×480 sans effort
(limité par la caméra, pas par le processeur).

## Installation (une fois)

Linux / macOS:

```bash
python3 -m venv tools/camera/.venv
tools/camera/.venv/bin/pip install -r tools/camera/requirements.txt
```

Windows (PowerShell, Python 3.10+):

```powershell
py -m venv tools\camera\.venv
tools\camera\.venv\Scripts\pip install -r tools\camera\requirements.txt
```

Optionnel, détection des yeux fermés (MediaPipe): voir `requirements-eyes.txt` (même chose
avec `Scripts\pip` sur Windows).

Les modèles sont dans le dépôt (OpenCV Zoo):

- `models/face_detection_yunet_2023mar.onnx` (YuNet, MIT): visages + 5 points (yeux,
  nez, bouche) qui donnent l'orientation de la tête → `looking`. S'il manque: détecteur
  Haar d'OpenCV (moins fiable, pas d'orientation).
- `models/object_detection_nanodet_2022nov.onnx` (NanoDet-Plus, Apache 2.0, 4 Mo):
  **personnes** (même de dos, de profil ou loin) et **téléphones**. Il tourne dans son
  propre fil (~35 ms par image) pour ne pas ralentir le suivi des visages. Source:
  https://huggingface.co/opencv/object_detection_nanodet

## Lancer

Partout (Linux, macOS, Windows), depuis `web/`:

```bash
npm run doctor                     # vérifie tout (Node, Python, MediaPipe, modèles, carte Adafruit)
npm run camera                     # trouve le Python de .venv tout seul
npm run camera -- --list           # lister les caméras (et celle choisie)
npm run camera -- --camera 1       # forcer une caméra
```

- Linux: la caméra USB est choisie automatiquement (la première qui n'est pas
  « Integrated »), sinon `--camera /dev/video2`.
- Windows / macOS: les caméras n'ont pas de nom accessible; le serveur essaie les numéros
  0 à 5 et prend le **dernier** trouvé (sur un portable, 0 est la webcam intégrée et la
  caméra USB vient après; sur un PC de bureau avec seulement la caméra USB, c'est 0).
  Vérifier avec `--list`, forcer avec `--camera N`. Windows ouvre la caméra en DirectShow.
- Si la caméra est débranchée, le serveur l'annonce (`cameraOk: false`): l'oeil passe en
  **Hors ligne** au lieu de rester figé sur la dernière image, et reprend quand elle revient.
- Aperçu annoté: http://localhost:8787/ — flux pour l'oeil: `ws://localhost:8787`.
- Dans l'admin, panneau **Comportement**: perception **Caméra** (par défaut). L'oeil se
  connecte au serveur tout seul. Pour vérifier en direct: `cd web && npm run fsm:camera`
  affiche les changements d'état dans le terminal.

## Ce que le serveur envoie (~30 fois/s)

`{"x", "y", "present", "count", "faces", "persons", "size", "looking", "phone", "wave"}`

- `present`: un visage **ou** une personne est suivi (relâché `--hold` s après sa disparition).
- `size`: largeur du visage / largeur de l'image (sans visage: estimée à 30 % de la
  largeur de la personne). L'oeil se réveille à 12 % (réglable: **Taille « proche »**),
  ou si quelqu'un le fixe 2 s de plus loin.
- `looking`: un visage est tourné vers la caméra (`--look-yaw`, `--look-pitch`).
- `phone`: quelqu'un tient un téléphone levé (`--phone-score`, voir « Téléphones » plus bas).
- `eyesClosed`, `blink`: les yeux de la personne suivie sont fermés (MediaPipe, optionnel).

`http://localhost:8787/face.jpg`: recadrage du visage suivi (256×256, en miroir), pour la
**Révélation** (le visage dans la pupille). L'oeil le demande ~10 fois/s pendant qu'on le
fixe; le serveur ne recadre que pendant ces demandes. La personne qui **regarde** l'oeil
est suivie en priorité (`--look-bonus`), c'est donc son visage qui apparaît.
L'affichage l'assombrit pour qu'il ait l'air d'être au fond de l'oeil (plus sombre, teinte
chaude de rétine, seul le centre éclairé; `web/src/three/RetinaFace.js`).

## Mémoire des personnes rencontrées

Le serveur reconnaît les visages (`people.py`, modèle SFace d'OpenCV Zoo,
`models/face_recognition_sface_2021dec.onnx`): une personne qui revient est la même. Un
visage inconnu devient une nouvelle personne après ~1 s de vue nette (assez grand, de face),
pour éviter les fantômes. Pour chacune: l'heure de la rencontre, le temps
passé, le nombre de visites (retour après 30 s d'absence). L'affichage y ajoute ce qu'elle a
fait (fixé l'oeil, touché, téléphone...) et en fait les fiches du mur autour de l'oeil.
**Aucune photo n'est gardée**: seulement le vecteur d'identité de SFace (128 nombres, pas une
image), pour reconnaître quelqu'un qui revient. Les fiches sont du texte seulement.

- `GET /people.json`, `POST /people/clear` (oublier tout le monde).
- **En mémoire seulement**: rien n'est écrit sur le disque; arrêter le serveur oublie tout.
  Prévoir un avis près de l'installation. `--no-people` désactive la mémoire.

## Doigt d'honneur

`hands_detect.py` (MediaPipe Hand Landmarker, `models/hand_landmarker.task`) cherche les
mains dans le haut du corps de chaque personne (agrandi, pour voir plus loin, ~2–3 m) et
reconnaît le geste: majeur tendu, index, annulaire et auriculaire repliés. Champ
`middleFinger` dans chaque message; l'oeil doit le voir 0,5 s pour réagir: **Furieux** tant que le
doigt est levé (10 s max; toute la projection devient rouge, l'oeil fixe la personne et tremble),
puis **Offensé** (regard noir, se détourne 4 s). L'écran rouge se coupe dans l'admin, panneau
Projection. Même dépendance optionnelle que les yeux fermés
(`requirements-eyes.txt`); `--no-hands` désactive. L'aperçu dessine les mains (rouge = geste).

## Portée: 3 m maximum

Le serveur estime la distance de chacun d'après la taille de son visage (sans visage: d'après la
largeur de la personne, moins précis) et **ignore tout ce qui est au-delà de 3 m**: ces gens ne
sont pas suivis, ne « regardent » pas l'oeil, ne sont pas retenus sur le mur, et leurs téléphones
et leurs mains (doigt d'honneur) ne comptent pas.

- Réglage: admin, panneau Caméra, « Portée » (0,5 à 8 m), ou `--max-distance 3`.
- La distance dépend de l'objectif de la caméra. Par défaut elle suppose une webcam ordinaire
  (~70° de champ). **Sur place, calibrer une fois**: quelqu'un se tient à 3 m mesurés, seul, face
  à la caméra, pendant 1 s, puis « Calibrer : la personne suivie est à 3 m » (panneau Caméra).
  La distance estimée s'affiche sous « Personnes » (« ~2.9 m »). Le réglage est gardé pour cette
  caméra et renvoyé au serveur s'il redémarre.

## Téléphones: seulement ceux qu'on tient

NanoDet voit parfois un téléphone dans n'importe quel rectangle sombre (cadre, écran, boîte).
Le serveur ne garde donc qu'un téléphone:

1. **sur une personne**: son centre est dans la boîte d'une personne (un peu élargie, pour un
   bras tendu). Les cadres, écrans et objets posés sont ignorés;
2. **tenu levé**: dans les 60 % du haut de la personne (de la poitrine au visage), pas à la
   taille. Si la personne est coupée par le bas de l'image (proche de la caméra), toute hauteur
   compte;
3. **avec une main dessus** (au choix, **éteint par défaut**): un point d'une main MediaPipe touche
   le téléphone. Moins de fausses alertes, mais la main qui tient le téléphone est souvent à
   moitié cachée et peut être manquée. Interrupteur dans l'admin, panneau Caméra, ou
   `--phone-hand`. Sans MediaPipe, sans effet.

Dans l'aperçu, les téléphones écartés sont en gris avec la raison (`no person`, `too low`,
`no hand`). `--phone-anywhere` revient à l'ancien comportement (tous les téléphones).

## Capteur de toucher (Adafruit, USB)

Le serveur lit aussi le capteur de toucher sur le port série USB (`touch_serial.py`,
`pyserial`) et ajoute `"touch": true/false` à chaque message; l'oeil fait alors Sursaut /
Bouderie. Programme de la carte: `firmware/touch_sensor/touch_sensor.ino` (Circuit Playground Express, pastille A1;
version propre de `dump/envoie_CPX/`, qui marche aussi). La carte doit écrire une ligne par changement: `1` touché, `0` relâché (aussi
acceptés: `T1`/`T0`, `down`/`up`). Port trouvé tout seul (carte Adafruit, vendeur USB
0x239A), sinon `--touch-port COM3` (Windows) ou `/dev/ttyACM0` (Linux); `none` pour
désactiver. État: `status.json` → `touch`, `touchSensor`.

## Réglages utiles

| Option | Défaut | Effet |
|--------|--------|-------|
| `--hold` | 1.0 s | temps avant de revenir au centre quand la personne disparaît |
| `--smoothing` | 10 | lissage (1/s), plus haut = plus vif |
| `--stickiness` | 1.6 | garde la même personne tant qu'une autre n'est pas nettement plus proche |
| `--gain-x`, `--gain-y` | 1.0 | amplitude du regard |
| `--offset-y` | 0 | décale le regard vers le haut (+) ou le bas (−) selon la hauteur de la caméra |
| `--no-mirror` | (miroir) | par défaut l'image est inversée: la caméra fait face au public, comme l'oeil |
| `--look-yaw` | 0.25 | décalage max du nez (en écarts d'yeux) qui compte comme « regarde l'oeil » (~25°) |
| `--look-pitch` | 0.25 0.8 | position du nez entre les yeux (0) et la bouche (1) qui compte comme « regarde » |
| `--person-score` | 0.45 | confiance minimale pour une personne |
| `--phone-score` | 0.4 | confiance minimale pour un téléphone (plus haut = moins de fausses alertes) |
| `--max-distance` | 3.0 m | au-delà, les gens sont ignorés (visages, personnes, leurs téléphones et mains) |
| `--range-k` | ~0.114 | calibration de la distance (taille du visage × distance); plus simple: le bouton de l'admin |
| `--no-objects` | (activé) | désactiver la détection personnes + téléphones |
| `--host 0.0.0.0` | localhost | servir le réseau local (l'aperçu devient visible sur le réseau) |

## Limites

- `looking` mesure l'orientation de la **tête**, pas des yeux: quelqu'un qui garde la
  tête droite mais regarde ailleurs compte comme « regarde ». La caméra doit être placée
  près de l'oeil (écran / projection) pour que « vers la caméra » = « vers l'oeil ».
- Téléphone: détecté s'il est assez grand dans l'image (tenu levé, à 1–3 m). Un objet
  sombre et rectangulaire peut parfois passer pour un téléphone; l'oeil ne se cache
  que si le téléphone est vu **1 s sans interruption** (une seule image manquée et le compte
  repart à zéro; admin, panneau Comportement: « Téléphone vu sans interruption avant de se
  cacher »). Volontairement strict: mieux vaut rater un vrai téléphone qui clignote que se
  cacher pour rien.
- Les images ne sont jamais enregistrées sur disque (ni le flux, ni le recadrage du visage);
  l'aperçu et `/face.jpg` ne sont servis qu'en local par défaut.
