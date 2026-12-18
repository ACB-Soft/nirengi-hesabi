#!/usr/bin/env bash
# RTKLIB-EX rnx2rtkp -> WebAssembly (WASI preview1) derlemesi
# Gereken: wasi-sdk (https://github.com/WebAssembly/wasi-sdk/releases), RTKLIB-EX kaynağı
#   WASI_SDK=/yol/wasi-sdk-25.0  RTKLIB=/yol/RTKLIB  ./build.sh
set -euo pipefail
WASI_SDK="${WASI_SDK:?WASI_SDK ayarlayın}"
RTKLIB="${RTKLIB:?RTKLIB kaynak yolunu ayarlayın}"
OUT="${OUT:-$(dirname "$0")/../src/rtklib/rnx2rtkp.wasm}"
SRC="$RTKLIB/src"
OPTS="-DENAGLO -DENAGAL -DENAQZS -DENACMP -DNFREQ=3 -DNEXOBS=3"
"$WASI_SDK/bin/clang" --target=wasm32-wasip1 --sysroot="$WASI_SDK/share/wasi-sysroot" \
  -std=c99 -O3 -w -D_GNU_SOURCE -D_WASI_EMULATED_PROCESS_CLOCKS -D_WASI_EMULATED_SIGNAL \
  -I"$SRC" $OPTS \
  "$RTKLIB/app/consapp/rnx2rtkp/rnx2rtkp.c" "$(dirname "$0")/wasm_stubs.c" \
  "$SRC"/{rtkcmn,trace,rinex,rtkpos,postpos,solution,lambda,geoid,sbas,preceph,pntpos,ephemeris,options,ppp,ppp_ar,rtcm,rtcm2,rtcm3,rtcm3e,ionex,tides,sofa}.c \
  -lwasi-emulated-process-clocks -lwasi-emulated-signal -lm \
  -Wl,-z,stack-size=8388608 -Wl,--initial-memory=67108864 -Wl,--max-memory=2147483648 \
  -Wl,--strip-all -o "$OUT"
echo "OK -> $OUT ($(stat -c%s "$OUT") bayt)"
