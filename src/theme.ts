import {
  backgroundAnsi,
  foregroundAnsi,
  getTerminalColorMode,
  parseColor,
  type EditorTheme,
} from '@earendil-works/pi-tui';

export type Paint = (text: string) => string;
export type Appearance = 'dark' | 'light';

type Token = 'text' | 'muted' | 'dim' | 'accent' | 'success' | 'error' | 'warning' | 'info' | 'selectedBg';

const DARK: Record<Token, string> = {
  text: 'okhsl(234 3% 89%)',
  muted: 'okhsl(229 6% 67%)',
  dim: 'okhsl(229 8% 56%)',
  accent: 'okhsl(295 50% 67%)',
  success: 'okhsl(159 59% 67%)',
  error: 'okhsl(20 72% 67%)',
  warning: 'okhsl(83 88% 67%)',
  info: 'okhsl(202 58% 67%)',
  selectedBg: 'okhsl(233 41% 24%)',
};

const LIGHT: Record<Token, string> = {
  text: 'okhsl(225 5% 27%)',
  muted: 'okhsl(229 8% 47%)',
  dim: 'okhsl(229 7% 59%)',
  accent: 'okhsl(295 60% 46%)',
  success: 'okhsl(159 75% 46%)',
  error: 'okhsl(20 91% 47%)',
  warning: 'okhsl(83 99% 47%)',
  info: 'okhsl(231 68% 47%)',
  selectedBg: 'okhsl(235 19% 91%)',
};

const FG_RESET = '\u001b[39m';
const BG_RESET = '\u001b[49m';

type Sequences = { fg: Record<Token, string>; bg: Record<Token, string> };

function sequences(palette: Record<Token, string>): Sequences {
  const mode = getTerminalColorMode();
  const fg = {} as Record<Token, string>;
  const bg = {} as Record<Token, string>;

  for (const token of Object.keys(palette) as Token[]) {
    const color = parseColor(palette[token]);
    fg[token] = foregroundAnsi(color, mode);
    bg[token] = backgroundAnsi(color, mode);
  }

  return { fg, bg };
}

const ANSI: Record<Appearance, Sequences> = { dark: sequences(DARK), light: sequences(LIGHT) };
let appearance: Appearance = 'dark';

export function setAppearance(next: Appearance): void {
  appearance = next;
}

export function getAppearance(): Appearance {
  return appearance;
}

function paint(token: Token): Paint {
  return (text) => `${ANSI[appearance].fg[token]}${text}${FG_RESET}`;
}

export const text = paint('text');
export const label = paint('muted');
export const meta = paint('dim');
export const value = paint('text');
export const accent = paint('accent');
export const success = paint('success');
export const error = paint('error');
export const warning = paint('warning');
export const info = paint('info');
export const addition = success;
export const deletion = error;
export const hunk = info;
export const cursor = accent;

export const editorTheme: EditorTheme = {
  borderColor: accent,
  selectList: {
    selectedPrefix: accent,
    selectedText: text,
    description: meta,
    scrollInfo: meta,
    noMatch: meta,
  },
};

export function selectedRow(content: string): string {
  return `${ANSI[appearance].bg.selectedBg}${content}${BG_RESET}`;
}

export function stagedGlyph(): string {
  return success('▣');
}

export function unstagedGlyph(): string {
  return meta('▢');
}

export const statusStyle: Record<string, Paint> = {
  M: warning,
  A: success,
  D: error,
  R: info,
  C: info,
  U: error,
  '?': meta,
};
