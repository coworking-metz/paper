<template>
  <article v-if="dryRun?.enabled" class="card space-y-3">
    <header class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-1.5">
        <h2 class="font-semibold">{{ t('dryRun.documents.title') }}</h2>
        <ErrorBadge v-if="errorText" :title="t('dryRun.errors.documents')" :description="errorText" :retrying="isFetching" @retry="refetch()" />
      </div>
      <span class="badge" :class="TONES.busy">{{ t('dryRun.title') }}</span>
    </header>
    <p class="text-sm text-zinc-500 dark:text-zinc-400">{{ t('dryRun.hint', { max: dryRun.kept, size: formatBytes(dryRun.keptBytes) }) }}</p>
    <RowsSkeleton v-if="isInitialLoading" :rows="3" />
    <div v-else-if="documents?.length" class="overflow-x-auto">
      <table class="w-full text-sm">
        <thead>
          <tr class="text-left text-xs text-zinc-500 dark:text-zinc-400">
            <th class="px-2 py-2 font-medium">{{ t('dryRun.documents.id') }}</th>
            <th class="px-2 py-2 font-medium">{{ t('dryRun.documents.received') }}</th>
            <th class="px-2 py-2 font-medium">{{ t('dryRun.documents.format') }}</th>
            <th class="px-2 py-2 text-right font-medium">{{ t('dryRun.documents.size') }}</th>
            <th class="px-2 py-2 font-medium">{{ t('dryRun.documents.settings') }}</th>
            <th class="px-2 py-2" />
          </tr>
        </thead>
        <tbody class="divide-y divide-zinc-100 dark:divide-zinc-800">
          <tr v-for="d in documents" :key="d.id">
            <td class="px-2 py-2 tabular-nums">{{ d.jobId }}</td>
            <td class="px-2 py-2">{{ formatTime(d.time, true) }}</td>
            <td class="px-2 py-2"><code class="text-xs">{{ d.format }}</code></td>
            <td class="px-2 py-2 text-right tabular-nums">{{ formatBytes(d.bytes) }}</td>
            <td class="px-2 py-2 text-xs">{{ settings(d) }}</td>
            <td class="px-2 py-2 text-right">
              <a :href="`/api/dry-run/documents/${d.id}`" target="_blank" rel="noopener" class="font-medium text-amber-700 hover:underline dark:text-amber-400">
                {{ t('dryRun.documents.open') }}
              </a>
            </td>
          </tr>
        </tbody>
      </table>
    </div>
    <p v-else class="text-sm text-zinc-500 dark:text-zinc-400">{{ t('dryRun.documents.empty') }}</p>
  </article>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { formatBytes, formatTime, mediaLabel } from '@/format';
import { tOr } from '@/i18n';
import { useKeptDocuments, useStatus } from '@/queries';
import type { KeptDocument } from '@/types';
import ErrorBadge from '@/components/ErrorBadge.vue';
import RowsSkeleton from '@/components/RowsSkeleton.vue';
import { TONES } from './tones';

const { t } = useI18n();
const { data: status } = useStatus();
const dryRun = computed(() => status.value?.dryRun);
const { data: documents, errorText, isFetching, isInitialLoading, refetch } = useKeptDocuments(computed(() => dryRun.value?.enabled === true));

function settings(d: KeptDocument): string {
  return [
    d.copies !== undefined && t('dryRun.documents.copies', d.copies),
    d.sides && tOr(`print.sides.${d.sides}`, d.sides),
    d.color && tOr(`print.color.${d.color}`, d.color),
    d.media && mediaLabel(d.media),
  ]
    .filter(Boolean)
    .join(' · ') || '—';
}
</script>
