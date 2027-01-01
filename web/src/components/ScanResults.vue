<template>
  <article v-if="results.length" class="card space-y-4" aria-live="polite">
    <header class="flex items-center justify-between gap-2">
      <h2 class="font-semibold">{{ t('scan.results.title') }}</h2>
      <button v-if="results.length > 1" type="button" class="text-sm font-medium text-zinc-500 hover:text-zinc-900 dark:text-zinc-400 dark:hover:text-white" @click="emit('clear')">
        {{ t('scan.results.clear') }}
      </button>
    </header>
    <ul class="divide-y divide-zinc-100 dark:divide-zinc-800">
      <li v-for="r in results" :key="r.id" class="space-y-3 py-3 first:pt-0 last:pb-0">
        <div v-if="r.previews.length" class="grid gap-2" :class="r.previews.length > 1 ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-1'">
          <a v-for="(src, i) in r.previews" :key="src" :href="src" target="_blank" rel="noopener">
            <img
              :src="src"
              :alt="t('scan.results.page', { n: i + 1 })"
              class="w-full rounded-lg bg-white object-contain ring-1 ring-zinc-200 dark:ring-zinc-700"
              :class="r.previews.length > 1 ? 'aspect-[3/4]' : 'max-h-96'"
            />
          </a>
        </div>
        <div class="flex items-center gap-2">
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-medium">{{ r.name }}</p>
            <p class="text-xs text-zinc-500 dark:text-zinc-400">{{ formatTime(r.time) }} · {{ t('scan.results.pages', r.pages) }} · {{ formatBytes(r.size) }}</p>
          </div>
          <a :href="r.url" :download="r.name" class="btn bg-emerald-600 text-white hover:bg-emerald-500">
            <Icon name="download" class="size-4" />
            {{ t('scan.results.download') }}
          </a>
          <button type="button" class="btn-ghost px-2.5" :title="t('scan.results.remove')" @click="emit('remove', r.id)">
            <span class="sr-only">{{ t('scan.results.remove') }}</span>
            <Icon name="close" class="size-4" />
          </button>
        </div>
      </li>
    </ul>
  </article>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import Icon from '@/components/Icon.vue';
import { formatBytes, formatTime } from '@/format';

export type ScanResult = { id: number; name: string; pages: number; size: number; time: string; url: string; previews: string[] };

defineProps<{ results: ScanResult[] }>();
const emit = defineEmits<{ remove: [id: number]; clear: [] }>();
const { t } = useI18n();
</script>
