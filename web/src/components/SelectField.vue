<template>
  <div>
    <label class="label" :for="id">{{ label }}</label>
    <select
      :id="id"
      v-model="model"
      class="h-11 w-full rounded-xl border border-zinc-200 bg-white px-3 text-sm font-medium dark:border-zinc-700 dark:bg-zinc-900"
    >
      <option v-for="o in options" :key="String(o.value)" :value="o.value">{{ o.label }}</option>
    </select>
    <p v-if="hint" class="mt-1.5 text-xs text-zinc-500 dark:text-zinc-400">{{ hint }}</p>
  </div>
</template>

<script setup lang="ts" generic="T extends string | number">
defineProps<{ id: string; label: string; options: { value: T; label: string }[]; hint?: string }>();
const model = defineModel<T>({ required: true });
</script>
