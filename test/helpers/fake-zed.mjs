#!/usr/bin/env node
import { writeFileSync } from 'node:fs';

const argvFile = process.env.TDE_FAKE_ZED_ARGV_FILE;
if (argvFile !== undefined) writeFileSync(argvFile, JSON.stringify(process.argv.slice(2)));

const mode = process.env.TDE_FAKE_ZED_MODE;

if (mode === 'fail') {
  process.stderr.write(`${process.env.TDE_FAKE_ZED_ERROR ?? 'fake zed failed'}\nsecond line\n`);
  process.exit(Number.parseInt(process.env.TDE_FAKE_ZED_EXIT ?? '1', 10));
}

if (mode === 'huge') {
  await new Promise((resolve) => process.stderr.write('x'.repeat(128 << 10), resolve));
  process.exit(0);
}

if (mode === 'sleep') {
  process.stderr.on('error', () => process.exit(0));
  const keepalive = setInterval(() => process.stderr.write(' '), 100);
  await new Promise((resolve) => setTimeout(resolve, 60_000));
  clearInterval(keepalive);
  process.exit(0);
}

process.exit(0);
