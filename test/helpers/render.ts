import { stripTerminalSequences, type Component } from '@earendil-works/pi-tui';

export function stripAnsi(text: string): string {
  return stripTerminalSequences(text);
}

export function renderLines(component: Component, width: number): string[] {
  return component.render(width).map(stripAnsi);
}
