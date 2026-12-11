import type { NextConfig } from 'next';
import { existsSync, readFileSync } from 'node:fs';

// Written by scripts/version.mjs (prebuild/predev).
const build = existsSync('public/version.txt') ? readFileSync('public/version.txt', 'utf8').trim() : 'dev';
export default { env: { NEXT_PUBLIC_BUILD: build } } satisfies NextConfig;
