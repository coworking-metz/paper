<template>
  <div class="space-y-3 py-1" aria-busy="true">
    <div v-for="i in rows" :key="i" class="flex items-center justify-between gap-4">
      <LoadingSkeleton class="h-3.5" :class="i % 2 ? 'w-24' : 'w-32'" />
      <LoadingSkeleton class="h-3.5" :class="i % 3 ? 'w-20' : 'w-28'" />
    </div>
  </div>
</template>

<script setup lang="ts">
import LoadingSkeleton from '@/components/LoadingSkeleton.vue';

defineProps<{ rows: number }>();
</script>
