import { getKeybindings, matchesKey, ScrollView, truncateToWidth, type Component } from '@earendil-works/pi-tui';

import { meta } from '../theme.ts';

const ELLIPSIS = '…';
const EMPTY_LABEL = 'no output';

export class LogDoc implements Component {
  private lines: string[] = [];

  get lineCount(): number {
    return this.lines.length;
  }

  setText(text: string): void {
    const lines = text.split('\n');
    if (lines[lines.length - 1] === '') lines.pop();

    this.lines = lines;
  }

  clear(): void {
    this.lines = [];
  }

  append(line: string): void {
    this.lines.push(line);
  }

  trimHead(count: number): void {
    if (count > 0) this.lines.splice(0, count);
  }

  invalidate(): void {}

  render(width: number): readonly string[] {
    if (this.lines.length === 0) return [truncateToWidth(meta(EMPTY_LABEL), width, ELLIPSIS)];

    return this.lines.map((line) => truncateToWidth(line, width, ELLIPSIS));
  }
}

export type LogPaneOptions = {
  follow?: 'none' | 'end';
};

export class LogPane implements Component {
  readonly capturesViewportInput = true;
  readonly view: ScrollView;

  private readonly document = new LogDoc();

  constructor(options: LogPaneOptions = {}) {
    this.view = new ScrollView(this, { scrollbar: 'auto', follow: options.follow ?? 'none' });
  }

  get lineCount(): number {
    return this.document.lineCount;
  }

  open(text: string): void {
    this.document.setText(text);
    this.view.scrollToStart();
  }

  clear(): void {
    this.document.clear();
    this.view.scrollToStart();
  }

  append(line: string): void {
    this.document.append(line);
  }

  trimHead(count: number): void {
    this.document.trimHead(count);
  }

  invalidate(): void {}

  render(width: number): readonly string[] {
    return this.document.render(width);
  }

  handleInput(data: string): void {
    if (matchesKey(data, 'down') || matchesKey(data, 'j')) {
      this.view.scrollBy(1);
      return;
    }

    if (matchesKey(data, 'up') || matchesKey(data, 'k')) {
      this.view.scrollBy(-1);
      return;
    }

    const keybindings = getKeybindings();
    const page = Math.max(1, this.view.viewportHeight - 1);

    if (keybindings.matches(data, 'tui.altScreen.pageDown')) {
      this.view.scrollBy(page);
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.pageUp')) {
      this.view.scrollBy(-page);
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.top')) {
      this.view.scrollToStart();
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.bottom')) {
      this.view.scrollToEnd();
    }
  }
}
