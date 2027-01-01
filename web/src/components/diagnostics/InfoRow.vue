<template>
  <div class="flex justify-between gap-4 py-1.5">
    <dt class="text-zinc-500 dark:text-zinc-400">{{ label }}</dt>
    <dd class="min-w-0 text-right font-medium break-words"><slot /></dd>
  </div>
</template>

<script setup lang="ts">
defineProps<{ label: string }>();
</script>
