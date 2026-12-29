/**
 * Strings set as a 2D canvas's colour (`fillStyle`, `strokeStyle`, `shadowColor`), recorded in
 * Chrome by `canvasColors.ts` as `native/defs/canvas-colors.json`: whether Chrome takes each, what
 * it reads back as, and the pixel a fill with it leaves. The overlays' colours come from controls
 * and wires (Text Overlay's color and glow, Tracking Overlay's color and accent, `rgba(0,0,0,${dim})`),
 * so any string can arrive. Grouped by the grammar each tries; add a case where Chrome surprises.
 */
export const CANVAS_COLOR_CASES: string[] = [
  // Hex: 3, 4, 6 and 8 digits; case; spacing; lengths and digits that aren't.
  '#000', '#fff', '#FFF', '#abc', '#abcd', '#aabbcc', '#AaBbCc', '#aabbcc80', '#aabbcc00', '#0000', '#12345',
  '#1234567', '#ggg', '#', 'fff', ' #fff ', '\n#fff\t', '#fff ', '# fff', '#00ffcc', '#00e5ff', '#ff00ff',
  // Named colours, keywords, and what isn't one.
  'red', 'RED', 'Red', 'rebeccapurple', 'aliceblue', 'grey', 'gray', 'darkgrey', 'darkgray', 'lightgoldenrodyellow',
  'yellowgreen', 'transparent', 'TRANSPARENT', 'currentcolor', 'currentColor', 'reddish', 'red red', '', ' ',
  'inherit', 'initial', 'unset', 'revert', 'none', 'auto', 'black', 'white',
  // System colours.
  'Canvas', 'CanvasText', 'Highlight', 'HighlightText', 'ButtonFace', 'ButtonText', 'Field', 'FieldText', 'GrayText',
  'LinkText', 'VisitedText', 'ActiveText', 'Mark', 'MarkText', 'SelectedItem', 'AccentColor', 'AccentColorText',
  'ActiveBorder', 'Background', 'Menu', 'Window', 'WindowText', 'ButtonBorder', 'SelectedItemText', 'ActiveCaption',
  'AppWorkspace', 'ButtonHighlight', 'ButtonShadow', 'CaptionText', 'InactiveBorder', 'InactiveCaption',
  'InactiveCaptionText', 'InfoBackground', 'InfoText', 'MenuText', 'Scrollbar', 'ThreeDDarkShadow', 'ThreeDFace',
  'ThreeDHighlight', 'ThreeDLightShadow', 'ThreeDShadow', 'WindowFrame', '-webkit-link', '-webkit-activelink',
  '-webkit-focus-ring-color', '-webkit-text', '-internal-quirk-inherit',
  // rgb() and rgba(), commas: numbers or percentages, never both; alpha as a number or a percentage.
  'rgb(255,0,0)', 'rgb(255, 0, 0)', 'rgba(0,0,0,0.25)', 'rgba(0,0,0,0.5)', 'rgba(0,0,0,0.55)', 'rgba(0,0,0,1)',
  'rgba(255,255,255,0.18)', 'rgb(100%,0%,0%)', 'rgb(50%,50%,50%)', 'rgb(33.3%,66.7%,99.9%)', 'rgb(100%,0,0)',
  'rgb(300,-20,0)', 'rgb(127.5,0,0)', 'rgb(127.4,0,0)', 'rgb(127.6,0,0)', 'rgb(0.5,1.5,2.5)', 'rgb(254.5,253.5,-0.5)',
  'rgb(1e2,0,0)', 'rgb(1E2,0,0)', 'rgb(+10,0,0)', 'rgb(.5e1,0,0)', 'rgb(5.,0,0)', 'rgb(1e,0,0)', 'rgb(255,0,0,0.5)',
  'rgb(255,0,0,50%)', 'rgba(255,0,0)', 'rgba(255,0,0,2)', 'rgba(255,0,0,-1)', 'rgba(255,0,0,150%)',
  'rgba(255, 0, 0, .5)', 'rgb( 255 , 0 , 0 )', 'rgb(255,0,0,)', 'rgb(255,,0)', 'RGB(255,0,0)', 'Rgba(1,2,3,0.4)',
  'rgb (255,0,0)', 'rgb(255,0,0', 'rgb(255,0', 'rgba(0,0,0,0.5) extra', 'rgb(255deg,0,0)', 'rgb(1e3%,0,0)',
  'rgb(2147483648,0,0)', 'rgb(-0,0,0)', 'rgb(nan,0,0)', 'rgb(255 0 0 0.5)', 'rgb(255, 0 0)', 'rgb(255,0 0)',
  'rgb(255,0,0)/**/', 'rgb(/**/255,0,0)', 'rgb(255/**/,0,0)', 'rgb(1e1%,0,0)', 'rgb(150%,0,0)', 'rgb(1000%,0,0)',
  'rgb(5e-1%,0,0)', 'rgba(0,0,0,5e1%)', 'rgb(1e2 0 0)', 'rgb(1e1% 0 0)', 'hsl(0 1e2% 50%)', 'rgb(255,0,0,1e0)',
  'rgb(1.5e2,0,0)', 'rgb(255,0,0)/*', 'rgb(255,0,0)/', 'rgb(255,0,0))', 'rgb(255,0,0,0.5', 'hsl(120,100%,50%',
  'rgb(255\\,0,0)', 'r\\gb(255,0,0)', '\\72 gb(255,0,0)', 'rgb(255,0,0);', 'rgb(-1e999,0,0)', 'rgb(1e999,0,0)',
  'rgb(0x10,0,0)', 'rgb(1_0,0,0)', 'rgb(-.5,0,0)', 'rgb(+.5e+2,0,0)', 'rgb(1e+2,0,0)', 'rgb(1E-2,0,0)', '#FFFFFF80',
  'hsl(330 80% 45.2%)', 'hsl(330 80% 44.8%)', 'hsl(10 100% 50%)', 'hsl(20 100% 50%)', 'hsl(50 100% 50%)',
  'hsl(0 100% 40%)', 'hsl(0 100% 41%)', 'hsl(0 100% 42%)', 'hsl(0 100% 43%)', 'hsl(0 100% 44%)', 'hsl(0 100% 45%)',
  'hwb(0 0% 30%)', 'hwb(0 0% 29.8%)', 'hwb(0 0% 10%)', 'hwb(0 0% 20%)', 'hwb(0 0% 70%)', 'hwb(0 0% 90%)',
  'color(srgb 0.81 0.7 0.3)', 'color(srgb 0.9 0.1 0.5)', 'rgb(206.55 178.5 76.5)', 'rgb(229.5 42.5 22.95)',
  // Alpha as numbers JavaScript writes (Tracking Overlay's `rgba(0,0,0,${dim})`).
  'rgba(0,0,0,1e-7)', 'rgba(0,0,0,1.5)', 'rgba(0,0,0,NaN)', 'rgba(0,0,0,Infinity)', 'rgba(0,0,0,-0)',
  'rgba(0,0,0,0.30000000000000004)', 'rgba(0,0,0,0.001)', 'rgba(0,0,0,0.002)', 'rgba(0,0,0,0.0019)',
  'rgba(0,0,0,0.0039)', 'rgba(0,0,0,0.004)', 'rgba(0,0,0,0.1)', 'rgba(0,0,0,0.2)', 'rgba(0,0,0,0.333)',
  'rgba(0,0,0,0.7)', 'rgba(0,0,0,0.9)', 'rgba(0,0,0,0.996)', 'rgba(0,0,0,0.998)', 'rgba(0,0,0,1e21)',
  'rgba(255,128,64,0.25)', 'rgba(255,128,64,0.5)', 'rgba(255,128,64,0.75)', 'rgba(17,34,51,0.1)',
  'rgba(200,100,50,0.03)', 'rgba(255,255,255,0.01)', 'rgba(1,2,3,0.6)',
  // rgb(), spaces: numbers, percentages and none mixed, alpha after a slash.
  'rgb(255 0 0)', 'rgb(255 0 0 / 0.5)', 'rgb(255 0 0 / 50%)', 'rgb(255 0 0/0.5)', 'rgb(none 0 0)',
  'rgb(255 none 0 / none)', 'rgb(100% 0 0)', 'rgb(50% 128 25%)', 'rgba(255 0 0 / 0.25)', 'rgb(255 0 0 /)',
  'rgb(255 0 0 / 0.5 / 1)', 'rgb(255 0)', 'rgb(255 0 0 0)',
  // hsl() and hsla(): hue as a number or angle, saturation and lightness as percentages (numbers too,
  // with spaces).
  'hsl(0,100%,50%)', 'hsl(120, 100%, 25%)', 'hsla(240,100%,50%,0.5)', 'hsl(120deg 100% 50%)',
  'hsl(0.5turn 100% 50%)', 'hsl(3.14159rad 100% 50%)', 'hsl(200grad 100% 50%)', 'hsl(-120 100% 50%)',
  'hsl(480 100% 50%)', 'hsl(0 100 50)', 'hsl(0,100,50)', 'hsl(0 150% 50%)', 'hsl(0 -10% 50%)', 'hsl(0 100% 150%)',
  'hsl(0 100% 50% / 25%)', 'hsl(none 100% 50%)', 'hsl(30, 100%, 50%, 0.5)', 'hsl(30 100% 50% / 0.5)',
  'hsl(1e1 100% 50%)', 'hsl(60 100% 37.5%)', 'hsl(210 40% 60%)', 'hsl(330 80% 45%)', 'hsl(45, 70%, 80%)',
  'hsl(0deg,100%,50%)', 'hsl(90 50% 50% / none)', 'hsl(0 0% 50%)', 'hsla(0 100% 50%)', 'hsl(0, 100%, 50)',
  // hwb(): spaces only.
  'hwb(0 0% 0%)', 'hwb(120 20% 30%)', 'hwb(0 60% 60%)', 'hwb(90 10% 10% / 0.5)', 'hwb(0, 0%, 0%)',
  'hwb(200 0 0)', 'hwb(none 50% 25%)', 'hwb(45deg 30% 10%)',
  // lab(), lch(), oklab(), oklch(): in and out of sRGB.
  'lab(50% 40 59.5)', 'lab(50 40 59.5)', 'lab(100 0 0)', 'lab(0 0 0)', 'lab(50 200 -200)', 'lab(75 -20 30 / 0.5)',
  'lch(50% 50 120)', 'lch(70 45 30 / 0.5)', 'lch(40 80 300)', 'oklab(0.5 0.1 -0.1)', 'oklab(50% 0.1 0.1)',
  'oklab(0.8 -0.05 0.05)', 'oklch(0.7 0.15 30)', 'oklch(60% 0.2 250 / 50%)', 'oklch(1 0.4 150)',
  'oklch(0.5 0.1 none)', 'lab(none 20 20)',
  // color(): the predefined spaces.
  'color(srgb 1 0 0)', 'color(srgb 0.5 0.5 0.5 / 0.5)', 'color(srgb 50% 0 0)', 'color(srgb-linear 0.5 0.5 0.5)',
  'color(display-p3 1 0 0)', 'color(display-p3 0.3 0.6 0.2)', 'color(a98-rgb 1 0 0)', 'color(prophoto-rgb 1 0 0)',
  'color(rec2020 1 0 0)', 'color(xyz 0.5 0.5 0.5)', 'color(xyz-d50 0.5 0.5 0.5)', 'color(xyz-d65 0.2 0.3 0.4)',
  'color(srgb 1.5 -0.5 0)', 'color(unknown 1 0 0)',
  // Functions of colours, and maths in a colour.
  'color-mix(in srgb, red, blue)', 'light-dark(red, blue)', 'rgb(from red r g b)', 'rgb(calc(255),0,0)',
  'rgb(calc(100 + 155) 0 0)', 'hsl(calc(60 * 2) 100% 50%)',
  // Every named colour, so native's table is checked whole.
  'aliceblue', 'antiquewhite', 'aqua', 'aquamarine', 'azure', 'beige', 'bisque', 'black', 'blanchedalmond', 'blue',
  'blueviolet', 'brown', 'burlywood', 'cadetblue', 'chartreuse', 'chocolate', 'coral', 'cornflowerblue', 'cornsilk',
  'crimson', 'cyan', 'darkblue', 'darkcyan', 'darkgoldenrod', 'darkgray', 'darkgreen', 'darkgrey', 'darkkhaki',
  'darkmagenta', 'darkolivegreen', 'darkorange', 'darkorchid', 'darkred', 'darksalmon', 'darkseagreen',
  'darkslateblue', 'darkslategray', 'darkslategrey', 'darkturquoise', 'darkviolet', 'deeppink', 'deepskyblue',
  'dimgray', 'dimgrey', 'dodgerblue', 'firebrick', 'floralwhite', 'forestgreen', 'fuchsia', 'gainsboro',
  'ghostwhite', 'gold', 'goldenrod', 'gray', 'green', 'greenyellow', 'grey', 'honeydew', 'hotpink', 'indianred',
  'indigo', 'ivory', 'khaki', 'lavender', 'lavenderblush', 'lawngreen', 'lemonchiffon', 'lightblue', 'lightcoral',
  'lightcyan', 'lightgoldenrodyellow', 'lightgray', 'lightgreen', 'lightgrey', 'lightpink', 'lightsalmon',
  'lightseagreen', 'lightskyblue', 'lightslategray', 'lightslategrey', 'lightsteelblue', 'lightyellow', 'lime',
  'limegreen', 'linen', 'magenta', 'maroon', 'mediumaquamarine', 'mediumblue', 'mediumorchid', 'mediumpurple',
  'mediumseagreen', 'mediumslateblue', 'mediumspringgreen', 'mediumturquoise', 'mediumvioletred', 'midnightblue',
  'mintcream', 'mistyrose', 'moccasin', 'navajowhite', 'navy', 'oldlace', 'olive', 'olivedrab', 'orange',
  'orangered', 'orchid', 'palegoldenrod', 'palegreen', 'paleturquoise', 'palevioletred', 'papayawhip', 'peachpuff',
  'peru', 'pink', 'plum', 'powderblue', 'purple', 'rebeccapurple', 'red', 'rosybrown', 'royalblue', 'saddlebrown',
  'salmon', 'sandybrown', 'seagreen', 'seashell', 'sienna', 'silver', 'skyblue', 'slateblue', 'slategray',
  'slategrey', 'snow', 'springgreen', 'steelblue', 'tan', 'teal', 'thistle', 'tomato', 'turquoise', 'violet',
  'wheat', 'white', 'whitesmoke', 'yellow', 'yellowgreen',
]
