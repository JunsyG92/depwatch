# DepWatch

Application de bureau (macOS, Windows, Linux) pour avoir **en un raccourci clavier** l'état de santé de vos applications :
dépendances, versions de runtime/framework et failles CVE de vos dépôts GitHub et GitLab, regroupés par organisation / client.

## Fonctionnalités

- **Organisations / clients** : créez autant d'organisations que nécessaire (simple nom), renommez-les, supprimez-les.
- **Projets** : à l'intérieur d'une organisation, regroupez vos dépôts par projet nommé (ex. « Site e-commerce » = front + API +
  admin) ; santé agrégée par projet, synchro par projet, dépôt déplaçable d'un projet à l'autre. Supprimer un projet garde
  ses dépôts (« Sans projet »).
- **Import en masse** (bouton « Importer ») : listez tous les dépôts d'une organisation / d'un utilisateur GitHub ou d'un groupe
  GitLab (sous-groupes inclus), filtrez, cochez (tout sélectionner, archivés et forks masquables, dépôts déjà suivis
  signalés), ou collez une liste d'URL ; le tout peut être rangé dans un projet existant ou nouveau. Les dépôts privés
  apparaissent avec un jeton enregistré pour le serveur. Les dépôts sont ensuite synchronisés en file d'attente (2 à la fois).
- **Dépôts GitHub / GitLab** ajoutés à la main (URL https ou SSH, GitLab auto-hébergé pris en charge), avec **choix de la
  branche suivie** (liste des branches chargée depuis le dépôt ; vide = branche par défaut).
- **Analyses automatiques planifiées** : vous choisissez les **jours** de la semaine et une ou plusieurs **heures** (préréglages :
  tous les jours, jours ouvrés, deux fois par jour, lundi matin), avec en option une analyse au lancement de l'application ;
  rattrapage unique si l'ordinateur était éteint. Bouton **« Pull maintenant »** par dépôt ou global, **date du dernier pull**
  et du commit analysé.
- **Dépendances** : version actuelle (lockfile, ou version fixée, ou borne basse de la contrainte), **dernière version
  disponible** et écart (correctif / mineure / majeure), dépendances directes et transitives.
- **Runtimes et frameworks** : Node.js, PHP, Python, Java, Go, Ruby, .NET, Rust (+ React, Angular, Vue, Next, Laravel,
  Symfony, Django, Spring Boot, Rails…) avec **date de fin de support** et dernière version (endoflife.date).
- **Veille CVE** : chaque analyse interroge OSV.dev (GitHub Security Advisories, NVD, PyPA, RustSec, Go…) ; gravité,
  score CVSS, version corrigée ; **une seule notification récapitulative par synchronisation** quand de nouvelles failles apparaissent (seuil de gravité
  réglable, failles confirmées uniquement).
- **Rapport PDF pour la direction** (bouton « Rapport PDF » sur un client, un projet ou un seul dépôt) : document A4 pour des lecteurs non
  techniques : niveau de risque global (faible → critique), score, graphiques (répartition de la santé, failles par gravité,
  évolution), « ce que cela signifie pour votre activité », actions recommandées avec délais indicatifs, état de chaque
  application en feux tricolores, calendrier de fin de support, glossaire ; annexe technique en option. Généré localement
  (aucune donnée envoyée), le nom du préparateur est mémorisé.
- **Recherche** : barre en haut (`Ctrl/⌘ + K`) pour retrouver un dépôt par nom, projet, client, branche, runtime ou framework.
- **Analytics par client et par projet** : santé moyenne, failles par gravité, dépendances à mettre à jour, fins de vie,
  pulls en retard, évolution sur 30 jours (historique quotidien), dépôts à traiter en priorité, tableau comparatif par projet.
- **Déploiement via GitHub Actions** : onglet « Déploiement » d'un dépôt GitHub : choix du workflow (ceux qui ont
  `workflow_dispatch`), de la branche ou du tag, saisie des paramètres du workflow, confirmation explicite, puis suivi des
  dernières exécutions. Jeton requis : « Actions : Read and write » (fine-grained) ou portée `repo` (classique).
