/**
 * The cases HTML Select's native port is checked on (`native/crates/latch-html`), recorded in
 * Chrome by `htmlSelect.ts`: the app reads pages with Chrome's own parser and selector engine
 * (`DOMParser`, `querySelectorAll`), which happy-dom's are not, so vitest can't record them.
 *
 * A case is `selectHtml(html, selector, attribute)` from `services/data/formats.ts`. Adding or
 * changing one means recording again in Chrome (`tests/unit/native/chromeTables.test.ts` fails
 * until then).
 */
export interface HtmlSelectCase {
  html: string
  selector: string
  attribute: string
}

/** A page with a little of everything, without a doctype: Chrome reads it in quirks mode. */
const PAGE = `<html lang="en"><head><title>Page &amp; Title</title>
<meta charset="utf-8"><link rel="stylesheet" href="/s.css"><style>p { color: red }</style>
<script>if (a < b && c > d) { go("</p>") }</script></head>
<body id="Main" class="Home page" data-x="Y">
<header><nav><ul class="menu">
  <li class="x"><a href="/one" class="Nav ext">One</a></li>
  <li class="y"><a href="two.html">Two</a></li>
  <li class="x y"><a href="https://example.com/three" lang="fr">Three &copy; 2026</a></li>
  <li><a>No link</a></li>
</ul></nav></header>
<article dir="rtl"><h2 class="Title">Head<span>line</span></h2>
<p>First <b>bold</b> and <i>italic</i>.</p><p class="a b">Second&nbsp;para</p>
<p lang="en-GB">  Third
  with lines  </p><div class="a"></div><div class="b"> </div><div class="c"><!-- only a comment --></div>
<span>only span</span></article>
<form><input type="TEXT" name="q" required placeholder="Search"><input type="checkbox" checked>
<input type="radio" name="r"><input value="v" readonly><button disabled>Go</button>
<select><option value="1">Uno</option><option value="2">Dos</option></select>
<select multiple><option>M1</option><option selected>M2</option></select>
<textarea>Some <b>text</b></textarea><fieldset disabled><input name="f"></fieldset></form>
<table><tr><td>1</td><td>2</td></tr><tr><th>H</th></tr></table>
<img src="a.png" alt="An image"><svg viewBox="0 0 10 10"><rect width="5"/><use xlink:href="#r"/>
<foreignObject><p>In SVG</p></foreignObject></svg>
<math><mi>x</mi></math>
<template><p>Templated</p></template><noscript><p>No script</p></noscript>
<my-card>Custom</my-card><map><area href="/area" alt="Area"></map>
</body></html>`

/** The same page in standards mode. */
const STANDARD = `<!DOCTYPE html>${PAGE}`

/** Selectors tried on both pages. */
const SELECTORS = [
  // Types, classes, ids, combinators.
  'a', 'A', 'li a', 'ul > li', 'ul>li>a', 'h2 + p', 'h2 ~ p', 'p + div ~ span', '*', 'body *', 'head *',
  '#Main', '#main', '.Title', '.title', '.a.b', 'p.b', '.Nav', '.nav', 'div.a, div.b', 'span, h2, span',
  // Attributes.
  '[href]', '[href="/one"]', "[href='two.html']", '[href^="/"]', '[href$=".html"]', '[href*="three"]',
  '[class~="y"]', '[lang|="en"]', '[type="TEXT"]', '[type="text"]', '[type=text i]', '[data-x="y"]',
  '[data-x="y" i]', '[data-x="Y" s]', '[name]', '[HREF]', '[href=""]',
  // Structure.
  'li:first-child', 'li:last-child', 'li:nth-child(2)', 'li:nth-child(odd)', 'li:nth-child(even)',
  'li:nth-child(2n+1)', 'li:nth-child(-n+2)', 'li:nth-last-child(1)', 'li:only-child', 'p:first-of-type',
  'p:last-of-type', 'p:nth-of-type(2)', 'p:nth-last-of-type(1)', 'span:only-of-type', 'li:nth-child(2 of .x)',
  'li:nth-child(n+5)', ':root', ':scope', 'div:empty', 'article :empty', 'td:first-child',
  // Logic.
  'a:not(.ext)', 'li:not(.x, .y)', 'li:is(.x, .y) a', 'li:where(.y)', 'li:has(a[href])', 'ul:has(> li.x)',
  'h2:has(+ p)', 'li:has(> a, + li)', ':is()', ':where(:foo, li.y)', 'li:not(:has(a[href]))',
  // State, as a page DOMParser made has it.
  'a:link', 'a:any-link', ':link', ':any-link', 'a:visited', 'a:hover', ':focus', ':target', 'input:checked',
  'option:checked', ':disabled', 'input:enabled', 'input:required', 'input:optional', ':read-only',
  ':read-write', ':placeholder-shown', ':default', ':indeterminate', 'input:valid', ':invalid', ':lang(en)',
  ':lang(fr)', 'p:lang(en)', ':dir(rtl)', ':dir(ltr)', ':defined', ':not(:defined)', ':fullscreen',
  // Elements the parser treats specially.
  'my-card', 'MY-CARD', 'svg', 'SVG', 'rect', 'svg rect', 'foreignObject', 'foreignobject', 'foreignObject p',
  '[viewBox]', '[viewbox]', 'use', 'mi', 'template', 'template p', 'noscript p', 'noscript', 'script', 'style',
  'title', 'td', 'tbody tr', 'table > tr', 'textarea', 'select > option', 'area', 'img',
  // Pseudo-elements and vendor forms.
  'p::before', 'p::first-line', '::selection', 'li::marker', ':-webkit-any(li, p)', ':-webkit-any-link',
  'input::placeholder', '::-webkit-scrollbar',
  // Not valid.
  '[', 'a,', ',a', 'a::', ':foo', '::foo', 'svg|rect', '*|rect', '|rect', '#1', '.1', '>a', 'a >', 'li:nth-child(n+)',
  ':not(:foo)', ':has(:has(a))', 'a[href=one two]', "a'", '"a"', 'a{}', '@media',
  // Spacing, escapes and case.
  '  li  ', 'li\n a', 'LI:FIRST-CHILD', 'A[HREF]', '#\\4d ain', '.\\54itle', 'a[href="\\2f one"]',
]

