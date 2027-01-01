import { onActivated, onDeactivated, onMounted, onUnmounted, ref } from 'vue';

const carriesFiles = (e: DragEvent) => e.dataTransfer?.types.includes('Files') ?? false;

export function useFileDrop(onFile: (file: File) => void) {
  const dragging = ref(false);
  let depth = 0;

  const enter = (e: DragEvent) => {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    depth++;
    dragging.value = true;
  };
  const over = (e: DragEvent) => {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  };
  const leave = (e: DragEvent) => {
    if (!carriesFiles(e)) return;
    depth = Math.max(0, depth - 1);
    if (!depth) dragging.value = false;
  };
  const drop = (e: DragEvent) => {
    if (!carriesFiles(e)) return;
    e.preventDefault();
    depth = 0;
    dragging.value = false;
    const file = e.dataTransfer?.files[0];
    if (file) onFile(file);
  };

  const listeners = { dragenter: enter, dragover: over, dragleave: leave, drop } as const;
  let active = false;
  const start = () => {
    if (active) return;
    active = true;
    Object.entries(listeners).forEach(([type, fn]) => window.addEventListener(type, fn as EventListener));
  };
  const stop = () => {
    active = false;
    Object.entries(listeners).forEach(([type, fn]) => window.removeEventListener(type, fn as EventListener));
    depth = 0;
    dragging.value = false;
  };
  onMounted(start);
  onActivated(start);
  onDeactivated(stop);
  onUnmounted(stop);

  return { dragging };
}
