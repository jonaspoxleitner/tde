import {
  Input,
  matchesKey,
  truncateToWidth,
  type Component,
  type Focusable,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from '@earendil-works/pi-tui';

import { meta } from '../theme.ts';

export const ARGS_PROMPT = 'args: ';

const LAST_TOKEN = /\S*$/;

type Completion = { matches: string[]; index: number };

export type ArgsBarOptions = {
  prompt?: string;
};

function lastToken(value: string): { start: number; token: string } {
  const token = LAST_TOKEN.exec(value)?.[0] ?? '';

  return { start: value.length - token.length, token };
}

export class ArgsBar implements Component, Focusable {
  focused = false;
  onSubmit?: (value: string) => void;
  onEscape?: (value: string) => void;

  private readonly input: Input;
  private currentLabel: string | null = null;
  private variables: string[] = [];
  private completion: Completion | null = null;

  constructor(options: ArgsBarOptions = {}) {
    this.input = new Input({ prompt: options.prompt ?? ARGS_PROMPT });
    this.input.onSubmit = (value) => {
      this.close();
      this.onSubmit?.(value);
    };
    this.input.onEscape = () => {
      const value = this.input.getValue();
      this.close();
      this.onEscape?.(value);
    };
  }

  get isOpen(): boolean {
    return this.currentLabel !== null;
  }

  get label(): string | null {
    return this.currentLabel;
  }

  get value(): string {
    return this.input.getValue();
  }

  get hasVariables(): boolean {
    return this.isOpen && this.variables.length > 0;
  }

  get height(): number {
    return this.hasVariables ? 2 : 1;
  }

  open(label: string, initial: string, variables: readonly string[] = []): void {
    this.currentLabel = label;
    this.variables = [...variables];
    this.completion = null;
    this.input.setValue(initial);
  }

  close(): void {
    this.currentLabel = null;
    this.completion = null;
  }

  invalidate(): void {
    this.input.invalidate();
  }

  render(width: number): readonly string[] {
    if (this.currentLabel === null) return [];

    this.input.focused = this.focused;
    const [line = ''] = this.input.render(Math.max(1, width - 1));
    const rows = [truncateToWidth(` ${line}`, width, '…')];

    if (this.hasVariables) rows.push(truncateToWidth(` ${meta(`vars: ${this.variables.join(', ')}`)}`, width, '…'));

    return rows;
  }

  handleInput(data: string): void {
    if (this.currentLabel === null) return;

    if (matchesKey(data, 'tab')) {
      this.complete(1);
      return;
    }

    if (matchesKey(data, 'shift+tab')) {
      this.complete(-1);
      return;
    }

    this.completion = null;
    this.input.handleInput(data);
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (this.currentLabel === null) return undefined;

    return this.input.handleMouse(event);
  }

  private complete(direction: 1 | -1): void {
    const value = this.input.getValue();
    const { start, token } = lastToken(value);
    const completion = this.completion;
    if (completion !== null && token === `${completion.matches[completion.index]}=`) {
      const index = (completion.index + direction + completion.matches.length) % completion.matches.length;
      this.completion = { matches: completion.matches, index };
      this.insertToken(value, start, completion.matches[index]);
      return;
    }

    const matches = token === '' || token.includes('=') ? [] : this.variables.filter((name) => name.startsWith(token));
    if (matches.length === 0) {
      this.completion = null;
      return;
    }

    const index = direction === 1 ? 0 : matches.length - 1;
    this.completion = { matches, index };
    this.insertToken(value, start, matches[index]);
  }

  private insertToken(value: string, start: number, name: string): void {
    this.input.setValue(`${value.slice(0, start)}${name}=`);
  }
}
