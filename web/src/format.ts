import { i18n, tOr } from '@/i18n';

const locale = () => i18n.global.locale.value;

export function formatBytes(n: number): string {
  const units = [i18n.global.t('unit.B'), i18n.global.t('unit.KB'), i18n.global.t('unit.MB')];
  const i = Math.min(2, Math.floor(Math.log(Math.max(n, 1)) / Math.log(1024)));
  return `${(n / 1024 ** i).toLocaleString(locale(), { maximumFractionDigits: i ? 1 : 0 })} ${units[i]}`;
}

export function formatTime(iso: string | undefined, withDate = false): string {
  const d = new Date(iso ?? '');
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(locale(), withDate ? { dateStyle: 'short', timeStyle: 'short' } : { timeStyle: 'medium' });
}

export function reason(keyword: string): string {
  const key = keyword.replace(/-(report|warning|error)$/, '');
  return tOr(`reason.${key}`, key);
}

export function mediaLabel(keyword: string): string {
  const m = keyword.match(/^([a-z]+)_(.+)_([\d.]+)x([\d.]+)(mm|in)$/);
  if (!m) return keyword;
  const [, family, name, w, h, unit] = m;
  const pretty = ['iso', 'jis', 'prc'].includes(family)
    ? `${family === 'iso' ? '' : `${family.toUpperCase()} `}${name.toUpperCase()}`
    : name.split('-').map((p) => p[0].toUpperCase() + p.slice(1)).join(' ');
  return `${pretty} · ${w} × ${h} ${unit}`;
}
