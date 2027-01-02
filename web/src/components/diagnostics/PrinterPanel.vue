<template>
  <article class="card space-y-5">
    <header class="flex items-center justify-between gap-2">
      <div class="flex items-center gap-1.5">
        <h2 class="font-semibold">{{ t('device.printer') }}</h2>
        <ErrorBadge v-if="statusError" :title="t('diagnostics.errors.status')" :description="statusError" :retrying="statusFetching" @retry="refetchStatus()" />
      </div>
      <span v-if="printer && !printer.enabled" class="badge" :class="TONES.off">{{ t('diagnostics.disabled') }}</span>
      <span v-else-if="printer && !printer.reachable" class="badge" :class="TONES.bad">{{ t('diagnostics.unreachable') }}</span>
      <span v-else-if="printer" class="badge" :class="TONES[tone]">{{ tOr(`state.${printer.state}`, printer.state ?? '?') }}</span>
    </header>

    <RowsSkeleton v-if="statusPending" :rows="5" />
    <template v-else-if="printer?.reachable">
      <dl class="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
        <InfoRow :label="t('diagnostics.alerts')">
          <span class="flex flex-wrap justify-end gap-1">
            <span v-for="r in printer.reasons" :key="r" class="badge" :class="TONES.busy">{{ reason(r) }}</span>
            <template v-if="!printer.reasons.length">{{ t('diagnostics.none') }}</template>
          </span>
        </InfoRow>
        <InfoRow :label="t('diagnostics.accepting')">{{ t(printer.acceptingJobs ? 'diagnostics.yes' : 'diagnostics.no') }}</InfoRow>
        <InfoRow v-if="printer.queuedJobs !== undefined" :label="t('diagnostics.queued')">{{ printer.queuedJobs }}</InfoRow>
        <InfoRow :label="t('diagnostics.model')">{{ printer.model }}</InfoRow>
        <InfoRow v-if="printer.firmware" :label="t('diagnostics.firmware')">{{ printer.firmware }}</InfoRow>
        <InfoRow :label="t('diagnostics.url')"><code class="text-xs">{{ printer.url }}</code></InfoRow>
        <InfoRow :label="t('diagnostics.formats')"><span class="text-xs">{{ printer.capabilities?.formats.join(', ') }}</span></InfoRow>
      </dl>

      <section v-if="printer.markers.length">
        <h3 class="mb-2 text-sm font-semibold">{{ t('diagnostics.toner') }}</h3>
        <div class="space-y-2">
          <div v-for="m in printer.markers" :key="m.name" class="flex items-center gap-3">
            <span class="w-8 text-xs font-semibold">{{ m.name }}</span>
            <div class="h-2.5 flex-1 overflow-hidden rounded-full bg-zinc-100 ring-1 ring-zinc-200 ring-inset dark:bg-zinc-800 dark:ring-zinc-700">
              <div class="h-full rounded-full" :style="{ width: `${Math.max(m.level, 0)}%`, background: m.color }" />
            </div>
            <span class="w-10 text-right text-xs tabular-nums" :class="{ 'font-bold text-red-600 dark:text-red-400': m.level >= 0 && m.level <= m.low }">
              {{ m.level >= 0 ? `${m.level}%` : '?' }}
            </span>
          </div>
        </div>
      </section>

      <section>
        <div class="mb-2 flex items-center gap-1.5">
          <h3 class="text-sm font-semibold">{{ t('diagnostics.jobs.title') }}</h3>
          <ErrorBadge v-if="jobsError" :title="t('diagnostics.errors.jobs')" :description="jobsError" :retrying="jobsFetching" @retry="refetchJobs()" />
        </div>
        <RowsSkeleton v-if="jobsPending" :rows="3" />
        <div v-else-if="jobs?.print.length" class="overflow-x-auto">
          <table class="w-full text-sm">
            <thead>
              <tr class="text-left text-xs text-zinc-500 dark:text-zinc-400">
                <th class="px-2 py-2 font-medium">{{ t('diagnostics.jobs.id') }}</th>
                <th class="px-2 py-2 font-medium">{{ t('diagnostics.jobs.state') }}</th>
                <th class="px-2 py-2 font-medium">{{ t('diagnostics.jobs.created') }}</th>
                <th class="px-2 py-2 text-right font-medium">{{ t('diagnostics.jobs.pages') }}</th>
                <th class="px-2 py-2"><span class="sr-only">{{ t('diagnostics.jobs.actions') }}</span></th>
              </tr>
            </thead>
            <tbody class="divide-y divide-zinc-100 dark:divide-zinc-800">
              <tr v-for="j in jobs.print.slice(0, 10)" :key="j.id">
                <td class="px-2 py-2 tabular-nums">{{ j.id }}</td>
                <td class="px-2 py-2">{{ tOr(`job.${j.state}`, j.state) }}</td>
                <td class="px-2 py-2">{{ formatTime(j.createdAt, true) }}</td>
                <td class="px-2 py-2 text-right tabular-nums">{{ j.pages ?? '—' }}</td>
                <td class="px-2 py-1 text-right">
                  <button
                    v-if="ACTIVE_JOB_STATES.includes(j.state)"
                    type="button"
                    class="rounded-md px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-500/10"
                    :class="cancel.isPending.value && cancel.variables.value === j.id && 'pointer-events-none opacity-50'"
                    @click="cancel.mutate(j.id)"
                  >
                    {{ t('diagnostics.jobs.cancel') }}
                  </button>
                </td>
              </tr>
            </tbody>
          </table>
        </div>
        <p v-else class="text-sm text-zinc-500 dark:text-zinc-400">{{ t('diagnostics.jobs.empty') }}</p>
      </section>
    </template>
    <p v-else-if="printer?.error" class="text-sm text-red-600 dark:text-red-400">{{ printer.error }}</p>

    <LogList prefix="print" />
  </article>
</template>

<script setup lang="ts">
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { api } from '@/api';
import { notify } from '@/notify';
import { formatTime, reason } from '@/format';
import { tOr } from '@/i18n';
import { useJobs, useStatus } from '@/queries';
import ErrorBadge from '@/components/ErrorBadge.vue';
import RowsSkeleton from '@/components/RowsSkeleton.vue';
import InfoRow from './InfoRow.vue';
import LogList from './LogList.vue';
import { TONES, type Tone } from './tones';

const { t } = useI18n();
const { data: status, errorText: statusError, isFetching: statusFetching, isInitialLoading: statusPending, refetch: refetchStatus } = useStatus();
const { data: jobs, errorText: jobsError, isFetching: jobsFetching, isInitialLoading: jobsPending, refetch: refetchJobs } = useJobs();

const printer = computed(() => status.value?.printer);

// a job can be canceled until it is over, whoever sent it
const ACTIVE_JOB_STATES = ['pending', 'pending-held', 'processing', 'processing-stopped'];
const queryClient = useQueryClient();
const cancel = useMutation({
  mutationFn: async (id: number) => (await api(`/api/print/jobs/${id}`, { method: 'DELETE' })).json(),
  onSuccess: (_job, id) => notify.success(t('diagnostics.jobs.canceled', { id })),
  onError: (e) => notify.error(t('diagnostics.jobs.cancelFailed'), e.message),
  onSettled: () => queryClient.invalidateQueries({ queryKey: ['jobs'] }),
});
const tone = computed<Tone>(() => (printer.value?.state === 'idle' ? 'ok' : printer.value?.state === 'processing' ? 'busy' : 'bad'));
</script>
