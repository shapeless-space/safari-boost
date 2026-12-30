/**
 * Composable SiteProfile values (composition over inheritance).
 * Includes the generic baseline profile and first-class Amazon layered polish.
 */

import { isAmazonHostname } from './scope.js';

// Amazon ships these single-color icons as near-black pixels in an image sprite, which vanish on dark
// surfaces. Logos, badges and multi-color icons are not listed: they keep their own artwork.
const GLYPHS = Object.freeze({
  plus: { box: '16 16', path: "<path d='M8 2.5v11M2.5 8h11' stroke-width='2'/>" },
  minus: { box: '16 16', path: "<path d='M2.5 8h11' stroke-width='2'/>" },
  bin: { box: '16 16', path: "<path d='M2.5 4h11M6 4V2.5h4V4M4 4l.7 9.5h6.6L12 4M6.7 6.5v4.5M9.3 6.5v4.5' stroke-width='1.3'/>" },
  cross: { box: '12 12', path: "<path d='M2 2l8 8M10 2l-8 8' stroke-width='2'/>" },
  down: { box: '14 9', path: "<path d='M2 2l5 5 5-5' stroke-width='2'/>" },
  up: { box: '14 9', path: "<path d='M2 7l5-5 5 5' stroke-width='2'/>" },
  forward: { box: '9 14', path: "<path d='M2 2l5 5-5 5' stroke-width='2'/>" },
  back: { box: '9 14', path: "<path d='M7 2L2 7l5 5' stroke-width='2'/>" },
  magnifier: { box: '16 16', path: "<circle cx='6.5' cy='6.5' r='4.5' stroke-width='2'/><path d='M10 10l4.5 4.5' stroke-width='2.4'/>" },
  calendar: { box: '16 16', path: "<path d='M2 3.5h12V14H2zM2 7h12M5 1.5v2M11 1.5v2' stroke-width='1.7'/>" },
  restart: { box: '16 16', path: "<path d='M2.8 8.5a5.2 5.2 0 1 0 1.7-3.9L2.8 6.2M2.6 2.4v4h4' stroke-width='2'/>" },
  grid: { box: '11 11', path: "<path fill='black' stroke='none' d='M0 0h3v3H0zM4 0h3v3H4zM8 0h3v3H8zM0 4h3v3H0zM4 4h3v3H4zM8 4h3v3H8zM0 8h3v3H0zM4 8h3v3H4zM8 8h3v3H8z'/>" },
  list: { box: '11 11', path: "<path d='M1 1h9M1 4h9M1 7h9M1 10h9' stroke-width='1.6'/>" },
  cart: { box: '38 26', path: "<path d='M2 2h6l7 15h15l5-11' stroke-width='3'/><circle cx='17' cy='23' r='2.4' fill='black' stroke='none'/><circle cx='28' cy='23' r='2.4' fill='black' stroke='none'/>" },
  heart: { box: '24 24', path: "<path d='M12 20.5C5.5 15.5 3 12.5 3 8.8A4.7 4.7 0 0 1 12 7a4.7 4.7 0 0 1 9 1.8c0 3.7-2.5 6.7-9 11.7z' stroke-width='2'/>" },
  heartFull: { box: '24 24', path: "<path fill='black' d='M12 20.5C5.5 15.5 3 12.5 3 8.8A4.7 4.7 0 0 1 12 7a4.7 4.7 0 0 1 9 1.8c0 3.7-2.5 6.7-9 11.7z' stroke-width='2'/>" },
  stars: {
    box: '80 16',
    path: [0, 16, 32, 48, 64]
      .map((x) => `<path transform='translate(${x})' fill='black' stroke='none' d='M8 .8l2.2 4.7 5.100.6-3.8 3.5 1 5.100L8 12.2l-4.5 2.5 1-5.100L.7 6.100l5.100-.6z'/>`)
      .join(''),
  },
});

// Chevrons in roomy square boxes are drawn with space around them, as in the sprite
const ROOMY = '88% auto';

