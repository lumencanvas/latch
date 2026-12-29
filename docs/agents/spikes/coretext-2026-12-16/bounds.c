// Asked of Core Text on macOS 12 for native/crates/latch-canvas/src/text.rs (E.4): the box Core Text
// gives Apple Color Emoji's glyphs at a size, which Skia rounds out and grows a pixel for Chrome.
// Build: cc -O1 -o bounds bounds.c -framework CoreText -framework CoreFoundation -framework CoreGraphics
#include <CoreText/CoreText.h>
#include <stdio.h>
int main(void) {
  double sizes[] = {36, 18, 13.5, 24, 100, 300, 1, 7.25, 0};
  UniChar smile[2] = {0xD83D, 0xDE42};
  for (int i = 0; sizes[i] > 0; i++) {
    CTFontRef f = CTFontCreateWithName(CFSTR("AppleColorEmoji"), sizes[i], NULL);
    CGGlyph g[2];
    CTFontGetGlyphsForCharacters(f, smile, g, 2);
    CGRect r;
    CTFontGetBoundingRectsForGlyphs(f, kCTFontOrientationHorizontal, g, &r, 1);
    CGSize adv;
    CTFontGetAdvancesForGlyphs(f, kCTFontOrientationHorizontal, g, &adv, 1);
    printf("size %6.2f glyph %u rect x %.4f y %.4f w %.4f h %.4f (x/size %.5f y/size %.5f w/size %.5f h/size %.5f) adv %.4f asc %.4f desc %.4f\n",
           sizes[i], g[0], r.origin.x, r.origin.y, r.size.width, r.size.height, r.origin.x / sizes[i], r.origin.y / sizes[i], r.size.width / sizes[i], r.size.height / sizes[i], adv.width, CTFontGetAscent(f), CTFontGetDescent(f));
    CFRelease(f);
  }
  return 0;
}