/** Attributes taken instead of the text. */
const ATTRIBUTES: Array<[string, string]> = [
  ['a', 'href'], ['a', 'HREF'], ['a', ' href '], ['a', 'class'], ['img', 'alt'], ['img', 'title'],
  ['input', 'checked'], ['input', 'type'], ['svg', 'viewBox'], ['svg', 'viewbox'], ['use', 'xlink:href'],
  ['use', 'href'], ['option', 'value'], ['[data-x]', 'data-x'], ['body', 'DATA-X'], ['li', 'class'],
  ['area', 'href'], ['link', 'href'], ['html', 'lang'], ['a', '1nvalid name'],
]

/** Small pages for the parser: [html, selector], or with an attribute to take, where the matches
 * have no text to tell them apart by. */
const PARSING: Array<[string, string] | [string, string, string]> = [
  ['', 'html'], ['', 'body'], ['text only', 'body'], ['<p>one<p>two', 'p'], ['<b>1<i>2</b>3</i>4', 'i'],
  ['<b>1<i>2</b>3</i>4', 'b'], ['<table><tr><td>a</td></tr><b>x</b></table>', 'b'],
  ['<table><tr><td>a</td></tr><b>x</b></table>', 'table b'], ['<table>text<tr><td>c</table>', 'body'],
  ['Tom &amp; Jerry &lt;3 &copy 2026 &notit; &#x41;&#65;&#0;&#x110000;&#128;', 'body'],
  ['&AMP; &amp &ampx; &Aacute &aacute; &NotEqualTilde;', 'body'], ['a&nbsp;b&nbsp;', 'body'],
  ['<div>  \n\t x \r\n y \r z  </div>', 'div'], ['<div> x </div>', 'div'],
  ['<div>\u0085x\u0085</div>', 'div'], ['<div>﻿x﻿</div>', 'div'], ['﻿<p>bom</p>', 'p'],
  ['<div>　x  </div>', 'div'], ['<div>a<!-- x -->b</div>', 'div'],
  ['<script>if (a < b) { "</div>" }</script>', 'script'], ['<script><!--<script></script>--></script>', 'script'],
  ['<style>p > a { }</style>', 'style'], ['<textarea><b>x</b>&amp;</textarea>', 'textarea'],
  ['<title>A &amp; <b>B</b></title>', 'title'], ['<xmp><b>x</b></xmp>', 'xmp'], ['<plaintext><b>x</b>', 'plaintext'],
  ['<noscript><p>n</p></noscript>', 'noscript p'], ['<head><noscript><p>n</p></noscript></head>', 'p'],
  ['<template><p>t</p></template>', 'p'], ['<template><p>t</p></template>', 'template'],
  ['<template><p>t</p></template><p>u</p>', 'body'], ['<select><option>a<option>b</select>', 'option'],
  ['<select><b>x</b><option>o</select>', 'b'], ['<ul><li>1<li>2</ul>', 'li'], ['<dl><dt>a<dd>b<dt>c</dl>', 'dd, dt'],
  ['<svg><foreignObject><p>x</p></foreignObject></svg>', 'p'], ['<table><form><tr><td><input name=q></td></tr></form></table><input name=r>', 'form input', 'name'],
  ['<fieldset name="a"></fieldset><output name="b"></output><object name="c"></object><label>l</label><input type="image" name="d"><input type="reset" name="e"><my-el name="f"></my-el>', ':optional', 'name'],
  ['<fieldset name="a"></fieldset><output name="b"></output><object name="c"></object><input type="image" name="d"><input type="reset" name="e"><input type="hidden" name="g">', ':enabled', 'name'],
  ['<input type="date" readonly name="a"><textarea readonly name="b"></textarea><textarea disabled name="c"></textarea><input type="text" name="d" readonly="false"><input type="TEL" name="e"><input type="datetime-local" name="f"><input type="week" name="g"><input type="file" name="h">', ':read-write', 'name'], ['<svg><p>out</p></svg>', 'svg p'],
  ['<svg><p>out</p></svg>', 'p'], ['<math><mi>x</mi><mtext><b>y</b></mtext></math>', 'b'],
  ['<svg><![CDATA[a<b]]></svg>', 'svg'], ['<div><![CDATA[x]]>y</div>', 'div'], ['<svg><desc><b>d</b></desc></svg>', 'b'],
  ['<a href=x id=a1 ID=a2 href=y>z</a>', 'a'], ['<a href=x id=a1 ID=a2 href=y>z</a>', '#a2'],
  ['<DIV CLASS="X">u</DIV>', 'div.X'], ['<DIV CLASS="X">u</DIV>', 'div.x'], ['<!DOCTYPE html><div class="X">u</div>', '.x'],
  ['<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN"><div class="X">u</div>', '.x'],
  ['<!DOCTYPE html PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN" "http://www.w3.org/TR/html4/loose.dtd"><div class="X">u</div>', '.x'],
  ['<!DOCTYPE html><div id="X">u</div>', '#x'], ['<div id="X">u</div>', '#x'], ['<div id="a b">u</div>', '[id="a b"]'],
  ['<p>a</p>\0<p>b\0c</p>', 'body'], ['<br>', 'body'], ['<pre>\nx</pre>', 'pre'], ['<pre>\n\nx</pre>', 'pre'],
  ['<listing>\nx</listing>', 'listing'], ['<textarea>\nx</textarea>', 'textarea'], ['<p>x</p></br>', 'br'],
  ['<p>x</p></p>', 'p'], ['</div>x', 'body'], ['<html><body>a</body></html>b', 'body'], ['<frameset><frame></frameset>', '*'],
  ['<p><div>x</div></p>', 'p'], ['<a><a>x</a></a>', 'a'], ['<button><button>x</button></button>', 'button'],
  ['<form><form><input></form>', 'form'], ['<image src=x>', 'img'], ['<isindex>', '*'],
  ['<html lang=en><body lang=fr><p>x</p><p lang="">y</p></body></html>', ':lang(fr)'],
  ['<html lang=en><body lang=fr><p>x</p><p lang="">y</p></body></html>', 'p:lang(en)'],
  ['<a href="">e</a><a href>f</a><a name=g>g</a>', ':link'], ['<link href=x><area href=y>', ':link', 'href'],
  ['<input disabled><fieldset disabled><legend><input></legend><input></fieldset>', 'input:disabled'],
  ['<select><optgroup disabled><option>o</option></optgroup></select>', ':disabled'],
  ['<select><option>a</option><option>b</option></select>', ':checked'],
  ['<select size=2><option>a</option><option>b</option></select>', ':checked'],
  ['<select><option disabled>a</option><option>b</option></select>', ':checked'],
  ['<select><option selected>a</option><option selected>b</option></select>', ':checked'],
  ['<input type=radio name=n value=1 checked><input type=radio name=n value=2 checked>', ':checked', 'value'],
  ['<input type=checkbox checked><input type=CHECKBOX checked><input checked>', ':checked'],
  ['<div><p></p><p> </p><p><!--c--></p><p><b></b></p></div>', 'p:empty'],
  ['<ul><li>a</li><!-- c --><li>b</li> text <li>c</li></ul>', 'li:nth-child(2)'],
  ['<div><span>x</span>text</div>', 'span:only-child'], ['<my-el>x</my-el><div is="my-el">y</div>', ':defined'],
  ['<p id="t">x</p>', ':target'], ['<input placeholder="p"><input placeholder="p" value="v"><textarea placeholder="p"></textarea>', ':placeholder-shown'],
  ['<div contenteditable>x</div><div contenteditable="false">y</div><p>z</p>', ':read-write'],
  ['<input type="number" min="1" value="5" max="3">', ':out-of-range'], ['<input required>', ':invalid'],
  // Direction and language.
  ['<div dir="auto">\u05d0 a</div><div dir="auto">a \u05d0</div><div dir="auto">1 2</div><div dir="AUTO"><b dir="rtl">x</b>\u05d0</div>', ':dir(rtl)'],
  ['<div dir="rtl"><p>a</p><bdi>b</bdi><bdi>\u05d0</bdi><span dir="bogus">c</span><input type="tel"></div>', ':dir(ltr)'],
  ['<div dir="rtl"><p>a</p><bdi>b</bdi><bdi>\u05d0</bdi><span dir="bogus">c</span><input type="tel"></div>', ':dir(rtl)'],
  ['<div dir="auto"><script>\u05d0</script><style>\u05d0</style>a</div><div dir="auto"><textarea>\u05d0</textarea></div>', ':dir(rtl)'],
  ['<textarea dir="auto">\u05d0</textarea><input dir="auto" value="\u0627"><input dir="auto">', ':dir(rtl)'],
  ['<div dir="auto"><bdi>\u05d0</bdi><span dir="rtl">\u05d0</span>\u0661</div><div dir="auto">\u0661 \u05d0</div>', ':dir(rtl)'],
  ['<svg dir="rtl"><text>a</text></svg><p dir="rtl"><svg><text>b</text></svg></p>', ':dir(rtl)'],
  ['<p>x</p>', ':lang(en)'], ['<head><meta http-equiv="content-language" content="de"></head><p>x</p>', ':lang(de)'],
  ['<p lang="EN-us">a</p><p lang="en_US">b</p><p lang="english">c</p><p xml:lang="fr">d</p>', ':lang(en)'],
  ['<p lang="en-US">a</p><p lang="en">b</p>', ':lang(en-us)'], ['<p lang="de-Latn-DE">a</p>', ':lang(de-DE)'],
  ['<p lang="zh-Hant">a</p>', ':lang("zh")'], ['<p lang="en">a</p>', ':lang(\\*-US)'], ['<p lang="">a</p><p>b</p>', ':lang("")'],
  ['<svg lang="fr"><text>t</text></svg>', ':lang(fr)'],
  // Open, default, indeterminate.
  ['<details open><summary>s</summary>d</details><details>e</details><dialog open>g</dialog><select><option>o</select>', ':open'],
  ['<form><input type="submit" value="a"><button>b</button></form><form><button type="button">c</button><button type="reset">d</button><button type="SUBMIT">e</button></form><button>f</button>', ':default', 'value'],
  ['<form><input type="image" alt="i"><input type="submit"></form>', ':default', 'type'],
  ['<input type="radio" checked><input type="checkbox" checked><option selected>o</option><select><option>p</option></select>', ':default', 'type'],
  ['<input type="checkbox"><input type="radio" name="a"><input type="radio" name="a" checked><input type="radio" name="b"><progress></progress><progress value="1"></progress>', ':indeterminate', 'name'],
  ['<form><input type="radio" name="n" value="1" checked></form><input type="radio" name="n" value="2" checked><input type="radio" name="n" value="3">', ':checked', 'value'],
  ['<form id="f"></form><input type="radio" name="n" form="f" value="1" checked><input type="radio" name="n" value="2" checked><input type="radio" name="N" value="3" checked><input type="radio" name="N" value="4" form="nope" checked>', ':checked', 'value'],
  ['<table><form><tr><td><input type="radio" name="n" value="1" checked></td></tr></form></table><input type="radio" name="n" value="2" checked>', ':checked', 'value'],
  ['<input type="radio" value="1" checked><input type="radio" value="2" checked><input type="radio" name="" value="3" checked>', ':checked', 'value'],
  ['<select><option>a</option><optgroup><option>b</option></optgroup></select><select><optgroup disabled><option>c</option></optgroup><option>d</option></select>', ':checked'],
  ['<select multiple><option>a</option></select><select size="1" multiple><option>b</option></select><select size="0"><option>c</option></select><select size="x"><option>e</option></select>', ':checked'],
  ['<select><option selected disabled>a</option><option>b</option></select><select><hr><option>c</option></select>', ':checked'],
  ['<datalist><option>a</option></datalist><option>b</option>', ':checked'],
  // Forms: which types take required, readonly, placeholder.
  ['<input type="hidden" required><input type="range" required><input type="checkbox" required><input type="file" required><input type="email" required><input type="submit" required><select required></select><textarea required></textarea><button required>b</button>', ':required', 'type'],
  ['<input type="hidden" required><input type="range" required><input type="checkbox" required><input type="file" required><input type="email" required><input type="submit" required><select required></select><textarea required></textarea><button required>b</button>', ':optional', 'type'],
  ['<input type="number"><input type="date"><input type="color"><input type="range"><input type="password"><input type="email" readonly><input type="bogus"><input type="search" disabled>', ':read-write', 'type'],
  ['<div contenteditable><b>x</b><span contenteditable="false">y<i contenteditable>z</i></span></div><p contenteditable="plaintext-only">p</p><p contenteditable="FALSE">q</p><p contenteditable="nope">r</p>', ':read-write'],
  ['<div contenteditable><svg><text>t</text></svg><math><mi>m</mi></math><p>p</p></div>', ':read-write'],
  ['<div contenteditable><svg><text>t</text></svg><math><mi>m</mi></math><p>p</p></div>', ':read-only'],
  ['<input placeholder=""><input type="number" placeholder="n"><input type="date" placeholder="d"><input type="checkbox" placeholder="c"><textarea placeholder="t">\n</textarea><textarea placeholder="u"> </textarea><input placeholder="v" value="">', ':placeholder-shown', 'placeholder'],
  ['<fieldset disabled name="f1"><legend><input name="a"><fieldset name="f2"><input name="b"></fieldset></legend><legend><input name="c"></legend><fieldset name="f3"><input name="d"></fieldset></fieldset>', ':disabled', 'name'],
  ['<fieldset disabled name="f1"><legend><input name="a"><fieldset name="f2"><input name="b"></fieldset></legend><legend><input name="c"></legend><fieldset name="f3"><input name="d"></fieldset></fieldset>', ':enabled', 'name'],
  ['<a href="x">a</a><link href="y"><button disabled>b</button><option disabled>o</option><optgroup disabled></optgroup><my-el disabled>m</my-el><div disabled>d</div><textarea disabled></textarea>', ':disabled', 'href'],
  ['<a href="x">a</a><link href="y"><button>b</button><option>o</option><optgroup></optgroup><my-el>m</my-el><div>d</div><textarea></textarea><fieldset></fieldset><select></select>', ':enabled'],
  ['<svg><a href="x">s</a></svg><svg><a xlink:href="y">t</a></svg><math><mi href="z">m</mi></math>', ':link'],
  ['<html><body><p>a</p></body></html>', 'html:root'], ['<p>a</p>', 'p:scope'], ['<math><mi>x</mi></math>', 'math:defined'],
  ['<p>x</p>', 'p:host'], ['<p>x</p>', ':state(x)'], ['<p>x</p>', ':-webkit-any(p, :not(a))'], ['<p>x</p>', ':-webkit-any(p > a)'],
  ['<p>x</p>', ':has(:is(:has(p)))'], ['<p>x</p>', ':is(::before)'], ['<p>x</p>', 'p::-webkit-foo'], ['<p>x</p>', 'p::after:hover'],
  ['<p>x</p>', ':lang(en, fr)'], ['<p>x</p>', ':nth-of-type(1 of p)'], ['<p>x</p>', ':dir(foo)'], ['<p>x</p>', ':horizontal'],
  ['<p>x</p>', ':is(p, ::before)'], ['<p>x</p>', ':where(p::before)'], ['<p>x</p>', '[a="b" s]'], ['<p>x</p>', ':is([a="b" s], p)'],
  ['<p class="a">x</p>', 'P.A'], ['<p class="a">x</p>', '[CLASS=A]'], ['<p class="a">x</p>', '[class=A]'], ['<p lang="EN">x</p>', '[lang=en]'],
  ['<svg><rect CLASS="a" Width="1"/></svg>', '[width]'], ['<svg><rect CLASS="a" Width="1"/></svg>', '[class=a]'],
  ['<svg><feGaussianBlur stdDeviation="1"/></svg>', 'fegaussianblur[stddeviation]'], ['<svg><clipPath/></svg>', 'clippath, CLIPPATH'],
]

export const HTML_SELECT_CASES: HtmlSelectCase[] = [
  ...[PAGE, STANDARD].flatMap((html) => SELECTORS.map((selector) => ({ html, selector, attribute: '' }))),
  ...ATTRIBUTES.map(([selector, attribute]) => ({ html: PAGE, selector, attribute })),
  ...PARSING.map(([html, selector, attribute = '']) => ({ html, selector, attribute })),
  // A selector that is only spaces reads as none; text that is only spaces is kept as given.
  { html: PAGE, selector: '   ', attribute: '' },
  { html: '<p>x</p>', selector: 'p', attribute: '  ' },
]
