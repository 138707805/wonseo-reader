#!/usr/bin/env bash
# Deploy the AI proxy with the official Supabase CLI. Token: SUPABASE_ACCESS_TOKEN, or (Claude Code cloud) a placeholder
# that the session proxy replaces with the stored api.supabase.com secret. Built at runtime so no token-shaped string is committed.
set -euo pipefail
cd "$(dirname "$0")/.."
export SUPABASE_ACCESS_TOKEN="${SUPABASE_ACCESS_TOKEN:-sbp_$(printf '0%.0s' $(seq 40))}"
npx --yes supabase@3.1.0 functions deploy wonseo-ai --remote=scsbabdqfvwhdocibuup --use-api --no-verify-jwt --yes
