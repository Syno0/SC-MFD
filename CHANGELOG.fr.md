# Journal des modifications

[English](CHANGELOG.md) · **Français**

Changements depuis la version 0.4.0. Les installeurs sont sur la [page des releases](https://github.com/Syno0/SC-MFD/releases).

## 0.6.0 (30/12/2026)

### Ajouté
- Onglet **Carte** : une carte 3D de Stanton, Pyro et Nyx, jusqu'à chaque planète, lune et avant-poste. Elle montre où vous êtes, suit vos sauts quantiques en direct et place les objectifs de contrat quand le jeu donne leurs coordonnées. Elle zoome sur vous à l'entrée en jeu.
- **Jump points :** un effet de tunnel, avec des ouvertures lumineuses tout autour de l'écran, pendant le passage entre deux systèmes, à la couleur du système quitté, qui passe lentement à mi-parcours à celle du système d'arrivée. Il indique le trajet, un compte à rebours jusqu'à la sortie et le carburant quantique consommé. La carte vous montre passer d'un système à l'autre.
- Tuiles **Position** et **Sauts quantiques** : le lieu actuel, et les derniers sauts avec distance et durée.

### Modifié
- Le départ d'un saut quantique ouvre maintenant l'onglet **Carte** au lieu de Pilotage, avec votre route en vert, puis revient à Pilotage à la fin du saut. Désactivable dans les Paramètres.
- La tuile **Navigation quantique** a maintenant le même design et les mêmes infos que la popup de saut quantique. La popup n'apparaît que sur les onglets sans cette tuile.
- La popup de saut quantique reprend les couleurs et le style des tuiles.

## 0.5.5 (29/12/2026)

### Ajouté
- **Popup de saut quantique :** elle se redimensionne en tirant un de ses coins. Sa taille est enregistrée avec sa position.

### Modifié
- Nouveau design de la popup de saut quantique, avec une ligne de trajet qui montre l'avancement du vaisseau, la vitesse et la distance restante. Le texte grandit avec la popup, et la présentation s'adapte aux formes larges, hautes ou petites.

### Corrigé
- L'hydratation et la nutrition correspondent maintenant au pourcentage affiché en jeu. Elles pouvaient indiquer 1 % de trop.

## 0.5.4 (29/12/2026)

### Ajouté
- **Popup de saut quantique :** elle se déplace au doigt n'importe où sur l'écran. Sa position est enregistrée.

## 0.5.3 (29/12/2026)

### Corrigé
- En s'installant à un poste, le vrai nom du constructeur s'affiche : « Drake Vulture » au lieu de « DRAK Vulture ». C'est valable pour tous les constructeurs.
- Le nom complet de la variante ou de l'édition est maintenant reconnu pour tous les constructeurs, par exemple « Drake Cutlass Red ». Cela ne marchait que pour les vaisseaux RSI.

## 0.5.2 (29/12/2026)

### Modifié
- Le bouton de mise à jour est maintenant orange au lieu de vert, pour mieux ressortir dans l'en-tête.

## 0.5.1 (29/12/2026)

### Ajouté
- La version installée s'affiche dans les Paramètres. Si l'appli et le pont auquel elle est connectée n'ont pas la même version, les deux s'affichent en orange.

### Modifié
- SC MFD cherche une nouvelle version sur GitHub toutes les heures, au lieu d'une fois par jour.

### Corrigé
- Le bouton de mise à jour compare maintenant la version de l'appli elle-même. Il pouvait rester masqué quand l'appli était connectée à un pont plus récent, lancé depuis le code source.

## 0.5.0 (29/12/2026)

### Ajouté
- **Filtres des journaux :** un engrenage sur le Journal et le Journal de combat permet de choisir les types d'événements à afficher. Chaque journal garde ses propres réglages, et les événements récents masqués réapparaissent quand on les affiche de nouveau.
- **Atterrissage :** toucher Train ou VTOL pour les changer.
- **Portes :** toucher pour ouvrir ou fermer, verrouiller ou déverrouiller toutes les portes.

### Modifié
- Les cases d'Atterrissage sont plus grandes et côte à côte, donc plus faciles à toucher.
- CrimeStat remplace Poste dans l'onglet Personnage, à la même place et à la même taille. Les dispositions enregistrées sont mises à jour une seule fois ; le reste est conservé.

### Corrigé
- En s'installant à un poste, le nom complet du vaisseau et le poste s'affichent : « RSI Constellation Andromeda / Pilote » au lieu de « RSI Constellation GS Pilot ».
- Le faux « Mode minage » n'apparaît plus pendant le chargement d'un vaisseau.

### Problèmes connus
- Les portes n'ont pas réagi lors du test en jeu sur un Constellation Andromeda, même avec le raccourci du jeu. Cela ressemble à un bug du jeu.
