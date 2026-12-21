import {
  truncateToWidth,
  type Component,
  type Focusable,
  type TuiMouseEvent,
  type TuiMouseEventResult,
} from '@earendil-works/pi-tui';

import type { AppState, StatusTone } from '../state.ts';
import { error, meta, success, type Paint } from '../theme.ts';
import type { ArgsBar } from './args-bar.ts';
import { CommitBox, type CommitBoxOptions } from './commit.ts';

const BELOW_MESSAGE_ROWS = 2;

const LIST_HINTS =
  'space stage · a all · A unstage · c commit · enter diff · o open · tab files · p pull · P push · q quit';
const DIFF_HINTS = 'esc back · j/k scroll · pageup/pagedown page · o open · tab files · p pull · P push · q quit';
const COMMIT_HINTS = 'enter commit · shift+enter newline · esc cancel';
const SUGGEST_HINT = 'ctrl+g suggest';
const SUGGEST_HINTS = 'esc cancel · suggesting commit message…';
const LOG_HINTS = 'esc/q back · j/k scroll · pageup/pagedown page';
const TREE_HINTS = 'enter open · o open · ←/→ fold · tab git · r refresh · q quit';
const FILE_HINTS = 'esc back · j/k scroll · pageup/pagedown page · o open · tab git · q quit';
const WORKTREES_HINTS = 'n new worktree · o open · j/k move · tab files · r refresh · q quit';
const SCRIPTS_HINTS = 'enter args · j/k move · tab files · r rescan · q quit';
const REF_HINTS = 'enter checkout · j/k move · h/l section · r refresh · q quit';
const ARGS_HINTS = 'enter run · esc close';
const ARGS_HINTS_COMPLETE = 'enter run · tab complete · esc close';
const CREATE_HINTS = 'enter create · esc close';
const RUN_HINTS = 'esc back/cancel · j/k scroll · pageup/pagedown page';
const OPEN_HINT = 'o open';

const TONES: Record<StatusTone, Paint> = {
  neutral: meta,
  success,
  error,
};

export type FooterOptions = CommitBoxOptions & {
  argsBar: ArgsBar;
  createBar: ArgsBar;
  openEnabled: () => boolean;
};

export class Footer implements Component, Focusable {
  focused = false;

  private readonly state: AppState;
  private readonly options: FooterOptions;
  private readonly message: CommitBox;

  constructor(state: AppState, options: FooterOptions) {
    this.state = state;
    this.options = options;
    this.message = new CommitBox(options);
  }

  // Panes are laid out before the footer, so a stale height makes the stack one row too tall and the shrink pass
  // takes that row from the tab bar. The box therefore measures itself at the terminal's current width, which is the
  // footer's width because the VStack stretches every child, and a resize cannot leave a frame measured at the old one.
  get height(): number {
    const box = this.boxVisible() ? this.message.height : 0;
    const args = this.argsVisible() ? this.options.argsBar.height : 0;
    const create = this.createVisible() ? this.options.createBar.height : 0;

    return box + args + create + BELOW_MESSAGE_ROWS;
  }

  clearMessage(): void {
    this.message.clear();
  }

  setMessage(text: string): void {
    this.message.setMessage(text);
  }

  invalidate(): void {
    this.message.invalidate();
  }

  handleInput(data: string): void {
    this.message.handleInput(data);
  }

  handleMouse(event: TuiMouseEvent): TuiMouseEventResult | undefined {
    if (!this.boxVisible()) return undefined;
    if (event.button !== 'left') return undefined;
    if (event.type !== 'press' && event.type !== 'click') return undefined;

    this.message.handleMouse(event);

    return { handled: true, focus: true };
  }

  render(width: number): readonly string[] {
    this.message.focused = this.focused;

    const status = this.state.statusLine === '' ? '' : ` ${TONES[this.state.statusTone](this.state.statusLine)}`;

    return [
      ...(this.boxVisible() ? this.message.render(width) : []),
      ...(this.argsVisible() ? this.options.argsBar.render(width) : []),
      ...(this.createVisible() ? this.options.createBar.render(width) : []),
      truncateToWidth(status, width, '…'),
      truncateToWidth(` ${meta(this.hints())}`, width, '…'),
    ];
  }

  private boxVisible(): boolean {
    return this.state.mode === 'git' && this.state.gitView === 'changes' && this.state.view === 'list';
  }

  private argsVisible(): boolean {
    return this.state.mode === 'scripts' && this.state.argsOpen && this.options.argsBar.isOpen;
  }

  private createVisible(): boolean {
    return this.state.mode === 'worktrees' && this.state.createOpen && this.options.createBar.isOpen;
  }

  private hints(): string {
    const hints = this.contextHints();
    if (this.options.openEnabled()) return hints;

    return hints
      .split(' · ')
      .filter((hint) => hint !== OPEN_HINT)
      .join(' · ');
  }

  private contextHints(): string {
    if (this.state.mode === 'files') return this.state.treeView === 'file' ? FILE_HINTS : TREE_HINTS;
    if (this.state.mode === 'worktrees') return this.createVisible() ? CREATE_HINTS : WORKTREES_HINTS;
    if (this.state.mode === 'scripts') {
      if (this.argsVisible()) return this.options.argsBar.hasVariables ? ARGS_HINTS_COMPLETE : ARGS_HINTS;

      return this.state.scriptView === 'run' ? RUN_HINTS : SCRIPTS_HINTS;
    }

    if (this.state.gitView === 'branches' || this.state.gitView === 'tags') return REF_HINTS;
    if (this.state.view === 'diff') return DIFF_HINTS;
    if (this.state.view === 'log') return LOG_HINTS;
    if (this.state.suggesting) return SUGGEST_HINTS;
    if (this.focused) return this.options.suggestEnabled() ? `${COMMIT_HINTS} · ${SUGGEST_HINT}` : COMMIT_HINTS;

    return LIST_HINTS;
  }
}