const MONO_ICONS = Object.freeze([
  { glyph: 'plus', names: ['small-add', 'small-add-disabled', 'base-add', 'base-add-disabled'] },
  { glyph: 'minus', names: ['small-remove', 'small-remove-disabled', 'base-remove', 'base-remove-disabled'] },
  { glyph: 'bin', names: ['small-trash', 'small-trash-disabled', 'base-trash', 'base-trash-disabled'] },
  { glyph: 'cross', names: ['close', 'close-filter', 'remove'] },
  { glyph: 'down', names: ['dropdown', 'section-expand'] },
  { glyph: 'down', names: ['chevron-down', 'popover', 'stepper-chevron'], size: ROOMY },
  { glyph: 'up', names: ['arrow-up', 'section-collapse'] },
  { glyph: 'up', names: ['chevron-up'], size: ROOMY },
  { glyph: 'forward', names: ['next', 'arrow', 'supplemental'], rtlGlyph: 'back' },
  { glyph: 'back', names: ['previous'], rtlGlyph: 'forward' },
  { glyph: 'magnifier', names: ['search'], size: 'min(100%, 15px) auto' },
  { glyph: 'calendar', names: ['calendar'] },
  { glyph: 'restart', names: ['restart'] },
  { glyph: 'grid', names: ['gridview'] },
  { glyph: 'list', names: ['listview'] },
  { glyph: 'cart', names: ['nav-cart'] },
  { glyph: 'heart', names: ['heart-off'] },
  { glyph: 'heartFull', names: ['heart-on'] },
]);

// Product photos keep a light frame on dark themes, where the page's text color would vanish
const LIGHT_FRAMES = [
  '.s-product-image-container',
  '.s-image-square-aspect',
  '.s-image-fixed-height',
  '#imgTagWrapperId',
  '#main-image-container .imgTagWrapper',
  '[class*="_asin-container_"]',
  '.aok-dm-img-container-bg',
].join(', ');

const MONO_ICON_CLASSES = new Set(MONO_ICONS.flatMap(({ names }) => names.map((name) => `a-icon-${name}`)));

function isRedrawnIcon(classNames) {
  // `a-icon-inverse` selects artwork that is already white
  return !classNames.includes('a-icon-inverse') && classNames.some((name) => MONO_ICON_CLASSES.has(name));
}

function maskCss(glyph, size = 'contain') {
  const { box, path } = GLYPHS[glyph];
  const svg = `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 ${box}' fill='none' stroke='black' stroke-linecap='round' stroke-linejoin='round'>${path}</svg>`;
  const mask = `url("data:image/svg+xml,${encodeURIComponent(svg)}") center / ${size} no-repeat`;
  return `-webkit-mask: ${mask} !important;
  mask: ${mask} !important;`;
}

/** Redraws each icon as a mask filled with the surrounding text color, which is already kept legible. */
function buildMonoIconCss(root) {
  const select = (names, scope = root) => names.map((name) => `${scope} .a-icon.a-icon-${name}:not(.a-icon-inverse)`).join(',\n');
  const rules = MONO_ICONS.flatMap(({ glyph, names, size, rtlGlyph }) => [
    `${select(names)} {
  color: inherit !important;
  background-image: none !important;
  background-color: currentcolor !important;
  ${maskCss(glyph, size)}
}`,
    ...(rtlGlyph ? [`${select(names, `${root}[dir="rtl"]`)} {\n  ${maskCss(rtlGlyph, size)}\n}`] : []),
  ]);
  const disabled = Array.from(MONO_ICON_CLASSES).filter((name) => name.endsWith('-disabled')).map((name) => name.replace('a-icon-', ''));
  const framed = select(Array.from(MONO_ICON_CLASSES, (name) => name.replace('a-icon-', '')), `${root}[data-safari-boost-product-frames="on"] :is(${LIGHT_FRAMES})`);
  return [...rules, `${framed} {\n  color: #0f1111 !important;\n}`, `${select(disabled)} {\n  opacity: 0.45 !important;\n}`].join('\n\n');
}

const RATINGS = Object.freeze([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5]);