- **Score de santé** par dépôt (failles, runtimes en fin de vie, retard de versions majeures) et vue d'ensemble.
- **Raccourci global** (par défaut `Ctrl+Alt+D` / `⌘⌥D`, modifiable) pour afficher/masquer la fenêtre ; `Échap` la masque.
  L'app reste dans la barre des menus / zone de notification pour continuer la veille.

### Écosystèmes lus

| Écosystème | Manifestes | Lockfiles | Runtime |
|---|---|---|---|
| npm | package.json | package-lock, npm-shrinkwrap, yarn.lock (v1 et berry), pnpm-lock | engines, volta, .nvmrc, .node-version |
| Composer | composer.json | composer.lock | require.php, config.platform.php |
| Python | requirements*.txt, pyproject.toml (PEP 621, Poetry), Pipfile | poetry.lock, uv.lock, pdm.lock, Pipfile.lock | requires-python, .python-version, runtime.txt |
| Maven / Gradle | pom.xml (parent, propriétés, BOM résolus), build.gradle(.kts), libs.versions.toml | — | java.version, maven.compiler.*, toolchain |
| Go | go.mod | (indirect) | go / toolchain |
| Ruby | Gemfile | Gemfile.lock | .ruby-version, ruby "x" |
| Rust | Cargo.toml | Cargo.lock | rust-version, rust-toolchain |
| .NET | *.csproj, Directory.Packages.props | — | TargetFramework, global.json |

Les images `FROM` des Dockerfile et `.tool-versions` / `mise.toml` sont aussi lues pour les versions de runtime.

Sans lockfile, la version utilisée est la borne basse de la contrainte (marquée « ≈ ») : les failles trouvées sont alors
affichées comme **possibles** et n'entrent pas dans le score.

## Confidentialité

- Seuls les **fichiers de dépendances** sont récupérés (clone partiel, superficiel et « sparse » : pas le code source).
- Seuls les noms et versions des paquets sont envoyés aux registres publics, à OSV.dev et à endoflife.date.
- Les jetons d'accès sont chiffrés avec le trousseau du système (Keychain, DPAPI, libsecret) et ne sont jamais exposés à
  l'interface ; ils sont transmis à git par variables d'environnement (pas en ligne de commande).

## Prérequis

- **Git ≥ 2.31** installé et dans le `PATH`.
- Dépôts privés : un jeton en lecture (GitHub : fine-grained token « Contents: Read-only » ; GitLab : `read_repository`)
  à saisir dans **Réglages › Jetons d'accès** (ou directement dans la fenêtre d'ajout du dépôt), ou une URL SSH avec votre agent SSH.

## Installation

Les binaires sont produits par la CI GitHub Actions (onglet *Actions* › artefacts, ou *Releases* pour un tag `v*`) :
`.dmg` (macOS arm64/x64), `.exe` (Windows), `.AppImage` / `.deb` (Linux).

Le build macOS n'est pas signé : au premier lancement, clic droit sur l'app › **Ouvrir**.

## Développement

```bash
npm install
npm run dev          # app en mode développement
npm run check        # typage + tests unitaires
npm run scan -- https://github.com/organisation/projet [branche]   # analyse en ligne de commande
npm run dist         # paquet pour la plateforme courante (dist/)
npm run build && xvfb-run -a -s "-screen 0 1600x1000x24" npm run e2e -- https://github.com/expressjs/express
```

Organisation du code :

- `src/main/core/` — moteur sans Electron : `parsers/` (manifestes et lockfiles), `registries.ts` (dernières versions),
  `osv.ts` + `cvss.ts` (failles), `eol.ts` (fin de vie), `maven.ts` (parents / BOM), `git.ts` (clone partiel), `analyze.ts`.
- `src/main/` — `service.ts` (organisations, dépôts, file de synchro), `scheduler.ts` (pull quotidien), `store.ts`
  (JSON dans le dossier utilisateur), `secrets.ts` (jetons chiffrés), `index.ts` (fenêtre, tray, raccourci, IPC).
- `src/preload/` — pont `window.depwatch` (contextIsolation, sandbox).
- `src/renderer/` — interface React ; logique pure dans `lib/`.
- `src/shared/` — types et score de santé partagés.
