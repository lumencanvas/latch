/*
 * bellows-voice's VocalVoice (cpp/src/bellows_voice/engines/vocal.h) behind a C ABI, natively: what
 * its WebAssembly module's bvw_* exports do (cpp/wasm/voice.cpp), without the module's one shared
 * I/O buffer, since a native caller hands the kernel's block buffers straight in. Built as the
 * module builds it: BELLOWS_REAL=double, BELLOWS_VOICE_MAX_RATE 192000, musl's libm.
 */
#include <stdlib.h>

#include "bellows_voice/config.h"
#include "bellows_voice/engines/vocal.h"
#include "bellows_voice/probe/tap.h"

using bellows::real;
using bellows::voice::kVocalParamCount;
using bellows::voice::VocalVoice;

/** Placement new, as <new> has it: that header brings in the C++ library, and Windows' wants a newer
 *  clang and more of <math.h> than ours declares. */
inline void* operator new(__SIZE_TYPE__, void* at) noexcept { return at; }

namespace {
/** The lowest rate a voice is made at: the lowest an AudioContext runs at (voice.cpp's kMinRate). */
constexpr int kMinRate = 3000;
}  // namespace

extern "C" {

int lv_vocal_param_count() { return kVocalParamCount; }
const char* lv_vocal_param_name(int i) { return i >= 0 && i < kVocalParamCount ? bellows::voice::kVocalParams[i].name : ""; }
int lv_vocal_max_rate() { return bellows::voice::kMaxRate; }
int lv_vocal_min_rate() { return kMinRate; }

/** A voice at rate sr from kVocalParamCount values (NaN: the default) and its PRNG label, or null. */
VocalVoice* lv_vocal_new(real sr, const real* vals, const char* label) {
  if (!(sr >= static_cast<real>(kMinRate) && sr <= static_cast<real>(bellows::voice::kMaxRate))) return nullptr;
  void* p = malloc(sizeof(VocalVoice));
  if (!p) return nullptr;
  VocalVoice* v = new (p) VocalVoice();
  if (!v->Init(sr, vals, label)) {
    v->~VocalVoice();
    free(p);
    return nullptr;
  }
  return v;
}

void lv_vocal_free(VocalVoice* v) {
  if (!v) return;
  v->~VocalVoice();
  free(v);
}

int lv_vocal_on(VocalVoice* v, real hz, real vel) {
  v->NoteOn(hz, vel);
  return v->Active() ? 1 : 0;
}
int lv_vocal_off(VocalVoice* v) {
  v->NoteOff();
  return v->Active() ? 1 : 0;
}
int lv_vocal_set(VocalVoice* v, int i, real x) {
  if (i >= 0 && i < kVocalParamCount) v->SetParam(i, x);
  return v->Active() ? 1 : 0;
}
int lv_vocal_active(VocalVoice* v) { return v->Active() ? 1 : 0; }
/** Adds frames [from, to) of the voice into l and r; returns Active() after. */
int lv_vocal_process(VocalVoice* v, float* l, float* r, int from, int to) {
  if (to > from) v->Process(l, r, from, to);
  return v->Active() ? 1 : 0;
}

/* The articulator probe's rows (probe/tap.h), which a voice whose `probe` param names a slot writes. */
real* lv_vocal_tap() { return bellows::voice::gProbeTap; }
int lv_vocal_tap_values() { return bellows::voice::kProbeSlots * bellows::voice::kFrameStride; }
void lv_vocal_tap_clear(int slot) { bellows::voice::ClearTapRow(slot); }

}  // extern "C"
