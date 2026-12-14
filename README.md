# DSN230 - Projet Final
![Image de Zachary devant Big Brother](./docs/images/aurafarming.jpg)
Dépôt de l'expérience interactive bâti dans le cours DSN-230 du programme de Baccalauréat en Design UX à l'École de Technologie Supérieure (ÉTS).

Ce projet consiste à présenter une oeuvre interactive ayant comme prérequis une entrée, sortie et traitement effectué par un microcontrolleur.

## Coéquipiers
- Laurian Delauney
- Zachary Courchesne
- Éloïse Marcellus Clapin
- Jean-Marc Bouchard

## Structure du dépôt

| Chemin | Qu'est-ce qui à la-dedans? |
|------|--------------|
| `web/` | Serveur Web, crée avec Vite+React |
| `tools/camera` | Serveur de *Computer Vision*. `web/scripts/camera.mjs` démarre `server.py` d'ici. |
| `tools/blender/` | Les scripts et le processus pour créer l'oeuil en 3D |
| `firmware/touch_sensor/` | Code Arduino pour le toucher de l'oeuil |
| `docs/` | Notes d'architectures, diagrammes de conception, etc. |

## Démarrage rapide

Pour démarrer le projet, il faut avoir ces dépendances:

- Python 3.12+ [Lien de téléchargement](https://www.python.org/downloads/), choisis ton OS
- Docker ([Optionnel, surtout pour MacOS et Windows](https://www.docker.com/products/docker-desktop/))
- Node.js 26.x+ [Lien de téléchargement](https://nodejs.org/en/download)
- Une caméra (Interne ou USB)

> [!NOTE]
Pour les utilisateurs sur MacOS et Windows, pour l'installation de Node.js, utilisez "Or Get a prebuilt Node.js for...". ![Screenshot d'ou appuyer pour le téléchargement](/docs/images/screens/nodeinstall.png)


Ensuite, dans `terminal` ou `powershell`, déplacez vous dans le dossier du dépot et faites:

```bash
cd web && npm install
```
Après l'installation, vous pouvez maintenant démarrer les serveurs sur deux terminaux différents, dans le dossier `/web`:
```bash
npm run camera
```

```bash
npm run dev
```

Normalement, ouvrez votre navigateur sur `http:/localhost:8787` pour voir la caméra seule, ou `http://localhost:5173` pour le projet entier avec l'oeuil.

La première écran sera de définir le cadre du projet. Cette phase est requise pour projeter l'oeuil sur une plus petite toile. Le texte et les informations seront centrés sur ce cadre. Ensuite, le projet démarreras automatiquement. Pour modifier ou éditer les variables du projet, un panneau administrateur est caché avec un bouton en bas a gauche, écris `ADMIN` transparent.

> [!NOTE]
Utilisateurs de Windows : Utilisez Powershell, pas cmd.

Ces instructions sont pour démarrer le projet dans son ensemble. Il est recommandé d'avoir Arduino IDE ou VS Code pour la modification du code arduino et web, et la compilation de certains de ces projet requièrent d'autre dépendances.

## Documentation du projet

- [Compilation avancé (Compilation du Rig, projet Adafruit, etc.)](./docs/README.md)
- [Difficultés encontrés durant le projet](./docs/DIFFICULTES.md)
- [Évolution du projet](./docs/EVOLUTION.md)
- [Utilisation de l'IA](./docs/USAGE_IA.md)
