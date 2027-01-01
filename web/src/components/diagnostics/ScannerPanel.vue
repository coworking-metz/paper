<template>
  <article class="card space-y-5">
    <header class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-1.5">
        <h2 class="font-semibold">{{ t('device.scanner') }}</h2>
        <ErrorBadge v-if="statusError" :title="t('diagnostics.errors.status')" :description="statusError" :retrying="statusFetching" @retry="refetchStatus()" />
      </div>
      <span v-if="scanner && !scanner.enabled" class="badge" :class="TONES.off">{{ t('diagnostics.disabled') }}</span>
      <span v-else-if="scanner && !scanner.reachable" class="badge" :class="TONES.bad">{{ t('diagnostics.unreachable') }}</span>
      <span v-else-if="scanner" class="badge" :class="TONES[tone]">{{ tOr(`escl.${scanner.state}`, scanner.state ?? '?') }}</span>
    </header>

    <RowsSkeleton v-if="statusPending" :rows="5" />
    <template v-else-if="scanner?.reachable">
      <dl class="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
        <InfoRow v-if="scanner.adfState" :label="t('diagnostics.adf')">{{ tOr(`adf.${scanner.adfState}`, scanner.adfState) }}</InfoRow>
        <InfoRow :label="t('diagnostics.model')">{{ scanner.model }}</InfoRow>
        <InfoRow :label="t('diagnostics.url')"><code class="text-xs">{{ scanner.url }}</code></InfoRow>
        <InfoRow :label="t('scan.source.label')">
          <span class="block text-xs">
            <span v-for="(caps, name) in scanner.sources" :key="name" class="block">{{ t(`scan.source.${name}`) }} : {{ caps?.resolutions.join('/') }} dpi</span>
          </span>
        </InfoRow>
      </dl>

      <section>
        <div class="mb-2 flex items-center gap-1.5">
          <h3 class="text-sm font-semibold">{{ t('diagnostics.scanJobs') }}</h3>
          <ErrorBadge v-if="jobsError" :title="t('diagnostics.errors.jobs')" :description="jobsError" :retrying="jobsFetching" @retry="refetchJobs()" />
        </div>
        <RowsSkeleton v-if="jobsPending" :rows="3" />
        <ul v-else-if="jobs?.scan.length" class="space-y-1 text-sm">
          <li v-for="j in jobs.scan.slice(0, 10)" :key="j.uri" class="flex justify-between gap-2">
            <code class="truncate text-xs text-zinc-500">{{ j.uri.split('/').pop() }}</code>
            <span>{{ tOr(`job.${j.state.toLowerCase()}`, j.state) }}</span>
          </li>
        </ul>
        <p v-else class="text-sm text-zinc-500 dark:text-zinc-400">{{ t('diagnostics.jobs.empty') }}</p>
      </section>

      <div class="rounded-xl bg-zinc-50 p-3 dark:bg-zinc-800/60">
        <button type="button" class="btn-ghost w-full" :disabled="scanner.state === 'Idle' || reset.isPending.value" @click="reset.mutate()">
          <Spinner v-if="reset.isPending.value" />{{ t('diagnostics.reset.action') }}
        </button>
        <p class="mt-2 text-xs text-zinc-500 dark:text-zinc-400">{{ t('diagnostics.reset.hint') }}</p>
      </div>
    </template>
    <p v-else-if="scanner?.error" class="text-sm text-red-600 dark:text-red-400">{{ scanner.error }}</p>

    <LogList prefix="scan" />
  </article>
</template>

<script setup lang="ts">
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { api } from '@/api';
import Spinner from '@/components/Spinner.vue';
import { tOr } from '@/i18n';
import { notify } from '@/notify';
import { useJobs, useStatus } from '@/queries';
import ErrorBadge from '@/components/ErrorBadge.vue';
import RowsSkeleton from '@/components/RowsSkeleton.vue';
import InfoRow from './InfoRow.vue';
import LogList from './LogList.vue';
import { TONES, type Tone } from './tones';

const { t } = useI18n();
const queryClient = useQueryClient();
const { data: status, errorText: statusError, isFetching: statusFetching, isInitialLoading: statusPending, refetch: refetchStatus } = useStatus();
const { data: jobs, errorText: jobsError, isFetching: jobsFetching, isInitialLoading: jobsPending, refetch: refetchJobs } = useJobs();

const scanner = computed(() => status.value?.scanner);
const tone = computed<Tone>(() => (scanner.value?.state === 'Idle' ? 'ok' : scanner.value?.state === 'Processing' ? 'busy' : 'bad'));

const reset = useMutation({
  mutationFn: async (): Promise<{ cleared: number }> => (await api('/api/scanner/reset', { method: 'POST' })).json(),
  onSuccess: ({ cleared }) => notify.success(t('diagnostics.reset.done', cleared)),
  onError: (e) => notify.error(e.message),
  onSettled: () => queryClient.invalidateQueries(),
});
</script>
