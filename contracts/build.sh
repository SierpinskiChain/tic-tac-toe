#!/usr/bin/env bash
# Build the TicTacToe winners-log contract to WASM.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
cd "$HERE"
mkdir -p artifacts
zig build-exe -target wasm32-freestanding -O ReleaseSmall -fno-entry -rdynamic \
  --export=record --export=total --export=wins --export=get \
  tic-tac-toe.zig -femit-bin=artifacts/tic-tac-toe.wasm
ls -lh artifacts/tic-tac-toe.wasm
