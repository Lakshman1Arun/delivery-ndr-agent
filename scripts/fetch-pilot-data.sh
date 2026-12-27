#!/usr/bin/env bash
# Downloads the pilot pack (client brief, kickoff transcript, 2,000 NDR events,
# 300 sample conversations) into data/ for the eval harness and local testing.
set -euo pipefail

cd "$(dirname "$0")/.."
mkdir -p data
PACK_URL="${PACK_URL:-https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797841775583-dellivery_pack_v1.1.zip}"

if [ -f data/sample_conversations.jsonl ]; then
  echo "Pilot data already present in data/ - nothing to do."
  exit 0
fi

echo "Downloading pilot pack..."
archive=$(mktemp)
trap 'rm -f "$archive"' EXIT
curl -L --fail -o "$archive" "$PACK_URL"
unzip -o -j "$archive" -d data 'client_brief.md' 'kickoff_transcript.md' 'ndr_events.jsonl' 'sample_conversations.jsonl' 'README.md'
echo "Saved: client_brief.md kickoff_transcript.md ndr_events.jsonl sample_conversations.jsonl"
echo "NOTE: data/ is gitignored - do not commit customer PII."
