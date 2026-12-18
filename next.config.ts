import type { NextConfig } from 'next';
import { existsSync, readFileSync } from 'node:fs';

// Written by scripts/version.mjs (prebuild/predev).
const build = existsSync('public/version.txt') ? readFileSync('public/version.txt', 'utf8').trim() : 'dev';

const securityHeaders = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=()' },
];

export default {
  env: { NEXT_PUBLIC_BUILD: build },
  async headers() {
    return [{ source: '/(.*)', headers: securityHeaders }];
  },
} satisfies NextConfig;
