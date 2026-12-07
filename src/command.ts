import path from 'node:path';

import type { ScriptEntry } from './scripts.ts';

const MAKE_COMMAND = 'make';
const FALLBACK_INTERPRETER = 'sh';

export function scriptCommand(entry: ScriptEntry, args: readonly string[]): { command: string; args: string[] } {
  if (entry.kind === 'make') {
    return {
      command: MAKE_COMMAND,
      args: [
        '-C',
        path.dirname(entry.file),
        '-f',
        path.basename(entry.file),
        '--no-print-directory',
        entry.target ?? '',
        ...args,
      ],
    };
  }

  return { command: entry.interpreter ?? FALLBACK_INTERPRETER, args: [entry.file, ...args] };
}
