/**
 * Generates scoped CSS token definitions, base structural rules, media protection,
 * and site-specific layered stylesheets.
 */

export const STYLE_IDS = Object.freeze({
  base: 'safari-boost-theme',
  site: 'safari-boost-site',
  custom: 'safari-boost-custom',
});

export function buildBaseStylesheet(palette) {
  if (!palette || !palette.active || !palette.tokens) return '';

  const t = palette.tokens;
  const imgDim = palette.adjustments ? palette.adjustments.imageDim : 0.1;
  const imgBrightness = Number(Math.max(0.5, 1 - imgDim).toFixed(3));
  const imageFilter = palette.isDark && imgDim > 0.005 ? `brightness(${imgBrightness})` : 'none';
  const productImgBrightness = Number(Math.max(0.65, 1 - imgDim * 0.75).toFixed(3));
  const productImgFilter =
    palette.isDark && imgDim > 0.005 ? `brightness(${productImgBrightness})` : 'none';
  const colorScheme = palette.isDark ? 'dark' : 'light';

  return `
:root[data-safari-boost="on"] {
  color-scheme: ${colorScheme} !important;
  --sb-bg0: ${t.bg0};
  --sb-bg1: ${t.bg1};
  --sb-bg2: ${t.bg2};
  --sb-bg3: ${t.bg3};
  --sb-border-subtle: ${t.borderSubtle};
  --sb-border-strong: ${t.borderStrong};
  --sb-text: ${t.textPrimary};
  --sb-text-secondary: ${t.textSecondary};
  --sb-text-muted: ${t.textMuted};
  --sb-accent: ${t.accent};
  --sb-accent-hover: ${t.accentHover};
  --sb-accent-soft: ${t.accentSoft};
  --sb-accent-text: ${t.accentText};
  --sb-link: ${t.link};
  --sb-link-hover: ${t.linkHover};
  --sb-success: ${t.success};
  --sb-warning: ${t.warning};
  --sb-danger: ${t.danger};
  --sb-info: ${t.info};
  --sb-star-gold: ${t.starGold};
  --sb-product-frame-bg: ${t.productFrameBg};
  --sb-image-filter: ${imageFilter};
  --sb-product-img-filter: ${productImgFilter};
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

/* Media & Image Protection: NEVER invert photos/videos/canvas */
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

export function buildSiteStylesheet(palette, siteAdapter) {
  if (!palette || !palette.active || !siteAdapter || typeof siteAdapter.buildCss !== 'function') {
    return '';
  }
  return siteAdapter.buildCss(palette);
}

export function upsertStyleElement(doc, id, cssText) {
  if (!doc) return null;
  let el = doc.getElementById(id);
  if (!cssText || !cssText.trim()) {
    if (el && el.parentNode) el.parentNode.removeChild(el);
    return null;
  }
  if (!el) {
    el = doc.createElement('style');
    el.id = id;
    el.setAttribute('data-safari-boost-style', '1');
    const target = doc.head || doc.documentElement;
    if (target) target.appendChild(el);
  }
  if (el.textContent !== cssText) {
    el.textContent = cssText;
  }
  return el;
}

export function removeAllBoostStyles(doc) {
  if (!doc) return;
  for (const id of Object.values(STYLE_IDS)) {
    const el = doc.getElementById(id);
    if (el && el.parentNode) {
      el.parentNode.removeChild(el);
    }
  }
}
