import type { Component, ScrollView } from '@earendil-works/pi-tui';

import type { RunStatus } from '../runner.ts';
import { error, meta, success } from '../theme.ts';
import { LogPane } from './log.ts';

export const MAX_RUN_LINES = 5000;

const RUNNING_TEXT = 'running…';
const CANCELLED_TEXT = 'cancelled';
const START_FAILED_TEXT = 'could not start';
const EXIT_PREFIX = '— ';

export type RunSummary = { label: string; text: string };

export function runExitText(status: RunStatus): string {
  if (status.cancelled) return CANCELLED_TEXT;
  if (status.code !== null) return `exit ${status.code}`;
  if (status.signal !== null) return `signal ${status.signal}`;

  return START_FAILED_TEXT;
}

function exitLine(status: RunStatus): string {
  const line = `${EXIT_PREFIX}${runExitText(status)}`;
  if (status.cancelled) return meta(line);
  if (status.code !== 0) return error(line);

  return success(line);
}

export class RunPane implements Component {
  readonly capturesViewportInput = true;
  readonly view: ScrollView;

  private readonly log = new LogPane({ follow: 'end' });
  private current: { label: string; status: RunStatus | null } | null = null;

  constructor() {
    this.view = this.log.view;
  }

  get isRunning(): boolean {
    return this.current !== null && this.current.status === null;
  }

  get label(): string | null {
    return this.current?.label ?? null;
  }

  get text(): string | null {
    if (this.current === null) return null;

    return this.current.status === null ? RUNNING_TEXT : runExitText(this.current.status);
  }

  get summary(): RunSummary | null {
    const label = this.label;
    const text = this.text;

    return label === null || text === null ? null : { label, text };
  }

  start(label: string): void {
    this.current = { label, status: null };
    this.log.clear();
  }

  append(line: string): void {
    this.log.append(line);
    this.log.trimHead(this.log.lineCount - MAX_RUN_LINES);
  }

  finish(status: RunStatus): void {
    if (this.current === null) return;

    this.current = { label: this.current.label, status };
    this.append(exitLine(status));
  }

  invalidate(): void {
    this.log.invalidate();
  }

  render(width: number): readonly string[] {
    return this.log.render(width);
  }

  handleInput(data: string): void {
    this.log.handleInput(data);
  }
}
