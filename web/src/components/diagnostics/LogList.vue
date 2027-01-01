<template>
  <section>
    <div class="mb-2 flex items-center gap-1.5">
      <h3 class="text-sm font-semibold">{{ t('diagnostics.logs.title') }}</h3>
      <ErrorBadge v-if="errorText" :title="t('diagnostics.errors.logs')" :description="errorText" :retrying="isFetching" @retry="refetch()" />
    </div>
    <RowsSkeleton v-if="isInitialLoading" :rows="3" />
    <ol v-else-if="entries.length" class="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
      <li v-for="(l, i) in entries" :key="`${l.time}-${i}`" class="flex items-start gap-3 py-2">
        <time class="w-20 shrink-0 text-xs text-zinc-500 tabular-nums">{{ formatTime(l.time) }}</time>
        <span class="badge" :class="LEVELS[l.level]">{{ l.level }}</span>
        <span class="min-w-0 flex-1 break-words">{{ l.message }}</span>
      </li>
    </ol>
    <p v-else class="text-sm text-zinc-500 dark:text-zinc-400">{{ t('diagnostics.logs.empty') }}</p>
  </section>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import ErrorBadge from '@/components/ErrorBadge.vue';
import RowsSkeleton from '@/components/RowsSkeleton.vue';
import { formatTime } from '@/format';
import { useLogs } from '@/queries';
import { LEVELS } from './tones';

const props = defineProps<{ prefix: 'print' | 'scan' | 'ipp' | 'escl' }>();
const { t } = useI18n();
const { data: logs, errorText, isFetching, isInitialLoading, refetch } = useLogs();
const entries = computed(() => (logs.value ?? []).filter((l) => l.event.startsWith(`${props.prefix}.`)).slice(0, 20));
</script>
