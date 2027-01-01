<template>
  <section class="space-y-4">
    <form class="card space-y-5" novalidate @submit.prevent="scan.mutate()">
      <FieldsSkeleton v-if="statusPending" :count="6" />
      <fieldset v-else :disabled="scan.isPending.value" class="space-y-5">
        <Segmented v-model="source" name="source" :legend="t('scan.source.label')" :options="sourceOptions" fallback="platen" />
        <div role="status" class="-mt-3 flex items-start gap-3 rounded-xl bg-sky-50 p-3 text-sm text-sky-900 dark:bg-sky-500/10 dark:text-sky-200">
          <Icon name="info" class="mt-0.5 size-5 shrink-0" />
          <div class="space-y-1">
            <p v-for="h in hints" :key="h.text" :class="{ 'font-medium': h.strong }">{{ h.text }}</p>
          </div>
        </div>
        <Segmented v-model="format" name="format" :legend="t('scan.format.label')" :options="formatOptions" fallback="pdf" />
        <Segmented v-model="color" name="scan-color" :legend="t('scan.color.label')" :options="colorOptions" fallback="color" />
        <Segmented v-model="resolution" name="resolution" :legend="t('scan.resolution.label')" :options="resolutionOptions" :fallback="300" />
        <SelectField v-if="sizeOptions.length" id="scan-size" v-model="size" :label="t('scan.size.label')" :options="sizeOptions" />
        <Segmented v-if="intentOptions.length > 1" v-model="intent" name="intent" :legend="t('scan.intent.label')" :options="intentOptions" fallback="document" />
        <Segmented
          v-if="color === 'bw' && renderingOptions.length > 1"
          v-model="rendering"
          name="binary-rendering"
          :legend="t('scan.binaryRendering.label')"
          :options="renderingOptions"
          :fallback="renderingOptions[0].value"
        />
        <Segmented
          v-for="a in adjustmentFields"
          :key="a.key"
          :model-value="adjust[a.key] ?? a.range.normal"
          @update:model-value="adjust[a.key] = $event"
          :name="`adjust-${a.key}`"
          :legend="tOr(`scan.adjust.${a.key}.label`, a.key)"
          :options="a.options"
          :other="a.other"
          :fallback="a.range.normal"
        />
        <label v-if="adf && caps?.duplex" class="flex items-center gap-2 text-sm">
          <input v-model="duplex" type="checkbox" class="size-4 accent-sky-500" />
          {{ t('scan.duplex') }}
        </label>
        <label v-if="adf && caps?.blankPageRemoval" class="flex items-center gap-2 text-sm">
          <input v-model="blankPageRemoval" type="checkbox" class="size-4 accent-sky-500" />
          {{ t('scan.blankPageRemoval') }}
        </label>
      </fieldset>

      <div class="sticky-actions">
        <button type="submit" class="btn-scan" :disabled="!scanner?.reachable || scan.isPending.value">
          <template v-if="scan.isPending.value"><Spinner />{{ t('scan.running', { seconds }) }}</template>
          <template v-else>{{ t('scan.submit') }}</template>
        </button>
      </div>

      <PrivacyNote :text="t('scan.privacy')" />
    </form>

    <ScanResults :results="results" @remove="remove" @clear="clear" />

    <ScannerPanel />
    <SharedScannerPanel />
  </section>
</template>

