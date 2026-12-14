# Difficultés encontrés

## Partie Interface Web

### Rendu de l'oeuil avec WEBGPU

Notre équipe à passé beaucoup trop de temps à essayer de créer un rendu fidèle pour notre oeuil, ainsi que la peau avoisinante de l'oeuil. Ce travail à commencé lorsque nous avions commencé le projet sur une ancienne base d'un de mes autres projets utilisant *Three.js* . Le résultat était plutôt faible en qualité lorsqu'il était rendu avec WebGL/OpenGL. Les réflections ne fonctionnaient pas, les textures se compressaient automatiquement, et la performance était faible (ce qui était peu notre problème mais à noter).

Nous avons donc entamé un travail de collaboration, Jean-Marc et Laurian, afin de créer un visuel convaincant pour l'oeuil avec les limitations du web. Nous avons commencé par utiliser WebGPU au lieu de WebGL pour le rendu web. Ce nouveau moteur de rendu permet plus de performances tirés pour de meilleurs résultats. Ensuite, Laurian à créé une texture de peau pour le modèle, avec Blender et Cycles, qui a été traduite pour le web avec l'aide de L'IA (Claude Code - Opus 5.5).

### Rendu de l'oeuil tout court

Au début de cet idée, nous voulions utiliser l'oeuil d'Éloise pour le projet et simplement utiliser de vrais images. cependant, durant la création, plusieurs cas d'usages sont ressortis comme étant problématiques avec l'oeuil, la quantité d'images est devenu énorme à prendre. De multiples états signifiait soit un travail en amont d'édition vidéo en direct, ou plus de contenu vidéo. l'équipe avait une difficulté avec ces principes, et Après avoir vu un oeuil en 3D pour la première fois la semaine suivante, nous avons donc commencé le développement du projet avec l'oeuil en 3D.

### Définition du concept et illustration des démarches

Notre concept se fie sur les interactions des gens autour de l'oeuil, et les choix de design que nous avions fait sont concentrés autour du minimalisme, modernisme militaire. Ce qui veux dire que l'ornamentation est minimale et limité. Nous ne voulions pas écrire directement les instructions à l'utilisateur, et ne rien écrire à prouvé dans nos tests initiaux que les utilisateurs ne peuvent deviner les interactions possible avec l'oeuil, surtout qu'ils sont limités. Nous avons donc ajouté, à la dernière minute, de l'iconographie en bas de l'oeuil invitant les gens a toucher, envoyer un doigt d'honneur ou bien saluer l'oeuil. Lors de l'évènement, la réaction face à ces icônes ont permis à la majorité des invités de l'évènement d'explorer toutes les fonctionnalités du projet.

Si nous avions a refaire cette partie, nous intègrerions cet iconographie dans un libellé semblabe au Cartel, afin de ne pas polluer l'espace du projet avec l'iconographie d'utilisation.

## Partie *Computer Vision* - Détection humaine

### Détection faciale instable en milieu sombre

La détection faciale était sensé être utlisé d'avantage dans le projet, notamment les émotions des personnes regardant l'oeuil avait été planifié d'être enregistré également. Malheureusement, nous sommes limités par les performances des outils qu'on utilise. Les problèmes mentionnés suivant sont en partie causés par des biais algorithmiques, ainsi qu'un environnement non-optimal. Il ne m'est pas possible de définir le ratio de chacun.

- La détection de l'ouverture des yeux était moins fiable chez les participants d'origine asiatique. Nous avons gardé cet aspect mais l'avons dissimulé plus (le projet fonctionne sans détecter les yeux du participant).
- La détection d'émotion semblait être sensible et assumais la colère chez beaucoup de participant, dont des étudiants fatigués et des personnes plus agés. Notre hypothèse se base sur les rides qui pourraient influencer le résultat de la détection d'émotions. Nous avons enlevé cette partie du projet entièrement
- La détection d'appareils intelligents (téléphones) fonctionnes avec un algorithme de détection de formes, notamment les rectangles. Beaucoup d'éléments d'arrière plan sont donc considérés comme des téléphones. Nous avons donc forcé la détection à être un rectangle entre le torse et la tête du participant pour garder la fonctionnalité. 

Si nous avions a refaire cette partie, il serait important de reconsidérer le matériel utilisé pour le projet. Notre caméra de qualité 2K pourrait être amélioré, mais ce qui créerait un meilleur impact serait d'améliorer l'éclairage utilisé dans la zone de détection, Utiliser un système Kinect au lieu d'un système de caméras (ou en pair), ou une meilleure calibration du logiciel après nombreuses phases de test.

### Croisement de fonctionnalités - trop en même temps

Lors de nos tests initiaux, nous avions brainstormé pour plusieurs fonctionnalités et nous les avons tous implémenté autour de la machine à états générique du projet. Après de nombreux tests, beaucoup d'erreurs survenaient losque deux fonctionnalités se battaient pour un état. Il était donc difficile de planifier non seulement tout les états, mais également leur croisements. Nous avons donc décidé de limiter la quantité d'interactions et de manière plus importante, limiter l'écoute à une personne à la fois, pour éviter des croisements d'actions par deux personnes différentes.

Pour faire mieux, Plus de tests utilisateurs semble être la réponse ainsi qu'une meilleure planification logicielle. Considérant le but du cours n'est pas de concevoir une architecture logicielle, nous avons délaissé cette partie pour itérer rapidement.

## Partie *Cohésion d'équipe*

### 4 créatifs, 8 idées lancés, 16 arguments.

Notre équipe était vraiment motivé à réaliser ce projet. Lors de la phase d'idéation du projet, beaucoup d'entre-nous avions une multidude d'idées, qui ne fonctionnaient pas les unes avec les autres, et qui demandaient tous un niveau de complexité élevé. Merci a Zachary de prendre le taureau par les deux cornes et qui a gérer la phase d'idéation du projet pour qu'on converge vers une idée commune.

Je (Jean-Marc) ne changerais pas la phase d'idéation, car elle nous as permis d'explorer toute les possibilités en accordance avec nos intérêts et compétences.

### *Merger* notre travail ensemble - Git et Github

Une seule personne dans l'équipe était à l'aise avec Git et Github. Cela voulais dire qu'une seule personne connaissait les bonnes pratiques de Git et une seule personne les utilisait. Le reste de l'équipe ne faisait que **Push dans main**. Nous avions pas eu de problèmes avec ce fonctionnement, par contre Il va sans doute qu'a refaire le travail, je m'assurerais que l'équipe est complètement à l'aise avec Git et ses fonctions de base, tels que les *pull requests* et les *branches*.
