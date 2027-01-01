<template>
  <div class="space-y-5" aria-busy="true">
    <div v-for="i in count" :key="i" class="space-y-2">
      <LoadingSkeleton class="h-3.5 w-24" />
      <LoadingSkeleton class="h-11 w-full rounded-xl" />
    </div>
  </div>
</template>

<script setup lang="ts">
import LoadingSkeleton from '@/components/LoadingSkeleton.vue';

defineProps<{ count: number }>();
</script>
