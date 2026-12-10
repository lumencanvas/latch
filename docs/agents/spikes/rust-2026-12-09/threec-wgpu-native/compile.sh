#!/usr/bin/env bash
# Compile three.c (GLES + WebGPU) against wgpu-native's webgpu.h. $1 = three.c checkout, $2 = out dir
set -u
T=$1 OUT=$2 WN=$(cd "$(dirname "$0")/../wgpu-native/ffi" && pwd) GLI=$(cd "$(dirname "$0")/../glinc" && pwd)
mkdir -p "$OUT/obj"; objs=()
for s in math core geometry curves animation raycaster loaders gltf renderer backend_gles gen_program gen/programs_gl gen/programs_dfg gen_wgpu gen/programs_wgpu; do
  W="-std=c99 -Wall -Wno-unused-parameter -Wno-missing-field-initializers"; [ $s = gltf ] && W="-std=c99 -w"
  o="$OUT/obj/${s//\//_}.o"; log="$OUT/${s//\//_}.log"
  cc -O2 $W -DT3_WGPU -I "$WN/../../wninc" -I "$WN/webgpu-headers" -I "$WN" -I "$GLI" -include "$(dirname "$0")/../t3host/compat.h" -D_POSIX_C_SOURCE=200809L -I "$T/include" -I "$T/src" -c "$T/src/$s.c" -o "$o" 2>"$log" || echo "FAIL $s"
  objs+=("$o")
done
ar rcs "$OUT/libthree.a" "${objs[@]}" 2>/dev/null
