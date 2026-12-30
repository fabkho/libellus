#!/usr/bin/env bash
# Export the env of a throwaway Supabase stack into the current shell, reading
# `supabase status -o json` (no eval; the safety hook blocks dynamic eval).
#   source scripts/stack-env.sh /tmp/libellus-notes-n1
# Exports: SUPABASE_URL, SUPABASE_ANON_KEY, SUPABASE_SERVICE_ROLE_KEY,
#          SUPABASE_DB_URL, MAILPIT_URL. Fails closed: no partial export.
# shellcheck shell=bash

_libellus_stack_env() {
  local stack="${1:-}"
  if [ -z "$stack" ]; then
    echo "usage: source scripts/stack-env.sh <stack-dir>" >&2
    return 1
  fi
  if ! command -v supabase >/dev/null 2>&1; then
    echo "stack-env: supabase CLI not found" >&2
    return 1
  fi
  local json
  if ! json="$(cd "$stack" && supabase status -o json 2>/dev/null)"; then
    echo "stack-env: supabase status failed in $stack" >&2
    return 1
  fi
  local parsed
  if ! parsed="$(LIBELLUS_STATUS_JSON="$json" node -e '
    const raw = process.env.LIBELLUS_STATUS_JSON ?? ""
    let s
    try { s = JSON.parse(raw) } catch { process.exit(1) }
    const map = {
      SUPABASE_URL: s.API_URL,
      SUPABASE_ANON_KEY: s.ANON_KEY,
      SUPABASE_SERVICE_ROLE_KEY: s.SERVICE_ROLE_KEY,
      SUPABASE_DB_URL: s.DB_URL,
      MAILPIT_URL: s.MAILPIT_URL ?? s.INBUCKET_URL,
    }
    for (const [key, value] of Object.entries(map)) {
      if (!value) process.exit(1)
      if (String(value).includes("\n")) process.exit(1)
      console.log(`${key}=${value}`)
    }
  ')"; then
    echo "stack-env: supabase status did not report all five values (is $stack running?)" >&2
    return 1
  fi
  local kv key value
  while IFS= read -r kv; do
    [ -n "$kv" ] || continue
    key="${kv%%=*}"
    value="${kv#*=}"
    case "$key" in
      SUPABASE_URL|SUPABASE_ANON_KEY|SUPABASE_SERVICE_ROLE_KEY|SUPABASE_DB_URL|MAILPIT_URL)
        export "$key=$value" ;;
      *)
        echo "stack-env: unexpected key $key" >&2; return 1 ;;
    esac
  done <<< "$parsed"
}

_libellus_stack_env "$@"
