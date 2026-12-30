export const ACCENT_KEY = 'libellus-accent'
export const ACCENTS = {
  lamp: '#efb768',
  sage: '#9cc58a',
  sky: '#8fb8e8',
  iris: '#bc9dea',
  rose: '#ef9fae',
} as const
export const DEFAULT_ACCENT = ACCENTS.lamp
export type AccentTheme = 'light' | 'dark'
export type AccentStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
export type AccentDocument = {
  documentElement: Pick<HTMLElement, 'setAttribute' | 'removeAttribute'> & {
    style: Pick<CSSStyleDeclaration, 'setProperty' | 'removeProperty'>
  }
}

export function isAccentHex(value: unknown): value is string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
}

export function parseAccent(value: unknown): string | null {
  return isAccentHex(value) ? value.toLowerCase() : null
}

export function readAccent(storage: AccentStorage): string {
  try {
    return parseAccent(storage.getItem(ACCENT_KEY)) ?? DEFAULT_ACCENT
  } catch {
    return DEFAULT_ACCENT
  }
}

export function writeAccent(storage: AccentStorage, value: string) {
  const hex = parseAccent(value)
  try {
    if (hex) storage.setItem(ACCENT_KEY, hex)
  } catch { /* The in-memory choice still applies. */ }
}

export function removeAccent(storage: AccentStorage) {
  try {
    storage.removeItem(ACCENT_KEY)
  } catch { /* The in-memory choice still applies. */ }
}

// Conservative WCAG relative luminance bounds for text on the grouped row, including
// its own wash. Keep the chosen colour where possible. Otherwise mix toward black or
// white in sRGB until the *rounded* colour is safe. The picker always keeps the original.
const BOUNDS = { light: 0.085, dark: 0.40 }
const SOFT = { light: 0.12, dark: 0.14 }
const WEIGHTS = [0.2126, 0.7152, 0.0722]

function luminance(rgb: number[]) {
  return rgb.reduce((sum, channel, i) => {
    const c = channel / 255
    return sum + (WEIGHTS[i] ?? Number.NaN) * (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4)
  }, 0)
}

export function accentTokens(value: string, theme: AccentTheme) {
  const hex = parseAccent(value) ?? DEFAULT_ACCENT
  const dark = theme === 'dark'
  // Lamp means no override. These are the generated design roles, not a new palette.
  if (hex === DEFAULT_ACCENT) return dark
    ? { accent: hex, ink: hex, soft: 'rgb(239 183 104 / 0.14)' }
    : { accent: '#b8782a', ink: '#845418', soft: 'rgb(184 120 42 / 0.12)' }

  const raw = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16))
  let rgb = raw
  for (let step = 1; step <= 100; step++) {
    if (dark ? luminance(rgb) >= BOUNDS.dark : luminance(rgb) <= BOUNDS.light) break
    rgb = raw.map(c => Math.round(c + ((dark ? 255 : 0) - c) * step / 100))
  }
  const accent = '#' + rgb.map(c => c.toString(16).padStart(2, '0')).join('')
  return { accent, ink: accent, soft: `rgb(${rgb.join(' ')} / ${SOFT[theme]})` }
}

export function accentPairs(hex: string) {
  return { light: accentTokens(hex, 'light'), dark: accentTokens(hex, 'dark') }
}

export function accentCssVariables(hex: string) {
  const pair = accentPairs(hex)
  const variables: Record<string, string> = {}
  for (const theme of ['light', 'dark'] as const) {
    variables[`--libellus-accent-${theme}`] = pair[theme].accent
    variables[`--libellus-accent-ink-${theme}`] = pair[theme].ink
    variables[`--libellus-accent-soft-${theme}`] = pair[theme].soft
  }
  return variables
}

export function applyAccent(doc: AccentDocument, value: string) {
  const el = doc.documentElement
  const hex = parseAccent(value) ?? DEFAULT_ACCENT
  const custom = hex !== DEFAULT_ACCENT
  for (const [name, color] of Object.entries(accentCssVariables(hex))) {
    if (custom) el.style.setProperty(name, color)
    else el.style.removeProperty(name)
  }
  if (custom) el.setAttribute('data-accent', hex)
  else el.removeAttribute('data-accent')
}

/** Before any modules load. Like themeBootScript, this small inline equivalent is
 * checked against the typed helper in a fresh JS context. Never inline stored data. */
export function accentBootScript(): string {
  return `(function(){try{
var h=localStorage.getItem('${ACCENT_KEY}'),el=document.documentElement;
if(!h||!/^#[0-9a-f]{6}$/i.test(h))return;
h=h.toLowerCase();
var lamp=h==='${DEFAULT_ACCENT}',raw=[1,3,5].map(i=>parseInt(h.slice(i,i+2),16));
if(lamp)el.removeAttribute('data-accent');else el.setAttribute('data-accent',h);
for(const t of ['light','dark']){
const dark=t==='dark',limit=${JSON.stringify(BOUNDS)}[t],alpha=${JSON.stringify(SOFT)}[t];
let rgb=raw;
for(let step=1;step<=100;step++){
const y=rgb.reduce((s,v,i)=>{const c=v/255;return s+${JSON.stringify(WEIGHTS)}[i]*(c<=.04045?c/12.92:((c+.055)/1.055)**2.4)},0);
if(dark?y>=limit:y<=limit)break;
rgb=raw.map(c=>Math.round(c+((dark?255:0)-c)*step/100))}
const ink='#'+rgb.map(c=>c.toString(16).padStart(2,'0')).join('');
for(const role of ['','-ink','-soft']){
const name='--libellus-accent'+role+'-'+t;
if(lamp)el.style.removeProperty(name);else el.style.setProperty(name,role==='-soft'?'rgb('+rgb.join(' ')+' / '+alpha+')':ink)
}}}catch(e){}})()`
}
