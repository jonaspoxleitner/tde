#!/usr/bin/env node
import { writeFileSync } from 'node:fs';

const mode = process.env.TDE_FAKE_AI_MODE;

if (mode === undefined) process.exit(0);

const chunks = [];

for await (const chunk of process.stdin) chunks.push(chunk);

const input = Buffer.concat(chunks).toString('utf8');
const stdinFile = process.env.TDE_FAKE_AI_STDIN_FILE;
if (stdinFile !== undefined) writeFileSync(stdinFile, input);

if (mode === 'echo') {
  process.stdout.write(input);
  process.exit(0);
}

if (mode === 'fail') {
  process.stderr.write(`${process.env.TDE_FAKE_AI_ERROR ?? 'fake ai failed'}\n`);
  process.exit(Number.parseInt(process.env.TDE_FAKE_AI_EXIT ?? '1', 10));
}

if (mode === 'sleep') {
  await new Promise((resolve) => setTimeout(resolve, 60_000));
  process.exit(0);
}

if (mode === 'huge') {
  await new Promise((resolve) => process.stdout.write('x'.repeat(2 << 20), resolve));
  process.exit(0);
}

process.stdout.write(`${process.env.TDE_FAKE_AI_MESSAGE ?? 'Add fake suggestion'}\n`);
