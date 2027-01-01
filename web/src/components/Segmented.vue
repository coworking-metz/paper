<template>
  <fieldset>
    <legend class="label">{{ legend }}</legend>
    <div class="seg">
      <label v-for="o in options" :key="String(o.value)" class="flex flex-1 basis-20">
        <input v-model="model" type="radio" class="peer sr-only" :name="name" :value="o.value" :disabled="o.disabled" />
        <span class="seg-item gap-1 peer-checked:seg-active peer-focus-visible:ring-2 peer-focus-visible:ring-amber-500 peer-disabled:cursor-not-allowed peer-disabled:opacity-40 peer-disabled:hover:bg-transparent peer-disabled:active:scale-100">
          <Icon v-if="o.icon" :name="o.icon" class="size-5" />
          {{ o.label }}
          <span v-if="o.hint" class="text-[11px] font-normal opacity-70">{{ o.hint }}</span>
        </span>
      </label>

      <label v-if="other" class="flex flex-1 basis-20">
        <span
          class="seg-item focus-within:ring-2 focus-within:ring-amber-500"
          :class="isOther ? 'seg-active' : 'bg-zinc-200/60 dark:bg-zinc-700/40'"
        >
          <input
            v-if="other.kind === 'input'"
            v-model="draft"
            :type="numeric ? 'number' : 'text'"
            :inputmode="numeric ? 'numeric' : undefined"
            :min="other.min"
            :max="other.max"
            :placeholder="other.label"
            :aria-label="other.label"
            class="w-full bg-transparent text-center font-medium [appearance:textfield] placeholder:font-normal placeholder:text-zinc-400 focus:outline-none dark:placeholder:text-zinc-500 [&::-webkit-inner-spin-button]:appearance-none"
            @change="commitDraft"
          />
          <select
            v-else
            :value="isOther ? other.options.findIndex((o) => o.value === model) : -1"
            :aria-label="other.label"
            class="w-full cursor-pointer appearance-none bg-transparent text-center font-medium focus:outline-none"
            :class="{ 'font-normal text-zinc-400 dark:text-zinc-500': !isOther }"
            @change="model = other.options[Number(($event.target as HTMLSelectElement).value)].value"
          >
            <option :value="-1" disabled>{{ other.label }}</option>
            <option v-for="(o, i) in other.options" :key="String(o.value)" :value="i" :disabled="o.disabled">{{ o.label }}</option>
          </select>
        </span>
      </label>
    </div>
  </fieldset>
</template>

<script setup lang="ts" generic="T extends string | number">
import { computed, ref, watch } from 'vue';
import Icon, { type IconName } from '@/components/Icon.vue';

export interface Option<V> {
  value: V;
  label: string;
  hint?: string;
  icon?: IconName;
  disabled?: boolean;
}

export interface OtherInput {
  kind: 'input';
  label: string;
  min?: number;
  max?: number;
}
export interface OtherSelect<V> {
  kind: 'select';
  label: string;
  options: Option<V>[];
}

const props = defineProps<{ name: string; legend: string; options: Option<T>[]; fallback?: T; other?: OtherInput | OtherSelect<T> }>();
const model = defineModel<T>({ required: true });

const numeric = computed(() => typeof (props.options[0]?.value ?? props.fallback) === 'number');
const isOther = computed(() => !!props.other && !props.options.some((o) => o.value === model.value));
const isValid = (v: T) =>
  props.options.some((o) => !o.disabled && o.value === v) ||
  (props.other?.kind === 'input' && v !== '') ||
  (props.other?.kind === 'select' && props.other.options.some((o) => !o.disabled && o.value === v));

const draft = ref<string | number>('');
watch(
  model,
  (v) => {
    draft.value = isOther.value ? String(v) : '';
  },
  { immediate: true },
);
function commitDraft() {
  const text = String(draft.value).trim();
  if (props.other?.kind !== 'input' || text === '') {
    draft.value = isOther.value ? String(model.value) : '';
    return;
  }
  if (!numeric.value) {
    model.value = text as T;
    return;
  }
  const n = Math.round(Number(text));
  const { min = -Infinity, max = Infinity } = props.other;
  if (Number.isFinite(n)) model.value = Math.min(max, Math.max(min, n)) as T;
  draft.value = isOther.value ? String(model.value) : '';
}

watch(
  () => [props.options, props.other] as const,
  ([options]) => {
    if (isValid(model.value)) return;
    const enabled = options.filter((o) => !o.disabled);
    const next = enabled.find((o) => o.value === props.fallback) ?? enabled[0];
    if (next) model.value = next.value;
  },
  { immediate: true, deep: true },
);
</script>
