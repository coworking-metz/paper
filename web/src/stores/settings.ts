import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import type { LocationQueryRaw } from 'vue-router';
import { LANGUAGES } from '@/i18n';
import router from '@/router';
import { ROUTE_NAMES, type RouteName } from '@/router/names';

export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export const useSettings = defineStore('settings', () => {
  const route = router.currentRoute;
  const serverLang = ref('fr');
  const detectedLang = computed(
    () => navigator.languages.map((l) => l.split('-')[0]).find((l) => LANGUAGES.includes(l)) ?? serverLang.value,
  );

  const query = (key: string) => {
    const v = route.value.query[key];
    return typeof v === 'string' ? v : undefined;
  };
  const setQuery = (key: string, value: string | undefined) => {
    const next: LocationQueryRaw = { ...route.value.query, [key]: value };
    if (value === undefined) delete next[key];
    router.replace({ query: next });
  };

  const tab = computed(() => (route.value.name as RouteName | undefined) ?? ROUTE_NAMES.PRINT);
  const lang = computed({
    get: () => (LANGUAGES.includes(query('lang') ?? '') ? query('lang')! : detectedLang.value),
    set: (v: string) => setQuery('lang', v === detectedLang.value ? undefined : v),
  });
  const theme = computed({
    get: (): Theme => ((THEMES as readonly string[]).includes(query('theme') ?? '') ? (query('theme') as Theme) : 'system'),
    set: (v: Theme) => setQuery('theme', v === 'system' ? undefined : v),
  });

  return { serverLang, tab, lang, theme };
});
