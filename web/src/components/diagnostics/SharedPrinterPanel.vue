<template>
  <article v-if="shared?.enabled" class="card space-y-5">
    <header class="flex items-center justify-between gap-2">
      <h2 class="font-semibold">{{ t('shared.title') }}</h2>
      <span class="badge" :class="TONES[shared.dryRun ? 'busy' : 'ok']">{{ t(shared.dryRun ? 'shared.dryRun' : 'shared.relaying') }}</span>
    </header>

    <dl class="divide-y divide-zinc-100 text-sm dark:divide-zinc-800">
      <InfoRow :label="t('shared.name')">{{ shared.name }}</InfoRow>
    </dl>

    <LogList prefix="ipp" />
  </article>
</template>

<script setup lang="ts">
import { computed } from 'vue';
import { useI18n } from 'vue-i18n';
import { useStatus } from '@/queries';
import InfoRow from './InfoRow.vue';
import LogList from './LogList.vue';
import { TONES } from './tones';

const { t } = useI18n();
const { data: status } = useStatus();
const shared = computed(() => status.value?.sharedPrinter);
</script>
