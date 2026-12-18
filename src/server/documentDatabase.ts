import { openDatabase } from './openDatabase';
import { mkdirSync } from 'node:fs';
import path from 'node:path';

const databasePath = process.env.MEDOL_PROJECT_ROOT ? ':memory:' : process.env.MEDOL_DOCUMENT_DB_PATH
  ? path.resolve(process.env.MEDOL_DOCUMENT_DB_PATH)
  : path.resolve(process.cwd(), 'data', 'medol-documents.sqlite');

mkdirSync(path.dirname(databasePath), { recursive: true });

export const documentDatabase = openDatabase(databasePath);
documentDatabase.pragma('journal_mode = WAL');