<script setup lang="ts">
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import { unzipSync } from 'fflate';
import { computed, onBeforeUnmount, reactive, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { api } from '@/api';
import { notify } from '@/notify';
import FieldsSkeleton from '@/components/FieldsSkeleton.vue';
import Icon from '@/components/Icon.vue';
import ScannerPanel from '@/components/diagnostics/ScannerPanel.vue';
import SharedScannerPanel from '@/components/diagnostics/SharedScannerPanel.vue';
import ScanResults, { type ScanResult } from '@/components/ScanResults.vue';
import PrivacyNote from '@/components/PrivacyNote.vue';
import Segmented, { type OtherInput } from '@/components/Segmented.vue';
import SelectField from '@/components/SelectField.vue';
import Spinner from '@/components/Spinner.vue';
import { mediaLabel } from '@/format';
import { tOr } from '@/i18n';
import { useStatus } from '@/queries';
import type { BinaryRendering, Range, ScanAdjustment, ScanColor, ScanFormat, ScanIntent, ScanSource } from '@/types';

const { t } = useI18n();
const queryClient = useQueryClient();
const { data: status, isInitialLoading: statusPending } = useStatus();

const source = ref<ScanSource>('platen');
const format = ref<ScanFormat>('pdf');
const color = ref<ScanColor>('color');
const resolution = ref(300);
const size = ref('');
const intent = ref<ScanIntent>('document');
const rendering = ref<BinaryRendering>('halftone');
const adjust = reactive<Partial<Record<ScanAdjustment, number>>>({});
const duplex = ref(false);
const blankPageRemoval = ref(false);
const seconds = ref(0);
const results = ref<ScanResult[]>([]);

const scanner = computed(() => status.value?.scanner);
const sources = computed(() => scanner.value?.sources ?? {});
const caps = computed(() => sources.value[source.value]);
const adf = computed(() => source.value === 'adf');

const sourceOptions = computed(() =>
  (['platen', 'adf'] as const).map((v) => ({ value: v, label: t(`scan.source.${v}`), icon: `source-${v}` as const, disabled: scanner.value ? !sources.value[v] : false })),
);
const formatOptions = computed(() =>
  (['pdf', 'jpeg'] as const).map((v) => ({ value: v, label: t(`scan.format.${v}`), disabled: caps.value ? !caps.value.formats.includes(v) : false })),
);
const SCAN_COLOR_ICONS = { color: 'color-color', grayscale: 'color-grayscale', bw: 'color-monochrome' } as const;
const colorOptions = computed(() =>
  (['color', 'grayscale', 'bw'] as const).map((v) => ({
    value: v,
    label: t(`scan.color.${v}`),
    icon: SCAN_COLOR_ICONS[v],
    disabled: (caps.value ? !caps.value.colors.includes(v) : false) || (format.value === 'jpeg' && v === 'bw'),
  })),
);
const resolutionOptions = computed(() =>
  (caps.value?.resolutions ?? [100, 200, 300, 600]).map((v) => ({
    value: v,
    label: t('scan.resolution.value', { dpi: v }),
    hint: tOr(`scan.resolution.hint.${v}`, ''),
  })),
);

watch(
  () => caps.value?.sizes,
  (sizes) => {
    if (sizes && !sizes.includes(size.value)) size.value = sizes[0] ?? '';
  },
  { immediate: true },
);
const sizeOptions = computed(() => (caps.value?.sizes ?? []).map((v) => ({ value: v, label: mediaLabel(v) })));
const intentOptions = computed(() => (caps.value?.intents ?? []).map((v) => ({ value: v, label: t(`scan.intent.${v}`) })));
const renderingOptions = computed(() =>
  (caps.value?.binaryRenderings ?? []).map((v) => ({ value: v, label: t(`scan.binaryRendering.${v}`) })),
);
const LEVELS = ['min', 'low', 'normal', 'high', 'max'] as const;
function levels(key: ScanAdjustment, { min, max, normal, step }: Range) {
  const halfway = (to: number) => {
    const steps = (to - normal) / 2 / step;
    return normal + Math.sign(steps) * Math.round(Math.abs(steps)) * step;
  };
  const values = [min, halfway(min), normal, halfway(max), max];
  const shown = (v: number) => (min < 0 && v > 0 ? `+${v}` : String(v));
  const fixed = [min, normal, max];
  return LEVELS.map((level, i) => ({ level, value: values[i] }))
    .filter(({ level, value }) => (level !== 'low' && level !== 'high') || !fixed.includes(value))
    .filter(({ value }, i, all) => all.findIndex((o) => o.value === value) === i)
    .map(({ level, value }) => ({ value, label: tOr(`scan.adjust.${key}.${level}`, shown(value)), hint: shown(value) }));
}
const adjustmentFields = computed(() =>
  (Object.entries(scanner.value?.adjustments ?? {}) as [ScanAdjustment, Range][]).map(([key, range]) => {
    const options = levels(key, range);
    const count = Math.floor((range.max - range.min) / range.step) + 1;
    const other: OtherInput | undefined = count > options.length ? { kind: 'input', label: t('scan.adjust.other'), min: range.min, max: range.max } : undefined;
    return { key, range, options, other };
  }),
);
watch(
  adjustmentFields,
  (fields) => {
    for (const { key, range } of fields) adjust[key] ??= range.normal;
  },
  { immediate: true },
);

const hints = computed(() =>
  [
    { text: adf.value ? t('scan.hint.adf', { capacity: sources.value.adf?.capacity ?? '—' }) : t('scan.hint.platen') },
    { text: adf.value && scanner.value?.adfState ? tOr(`scan.adf.${scanner.value.adfState}`, '') : '', strong: true },
    { text: format.value === 'jpeg' ? t('scan.hint.bw') : '' },
    { text: adf.value && format.value === 'jpeg' ? t('scan.hint.zip') : '' },
  ].filter((h) => h.text),
);

function release(r: ScanResult) {
  URL.revokeObjectURL(r.url);
  r.previews.filter((p) => p !== r.url).forEach((p) => URL.revokeObjectURL(p));
}
function remove(id: number) {
  results.value.filter((r) => r.id === id).forEach(release);
  results.value = results.value.filter((r) => r.id !== id);
}
function clear() {
  results.value.forEach(release);
  results.value = [];
}
onBeforeUnmount(clear);

function previews(blob: Blob, url: string): Promise<string[]> | string[] {
  if (blob.type === 'image/jpeg') return [url];
  if (blob.type !== 'application/zip') return [];
  return blob.arrayBuffer().then((buffer) =>
    Object.entries(unzipSync(new Uint8Array(buffer)))
      .sort(([a], [b]) => a.localeCompare(b, undefined, { numeric: true }))
      .map(([, bytes]) => URL.createObjectURL(new Blob([bytes], { type: 'image/jpeg' }))),
  );
}

function body() {
  const changed = adjustmentFields.value.filter(({ key, range }) => adjust[key] !== range.normal);
  return {
    source: source.value,
    format: format.value,
    color: color.value,
    resolution: resolution.value,
    ...(size.value && size.value !== caps.value?.sizes[0] ? { size: size.value } : {}),
    ...(intent.value !== 'document' ? { intent: intent.value } : {}),
    ...(color.value === 'bw' && renderingOptions.value.length > 1 ? { binaryRendering: rendering.value } : {}),
    ...(changed.length ? { adjustments: Object.fromEntries(changed.map(({ key }) => [key, adjust[key]])) } : {}),
    ...(adf.value && caps.value?.duplex && duplex.value ? { duplex: true } : {}),
    ...(adf.value && caps.value?.blankPageRemoval && blankPageRemoval.value ? { blankPageRemoval: true } : {}),
  };
}

const scan = useMutation({
  mutationFn: async () => {
    const res = await api('/api/scan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body()),
    });
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    return {
      id: Date.now(),
      name: res.headers.get('Content-Disposition')?.match(/filename="([^"]+)"/)?.[1] ?? 'scan',
      pages: Number(res.headers.get('X-Scan-Pages') ?? 1),
      size: blob.size,
      time: new Date().toISOString(),
      url,
      previews: await previews(blob, url),
    };
  },
  onSuccess: (r) => {
    results.value = [r, ...results.value];
    notify.success(t('scan.success', r.pages));
  },
  onError: (e) => notify.error(e.message),
  onSettled: () => queryClient.invalidateQueries({ queryKey: ['status'] }),
});

let ticker: ReturnType<typeof setInterval> | undefined;
watch(scan.isPending, (pending) => {
  clearInterval(ticker);
  if (!pending) return;
  const started = Date.now();
  seconds.value = 0;
  ticker = setInterval(() => (seconds.value = Math.round((Date.now() - started) / 1000)), 1000);
});
onBeforeUnmount(() => clearInterval(ticker));
</script>
