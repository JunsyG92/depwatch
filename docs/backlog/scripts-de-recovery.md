# Idée (en attente) : lancer les scripts de recovery depuis DepWatch

> Statut : **mis de côté**, rien n'est implémenté. Cette note garde la réflexion pour plus tard.

## Besoin

Une trentaine de scripts de recovery en JavaScript, sur des sujets différents. Chacun attend des données :
un fichier CSV (colonnes : identifiants, dates…) et/ou des paramètres. Objectif : pousser le fichier `.js` dans un dépôt
et le retrouver automatiquement dans DepWatch, avec un formulaire pour saisir les données et le lancer.

## Principe retenu

1. **Convention `meta` en tête de chaque script**, lue statiquement (analyse du code, jamais d'exécution) :

   ```js
   export const meta = {
     name: 'Réémettre les factures échouées',
     description: 'Rejoue les factures en erreur depuis une date.',
     params: [
       { id: 'since', type: 'date', label: 'Depuis le', required: true },
       { id: 'dryRun', type: 'boolean', label: 'Simulation', default: true }
     ],
     csv: { columns: ['orderId', 'date'], required: ['orderId'] }
   }
   ```

2. **Découverte automatique** : un dépôt marqué « dépôt de scripts » est tiré comme les autres ; chaque fichier avec un
   `meta` apparaît dans une liste de scripts.
3. **Formulaire généré** : champs texte / date / nombre / liste / case à cocher, dépôt du CSV avec contrôle des colonnes,
   aperçu des premières lignes et nombre de lignes.
4. **Exécution** avec confirmation (script, commit exact, paramètres), logs en direct, bouton Arrêter,
   **historique** (qui, quand, paramètres, résultat).

## Points de vigilance

- **Sécurité** : scripts souvent destructifs sur la production. Prévoir mode simulation (dry-run) si le script le gère,
  confirmation renforcée en production (taper le nom du client), commit exécuté affiché, exécution limitée aux dépôts
  explicitement marqués comme dépôts de scripts.
- **Secrets** (bases de données, API) : par client et par environnement, dans le trousseau du système, jamais dans le dépôt.
- **Dépendances npm** des scripts : implique de récupérer tout le dépôt de scripts (pas seulement les manifestes) et d'installer.
- **Accès réseau** : un lancement depuis le poste ne fonctionne que si la machine atteint les bases / services visés (VPN…).

## Modes d'exécution envisagés

| Mode | Avantages | Limites |
|---|---|---|
| Local (Node embarqué dans l'app, aucune installation) | Le plus simple ; pas de CI | Limité aux accès réseau du poste |
| GitHub Actions (`workflow_dispatch`, déjà présent dans l'onglet Déploiement) | Secrets côté GitHub, réseau du CI | CSV volumineux à transmettre par artefact / fichier commité |
| Tâche ECS ponctuelle (lien avec l'idée AWS) | Exécution dans le réseau interne | Nécessite l'intégration AWS |

**Recommandation** : commencer en local sur 2 ou 3 scripts pilotes, valider la convention, le formulaire et la sécurité,
puis généraliser aux ~30 (le bloc `meta` peut être ajouté à chaque script par lecture du code, avec relecture humaine).

## Questions ouvertes (à trancher avant de commencer)

1. Scripts dans un seul dépôt ou plusieurs ?
2. Comment reçoivent-ils leurs données aujourd'hui (argument, variables d'environnement, valeurs en dur) ?
3. Besoin d'accès à des bases de production, et depuis où (poste, VPN, serveur) ?
4. Un mode simulation existe-t-il déjà, ou faut-il l'ajouter ?
5. Idéalement : 1 ou 2 scripts d'exemple (sans secret) pour valider le format `meta`.
