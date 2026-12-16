// Asked of Core Text on macOS 12 for native/crates/latch-canvas/src/fonts.rs (E.4): which face
// CTFontCreateForString, as Chrome asks it, falls back to for a character from a primary font.
// Build: cc -O1 -o fallback fallback.c -framework CoreText -framework CoreFoundation
#include <CoreText/CoreText.h>
#include <stdio.h>

static void name(CTFontRef f, char *out, CFStringRef key) {
  CFStringRef s = CTFontCopyName(f, key);
  CFStringGetCString(s, out, 256, kCFStringEncodingUTF8);
  CFRelease(s);
}

int main(void) {
  const char *primaries[] = {"Menlo-Regular", "Georgia", "Times-Roman", "Helvetica", "TimesNewRomanPSMT", "ArialMT", "Courier", "Monaco", "SYSTEM", 0};
  const unsigned chars[] = {0x645, 0x5E9, 0x928, 0x4F60, 0x1F642, 0x2212, 0x3042, 0xD55C, 0xE01, 0x416, 0x3A9, 0x2605, 0x2192, 0x2713, 0x20AC, 0x10E0, 0x5D0, 0x627, 0x1F44D, 0};
  for (int p = 0; primaries[p]; p++) {
    CTFontRef base;
    if (primaries[p][0] == 'S' && primaries[p][1] == 'Y') base = CTFontCreateUIFontForLanguage(kCTFontUIFontSystem, 36, NULL);
    else {
      CFStringRef n = CFStringCreateWithCString(NULL, primaries[p], kCFStringEncodingUTF8);
      base = CTFontCreateWithName(n, 36, NULL);
      CFRelease(n);
    }
    char fam[256], ps[256];
    name(base, fam, kCTFontFamilyNameKey);
    printf("%s (%s):\n", primaries[p], fam);
    for (int c = 0; chars[c]; c++) {
      unsigned u = chars[c];
      UniChar buf[2]; int len = 1;
      if (u > 0xFFFF) { u -= 0x10000; buf[0] = 0xD800 + (u >> 10); buf[1] = 0xDC00 + (u & 0x3FF); len = 2; } else buf[0] = u;
      CFStringRef s = CFStringCreateWithCharacters(NULL, buf, len);
      CTFontRef f = CTFontCreateForString(base, s, CFRangeMake(0, len));
      name(f, fam, kCTFontFamilyNameKey);
      name(f, ps, kCTFontPostScriptNameKey);
      printf("  U+%04X %s | %s\n", chars[c], fam, ps);
      CFRelease(f); CFRelease(s);
    }
    CFRelease(base);
  }
  return 0;
}
