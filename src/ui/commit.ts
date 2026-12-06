import {
  Editor,
  getKeybindings,
  matchesKey,
  type Component,
  type Focusable,
  type TUI,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from '@earendil-works/pi-tui';

import { editorTheme } from '../theme.ts';

export const EMPTY_MESSAGE_HINT = 'type a commit message';
export const NOTHING_STAGED_HINT = 'nothing staged — press a to stage all';

export type CommitBoxOptions = {
  tui: TUI;
  onSubmit: (message: string) => void;
  onCancel: () => void;
  stagedCount: () => number;
  onBlocked: (reason: string) => void;
  suggest: () => void;
  suggestEnabled: () => boolean;
  suggesting: () => boolean;
  onCancelSuggest: () => void;
};

function splitLines(value: string): string[] {
  return value
    .replace(/\r\n?/g, '\n')
    .split('\n')
    .map((line) => line.trimEnd());
}

function collapseBlankLines(lines: readonly string[]): string[] {
  const collapsed: string[] = [];

  for (const line of lines) {
    if (line === '' && (collapsed.length === 0 || collapsed.at(-1) === '')) continue;
    collapsed.push(line);
  }

  while (collapsed.at(-1) === '') collapsed.pop();

  return collapsed;
}

export function hasSubject(value: string): boolean {
  const [firstLine = ''] = splitLines(value);
  return firstLine.trim() !== '';
}

export function normalizeMessage(value: string): string {
  const [subjectLine = '', ...bodyLines] = splitLines(value);
  const subject = subjectLine.trim();
  const body = collapseBlankLines(bodyLines);

  if (subject === '') return body.join('\n');
  if (body.length === 0) return subject;

  return [subject, '', ...body].join('\n');
}

const EMPTY_BOX_ROWS = 3;

export class CommitBox implements Component, Focusable {
  focused = false;

  private readonly editor: Editor;
  private readonly options: CommitBoxOptions;

  constructor(options: CommitBoxOptions) {
    this.options = options;
    this.editor = new Editor(options.tui, editorTheme, { paddingX: 1 });
    this.editor.disableSubmit = true;
  }

  get height(): number {
    const width = Math.floor(this.options.tui.terminal.columns);
    if (width < 1) return EMPTY_BOX_ROWS;

    return this.editor.render(width).length;
  }

  clear(): void {
    this.editor.setText('');
  }

  setMessage(text: string): void {
    this.editor.setText(text);
  }

  invalidate(): void {
    this.editor.invalidate();
  }

  // The order matters: a running suggestion swallows every key but escape, escape cancels before the editor swallows
  // it, and ctrl+j (a line feed) also matches submit.
  handleInput(data: string): void {
    const keybindings = getKeybindings();

    if (this.options.suggesting()) {
      if (!matchesKey(data, 'escape')) return;

      this.options.onCancelSuggest();
      return;
    }

    if (matchesKey(data, 'ctrl+g')) {
      if (this.options.suggestEnabled()) this.options.suggest();
      return;
    }

    if (matchesKey(data, 'escape') || keybindings.matches(data, 'tui.select.cancel')) {
      this.options.onCancel();
      this.editor.handleInput(data);
      return;
    }

    if (keybindings.matches(data, 'tui.input.newLine')) {
      this.editor.handleInput(data);
      return;
    }

    if (keybindings.matches(data, 'tui.input.submit')) {
      this.submit();
      return;
    }

    this.editor.handleInput(data);
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    return this.editor.handleMouse(event);
  }

  render(width: number): readonly string[] {
    this.editor.focused = this.focused;

    return this.editor.render(width);
  }

  private submit(): void {
    if (this.options.stagedCount() === 0) {
      this.options.onBlocked(NOTHING_STAGED_HINT);
      return;
    }

    const value = this.editor.getExpandedText();
    if (!hasSubject(value)) {
      this.options.onBlocked(EMPTY_MESSAGE_HINT);
      return;
    }

    this.options.onSubmit(normalizeMessage(value));
  }
}
