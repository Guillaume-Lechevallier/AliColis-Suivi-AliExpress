# AliColis Suivi AliExpress

Extension Chrome Manifest V3 pour suivre les commandes AliExpress.

## Lancer en local

1. Ouvrir `chrome://extensions`.
2. Activer le **mode développeur**.
3. Cliquer sur **Charger l’extension non empaquetée**.
4. Sélectionner ce dossier.

AliColis utilise la session AliExpress déjà ouverte dans le profil Chrome. Tu peux te connecter à AliExpress avec le moyen habituel, dont Google si ton compte l’utilise. La synchronisation lit ensuite les commandes dans un document Chrome invisible, sans créer d’onglet. La popup indique l’état de la dernière tentative.

Si AliExpress demande de te reconnecter ou refuse le chargement dans ce document, les dernières commandes enregistrées restent disponibles. Aucun identifiant ni mot de passe n’est enregistré par AliColis.

## Vérifier et empaqueter

Depuis le dossier du projet, lance les tests avec `node --test`. Sous Windows, `pwsh -File tools/build-release.ps1` produit le ZIP prêt à déposer et les visuels de la fiche dans `dist`. Le ZIP contient uniquement les fichiers nécessaires à l’extension.

La [description et les déclarations de la fiche](tools/fiche-store.txt) sont prêtes à relire avant la soumission. AliColis est un projet indépendant d’AliExpress.

## Politique de confidentialité

AliColis lit les informations nécessaires au suivi des commandes AliExpress accessibles depuis le profil Chrome connecté. Cela comprend les références et liens de commande, les noms et miniatures d’articles, les boutiques, les statuts, les dates estimées et les informations de suivi lorsqu’elles sont disponibles.

Les commandes, les préférences et le compteur de nouveautés sont conservés dans le stockage local de l’extension. Des données temporaires de fonctionnement, comme l’aperçu du compteur de test, peuvent aussi être conservées le temps de la session Chrome. AliColis utilise ces données pour afficher le suivi, comparer les mises à jour et déclencher des notifications locales.

L’extension communique en HTTPS avec AliExpress et ses services d’images pour lire les commandes et afficher les miniatures. Chrome peut joindre à ces requêtes la session AliExpress de l’utilisateur. L’extension ne demande pas le mot de passe, ne lit pas directement les cookies, ne dispose pas d’un serveur de collecte et n’intègre ni publicité ni mesure d’audience. L’éditeur ne reçoit aucune copie des commandes. AliColis ne vend ni ne partage ces données à des fins publicitaires.

Tu peux désactiver la synchronisation automatique ou les notifications dans les paramètres. Les données localement conservées sont supprimées lorsque tu désinstalles l’extension. Les données présentes sur ton compte AliExpress restent gérées par AliExpress.

Pour une question de confidentialité ou un problème technique, ouvre un ticket sur le dépôt du projet en évitant d’y inclure des captures non anonymisées, des références de commande ou des coordonnées.
