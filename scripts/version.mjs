// Writes the build's commit to public/version.txt; next.config bakes the same value into the page,
// so an open tab can tell that a newer version is live (components/NewVersion.tsx).
import { execSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
let v = process.env.VERCEL_GIT_COMMIT_SHA;
try { v ||= execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { /* no git */ }
writeFileSync('public/version.txt', v || 'dev');
