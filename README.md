# Plume

Notes flottantes premium pour Windows 10/11 : Tauri 2, Rust et React.

## Partager
Télécharge la dernière version sur https://github.com/Nyaru01/plume/releases/latest :
- **`Plume_x.y.z_x64-setup.exe`** (1,7 Mo) : installeur sans droits administrateur. Choisis le dossier d'installation (par exemple sur D:).
- **`plume.exe`** (4,4 Mo) : version sans installation. Ses données sont stockées dans `data\` à côté de l'exe.

L'exe n'est pas signé, donc SmartScreen affiche « Windows a protégé votre ordinateur ». Il faut cliquer sur **Informations complémentaires**, puis sur **Exécuter quand même**.

## Fonctionnalités
- Notes flottantes sans bordure, effet Mica (Windows 11), 8 couleurs, thème clair/sombre/système
- Texte riche : titres, listes, checklists animées, surlignage, liens (Ctrl+clic), images collées
- Épinglage au premier plan, repli par double-clic sur la barre, positions et tailles mémorisées (multi-écran)
- Hub avec recherche instantanée (sans accents), #tags automatiques, archives, corbeille
- Rappels avec notification Windows
- Icône dans la barre système, lancement au démarrage, instance unique
- Sauvegarde atomique, une sauvegarde par jour (10 conservées), récupération d'un fichier corrompu

| Raccourci | Action |
|---|---|
| Ctrl+Alt+N | Nouvelle note (partout) |
| Ctrl+Alt+K | Hub / recherche (partout) |
| Ctrl+W | Fermer la note |
| Ctrl+Maj+D | Épingler au premier plan |

## Données
Le fichier `data\notes.json` est placé à côté de l'exe si le dossier est accessible en écriture, sinon dans `%APPDATA%\com.plume.notes`.

## Développement
Toolchain sur D: : `D:\DevTools` (Rust, MSVC Build Tools, cache npm).
```powershell
npm install
npx tauri dev      # mode dev
npx tauri build    # installeur dans src-tauri\target\release\bundle\nsis
```

## Publier une mise à jour
1. Incrémente `version` dans `src-tauri/tauri.conf.json` (ainsi que `package.json` et `Cargo.toml`).
2. Commit, puis `git tag v1.3.0` et `git push --follow-tags`.
3. GitHub Actions compile, signe et publie la release. Les apps installées affichent le popup de mise à jour.

La clé de signature est dans `D:\DevTools\keys` (secrets `TAURI_SIGNING_PRIVATE_KEY` / `_PASSWORD` du dépôt). Si tu la perds, plus aucune mise à jour automatique n'est possible.