/** Class names of one rating in the dark gray star set, such as `a-star-brand-mini-4-5`. */
const brandStarClasses = (rating) =>
  ['', '-small', '-mini', '-medium'].map((size) => `.a-star-brand${size}-${String(rating).replace('.', '-')}`);

/** Redraws the dark gray star set in text color. The usual orange stars read well and keep their sprite. */
function buildBrandStarCss(root) {
  const fills = RATINGS.map((rating) => {
    const percent = rating * 20;
    return `${root} .a-icon:is(${brandStarClasses(rating).join(', ')}) {
  background-image: linear-gradient(to right, var(--sb-text) ${percent}%, var(--sb-border-strong) ${percent}%) !important;
}`;
  });
  const all = `.a-icon:is(${RATINGS.flatMap(brandStarClasses).join(', ')})`;
  return `${root} ${all} {
  background-color: transparent !important;
  background-position: 0 0 !important;
  background-size: 100% 100% !important;
  ${maskCss('stars')}
}

${root}[dir="rtl"] ${all} {
  transform: scaleX(-1) !important;
}

${fills.join('\n\n')}`;
}

export const genericProfile = Object.freeze({
  id: 'generic',
  name: 'Generic',
  matches: () => true,
  shouldPreserve: () => false,
  buildCss: () => '',
});

