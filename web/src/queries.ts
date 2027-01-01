import { useQuery, type UseQueryOptions } from '@tanstack/vue-query';
import { computed, ref, watch, type Ref } from 'vue';
import { getJson } from '@/api';
import { i18n } from '@/i18n';
import type { EsclJob, LogEvent, PrintJob, ReceivedDocument, Status } from '@/types';

const REFRESH_INTERVAL = 10_000;

export function useAppQuery<T>(options: UseQueryOptions<T>) {
  const query = useQuery(options);
  const errorText = ref<string | null>(null);
  watch(query.error, (error) => error && (errorText.value = error.message));
  watch(query.isSuccess, (success) => success && (errorText.value = null));
  const isInitialLoading = computed(() => query.isPending.value && !errorText.value);
  return { ...query, errorText, isInitialLoading };
}

export const useStatus = () =>
  useAppQuery({ queryKey: ['status'], queryFn: () => getJson<Status>('/api/status'), refetchInterval: REFRESH_INTERVAL });

export const useJobs = () =>
  useAppQuery({
    queryKey: ['jobs'],
    queryFn: () => getJson<{ print: PrintJob[]; scan: EsclJob[] }>('/api/jobs'),
    refetchInterval: REFRESH_INTERVAL,
  });

export const useLogs = () =>
  useAppQuery({
    queryKey: ['logs', i18n.global.locale],
    queryFn: () => getJson<(LogEvent & { message: string })[]>('/api/logs'),
    refetchInterval: REFRESH_INTERVAL,
  });

export const useReceivedDocuments = (enabled: Ref<boolean>) =>
  useAppQuery({
    queryKey: ['shared-documents'],
    queryFn: () => getJson<ReceivedDocument[]>('/api/shared/documents'),
    refetchInterval: REFRESH_INTERVAL,
    enabled,
  });
