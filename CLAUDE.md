# CLAUDE.md — DepWatch

App Electron (macOS / Windows / Linux) de veille des dépendances, runtimes et CVE de dépôts GitHub / GitLab. Voir README.md.

## Règles
- UI et docs en français ; code, identifiants et commentaires en anglais.
- Le moteur (`src/main/core/`) n'importe jamais `electron` : HTTP injecté (`createHttp(fetch)`), testable en Node.
- Le token d'accès ne quitte jamais le process main (le renderer ne voit que `TokenInfo`) ; git le reçoit via
  `GIT_CONFIG_*` (jamais dans argv ni dans l'URL).
- Seuls les manifestes sont récupérés (`MANIFEST_PATTERNS` = sparse checkout) : ajouter un format ⇒ l'ajouter aussi là.
- Design : même langage visuel que Hark / Aska / Sesame (surfaces chaudes, accent `#d97757`, en-têtes en petites
  capitales, boutons fantômes, icônes au trait `components/icons.tsx`, indications `kbd` dans le pied).
- Jamais d'appel réseau depuis le renderer (CSP) : tout passe par l'IPC.

## Commandes
```bash
npm run check                    # typecheck + vitest
npm run scan -- <url|chemin>     # analyse CLI (NODE_USE_ENV_PROXY=1 derrière un proxy)
npm run build && xvfb-run -a -s "-screen 0 1600x1000x24" npm run e2e -- <url...>   # captures dans .e2e/
npm run build && DEPWATCH_NODE_FETCH=1 xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-deploy.cjs   # recherche + analytics + déploiement (faux GitHub)
npm run build && DEPWATCH_NODE_FETCH=1 xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-import.cjs   # import en masse (faux GitHub de 130 dépôts)
npm run build && DEPWATCH_NODE_FETCH=1 xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-report.cjs   # export du rapport PDF (vrais dépôts publics)
npm run build && xvfb-run -a -s "-screen 0 1600x1000x24" node scripts/e2e-gh.cjs   # repli GitHub CLI (faux gh, faux GitHub)
```

## Déploiement
- Jamais de déclenchement sans confirmation explicite dans l'UI (modale) ; le moteur n'appelle `dispatchWorkflow` que via `deploy:run`.
- `DEPWATCH_GITHUB_API=http://127.0.0.1:PORT` redirige l'API GitHub **vers la boucle locale uniquement** (e2e : `scripts/e2e-deploy.cjs`,
  faux serveur GitHub ; aucun vrai workflow n'est lancé ; `e2e-import.cjs` l'utilise aussi pour lister une organisation).

## Rapport PDF
- `src/main/report/` : `data.ts` (données en langage métier, pur), `html.ts` (HTML autonome : CSS + SVG en ligne, **tout texte passe par `esc()`**,
  aucune ressource externe, CSP stricte), `pdf.ts` (fenêtre cachée Electron, JavaScript désactivé, `printToPDF`).
- Aperçu sans Electron : `npx tsx --tsconfig tsconfig.node.json scripts/report-preview.ts out.html` (jeu de données fictif `tests/report-fixture.ts`).
- E2E : `scripts/e2e-report.cjs` (`DEPWATCH_REPORT_DIR` écrit le PDF sans boîte de dialogue ; vérification avec `pdfinfo` / `pdftotext`).

## GitHub CLI
- `core/ghCli.ts` : sans jeton enregistré pour un hôte GitHub, `gh auth token --hostname <hôte>` (option `useGhCli`, activée par défaut).
  Jeton en mémoire seulement (cache 10 min), jamais écrit ni envoyé au renderer ; le jeton enregistré reste prioritaire ; jamais pour GitLab.
- `gh` est cherché dans le PATH **et** les emplacements usuels (une app lancée depuis un menu a un PATH réduit, surtout sur macOS).
- E2E : `scripts/e2e-gh.cjs` (faux `gh` + faux GitHub qui exige le jeton ; aucun vrai identifiant).

## Pièges
- Derrière un proxy TLS d'entreprise / sandbox, Chromium (`net.fetch`) peut refuser le certificat : `DEPWATCH_NODE_FETCH=1`
  bascule sur le fetch de Node (avec `NODE_USE_ENV_PROXY=1`, `NODE_EXTRA_CA_CERTS`).
- `DEPWATCH_USER_DATA` isole le profil (tests e2e).
- Tests : attendre les écritures du `Store` (`trackStore` / `flushStores` dans `tests/helpers.ts`) avant de supprimer un dossier temporaire.
- Un `waitForFunction` Playwright avec prédicat async est toujours vrai : poller avec `page.evaluate`.
