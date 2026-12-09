import type { TuiMouseEvent } from '@earendil-works/pi-tui';

export type WheelScroll = { lines: number; direction: 1 | -1 };

// pi-tui reports wheel movement in lines, negative upwards; lists have no viewport of their own, so the
// cursor is the scroll position and one wheel line moves it one row.
export function wheelScroll(event: TuiMouseEvent): WheelScroll | null {
  if (event.type !== 'wheel') return null;

  const delta = Math.trunc(event.wheelDelta ?? 0);
  if (delta === 0) return null;

  return { lines: Math.abs(delta), direction: delta < 0 ? -1 : 1 };
}
