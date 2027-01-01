<template>
  <Teleport to="body">
    <Toaster :position="isMobile ? 'top-center' : 'bottom-left'" :toast-options="{ unstyled: true }" :visible-toasts="5" />
  </Teleport>

  <div class="mx-auto flex min-h-full max-w-2xl flex-col px-4 pt-[max(1rem,env(safe-area-inset-top))] pb-[max(2rem,env(safe-area-inset-bottom))]">
    <header class="flex flex-wrap items-center gap-3 py-2">
      <h1 class="min-w-0 flex-1 basis-56 text-2xl font-bold tracking-tight sm:text-3xl">{{ t('app.title') }}</h1>
      <div class="ml-auto flex items-center gap-3">
        <label class="sr-only" for="lang">{{ t('app.language') }}</label>
        <select id="lang" v-model="settings.lang" class="h-10 rounded-xl border border-zinc-200 bg-white px-2 text-sm font-medium dark:border-zinc-700 dark:bg-zinc-900">
          <option v-for="l in LANGUAGES" :key="l" :value="l">{{ languageName(l) }}</option>
        </select>
        <div class="flex gap-0.5 rounded-xl bg-zinc-100 p-1 dark:bg-zinc-800" role="radiogroup" :aria-label="t('app.theme')">
          <button
            v-for="th in THEMES"
            :key="th"
            type="button"
            role="radio"
            :aria-checked="settings.theme === th"
            :title="t(`theme.${th}`)"
            class="flex size-8 items-center justify-center rounded-lg text-zinc-500 transition hover:bg-white/70 hover:text-zinc-900 active:scale-95 aria-checked:bg-white aria-checked:text-zinc-950 aria-checked:shadow-sm dark:text-zinc-400 dark:hover:bg-zinc-700/40 dark:hover:text-white dark:aria-checked:bg-zinc-700 dark:aria-checked:text-white"
            @click="settings.theme = th"
          >
            <span class="sr-only">{{ t(`theme.${th}`) }}</span>
            <Icon :name="th" class="size-[18px]" />
          </button>
        </div>
      </div>
    </header>

    <nav class="mt-4 py-2">
      <div class="seg" role="tablist">
        <button
          v-for="(tab, i) in TABS"
          :id="`tab-${tab.name}`"
          :key="tab.name"
          type="button"
          role="tab"
          :aria-selected="settings.tab === tab.name"
          :tabindex="settings.tab === tab.name ? 0 : -1"
          class="seg-item gap-0.5 aria-selected:seg-active sm:flex-row sm:gap-2"
          @click="go(tab.name)"
          @keydown="onTabKey($event, i)"
        >
          <span class="relative">
            <Icon :name="tab.icon" class="size-5" />
            <span
              v-if="alerts[tab.device]"
              class="absolute -top-0.5 -right-1 size-2 rounded-full ring-2 ring-zinc-100 dark:ring-zinc-800"
              :class="alerts[tab.device]!.dot"
              :title="alerts[tab.device]!.text"
            />
          </span>
          <span>{{ t(tab.label) }}<span v-if="alerts[tab.device]" class="sr-only"> ({{ alerts[tab.device]!.text }})</span></span>
        </button>
      </div>
    </nav>

    <main class="mt-2 flex-1" role="tabpanel" :aria-labelledby="`tab-${settings.tab}`">
      <RouterView v-slot="{ Component }">
        <KeepAlive :include="['PrintPage', 'ScanPage']">
          <component :is="Component" />
        </KeepAlive>
      </RouterView>
    </main>
  </div>
</template>

<script setup lang="ts">
import { computed, ref, watchEffect } from 'vue';
import { useI18n } from 'vue-i18n';
import { useRouter } from 'vue-router';
import { Toaster } from 'vue-sonner';
import Icon from '@/components/Icon.vue';
import { LANGUAGES, languageName } from '@/i18n';
import { useStatus } from '@/queries';
import { ROUTE_NAMES, type RouteName } from '@/router/names';
import { THEMES, useSettings } from '@/stores/settings';

const TABS = [
  { name: ROUTE_NAMES.PRINT, label: 'nav.print', icon: 'printer', device: 'printer' },
  { name: ROUTE_NAMES.SCAN, label: 'nav.scan', icon: 'scan', device: 'scanner' },
] as const;

const { t, locale } = useI18n();
const router = useRouter();
const settings = useSettings();
const { data: status, error } = useStatus();

watchEffect(() => {
  locale.value = settings.lang;
  document.documentElement.lang = settings.lang;
  document.title = t('app.title');
});
const refuseStrayDrop = (e: DragEvent) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'none';
};
window.addEventListener('dragover', refuseStrayDrop);
window.addEventListener('drop', refuseStrayDrop);

const media = matchMedia('(prefers-color-scheme: dark)');
const applyTheme = () =>
  document.documentElement.classList.toggle('dark', settings.theme === 'dark' || (settings.theme === 'system' && media.matches));
media.addEventListener('change', applyTheme);
watchEffect(applyTheme);
const mobile = matchMedia('(max-width: 639px)');
const isMobile = ref(mobile.matches);
mobile.addEventListener('change', () => (isMobile.value = mobile.matches));

const go = (name: RouteName) => router.push({ name, query: router.currentRoute.value.query });
function onTabKey(e: KeyboardEvent, index: number) {
  const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0;
  if (!d) return;
  const next = TABS[(index + d + TABS.length) % TABS.length].name;
  go(next).then(() => document.getElementById(`tab-${next}`)?.focus());
}

type Device = { enabled: boolean; reachable: boolean; state?: string; scanning?: boolean };
function alert(device: Device | undefined) {
  if (error.value) return { dot: 'bg-red-500', text: t('status.offline') };
  if (!device) return null;
  if (!device.enabled) return { dot: 'bg-zinc-400', text: t('status.disabled') };
  if (!device.reachable) return { dot: 'bg-red-500', text: t('status.offline') };
  if (device.scanning || device.state === 'processing' || device.state === 'Processing')
    return { dot: 'bg-amber-500 animate-pulse', text: t('state.processing') };
  return null;
}
const alerts = computed(() => ({ printer: alert(status.value?.printer), scanner: alert(status.value?.scanner) }));
</script>
