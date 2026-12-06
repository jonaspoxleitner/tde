import type { TUI } from '@earendil-works/pi-tui';

export function stubTui(rows = 24, columns = 80): TUI {
  return { terminal: { rows, columns }, requestRender: () => {} } as unknown as TUI;
}
