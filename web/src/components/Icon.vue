<template>
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
    <path :d="PATHS[name]" />
  </svg>
</template>

<script setup lang="ts">
const PATHS = {
  printer: 'M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z',
  scan: 'M3 7V5a2 2 0 0 1 2-2h2M17 3h2a2 2 0 0 1 2 2v2M21 17v2a2 2 0 0 1-2 2h-2M7 21H5a2 2 0 0 1-2-2v-2M7 12h10',
  upload: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12',
  download: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3',
  file: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6',
  close: 'M18 6 6 18M6 6l12 12',
  lock: 'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2zM7 11V7a5 5 0 0 1 10 0v4',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 16v-4M12 8h.01',
  'color-monochrome': 'M12 22a7 7 0 0 0 7-7c0-2-1-3.9-3-5.5s-3.5-4-4-6.5c-.5 2.5-2 4.9-4 6.5C6 11.1 5 13 5 15a7 7 0 0 0 7 7z',
  'color-grayscale': 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 3v18M12 7h4.5M12 11h6.5M12 15h6M12 19h3',
  'color-color': 'M12 12a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM8.5 20a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9zM15.5 20a4.5 4.5 0 1 0 0-9 4.5 4.5 0 0 0 0 9z',
  'source-platen': 'M3 14h18v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-5zM3 10l16-5M7 17h10',
  'source-adf': 'M7 3h10v9H7zM10 6h4M10 9h4M4 15h16v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1v-5zM12 12v3',
  'sides-one-sided': 'M7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM9 8h6M9 12h6M9 16h3',
  'sides-two-sided-long-edge': 'M3 5a1 1 0 0 1 1-1h7v16H4a1 1 0 0 1-1-1zM13 4h7a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-7z',
  'sides-two-sided-short-edge': 'M5 3h14a1 1 0 0 1 1 1v7H4V4a1 1 0 0 1 1-1zM4 13h16v7a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1z',
  'orientation-auto': 'M9 20H5a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v6M11 12h9a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1z',
  'orientation-portrait': 'M7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM12 16V8M9 11l3-3 3 3',
  'orientation-landscape': 'M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM12 15V9M9.5 11.5 12 9l2.5 2.5',
  'orientation-reverse-portrait': 'M7 3h10a1 1 0 0 1 1 1v16a1 1 0 0 1-1 1H7a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1zM12 8v8M9 13l3 3 3-3',
  'orientation-reverse-landscape': 'M4 6h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V7a1 1 0 0 1 1-1zM12 9v6M9.5 12.5 12 15l2.5-2.5',
  success: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM8 12l3 3 5-6',
  error: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20zM12 8v4M12 16h.01',
  warning: 'M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0zM12 9v4M12 17h.01',
  system: 'M7 2.5a3 3 0 0 0 4.5 4.5 4.5 4.5 0 1 1-4.5-4.5ZM15 2v3M13.5 3.5h3M3 21 21 3M11 16a3.5 3.5 0 0 0 5-5ZM18.5 13.5h2M13.5 18.5v2M17 17l1.5 1.5',
  light: 'M12 16a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41',
  dark: 'M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z',
} as const;

export type IconName = keyof typeof PATHS;
defineProps<{ name: IconName }>();
</script>
