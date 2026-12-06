# MonArgent

Application web (PWA) pour gérer son argent au quotidien, pensée pour iPhone et 100 % hors ligne.

## Fonctionnalités

- **Dépenses, revenus et virements** entre comptes, classés par catégorie.
- **Plusieurs comptes** (compte courant, livret, compte joint…) avec solde initial.
- **Catégories par défaut** modifiables, et création de nouvelles catégories (icône, couleur).
- **Opérations automatiques** (hebdomadaires, mensuelles, trimestrielles, annuelles) : elles sont ajoutées toutes seules à leur date, à l'ouverture de l'application.
- **Solde mensuel** : revenus − dépenses du mois, avec indication « dans le positif / dans le négatif ».
- **Graphiques** : répartition des dépenses par catégorie et évolution sur 6 mois.
- **Export CSV** des opérations (compatible Excel / Numbers), **sauvegarde complète JSON** et **import** (CSV ou JSON) pour restaurer.

## Données

Tout est stocké **uniquement sur l'appareil** (IndexedDB, avec copie dans localStorage). Rien n'est envoyé sur Internet.
Pense à exporter une sauvegarde régulièrement : l'application le rappelle après 30 jours.

- *CSV* : lisible dans un tableur, réimportable (recrée comptes et catégories par leur nom).
- *JSON* : sauvegarde complète (comptes avec soldes initiaux, catégories, opérations automatiques). C'est le format à utiliser pour restaurer l'application à l'identique.

## Installation sur iPhone

1. Ouvrir l'adresse du site dans **Safari**.
2. Bouton **Partager** › **Sur l'écran d'accueil**.
3. Lancer MonArgent depuis l'icône : l'application fonctionne ensuite sans connexion.

## Technique

HTML, CSS et JavaScript sans dépendance ni étape de build : `index.html`, `styles.css`, `app.js`, un service worker (`sw.js`) pour le hors ligne et un manifeste.

Tester en local :

```sh
python3 -m http.server 8000
# puis ouvrir http://localhost:8000
```

Pour publier une nouvelle version, incrémenter `CACHE` dans `sw.js`.
