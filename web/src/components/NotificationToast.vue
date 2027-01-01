<template>
  <div :class="['app-notification group pointer-events-auto relative max-w-96 max-sm:mx-auto sm:w-screen', props.type === 'error' && '2xl:max-w-lg']">
    <div
      class="flex flex-row items-start rounded-lg bg-slate-800 p-4 shadow-lg dark:border dark:border-gray-700 dark:bg-gray-950"
      :style="props.timeout ? { '--notification-timeout': `${props.timeout}ms` } : undefined"
      :temporary="!!props.timeout"
      @animationend="emit('closeToast')"
    >
      <Icon :name="ICONS[props.type]" :class="['mt-1 size-6 shrink-0', COLORS[props.type]]" />
      <div class="ml-3 w-0 flex-1 pt-1.5">
        <p class="text-sm font-medium text-gray-100">{{ props.message }}</p>
        <p v-if="props.description" class="mt-1 pb-1.5 text-sm whitespace-pre-line text-gray-400">{{ props.description }}</p>
      </div>
      <button
        type="button"
        class="notification-close ml-4 shrink-0 rounded-md p-1.5 text-gray-400 transition hover:bg-gray-400/30 hover:text-gray-300 active:bg-gray-400/40 active:text-gray-100"
        :title="t('app.close')"
        @click="emit('closeToast')"
      >
        <span class="sr-only">{{ t('app.close') }}</span>
        <Icon name="close" class="size-5" />
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { useI18n } from 'vue-i18n';
import Icon from '@/components/Icon.vue';

export interface Notification {
  type: 'info' | 'success' | 'warning' | 'error';
  message: string;
  description?: string;
  timeout?: number;
}

const props = defineProps<Notification>();
const emit = defineEmits<{ closeToast: [] }>();
const { t } = useI18n();

const ICONS = { info: 'info', success: 'success', warning: 'warning', error: 'error' } as const;
const COLORS = { info: 'text-blue-500', success: 'text-emerald-500', warning: 'text-amber-400', error: 'text-red-500' } as const;
</script>

<style scoped>
[temporary='true'] {
  position: relative;
  overflow: hidden;
}
[temporary='true']::after {
  content: '';
  position: absolute;
  top: 0;
  left: 0;
  height: 0.25rem;
  background: #bdc3c7;
  animation: decrease var(--notification-timeout, 5s) linear 1 both;
}
.app-notification:hover [temporary='true']::after {
  animation-play-state: paused;
}
.app-notification:not(:hover) [temporary='true'] .notification-close {
  opacity: 0;
}
@keyframes decrease {
  from {
    width: 100%;
  }
  to {
    width: 0;
  }
}
</style>
