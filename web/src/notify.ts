import { markRaw } from 'vue';
import { toast } from 'vue-sonner';
import NotificationToast, { type Notification } from '@/components/NotificationToast.vue';

export const DEFAULT_NOTIFICATION_TIMEOUT = 3_000;

function show(notification: Notification) {
  toast.custom(markRaw(NotificationToast), { duration: Infinity, componentProps: notification });
}

export const notify = {
  success: (message: string) => show({ type: 'success', message, timeout: DEFAULT_NOTIFICATION_TIMEOUT }),
  error: (message: string, description?: string) => show({ type: 'error', message, description }),
};
