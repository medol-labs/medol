import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CodegenModel } from '../../lib/codegenModel';
import { buildModelTranslationCatalog, type ModelTranslations } from './modelTranslation';
import { hashMedolSource } from '../documentation/documentReferences';

interface Bundle {
  translations: Record<string, ModelTranslations>;
  obsolete?: Record<string, ModelTranslations>;
  sourceHash?: string;
  locales?: string[];
}

export function projectTranslations(root: string) {
  const dir = resolve(root, '.medol');
  const file = resolve(dir, 'model-translations.json');
  const read = () => {
    const stat = lstatSync(file, {throwIfNoEntry: false});
    if (!lstatSync(dir).isDirectory() || (stat && !stat.isFile())) throw new Error('Invalid project translation path');
    return stat ? readFileSync(file, 'utf8') : undefined;
  };
  const original = read();
  const bundle: Bundle = original === undefined ? {translations: {}} : JSON.parse(original);
  const mapping = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value);
  if (!mapping(bundle.translations) || (bundle.obsolete !== undefined && !mapping(bundle.obsolete))) {
    throw new Error('Expected locale maps in model-translations.json');
  }
  const locales = Object.keys({...bundle.obsolete, ...bundle.translations});
  for (const group of [bundle.translations, bundle.obsolete ?? {}]) {
    for (const entries of Object.values(group)) {
      if (!mapping(entries) || Object.values(entries).some(value => typeof value !== 'string')) {
        throw new Error('Invalid translation dictionary');
      }
    }
  }
  const source = () => readFileSync(resolve(dir, 'source.medol'), 'utf8');
  const save = (text: string) => {
    const bytes = JSON.stringify(bundle, null, 2) + '\n';
    if (bytes === original) return;
    const tmp = file + '.' + randomUUID();
    try {
      writeFileSync(tmp, bytes, {flag: 'wx'});
      if (read() !== original || source() !== text) throw new Error('Project changed during translation update');
      renameSync(tmp, file);
    } finally {
      rmSync(tmp, {force: true});
    }
  };
  const get = (locale: string) => Object.hasOwn(bundle.translations, locale) ? bundle.translations[locale] : {};
  return {
    locales, get,
    update(locale: string, hash: string, translations: ModelTranslations) {
      const text = source();
      const digest = createHash('sha256').update(text).digest('hex');
      if (![hashMedolSource(text), digest].includes(hash)) throw new Error('Save the current model before translating');
      if (bundle.sourceHash && bundle.sourceHash !== digest) throw new Error('Run medol i18n before translating a changed model');
      bundle.translations = {...bundle.translations, [locale]: {...get(locale), ...translations}};
      bundle.locales = Object.keys(bundle.translations);
      bundle.sourceHash = digest;
      save(text);
    },
    sync(model: CodegenModel, requested?: string) {
      if (original === undefined && !requested) return;
      const text = source();
      const digest = createHash('sha256').update(text).digest('hex');
      if (digest !== model.metadata?.source.sha256) throw new Error('Model changed before translation sync');
      const keys = new Set(buildModelTranslationCatalog(model).sourceTexts);
      if (requested && !locales.includes(requested)) locales.push(requested);
      const active: Bundle['translations'] = Object.create(null);
      const obsolete: Bundle['translations'] = Object.create(null);
      for (const locale of locales) {
        const entries = Object.entries({...bundle.obsolete?.[locale], ...get(locale)});
        active[locale] = Object.fromEntries(entries.filter(([key]) => keys.has(key)));
        obsolete[locale] = Object.fromEntries(entries.filter(([key]) => !keys.has(key)));
        const missing = [...keys].filter(key => !active[locale][key]?.trim());
        console.error('[i18n]', locale, 'total:', keys.size, 'missing:', missing.length, 'obsolete:', Object.keys(obsolete[locale]).length);
        if (requested === locale) console.log(JSON.stringify(missing, null, 2));
      }
      Object.assign(bundle, {sourceHash: digest, locales, translations: active, obsolete});
      save(text);
    }
  };
}
