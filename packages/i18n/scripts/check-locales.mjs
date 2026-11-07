#!/usr/bin/env node
/**
 * Fails when the English and Hindi catalogues drift apart:
 *  - a namespace file exists in one language only
 *  - a key exists in one language only
 *  - a value is empty
 *  - {{placeholders}} differ between the two languages
 *
 * Usage: node scripts/check-locales.mjs [localesDir]
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), '..', 'locales');
const LANGS = ['en', 'hi'];
const errors = [];

function flatten(obj, prefix = '', out = {}) {
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (value && typeof value === 'object') flatten(value, path, out);
    else out[path] = value;
  }
  return out;
}

const placeholders = (text) =>
  [...String(text).matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map((m) => m[1]).sort();

const files = Object.fromEntries(
  LANGS.map((lang) => [
    lang,
    new Set(readdirSync(join(root, lang)).filter((f) => f.endsWith('.json'))),
  ]),
);

const allFiles = new Set(LANGS.flatMap((lang) => [...files[lang]]));
for (const file of [...allFiles].sort()) {
  const missingIn = LANGS.filter((lang) => !files[lang].has(file));
  if (missingIn.length) {
    errors.push(`${file}: missing in ${missingIn.join(', ')}`);
    continue;
  }
  const flat = {};
  for (const lang of LANGS) {
    try {
      flat[lang] = flatten(JSON.parse(readFileSync(join(root, lang, file), 'utf8')));
    } catch (e) {
      errors.push(`${lang}/${file}: invalid JSON (${e.message})`);
    }
  }
  if (LANGS.some((lang) => !flat[lang])) continue;

  const keys = new Set(LANGS.flatMap((lang) => Object.keys(flat[lang])));
  for (const key of [...keys].sort()) {
    const ns = file.replace(/\.json$/, '');
    const missing = LANGS.filter((lang) => !(key in flat[lang]));
    if (missing.length) {
      errors.push(`${ns}:${key}: missing in ${missing.join(', ')}`);
      continue;
    }
    for (const lang of LANGS) {
      if (typeof flat[lang][key] !== 'string' || flat[lang][key].trim() === '') {
        errors.push(`${ns}:${key}: empty in ${lang}`);
      }
    }
    const [a, b] = LANGS.map((lang) => placeholders(flat[lang][key]).join(','));
    if (a !== b) {
      errors.push(`${ns}:${key}: placeholders differ (en: {${a}} hi: {${b}})`);
    }
  }
}

if (errors.length) {
  console.error(`i18n check failed with ${errors.length} problem(s):`);
  for (const e of errors) console.error(`  - ${e}`);
  process.exit(1);
}
console.log(`i18n check passed: ${allFiles.size} namespaces in ${LANGS.join(' + ')}.`);
