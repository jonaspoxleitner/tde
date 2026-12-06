import type { Component } from '@earendil-works/pi-tui';

const ANSI_PATTERN = /\u001b\[[0-9;]*[A-Za-z]/g;

export function stripAnsi(text: string): string {
  return text.replace(ANSI_PATTERN, '');
}

export function renderLines(component: Component, width: number): string[] {
  return component.render(width).map(stripAnsi);
}
