<template>
  <section class="space-y-4">
    <form class="card space-y-5" novalidate @submit.prevent="submit">
      <div ref="fileSection">
        <span class="label">{{ t('print.file.label') }}</span>
        <label
          v-if="!file"
          for="file"
          class="flex cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed px-4 py-8 text-center transition hover:border-amber-400 hover:bg-amber-50/50 dark:hover:border-amber-500 dark:hover:bg-amber-500/5"
          :class="dragging ? 'border-amber-500' : missingFile ? 'border-red-400 dark:border-red-500/70' : 'border-zinc-300 dark:border-zinc-700'"
        >
          <Icon name="upload" class="mb-1 size-8 text-zinc-400" />
          <span class="font-semibold text-amber-600 dark:text-amber-400">{{ t('print.file.choose') }}</span>
          <span class="hidden text-sm text-zinc-500 sm:block dark:text-zinc-400">{{ t('print.file.drop') }}</span>
          <span class="mt-1 text-xs text-zinc-500 dark:text-zinc-400">{{ t('print.file.hint', { types, max: maxMb }) }}</span>
        </label>
        <input
          id="file"
          ref="input"
          type="file"
          class="sr-only"
          accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
          @change="pick(($event.target as HTMLInputElement).files?.[0])"
        />
        <p
          v-if="missingFile"
          role="alert"
          class="mt-2 flex items-center gap-2 rounded-xl bg-red-50 px-3 py-2 text-sm font-medium text-red-800 dark:bg-red-500/10 dark:text-red-300"
        >
          <Icon name="error" class="size-5 shrink-0" />
          {{ t('print.file.missing') }}
        </p>
        <div v-if="file" class="flex items-center gap-3 rounded-xl border border-zinc-200 bg-zinc-50 p-3 dark:border-zinc-700 dark:bg-zinc-800/60">
          <div class="flex size-10 shrink-0 items-center justify-center rounded-lg bg-amber-100 text-amber-700 dark:bg-amber-500/15 dark:text-amber-400">
            <Icon name="file" class="size-5" />
          </div>
          <div class="min-w-0 flex-1">
            <p class="truncate text-sm font-medium">{{ file.name }}</p>
            <p class="text-xs text-zinc-500 dark:text-zinc-400">{{ formatBytes(file.size) }}</p>
          </div>
          <button type="button" class="btn size-9 p-0 text-zinc-500 hover:bg-zinc-200 dark:hover:bg-zinc-700" :disabled="print.isPending.value" @click="pick(undefined)">
            <span class="sr-only">{{ t('print.file.remove') }}</span>
            <Icon name="close" class="size-5" />
          </button>
        </div>
      </div>

      <FieldsSkeleton v-if="statusPending" :count="6" />
      <template v-else>
        <Segmented
          v-model="copies"
          name="copies"
          :legend="t('print.copies.label')"
          :options="copiesOptions"
          :fallback="1"
          :other="{ kind: 'input', label: t('print.copies.other'), min: 1, max: maxCopies }"
        />

        <Segmented v-model="color" name="color" :legend="t('print.color.label')" :options="colorOptions" fallback="monochrome" />
        <Segmented v-model="sides" name="sides" :legend="t('print.sides.label')" :options="sidesOptions" fallback="one-sided" />
        <SelectField id="media" v-model="media" :label="t('print.media.label')" :options="mediaOptions" :hint="mediaHint" />
        <Segmented v-if="orientationOptions.length > 1" v-model="orientation" name="orientation" :legend="t('print.orientation.label')" :options="orientationOptions" fallback="auto" />
        <div>
          <label class="label" for="pages">{{ t('print.pages.label') }}</label>
          <input
            id="pages"
            v-model="pages"
            type="text"
            inputmode="numeric"
            autocomplete="off"
            :placeholder="t('print.pages.placeholder')"
            :disabled="!!file && !isPdf"
            class="h-11 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm disabled:opacity-40 dark:border-zinc-700 dark:bg-zinc-900"
          />
          <p class="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">{{ t('print.pages.hint') }}</p>
        </div>
        <Segmented
          v-if="numberUpOptions.length > 1"
          v-model="numberUp"
          name="number-up"
          :legend="t('print.numberUp.label')"
          :options="numberUpOptions.slice(0, 3)"
          :fallback="1"
          :other="numberUpOptions.length > 3 ? { kind: 'select', label: t('print.numberUp.other'), options: numberUpOptions.slice(3) } : undefined"
        />
        <SelectField v-if="scalingOptions.length > 1" id="scaling" v-model="scaling" :label="t('print.scaling.label')" :options="scalingOptions" />
        <Segmented v-if="sourceOptions.length > 1" v-model="source" name="source" :legend="t('print.source.label')" :options="sourceOptions" :fallback="defaults.source" />
        <SelectField v-if="mediaTypeOptions.length > 1" id="media-type" v-model="mediaType" :label="t('print.mediaType.label')" :options="mediaTypeOptions" />
        <Segmented v-if="qualityOptions.length > 1" v-model="quality" name="quality" :legend="t('print.quality.label')" :options="qualityOptions" fallback="normal" />
        <label v-if="caps?.collate && copies > 1" class="flex items-center gap-2 text-sm">
          <input v-model="collate" type="checkbox" class="size-4 accent-amber-500" />
          {{ t('print.collate') }}
        </label>
      </template>

      <div class="sticky-actions">
        <button type="submit" class="btn-print flex-col gap-0" :disabled="print.isPending.value">
          <span class="flex items-center gap-2">
            <template v-if="print.isPending.value"><Spinner />{{ t('print.sending') }}</template>
            <template v-else>{{ t('print.submit') }}</template>
          </span>
          <span v-if="file" class="max-w-full truncate text-xs font-medium text-zinc-700">{{ file.name }}</span>
        </button>
      </div>
      <PrivacyNote :text="t('print.privacy')" />
    </form>

    <DryRunPanel />
    <PrinterPanel />
    <SharedPrinterPanel />

    <Teleport to="body">
      <Transition enter-from-class="opacity-0" leave-to-class="opacity-0" enter-active-class="transition" leave-active-class="transition">
        <div v-if="dragging" class="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-zinc-950/30 p-4 backdrop-blur-sm">
          <div class="flex w-full max-w-md flex-col items-center gap-2 rounded-2xl border-2 border-dashed border-amber-400 bg-white/90 px-6 py-10 text-center shadow-xl dark:bg-zinc-900/90">
            <Icon name="upload" class="size-10 text-amber-500" />
            <p class="text-lg font-semibold">{{ t('print.file.dropHere') }}</p>
            <p class="text-sm text-zinc-500 dark:text-zinc-400">{{ t('print.file.hint', { types, max: maxMb }) }}</p>
          </div>
        </div>
      </Transition>
    </Teleport>
  </section>
