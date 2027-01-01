import type { RouteRecordRaw } from 'vue-router';
import { ROUTE_NAMES } from './names';

export const routes: RouteRecordRaw[] = [
  { path: '/', redirect: (to) => ({ name: ROUTE_NAMES.PRINT, query: to.query }) },
  { path: '/print', name: ROUTE_NAMES.PRINT, component: () => import('@/views/PrintPage.vue') },
  { path: '/scan', name: ROUTE_NAMES.SCAN, component: () => import('@/views/ScanPage.vue') },
  { path: '/:rest(.*)*', redirect: (to) => ({ name: ROUTE_NAMES.PRINT, query: to.query }) },
];
