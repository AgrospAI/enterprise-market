#!/usr/bin/env bash

# Write out repo metadata
node ./scripts/write-repo-metadata.cjs > content/repo-metadata.json

# Fetch EVM networks metadata
node ./scripts/write-networks-metadata.cjs > content/networks-metadata.json

# Write runtime config for local dev/start
node ./scripts/write-runtime-config.cjs

# Serve archive worker and WASM from the same origin
node ./scripts/prepare-file-viewer.cjs