</template>

<script setup lang="ts">
import { useMutation, useQueryClient } from '@tanstack/vue-query';
import { computed, nextTick, ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import { api } from '@/api';
import { notify } from '@/notify';
import { formatBytes, mediaLabel } from '@/format';
import { tOr } from '@/i18n';
import { useStatus } from '@/queries';
import type { Orientation, PrintResult, Quality } from '@/types';
import FieldsSkeleton from '@/components/FieldsSkeleton.vue';
import { useFileDrop } from '@/composables/useFileDrop';
import Icon from '@/components/Icon.vue';
import DryRunPanel from '@/components/diagnostics/DryRunPanel.vue';
import PrinterPanel from '@/components/diagnostics/PrinterPanel.vue';
import PrivacyNote from '@/components/PrivacyNote.vue';
import SharedPrinterPanel from '@/components/diagnostics/SharedPrinterPanel.vue';
import Segmented from '@/components/Segmented.vue';
import SelectField from '@/components/SelectField.vue';
import Spinner from '@/components/Spinner.vue';

const { t } = useI18n();
const queryClient = useQueryClient();
const { data: status, isInitialLoading: statusPending } = useStatus();

const file = ref<File | null>(null);
const copies = ref(1);
const color = ref<'monochrome' | 'color'>('monochrome');
const sides = ref<'one-sided' | 'two-sided-long-edge' | 'two-sided-short-edge'>('one-sided');
const media = ref('');
const orientation = ref<Orientation>('auto');
const pages = ref('');
const numberUp = ref(1);
const scaling = ref('');
const source = ref('');
const mediaType = ref('');
const quality = ref<Quality>('normal');
const collate = ref(true);
const missingFile = ref(false);
const fileSection = ref<HTMLElement>();
const input = ref<HTMLInputElement>();

const printer = computed(() => status.value?.printer);
const caps = computed(() => printer.value?.capabilities);
const maxCopies = computed(() => Math.min(caps.value?.copiesMax ?? 99, 99));
const maxMb = computed(() => Math.round((status.value?.limits.maxUploadBytes ?? 50 * 1024 * 1024) / 1024 / 1024));
const types = computed(() =>
  (caps.value?.acceptedUploads ?? ['application/pdf', 'image/jpeg', 'image/png']).map((m) => m.split('/')[1].toUpperCase()).join(', '),
);

const colorOptions = computed(() =>
  (['monochrome', 'color'] as const).map((v) => ({
    value: v,
    label: t(`print.color.${v}`),
    icon: `color-${v}` as const,
    disabled: caps.value ? !caps.value.colorModes.includes(v) : false,
  })),
);
const sidesOptions = computed(() =>
  (['one-sided', 'two-sided-long-edge', 'two-sided-short-edge'] as const).map((v) => ({
    value: v,
    label: t(`print.sides.${v}`),
    icon: `sides-${v}` as const,
    disabled: caps.value ? !caps.value.sides.includes(v) : v !== 'one-sided',
  })),
);

const defaults = computed(() => ({
  media: caps.value?.mediaDefault ?? '',
  source: caps.value?.sources.includes('auto') ? 'auto' : (caps.value?.sources[0] ?? ''),
  mediaType: caps.value?.mediaTypeDefault ?? caps.value?.mediaTypes[0] ?? '',
  scaling: caps.value?.scalingDefault ?? caps.value?.scalings[0] ?? '',
}));
watch(
  caps,
  (c) => {
    if (!c) return;
    if (!c.media.includes(media.value)) media.value = defaults.value.media;
    if (!c.mediaTypes.includes(mediaType.value)) mediaType.value = defaults.value.mediaType;
    if (!c.scalings.includes(scaling.value)) scaling.value = defaults.value.scaling;
  },
  { immediate: true },
);

const mediaOptions = computed(() =>
  (caps.value?.media ?? []).map((v) => ({
    value: v,
    label: caps.value?.mediaReady.includes(v) ? `${mediaLabel(v)} · ${t('print.media.loaded')}` : mediaLabel(v),
  })),
);
const mediaHint = computed(() =>
  caps.value?.mediaReady.length && !caps.value.mediaReady.includes(media.value) ? t('print.media.notLoaded') : undefined,
);
const orientationOptions = computed(() =>
  (['auto', 'portrait', 'landscape', 'reverse-portrait', 'reverse-landscape'] as const)
    .filter((v) => caps.value?.orientations.includes(v))
    .map((v) => ({ value: v, label: t(`print.orientation.${v}`), icon: `orientation-${v}` as const })),
);
const numberUpOptions = computed(() => (caps.value?.numberUp ?? []).map((v) => ({ value: v, label: String(v) })));
const scalingOptions = computed(() => (caps.value?.scalings ?? []).map((v) => ({ value: v, label: tOr(`print.scaling.${v}`, v) })));
const sourceOptions = computed(() => (caps.value?.sources ?? []).map((v) => ({ value: v, label: tOr(`print.source.${v}`, v) })));
const mediaTypeOptions = computed(() =>
  (caps.value?.mediaTypes ?? []).map((v) => {
    const key = v.replace(/^[a-z]+\.[a-z0-9]+-/, '');
    return { value: v, label: tOr(`print.mediaType.${key}`, key) };
  }),
);
const qualityOptions = computed(() => (caps.value?.qualities ?? []).map((v) => ({ value: v, label: t(`print.quality.${v}`) })));
const isPdf = computed(() => file.value?.type === 'application/pdf' || !!file.value?.name.toLowerCase().endsWith('.pdf'));

const copiesOptions = computed(() => [1, 2, 3, 5, 10].filter((n) => n <= maxCopies.value).map((n) => ({ value: n, label: String(n) })));

function pick(f: File | undefined) {
  file.value = f ?? null;
  if (f) missingFile.value = false;
  if (!f && input.value) input.value.value = '';
}
const { dragging } = useFileDrop(pick);

const print = useMutation({
  mutationFn: async (form: FormData): Promise<PrintResult & { message: string }> =>
    (await api('/api/print', { method: 'POST', body: form })).json(),
  onSuccess: (result) => {
    notify.success(result.message);
    pick(undefined);
  },
  onError: (e) => notify.error(e.message),
  onSettled: () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: ['status'] }),
      queryClient.invalidateQueries({ queryKey: ['jobs'] }),
      queryClient.invalidateQueries({ queryKey: ['dry-run-documents'] }),
    ]),
});

function submit() {
  if (!file.value) {
    missingFile.value = true;
    nextTick(() => fileSection.value?.scrollIntoView({ behavior: 'smooth', block: 'center' }));
    return;
  }
  const form = new FormData();
  form.append('copies', String(copies.value));
  form.append('color', color.value);
  form.append('sides', sides.value);
  const extra: Record<string, string | false> = {
    media: media.value !== defaults.value.media && media.value,
    orientation: orientation.value !== 'auto' && orientation.value,
    pages: isPdf.value && pages.value.trim(),
    numberUp: numberUp.value > 1 && String(numberUp.value),
    scaling: scaling.value !== defaults.value.scaling && scaling.value,
    source: source.value !== defaults.value.source && source.value,
    mediaType: mediaType.value !== defaults.value.mediaType && mediaType.value,
    quality: qualityOptions.value.length > 1 && quality.value !== 'normal' && quality.value,
    collate: copies.value > 1 && !collate.value && 'false',
  };
  for (const [k, v] of Object.entries(extra)) if (v) form.append(k, v);
  form.append('file', file.value, file.value.name);
  print.mutate(form);
}
</script>
