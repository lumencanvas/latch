/*
 * What ONNX Runtime's macOS build calls in libc++ that macOS 12's libc++ doesn't have (both came
 * in 13.3): std::to_chars for floating point and std::__libcpp_verbose_abort. Built as a library
 * that re-exports the system's libc++ and adds these, and the macos12/ copy of ONNX Runtime is
 * pointed at it in place of /usr/lib/libc++.1.dylib (native/fetch-runtime.sh). Only that copy
 * loads it, and only on a macOS without them (latch-host-ai's runtime.rs).
 *
 * ONNX Runtime prints floats with to_chars (names, messages, attribute strings), never computes
 * with them, so these print the shortest decimal that reads back the same, through printf.
 */
#include <errno.h>
#include <stdarg.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

typedef struct { char *ptr; int ec; } to_chars_result;

enum { SCIENTIFIC = 1, FIXED = 2, HEX = 4, GENERAL = 3 };

static to_chars_result put(char *first, char *last, const char *s) {
    size_t n = strlen(s);
    if ((size_t)(last - first) < n) return (to_chars_result){ last, EOVERFLOW };
    memcpy(first, s, n);
    return (to_chars_result){ first + n, 0 };
}

/* What printf writes for `fmt` at precision `p` (hex without the 0x that to_chars leaves out). */
static void format(double v, int fmt, int p, char *buf, size_t size) {
    switch (fmt) {
    case SCIENTIFIC: snprintf(buf, size, "%.*e", p, v); break;
    case FIXED: snprintf(buf, size, "%.*f", p, v); break;
    case HEX: {
        if (p < 0) snprintf(buf, size, "%a", v); else snprintf(buf, size, "%.*a", p, v);
        char *x = strstr(buf, "0x");
        if (x) memmove(x, x + 2, strlen(x + 2) + 1);
        break;
    }
    default: snprintf(buf, size, "%.*g", p, v); break;
    }
}

/* The shortest `fmt` that reads back as `v` (as a float where `is_float`). */
static void shortest(double v, int fmt, int is_float, char *buf, size_t size) {
    if (fmt == HEX) { format(v, HEX, -1, buf, size); return; }
    for (int p = fmt == FIXED || fmt == SCIENTIFIC ? 0 : 1; p <= 1100; p++) {
        format(v, fmt, p, buf, size);
        double back = strtod(buf, NULL);
        if (is_float ? (float)back == (float)v : back == v) return;
    }
}

#define TO_CHARS(suffix, type, is_float)                                                           \
    to_chars_result _ZNSt3__18to_charsEPcS0_##suffix(char *first, char *last, type v) {            \
        char b[1200]; shortest((double)v, GENERAL, is_float, b, sizeof b); return put(first, last, b); \
    }                                                                                              \
    to_chars_result _ZNSt3__18to_charsEPcS0_##suffix##NS_12chars_formatE(char *first, char *last,   \
                                                                          type v, int fmt) {       \
        char b[1200]; shortest((double)v, fmt, is_float, b, sizeof b); return put(first, last, b);  \
    }                                                                                              \
    to_chars_result _ZNSt3__18to_charsEPcS0_##suffix##NS_12chars_formatEi(char *first, char *last,  \
                                                                           type v, int fmt, int p) { \
        char b[1200]; format((double)v, fmt, p, b, sizeof b); return put(first, last, b);          \
    }

TO_CHARS(d, double, 0)
TO_CHARS(f, float, 1)
TO_CHARS(e, long double, 0)

/* libc++'s assertion message, then abort. */
__attribute__((noreturn)) void _ZNSt3__122__libcpp_verbose_abortEPKcz(const char *format, ...) {
    va_list ap;
    va_start(ap, format);
    vfprintf(stderr, format, ap);
    va_end(ap);
    abort();
}
