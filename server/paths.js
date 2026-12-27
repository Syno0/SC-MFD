// Dossier des données écrites par le pont (modèles 3D, phrase secrète collée) : la racine du projet en développement ;
// l'appli installée donne son dossier utilisateur (AppData) par MFD_DATA_DIR, pour les garder d'une version à l'autre.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const DATA_DIR = process.env.MFD_DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
