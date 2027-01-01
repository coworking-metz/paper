<template>
  <button type="button" class="inline-flex size-6 shrink-0 items-center justify-center rounded-full text-amber-500 transition hover:text-amber-600 active:text-amber-700" :title="title" @click="dialog?.showModal()">
    <span class="sr-only">{{ title }}</span>
    <Icon name="warning" class="size-5" />
  </button>

  <dialog
    ref="dialog"
    class="m-auto w-[min(28rem,calc(100%-2rem))] rounded-2xl bg-white p-5 text-zinc-900 shadow-xl backdrop:bg-zinc-950/40 backdrop:backdrop-blur-sm dark:bg-zinc-900 dark:text-zinc-100"
    @click.self="dialog?.close()"
  >
    <div class="flex gap-3">
      <span class="flex size-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-600 dark:bg-amber-500/15 dark:text-amber-400">
        <Icon name="warning" class="size-5" />
      </span>
      <div class="min-w-0 flex-1">
        <h3 class="font-semibold">{{ title }}</h3>
        <p class="mt-1 text-sm break-words whitespace-pre-line text-zinc-500 dark:text-zinc-400">{{ description }}</p>
      </div>
    </div>
    <div class="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
      <button type="button" class="btn-ghost" @click="dialog?.close()">{{ t('app.close') }}</button>
      <button type="button" class="btn bg-amber-500 text-zinc-950 hover:bg-amber-400 active:bg-amber-600" :disabled="retrying" @click="emit('retry')">
        <Spinner v-if="retrying" />{{ t('app.retry') }}
      </button>
    </div>
  </dialog>
</template>

<script setup lang="ts">
import { ref, watch } from 'vue';
import { useI18n } from 'vue-i18n';
import Icon from '@/components/Icon.vue';
import Spinner from '@/components/Spinner.vue';

const props = defineProps<{ title: string; description: string; retrying?: boolean }>();
const emit = defineEmits<{ retry: [] }>();
const { t } = useI18n();
const dialog = ref<HTMLDialogElement>();

watch(
  () => props.retrying,
  (retrying, was) => {
    if (was && !retrying) dialog.value?.close();
  },
);
</script>
