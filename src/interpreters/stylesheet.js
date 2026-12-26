/**
 * Pure stylesheet compiler: Theme + SiteProfile + custom CSS -> declarative StylesheetSpecs.
 */

export const STYLE_IDS = Object.freeze({
  base: 'safari-boost-theme',
  site: 'safari-boost-site',
  custom: 'safari-boost-custom',
});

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
`;
}

export function compileStylesheets(theme, siteProfile, customCss = '') {
  return Object.freeze([
    { id: STYLE_IDS.base, css: compileBaseCss(theme) },
    { id: STYLE_IDS.site, css: siteProfile ? siteProfile.buildCss(theme) : '' },
    { id: STYLE_IDS.custom, css: customCss || '' },
  ]);
}
