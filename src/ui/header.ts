import { truncateToWidth, visibleWidth, type Component } from '@earendil-works/pi-tui';

import { indexHasChanges } from '../git.ts';
import type { AppState } from '../state.ts';
import { accent, label, meta, value, warning } from '../theme.ts';
import type { RunSummary } from './run-view.ts';

export const HEADER_HEIGHT = 1;

export type TreeStats = { files: number; truncated: boolean };

export type ScriptStats = { scripts: number; targets: number; truncated: boolean };

export type HeaderOptions = {
  diffPath: () => string | null;
  repoName: string;
  treeStats: () => TreeStats;
  scriptStats: () => ScriptStats;
  scriptRun: () => RunSummary | null;
};

export class Header implements Component {
  readonly height = HEADER_HEIGHT;

  private readonly state: AppState;
  private readonly options: HeaderOptions;

  constructor(state: AppState, options: HeaderOptions) {
    this.state = state;
    this.options = options;
  }

  invalidate(): void {}

  render(width: number): readonly string[] {
    if (this.state.mode === 'files') return [truncateToWidth(this.filesLine(), width, '…')];
    if (this.state.mode === 'worktrees') return [truncateToWidth(this.worktreesLine(), width, '…')];
    if (this.state.mode === 'scripts') return [truncateToWidth(this.scriptsLine(), width, '…')];
    if (this.state.gitView === 'branches') return [truncateToWidth(this.branchesLine(), width, '…')];
    if (this.state.gitView === 'tags') return [truncateToWidth(this.tagsLine(), width, '…')];

    const line = this.state.view === 'diff' ? this.diffLine() : this.listLine(width);
    return [truncateToWidth(line, width, '…')];
  }

  private filesLine(): string {
    if (this.state.treeView === 'file') return this.previewLine();

    const { files, truncated } = this.options.treeStats();
    const count = `${accent(String(files))} ${label(files === 1 ? 'file' : 'files')}`;
    const capped = truncated ? ` ${meta('·')} ${label('truncated')}` : '';

    return ` ${value(this.options.repoName)} ${meta('·')} ${count}${capped}`;
  }

  private previewLine(): string {
    const path = this.state.filePath;
    if (path === null) return ` ${value('file')}`;

    return ` ${value(path)}`;
  }

  private worktreesLine(): string {
    const count = this.state.worktrees.length;

    return ` ${value(this.options.repoName)} ${meta('·')} ${accent(String(count))} ${label(count === 1 ? 'worktree' : 'worktrees')}`;
  }

  private scriptsLine(): string {
    const run = this.options.scriptRun();
    if (run !== null && this.state.scriptView === 'run') {
      return ` ${value(run.label)} ${meta('·')} ${label(run.text)}`;
    }

    const { scripts, targets, truncated } = this.options.scriptStats();
    const shell = `${accent(String(scripts))} ${label(scripts === 1 ? 'script' : 'scripts')}`;
    const make = `${accent(String(targets))} ${label(targets === 1 ? 'make target' : 'make targets')}`;
    const capped = truncated ? ` ${meta('·')} ${label('truncated')}` : '';

    return ` ${value(this.options.repoName)} ${meta('·')} ${shell} ${meta('·')} ${make}${capped}`;
  }

  private branchesLine(): string {
    const count = this.state.branchRefs.length;

    return ` ${value(this.options.repoName)} ${meta('·')} ${accent(String(count))} ${label(count === 1 ? 'branch' : 'branches')}`;
  }

  private tagsLine(): string {
    const count = this.state.tagRefs.length;

    return ` ${value(this.options.repoName)} ${meta('·')} ${accent(String(count))} ${label(count === 1 ? 'tag' : 'tags')}`;
  }

  private listLine(width: number): string {
    const branch = this.branchSegment();

    if (this.state.unborn) {
      const withSuffix = `${branch} ${meta('·')} ${label('no commits yet')}`;
      return visibleWidth(withSuffix) <= width ? withSuffix : branch;
    }

    const changed = `${accent(String(this.state.files.length))} ${label('changed')}`;
    const staged = `${accent(String(this.state.staged.size))} ${label('staged')}`;
    const withCounts = `${branch} ${meta('·')} ${changed} ${meta('·')} ${staged}`;

    return visibleWidth(withCounts) <= width ? withCounts : branch;
  }

  private branchSegment(): string {
    if (this.state.detached) return ` ${warning(`detached at ${this.state.branch}`)}`;

    const ahead = this.state.ahead > 0 ? ` ${accent(`↑${this.state.ahead}`)}` : '';
    const behind = this.state.behind > 0 ? ` ${accent(`↓${this.state.behind}`)}` : '';

    return ` ${value(this.state.branch)}${ahead}${behind}`;
  }

  private diffLine(): string {
    const path = this.options.diffPath();
    if (path === null) return ` ${value('diff')}`;

    const entry = this.state.files.find((file) => file.path === path);
    if (entry === undefined) return ` ${value(path)}`;

    const mode = indexHasChanges(entry) ? 'staged' : 'worktree';
    return ` ${value(path)} ${meta(`· ${mode}`)}`;
  }
}