export const amazonProfile = Object.freeze({
  id: 'amazon',
  name: 'Amazon',
  matches: (hostname) => isAmazonHostname(hostname),

  shouldPreserve: (element) => {
    if (!element) return false;
    const cls = element.classList;
    const classStr = typeof element.getAttribute === 'function' ? element.getAttribute('class') || '' : '';
    if (cls) {
      const preservedClasses = [
        'a-icon-star',
        'a-icon-star-small',
        'a-icon-star-mini',
        'a-icon-star-medium',
        'a-icon-prime',
        'a-icon-checkbox',
        'nav-search-submit',
        'nav-search-submit-text',
        's-product-image-container',
        's-image',
        'a-amazon-image',
        'aok-dm-img-container-bg',
        'gwm-navigation-left-button',
        'gwm-navigation-right-button',
        'a-carousel-goto-prevpage',
        'a-carousel-goto-nextpage',
        'feed-control-left',
        'feed-control-right',
        'a-button-primary',
        'a-meter-bar',
        'a-icon-extender-expand',
        'a-icon-extender-collapse',
      ];
      if (preservedClasses.some((name) => cls.contains(name))) return true;
      if (
        (cls.contains('a-button-inner') || cls.contains('a-button-text') || cls.contains('a-button-input')) &&
        typeof element.closest === 'function' &&
        element.closest('.a-button-primary')
      ) {
        return true;
      }
    }
    if (isRedrawnIcon(classStr.split(/\s+/))) return true;
    if (
      classStr.includes('_asin-container_') ||
      classStr.includes('_asin-image-container_') ||
      classStr.includes('_asin-image_') ||
      classStr.includes('_asin-metadata_') ||
      classStr.includes('_badgeLabel_')
    ) {
      return true;
    }
    if (
      typeof element.closest === 'function' &&
      element.closest('.s-product-image-container, #imgTagWrapperId, .aok-dm-img-container-bg, [class*="_asin-image-container_"], [class*="_asin-metadata_"]')
    ) {
      return true;
    }
    const id = element.id || '';
    return (
      id === 'imgTagWrapperId' ||
      id === 'landingImage' ||
      id === 'nav-search-submit-button' ||
      id === 'nav-search-submit-text' ||
      id === 'add-to-cart-button' ||
      id === 'buy-now-button'
    );
  },

  buildCss: () => {
    const root = ':root[data-safari-boost="on"][data-safari-boost-site="amazon"]';
    return `
/* === SiteTint: Amazon Layered Polish === */
${root} body,
${root} #a-page,
${root} #dp,
${root} #dp-container,
${root} #search,
${root} .s-desktop-width-max {
  background-color: var(--sb-bg0) !important;
  color: var(--sb-text) !important;
}

/* Top Navigation & Subnav */
${root} #navbar,
${root} #nav-belt,
${root} #nav-main,
${root} #nav-subnav,
${root} #nav-xshop-container,
${root} #navFooter,
${root} .navLeftFooter {
  background-color: var(--sb-bg1) !important;
  background-image: none !important;
  color: var(--sb-text) !important;
  border-color: var(--sb-border-subtle) !important;
}

${root} #nav-main,
${root} #nav-subnav {
  background-color: var(--sb-bg2) !important;
  border-bottom: 1px solid var(--sb-border-subtle) !important;
}

${root} #navbar a,
${root} #nav-belt .nav-line-2,
${root} #nav-main .nav-a,
${root} #nav-main button,
${root} #nav-main span:not(.nav-alexa-brand),
${root} #nav-xshop a,
${root} #nav-xshop button,
${root} #nav-xshop span:not(.nav-alexa-brand),
${root} #nav-subnav .nav-a {
  color: var(--sb-text) !important;
}

${root} #nav-main svg [fill="#0f1111"],
${root} #nav-main svg [fill="#0F1111"],
${root} #nav-main svg [fill="#111"],
${root} #nav-main svg [fill="#111111"],
${root} #nav-main svg [fill="#232f3e"],
${root} #nav-main svg [fill="#232F3E"],
${root} #nav-main svg [fill="#000"],
${root} #nav-main svg [fill="#000000"],
${root} #nav-main svg [fill="black"] {
  fill: var(--sb-text) !important;
}

${root} #navbar .nav-line-1 {
  color: var(--sb-text-secondary) !important;
}

/* Search Bar & Magnifying Glass Sprite */
${root} #nav-search,
${root} #nav-search-bar-form {
  background-color: var(--sb-bg2) !important;
  border: 1px solid var(--sb-border-strong) !important;
  border-radius: 8px !important;
}

${root} #nav-search-bar-form:focus-within {
  border-color: var(--sb-accent) !important;
  box-shadow: 0 0 0 2px var(--sb-accent-soft) !important;
}

${root} #twotabsearchtextbox,
${root} .nav-search-field input {
  background-color: var(--sb-bg2) !important;
  color: var(--sb-text) !important;
}

${root} #nav-search-dropdown-card,
${root} #searchDropdownBox {
  background-color: var(--sb-bg3) !important;
  color: var(--sb-text) !important;
  border-right: 1px solid var(--sb-border-subtle) !important;
}

${root} .nav-search-submit {
  background-color: var(--sb-accent) !important;
  border-color: transparent !important;
  border-radius: 0 7px 7px 0 !important;
}

${root} #nav-search-submit-text {
  background-color: transparent !important;
}

${root} #nav-search-submit-button {
  background-color: transparent !important;
  color: transparent !important;
  border-color: transparent !important;
}

${root} .autocomplete-results-container,
${root} #nav-flyout-searchAjax,
${root} #nav-flyout-iss-anchor .nav-flyout,
${root} #nav-flyout-accountList,
${root} .nav-flyout {
  background-color: var(--sb-bg2) !important;
  color: var(--sb-text) !important;
  border: 1px solid var(--sb-border-strong) !important;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.45) !important;
}

/* Product Grid, Tiles & Cards */
${root} .s-result-item .s-card-container,
${root} .puis-card-container,
${root} [data-component-type="s-search-result"] .s-card-border,
${root} .a-carousel-card,
${root} .a-cardui,
${root} .a-box,
${root} .a-box-group .a-box {
  background-color: var(--sb-bg1) !important;
  border-color: var(--sb-border-subtle) !important;
  color: var(--sb-text) !important;
}

${root} .s-result-item .s-card-container,
${root} .puis-card-container,
${root} .a-cardui {
  border-radius: 10px !important;
}

${root} .a-box-inner {
  background-color: transparent !important;
  color: var(--sb-text) !important;
}

/* White-Background Product Image Frames (never inverted!) */
${root} img.s-image,
${root} img.a-amazon-image,
${root} img[class*="_asin-image_"],
${root} #landingImage,
${root} #imgTagWrapperId img,
${root} #altImages img,
${root} .sc-product-image {
  filter: var(--sb-product-img-filter) !important;
  transition: filter 0.16s ease !important;
}

${root} img.s-image:hover,
${root} img.a-amazon-image:hover,
${root} img[class*="_asin-image_"]:hover,
${root} #landingImage:hover,
${root} #imgTagWrapperId img:hover {
  filter: none !important;
}

/* Homepage quad-grid metadata & deal badges: NEVER multiply against dark tiles */
${root} [class*="_asin-metadata_"],
${root} [class*="_asin-metadata_"] *:not([class*="_badgeLabel_"]) {
  mix-blend-mode: normal !important;
  background-color: transparent !important;
}

${root} [class*="_badgeLabel_"],
${root} [data-a-badge-color="sx-lightning-deal-red"] .a-badge-label {
  background-color: #cc0c39 !important;
  color: #ffffff !important;
  mix-blend-mode: normal !important;
}

${root} .a-cardui-header svg [fill="#0f1111"],
${root} .a-cardui-header svg [fill="#0F1111"],
${root} .a-cardui-header svg [fill="#111"],
${root} .a-cardui-header svg [fill="#000"],
${root} .a-cardui-header svg path {
  fill: var(--sb-text-secondary) !important;
}

${root}[data-safari-boost-product-frames="on"] .s-product-image-container,
${root}[data-safari-boost-product-frames="on"] .s-image-square-aspect,
${root}[data-safari-boost-product-frames="on"] .s-image-fixed-height,
${root}[data-safari-boost-product-frames="on"] #imgTagWrapperId,
${root}[data-safari-boost-product-frames="on"] #main-image-container .imgTagWrapper,
${root}[data-safari-boost-product-frames="on"] [class*="_asin-container_"],
${root}[data-safari-boost-product-frames="on"] .aok-dm-img-container-bg {
  background-color: var(--sb-product-frame-bg) !important;
  border-radius: 10px !important;
  overflow: hidden !important;
  border: 1px solid var(--sb-border-subtle) !important;
}

${root}[data-safari-boost-product-frames="on"] .s-product-image-container a,
${root}[data-safari-boost-product-frames="on"] .s-product-image-container div,
${root}[data-safari-boost-product-frames="on"] .s-product-image-container span,
${root}[data-safari-boost-product-frames="on"] [class*="_asin-container_"] [class*="_asin-image-container_"],
${root}[data-safari-boost-product-frames="on"] [class*="_asin-container_"] a {
  background-color: transparent !important;
  border-color: transparent !important;
}

${root}[data-safari-boost-product-frames="on"] [class*="_asin-container_"] [class*="_asin-metadata_"],
${root}[data-safari-boost-product-frames="on"] [class*="_asin-container_"] [class*="_asin-metadata_"] *:not([class*="_badgeLabel_"]) {
  color: #9e0a2e !important;
}

${root}[data-safari-boost-product-frames="on"] [class*="_asin-container_"] [class*="_asin-metadata_"] [class*="_badgeLabel_"],
${root}[data-safari-boost-product-frames="on"] [class*="_asin-container_"] [class*="_asin-metadata_"] [class*="_badgeLabel_"] *,
${root} [class*="_badgeLabel_"],
${root} [class*="_badgeLabel_"] * {
  background-color: #cc0c39 !important;
  color: #ffffff !important;
  mix-blend-mode: normal !important;
}

${root}[data-safari-boost-product-frames="on"] .s-product-image-container img.s-image,
${root}[data-safari-boost-product-frames="on"] [class*="_asin-container_"] img,
${root}[data-safari-boost-product-frames="on"] .aok-dm-img-container-bg img,
${root}[data-safari-boost-product-frames="on"] #landingImage,
${root}[data-safari-boost-product-frames="on"] #imgTagWrapperId img {
  mix-blend-mode: multiply !important;
  border-radius: 8px !important;
}

/* When matte product frames are disabled, keep dark tiles & neutralize multiply so photos stay bright */
${root}:not([data-safari-boost-product-frames="on"]) [class*="_asin-container_"],
${root}:not([data-safari-boost-product-frames="on"]) .aok-dm-img-container-bg {
  background-color: var(--sb-bg2) !important;
  border-radius: 10px !important;
  border: 1px solid var(--sb-border-subtle) !important;
}

${root}:not([data-safari-boost-product-frames="on"]) img.a-amazon-image,
${root}:not([data-safari-boost-product-frames="on"]) img[class*="_asin-image_"] {
  mix-blend-mode: normal !important;
  border-radius: 8px !important;
}

/* Homepage & Feed Carousel Navigation Arrows (dark themed with crisp theme-adaptive chevrons) */
${root} .gwm-navigation-left-button,
${root} .gwm-navigation-right-button,
${root} .a-carousel-goto-prevpage,
${root} .a-carousel-goto-nextpage,
${root} .feed-control-left,
${root} .feed-control-right {
  background-color: var(--sb-bg2) !important;
  border: 1px solid var(--sb-border-strong) !important;
  border-radius: 8px !important;
  color: var(--sb-text) !important;
  box-shadow: 0 4px 16px rgba(0, 0, 0, 0.45) !important;
}

${root} .gwm-navigation-left-button:hover,
${root} .gwm-navigation-right-button:hover,
${root} .a-carousel-goto-prevpage:hover,
${root} .a-carousel-goto-nextpage:hover,
${root} .feed-control-left:hover,
${root} .feed-control-right:hover {
  background-color: var(--sb-bg3) !important;
}

${root} .gwm-navigation-left-button,
${root} .gwm-navigation-right-button {
  background-image: none !important;
  display: flex !important;
  align-items: center !important;
  justify-content: center !important;
}

${root} .gwm-navigation-left-button::after,
${root} .gwm-navigation-right-button::after {
  content: "" !important;
  display: block !important;
  width: 11px !important;
  height: 11px !important;
  border-top: 2.5px solid var(--sb-text) !important;
  border-right: 2.5px solid var(--sb-text) !important;
  transform: rotate(45deg) !important;
}

/* Sidebar Filter Checkboxes */
${root} .a-icon-checkbox {
  background-image: none !important;
  background-color: var(--sb-bg2) !important;
  border: 1.5px solid var(--sb-border-strong) !important;
  border-radius: 4px !important;
  box-sizing: border-box !important;
  position: relative !important;
}

${root} input[type="checkbox"]:checked + .a-icon-checkbox {
  background-color: var(--sb-accent) !important;
  border-color: var(--sb-accent) !important;
}

${root} input[type="checkbox"]:checked + .a-icon-checkbox::after {
  content: "" !important;
  position: absolute !important;
  left: 4px !important;
  top: 1px !important;
  width: 4px !important;
  height: 8px !important;
  border: solid var(--sb-accent-text) !important;
  border-width: 0 2px 2px 0 !important;
  transform: rotate(45deg) !important;
}

/* Single-Color Icons (stepper, close, chevrons, search, calendar, hearts) */
${buildMonoIconCss(root)}

/* "See more" arrows are drawn with borders, not with the sprite */
${root} .a-expander-container :is(.a-icon-extender-expand, .a-icon-extender-collapse) {
  color: inherit !important;
  border-color: currentcolor !important;
}

/* Buy Box, Prices & Semantic Status */
${root} #desktop_buybox,
${root} #buybox,
${root} #rightCol .a-box,
${root} #qualifiedBuybox,
${root} #tabular-buybox,
${root} #sc-buy-box {
  background-color: var(--sb-bg2) !important;
  border-color: var(--sb-border-strong) !important;
  color: var(--sb-text) !important;
}

${root} .a-price,
${root} .a-price-whole,
${root} .a-price-fraction,
${root} .a-price-symbol {
  color: var(--sb-text) !important;
}

${root} .a-text-price,
${root} .a-text-strike,
${root} .basisPrice {
  color: var(--sb-text-muted) !important;
}

${root} .savingsPercentage,
${root} .a-color-price,
${root} .a-color-error {
  color: var(--sb-danger) !important;
}

${root} .a-color-success,
${root} #availability .a-color-success {
  color: var(--sb-success) !important;
}

${root} .a-color-secondary,
${root} .a-color-tertiary,
${root} #contextualIngressPtLabel,
${root} #contextualIngressPtLabel_deliveryShortLine {
  color: var(--sb-text-secondary) !important;
}

/* Stars & Rating Histograms */
${root} .a-icon-star,
${root} .a-icon-star-small,
${root} .a-icon-star-mini,
${root} .a-icon-star-medium {
  filter: none !important;
}

${buildBrandStarCss(root)}

${root} .a-meter {
  background-color: var(--sb-bg3) !important;
  border-color: var(--sb-border-subtle) !important;
}

${root} .a-meter .a-meter-bar {
  background-color: var(--sb-star-gold) !important;
}

${root} .a-progress-bar .a-meter .a-meter-bar {
  background-color: var(--sb-success) !important;
}

${root} .a-meter:is(.a-disabled, .a-inactive) .a-meter-bar,
${root} .a-histogram-row:is(.a-disabled, .a-inactive) .a-meter .a-meter-bar {
  background-color: var(--sb-border-strong) !important;
  box-shadow: none !important;
}

/* Primary & Secondary Action Buttons */
${root} .a-button-primary,
${root} .a-button-primary .a-button-inner,
${root} #add-to-cart-button,
${root} #buy-now-button {
  background: var(--sb-accent) !important;
  border-color: var(--sb-accent) !important;
  color: var(--sb-accent-text) !important;
}

${root} .a-button-primary .a-button-text,
${root} #add-to-cart-button,
${root} #buy-now-button {
  color: var(--sb-accent-text) !important;
}

${root} .a-button-primary:hover .a-button-inner,
${root} #add-to-cart-button:hover,
${root} #buy-now-button:hover {
  background: var(--sb-accent-hover) !important;
}

${root} .a-button-base:not(.a-button-primary),
${root} .a-button-base:not(.a-button-primary) .a-button-inner {
  background: var(--sb-bg2) !important;
  border-color: var(--sb-border-strong) !important;
  color: var(--sb-text) !important;
}

/* Reviews, Cart, Popovers & Tables */
${root} #customerReviews,
${root} [data-hook="review"],
${root} .review-text-content,
${root} #sc-active-cart,
${root} .sc-list-item,
${root} #checkoutDisplayPage {
  background-color: var(--sb-bg1) !important;
  color: var(--sb-text) !important;
  border-color: var(--sb-border-subtle) !important;
}

${root} .a-popover-wrapper,
${root} .a-popover-inner,
${root} .a-popover-header {
  background-color: var(--sb-bg2) !important;
  color: var(--sb-text) !important;
  border-color: var(--sb-border-strong) !important;
}

${root} .a-keyvalue th,
${root} .prodDetSectionEntry {
  background-color: var(--sb-bg2) !important;
  color: var(--sb-text-secondary) !important;
}

${root} .a-keyvalue td,
${root} .prodDetAttrValue {
  background-color: var(--sb-bg1) !important;
  color: var(--sb-text) !important;
}
`;
  },
});

/**
 * Composes multiple SiteProfiles functionally into one unified SiteProfile.
 */
export function composeProfiles(profiles) {
  const list = profiles.filter(Boolean);
  const primary = list[0] || genericProfile;
  return Object.freeze({
    id: primary.id,
    name: primary.name,
    matches: (hostname) => list.some((p) => p.matches(hostname)),
    shouldPreserve: (element) => list.some((p) => p.shouldPreserve(element)),
    buildCss: (theme) => list.map((p) => p.buildCss(theme)).filter(Boolean).join('\n'),
  });
}

const SITE_PROFILES = Object.freeze([amazonProfile]);

export function resolveSiteProfile(hostname) {
  const matched = SITE_PROFILES.filter((p) => p.matches(hostname));
  return matched.length > 0 ? composeProfiles(matched) : genericProfile;
}
