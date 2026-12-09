import { getKeybindings, matchesKey, ScrollView, truncateToWidth, type Component } from '@earendil-works/pi-tui';

import { error, meta } from '../theme.ts';
import { normalizeContent, textOf, type PaneContent } from './content.ts';

const ELLIPSIS = '…';
const DEFAULT_LOADING_LABEL = 'loading …';

export type PaneDocument = Component & { lineAt?: (row: number) => number | null };

export type PathPaneOptions = {
  load: (path: string) => Promise<string | PaneContent>;
  createDocument: (
    content: () => PaneContent,
    viewportRows: () => number,
    currentPath: () => string | null,
  ) => PaneDocument;
  onUpdate?: () => void;
  loadingLabel?: string;
};

export class PathPane implements Component {
  readonly capturesViewportInput = true;
  readonly view: ScrollView;
  loading = false;
  error = '';

  private content: PaneContent = { kind: 'text', text: '' };
  private readonly load: (path: string) => Promise<string | PaneContent>;
  private readonly onUpdate: (() => void) | undefined;
  private readonly document: PaneDocument;
  private readonly loadingLabel: string;
  private requestSeq = 0;
  private path: string | null = null;

  constructor(options: PathPaneOptions) {
    this.load = options.load;
    this.onUpdate = options.onUpdate;
    this.document = options.createDocument(
      () => this.content,
      () => this.viewportRows,
      () => this.path,
    );
    this.loadingLabel = options.loadingLabel ?? DEFAULT_LOADING_LABEL;
    this.view = new ScrollView(this, { scrollbar: 'auto', follow: 'none' });
  }

  get currentPath(): string | null {
    return this.path;
  }

  get viewportRows(): number {
    return this.view.viewportHeight;
  }

  get text(): string {
    return textOf(this.content);
  }

  lineAtTop(): number | null {
    return this.document.lineAt?.(this.view.scrollTop) ?? null;
  }

  open(path: string): void {
    this.path = path;
    this.content = { kind: 'text', text: '' };
    this.error = '';
    this.view.scrollToStart();
    void this.reload();
  }

  async reload(): Promise<void> {
    const path = this.path;
    if (path === null) return;

    const seq = (this.requestSeq += 1);
    this.loading = true;
    this.error = '';
    this.onUpdate?.();

    try {
      const content = normalizeContent(await this.load(path));
      if (seq !== this.requestSeq) return;

      this.content = content;
    } catch (error) {
      if (seq !== this.requestSeq) return;

      this.error = error instanceof Error ? error.message : String(error);
    } finally {
      if (seq === this.requestSeq) {
        this.loading = false;
        this.onUpdate?.();
      }
    }
  }

  invalidate(): void {
    this.document.invalidate();
  }

  render(width: number): readonly string[] {
    if (this.loading) return [truncateToWidth(meta(this.loadingLabel), width, ELLIPSIS)];
    if (this.error !== '') return [truncateToWidth(error(this.error), width, ELLIPSIS)];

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
    const viewportHeight = this.view.viewportHeight;

    if (keybindings.matches(data, 'tui.altScreen.pageDown')) {
      this.view.scrollBy(Math.max(1, viewportHeight - 1));
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.pageUp')) {
      this.view.scrollBy(-Math.max(1, viewportHeight - 1));
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.halfPageDown')) {
      this.view.scrollBy(Math.max(1, Math.floor(viewportHeight / 2)));
      return;
    }

    if (keybindings.matches(data, 'tui.altScreen.halfPageUp')) {
      this.view.scrollBy(-Math.max(1, Math.floor(viewportHeight / 2)));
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
