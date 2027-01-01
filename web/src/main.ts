import { VueQueryPlugin } from '@tanstack/vue-query';
import { createPinia } from 'pinia';
import { createApp } from 'vue';
import 'vue-sonner/style.css';
import App from './App.vue';
import { i18n } from '@/i18n';
import router from '@/router';
import { useSettings } from '@/stores/settings';
import './style.css';

const app = createApp(App)
  .use(createPinia())
  .use(router)
  .use(i18n)
  .use(VueQueryPlugin, { queryClientConfig: { defaultOptions: { queries: { retry: 1 } } } });

fetch('/api/languages')
  .then((r) => r.json() as Promise<{ default: string }>)
  .then(({ default: serverLang }) => (useSettings().serverLang = serverLang))
  .catch(() => {});

await router.isReady();
app.mount('#app');
