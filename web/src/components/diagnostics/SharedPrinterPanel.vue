<template>
  <article v-if="shared?.enabled" class="card space-y-5">
    <header class="flex items-center justify-between gap-2">
      <h2 class="font-semibold">{{ t('shared.title') }}</h2>
      <span class="badge" :class="TONES[shared.dryRun ? 'busy' : 'ok']">{{ t(shared.dryRun ? 'shared.dryRun' : 'shared.relaying') }}</span>
    </header>

    <dl class="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
      <InfoRow :label="t('shared.name')">{{ shared.name }}</InfoRow>
    </dl>

    <section v-if="shared.dryRun">
      <div class="mb-2 flex items-center gap-1.5">
        <h3 class="text-sm font-semibold">{{ t('shared.documents.title') }}</h3>
        <ErrorBadge v-if="errorText" :title="t('shared.errors.documents')" :description="errorText" :retrying="isFetching" @retry="refetch()" />
      </div>
      <p class="mb-3 text-sm text-zinc-500 dark:text-zinc-400">{{ t('shared.dryRunHint', { max: shared.kept, size: formatBytes(shared.keptBytes ?? 0) }) }}</p>
      <RowsSkeleton v-if="isInitialLoading" :rows="3" />
      <div v-else-if="documents?.length" class="overflow-x-auto">
        <table class="w-full text-sm">
          <thead>
            <tr class="text-left text-xs text-zinc-500 dark:text-zinc-400">
              <th class="px-2 py-2 font-medium">{{ t('shared.documents.id') }}</th>
              <th class="px-2 py-2 font-medium">{{ t('shared.documents.received') }}</th>
              <th class="px-2 py-2 font-medium">{{ t('shared.documents.format') }}</th>
              <th class="px-2 py-2 text-right font-medium">{{ t('shared.documents.size') }}</th>
              <th class="px-2 py-2 font-medium">{{ t('shared.documents.settings') }}</th>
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
                <a :href="`/api/shared/documents/${d.id}`" target="_blank" rel="noopener" class="font-medium text-amber-700 hover:underline dark:text-amber-400">
                  {{ t('shared.documents.open') }}
                </a>
              </td>
            </tr>
          </tbody>
        </table>
      </div>
      <p v-else class="text-sm text-zinc-500 dark:text-zinc-400">{{ t('shared.documents.empty') }}</p>
    </section>

    <LogList prefix="ipp" />
  </article>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { formatBytes, formatTime, mediaLabel } from '@/format';
import { tOr } from '@/i18n';
import { useReceivedDocuments, useStatus } from '@/queries';
import type { ReceivedDocument } from '@/types';
import ErrorBadge from '@/components/ErrorBadge.vue';
import RowsSkeleton from '@/components/RowsSkeleton.vue';
import InfoRow from './InfoRow.vue';
import LogList from './LogList.vue';
import { TONES } from './tones';

const { t } = useI18n();
const { data: status } = useStatus();
const shared = computed(() => status.value?.sharedPrinter);
const { data: documents, errorText, isFetching, isInitialLoading, refetch } = useReceivedDocuments(computed(() => shared.value?.dryRun === true));

function settings(d: ReceivedDocument): string {
  return [
    d.copies !== undefined && t('shared.documents.copies', d.copies),
    d.sides && tOr(`print.sides.${d.sides}`, d.sides),
    d.color && tOr(`print.color.${d.color}`, d.color),
    d.media && mediaLabel(d.media),
  ]
    .filter(Boolean)
    .join(' · ') || '—';
}
</script>
