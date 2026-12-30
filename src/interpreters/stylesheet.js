/**
 * Pure stylesheet compiler: Theme + SiteProfile + custom CSS -> declarative StylesheetSpecs.
 */

import { READING_ATTR, STATE_VAR_PREFIX } from '../domain/state-rules.js';

export const STYLE_IDS = Object.freeze({
  stateReset: 'safari-boost-state-reset',
  state: 'safari-boost-state',
  base: 'safari-boost-theme',
  site: 'safari-boost-site',
  custom: 'safari-boost-custom',
});

export const PSEUDO_NAMES = Object.freeze(['before', 'after']);

export const PSEUDO_PROPS = Object.freeze([
  'background-color',
  'background-image',
  'color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
]);

export const pseudoVar = (name, prop) => `--sb-${name}-${prop}`;

// Pseudo-elements take no inline style, so their paint travels as variables on the host element
const PSEUDO_CSS = PSEUDO_NAMES.flatMap((name) =>
  PSEUDO_PROPS.map(
    (prop) =>
      `[data-sb-${name}~="${prop}"]::${name} { ${prop}: var(${STATE_VAR_PREFIX}${prop}, var(${pseudoVar(name, prop)})) !important; }`
  )
).join('\n');

// Holds back only color transitions while page colors are read, so a menu that slides open still slides
const READING_GUARD_CSS = ['', '::before', '::after']
  .flatMap((pseudo) => [`[${READING_ATTR}]${pseudo}`, `[${READING_ATTR}] *${pseudo}`])
  .join(', ')
  .concat(
    ' { transition-property: transform, translate, scale, rotate, opacity, visibility, width, height, max-width, ',
    'max-height, top, right, bottom, left, margin, padding, clip-path, filter !important; }'
  );

/** Stops state colors inheriting from a hovered ancestor. Lowest layer, so any page rule outranks it. */
export function compileStateResetCss(props) {
  if (props.size === 0) return '';
  const reset = (names) => names.map((prop) => `${STATE_VAR_PREFIX}${prop}: initial;`).join(' ');
  const all = Array.from(props);
  // Text that inherits its color keeps inheriting it when an ancestor changes state
  return `@layer sb-state-reset {
[data-sb-mapped] { ${reset(all.filter((prop) => prop !== 'color'))} }
[data-sb-mapped]:not([data-sb-inherits]), [data-sb-mapped]::before, [data-sb-mapped]::after { ${reset(all)} }
}`;
}

export function compileBaseCss(theme) {
  const h = theme.hex;
  const imgDim = theme.tuning.imageDim;
  const imgBrightness = Number(Math.max(0.5, 1 - imgDim).toFixed(3));
  const imageFilter = theme.isDark && imgDim > 0.005 ? `brightness(${imgBrightness})` : 'none';
  const productBrightness = Number(Math.max(0.65, 1 - imgDim * 0.75).toFixed(3));
  const productFilter = theme.isDark && imgDim > 0.005 ? `brightness(${productBrightness})` : 'none';
  const colorScheme = theme.isDark ? 'dark' : 'light';

  return `
:root[data-safari-boost="on"] {
  color-scheme: ${colorScheme} !important;
  --sb-bg0: ${h.bg0};
  --sb-bg1: ${h.bg1};
  --sb-bg2: ${h.bg2};
  --sb-bg3: ${h.bg3};
  --sb-border-subtle: ${h.borderSubtle};
  --sb-border-strong: ${h.borderStrong};
  --sb-text: ${h.textPrimary};
  --sb-text-secondary: ${h.textSecondary};
  --sb-text-muted: ${h.textMuted};
  --sb-accent: ${h.accent};
  --sb-accent-hover: ${h.accentHover};
  --sb-accent-soft: ${h.accentSoft};
  --sb-accent-text: ${h.accentText};
  --sb-link: ${h.link};
  --sb-link-hover: ${h.linkHover};
  --sb-success: ${h.success};
  --sb-warning: ${h.warning};
  --sb-danger: ${h.danger};
  --sb-info: ${h.info};
  --sb-star-gold: ${h.starGold};
  --sb-product-frame-bg: ${h.productFrameBg};
  --sb-image-filter: ${imageFilter};
  --sb-product-img-filter: ${productFilter};
}

:root[data-safari-boost="on"],
:root[data-safari-boost="on"] body {
  background-color: var(--sb-bg0) !important;
  color: var(--sb-text) !important;
}

:root[data-safari-boost="on"] a {
  color: var(--sb-link);
}

:root[data-safari-boost="on"] a:hover {
  color: var(--sb-link-hover);
}

:root[data-safari-boost="on"] input:not([type="checkbox"]):not([type="radio"]):not([type="range"]):not([type="submit"]):not([type="button"]),
:root[data-safari-boost="on"] textarea,
:root[data-safari-boost="on"] select {
  background-color: var(--sb-bg2) !important;
  color: var(--sb-text) !important;
  border-color: var(--sb-border-strong) !important;
  caret-color: var(--sb-text) !important;
}

:root[data-safari-boost="on"] input::placeholder,
:root[data-safari-boost="on"] textarea::placeholder {
  color: var(--sb-text-muted) !important;
}

:root[data-safari-boost="on"] pre,
:root[data-safari-boost="on"] code,
:root[data-safari-boost="on"] kbd {
  background-color: var(--sb-bg2);
  color: var(--sb-text);
  border-color: var(--sb-border-subtle);
}

:root[data-safari-boost="on"] hr {
  border-color: var(--sb-border-subtle) !important;
}

:root[data-safari-boost="on"] ::selection {
  background-color: var(--sb-accent) !important;
  color: var(--sb-accent-text) !important;
}

/* Media & Image Protection: never invert photos/videos/canvas */
:root[data-safari-boost="on"] img,
:root[data-safari-boost="on"] picture,
:root[data-safari-boost="on"] video,
:root[data-safari-boost="on"] canvas {
  filter: var(--sb-image-filter);
}

:root[data-safari-boost="on"] img:hover,
:root[data-safari-boost="on"] video:hover {
  filter: none;
}

${PSEUDO_CSS}

${READING_GUARD_CSS}
`;
}

export function compileStylesheets(theme, siteProfile, customCss = '') {
  return Object.freeze([
    { id: STYLE_IDS.base, css: compileBaseCss(theme) },
    { id: STYLE_IDS.site, css: siteProfile ? siteProfile.buildCss(theme) : '' },
    { id: STYLE_IDS.custom, css: customCss || '' },
  ]);
}
