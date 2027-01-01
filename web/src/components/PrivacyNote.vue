<template>
  <p class="flex items-start gap-2 text-xs text-zinc-500 dark:text-zinc-400">
    <Icon name="lock" class="mt-px size-4 shrink-0" />
    <span>{{ text }}</span>
  </p>
</template>

<script setup lang="ts">
import Icon from './Icon.vue';
defineProps<{ text: string }>();
</script>
