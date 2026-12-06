import {
  Input,
  type Component,
  type Focusable,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from '@earendil-works/pi-tui';

import { meta } from '../theme.ts';

export const EMPTY_MESSAGE_HINT = 'type a commit message';
export const NOTHING_STAGED_HINT = 'nothing staged — press a to stage all';

export type CommitBoxOptions = {
  onSubmit: (message: string) => void;
  onCancel: () => void;
  stagedCount: () => number;
  onBlocked: (reason: string) => void;
};

export function normalizeMessage(value: string): string {
  const [firstLine = ''] = value.split(/\r?\n/);
  return firstLine.trim();
}

export class CommitBox implements Component, Focusable {
  focused = false;

  private readonly input: Input;
  private readonly options: CommitBoxOptions;

  constructor(options: CommitBoxOptions) {
    this.options = options;
    this.input = new Input({
      prompt: '> ',
      placeholder: 'commit message',
      placeholderStyle: meta,
    });
    this.input.onSubmit = () => {
      this.submit();
    };
    this.input.onEscape = () => {
      this.options.onCancel();
    };
  }

  clear(): void {
    this.input.setValue('');
  }

  invalidate(): void {
    this.input.invalidate();
  }

  handleInput(data: string): void {
    this.input.handleInput(data);
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    return this.input.handleMouse(event);
  }

  render(width: number): readonly string[] {
    this.input.focused = this.focused;
    return this.input.render(width);
  }

  private submit(): void {
    if (this.options.stagedCount() === 0) {
      this.options.onBlocked(NOTHING_STAGED_HINT);
      return;
    }

    const message = normalizeMessage(this.input.getValue());
    if (message === '') {
      this.options.onBlocked(EMPTY_MESSAGE_HINT);
      return;
    }

    this.options.onSubmit(message);
  }
}
