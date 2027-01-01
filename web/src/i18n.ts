import { createI18n } from 'vue-i18n';
import type fr from './locales/fr.json';

type MessageSchema = typeof fr;
const files = import.meta.glob<MessageSchema>('./locales/*.json', { eager: true, import: 'default' });
const messages = Object.fromEntries(Object.entries(files).map(([path, m]) => [path.match(/([\w-]+)\.json$/)![1], m]));

export const LANGUAGES = Object.keys(messages);
export const languageName = (lang: string) => messages[lang].lang.name;

export const i18n = createI18n<[MessageSchema], string, false>({
  legacy: false,
  locale: 'fr',
  fallbackLocale: 'fr',
  messages,
  missingWarn: false,
  fallbackWarn: false,
});

export function tOr(key: string, fallback: string): string {
  const { te, t } = i18n.global;
  return te(key) ? t(key) : fallback;
}
