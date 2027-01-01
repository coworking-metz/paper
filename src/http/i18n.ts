import en from '../locales/en.json' with { type: 'json' };
import fr from '../locales/fr.json' with { type: 'json' };

export const LOCALES: Record<string, Record<string, string>> = { fr, en };
export const LANGUAGES = Object.keys(LOCALES);

export function pickLang(query: unknown, acceptLanguage: string | undefined, fallback: string): string {
  if (typeof query === 'string' && LOCALES[query]) return query;
  const wanted = (acceptLanguage ?? '')
    .split(',')
    .map((part) => {
      const [tag, ...params] = part.trim().split(';');
      const q = params.find((p) => p.trim().startsWith('q='));
      return { lang: tag.toLowerCase().split('-')[0], q: q ? Number(q.trim().slice(2)) : 1 };
    })
    .filter((x) => x.lang && !Number.isNaN(x.q))
    .sort((a, b) => b.q - a.q);
  return wanted.find((x) => LOCALES[x.lang])?.lang ?? (LOCALES[fallback] ? fallback : 'fr');
}

export function t(lang: string, key: string, params: Record<string, unknown> = {}): string {
  const s = LOCALES[lang]?.[key] ?? LOCALES.fr[key] ?? key;
  return s.replace(/\{(\w+)\}/g, (m, name: string) => (params[name] === undefined ? m : String(params[name])));
}
