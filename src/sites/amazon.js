/**
 * First-class layered polish rules for Amazon (amazon.*).
 * Driven entirely by `--sb-*` CSS tokens so every Arc preset, 2D tint, and
 * custom color picker re-themes Amazon cleanly and reversibly.
 */

import { isAmazonHostname } from '../core/matching.js';

export const amazonAdapter = {
  id: 'amazon',
  name: 'Amazon',
  scopeKey: 'amazon.*',
  matches(hostname) {
    return isAmazonHostname(hostname);
  },

  /**
   * Elements whose colors/filters are curated by Amazon's CSS layer and should not
   * be overridden by generic computed-style DOM remapping.
   */
  shouldPreserveElement(element) {
    if (!element || !element.classList) return false;
    const cls = element.classList;
    if (
      cls.contains('a-icon-star') ||
      cls.contains('a-icon-star-small') ||
      cls.contains('a-icon-star-mini') ||
      cls.contains('a-icon-star-medium') ||
      cls.contains('a-icon-prime') ||
      cls.contains('a-icon-checkbox') ||
      cls.contains('nav-search-submit') ||
      cls.contains('nav-search-submit-text') ||
      cls.contains('s-product-image-container') ||
      cls.contains('s-image') ||
      cls.contains('a-button-primary')
    ) {
      return true;
    }
    if (
      (cls.contains('a-button-inner') || cls.contains('a-button-text') || cls.contains('a-button-input')) &&
      element.closest &&
      element.closest('.a-button-primary')
    ) {
      return true;
    }
    if (element.closest && element.closest('.s-product-image-container, #imgTagWrapperId')) {
      return true;
    }
    const id = element.id || '';
    if (
      id === 'imgTagWrapperId' ||
      id === 'landingImage' ||
      id === 'nav-search-submit-button' ||
      id === 'nav-search-submit-text' ||
      id === 'add-to-cart-button' ||
      id === 'buy-now-button'
    ) {
      return true;
    }
    return false;
  },

  buildCss(palette) {
    if (!palette || !palette.active) return '';
    const root = ':root[data-safari-boost="on"][data-safari-boost-site="amazon"]';

    return `
/* === Safari Boost: Amazon Layered Polish === */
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
${root} #nav-belt .nav-line-1,
${root} #nav-belt .nav-line-2,
${root} #nav-main .nav-a,
${root} #nav-subnav .nav-a {
  color: var(--sb-text) !important;
}

${root} #navbar .nav-line-1 {
  color: var(--sb-text-secondary) !important;
}

/* Search Bar & Autocomplete */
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

${root} .s-suggestion-container:hover,
${root} .s-suggestion:hover {
  background-color: var(--sb-bg3) !important;
}

/* Product Grid, Tiles, & Cards */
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
${root} #landingImage,
${root} #imgTagWrapperId img,
${root} #altImages img,
${root} .sc-product-image {
  filter: var(--sb-product-img-filter) !important;
  transition: filter 0.16s ease !important;
}

${root} img.s-image:hover,
${root} #landingImage:hover,
${root} #imgTagWrapperId img:hover {
  filter: none !important;
}

${root}[data-safari-boost-product-frames="on"] .s-product-image-container,
${root}[data-safari-boost-product-frames="on"] .s-image-square-aspect,
${root}[data-safari-boost-product-frames="on"] .s-image-fixed-height,
${root}[data-safari-boost-product-frames="on"] #imgTagWrapperId,
${root}[data-safari-boost-product-frames="on"] #main-image-container .imgTagWrapper {
  background-color: var(--sb-product-frame-bg) !important;
  border-radius: 10px !important;
  overflow: hidden !important;
  border: 1px solid var(--sb-border-subtle) !important;
}

${root}[data-safari-boost-product-frames="on"] .s-product-image-container a,
${root}[data-safari-boost-product-frames="on"] .s-product-image-container div,
${root}[data-safari-boost-product-frames="on"] .s-product-image-container span {
  background-color: transparent !important;
}

/* Blend pure-white studio JPEG cutouts seamlessly into the matte product frame */
${root}[data-safari-boost-product-frames="on"] img.s-image,
${root}[data-safari-boost-product-frames="on"] #landingImage,
${root}[data-safari-boost-product-frames="on"] #imgTagWrapperId img {
  mix-blend-mode: multiply !important;
}

/* Sidebar filter checkboxes: replace white light-mode sprite boxes with crisp themed checkboxes */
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

/* Buy Box & Price Blocks */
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
${root} .a-price-symbol,
${root} #corePrice_feature_div .a-offscreen,
${root} #corePriceDisplay_desktop_feature_div .a-price {
  color: var(--sb-text) !important;
}

${root} .a-text-price,
${root} .a-text-strike,
${root} .basisPrice {
  color: var(--sb-text-muted) !important;
}

${root} .savingsPercentage,
${root} .a-color-price,
${root} .a-color-error,
${root} #dealprice_savings {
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

/* Star Ratings & Badges (keep gold stars crisp and un-inverted) */
${root} .a-icon-star,
${root} .a-icon-star-small,
${root} .a-icon-star-mini,
${root} .a-icon-star-medium {
  filter: none !important;
}

${root} .a-meter {
  background-color: var(--sb-bg3) !important;
  border-color: var(--sb-border-subtle) !important;
}

${root} .a-meter .a-meter-bar {
  background-color: var(--sb-star-gold) !important;
}

${root} .a-badge-label,
${root} #dealBadge_feature_div .dealBadge {
  background-color: var(--sb-accent) !important;
  color: var(--sb-accent-text) !important;
}

${root} [data-a-badge-color="sx-lightning-deal-red"] .a-badge-label {
  background-color: var(--sb-danger) !important;
  color: #ffffff !important;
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

${root} .a-button-base:not(.a-button-primary) .a-button-text {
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
${root} .a-popover-header,
${root} .a-dropdown-common .a-popover-inner {
  background-color: var(--sb-bg2) !important;
  color: var(--sb-text) !important;
  border-color: var(--sb-border-strong) !important;
}

${root} .a-keyvalue th,
${root} .prodDetSectionEntry {
  background-color: var(--sb-bg2) !important;
  color: var(--sb-text-secondary) !important;
  border-color: var(--sb-border-subtle) !important;
}

${root} .a-keyvalue td,
${root} .prodDetAttrValue {
  background-color: var(--sb-bg1) !important;
  color: var(--sb-text) !important;
  border-color: var(--sb-border-subtle) !important;
}
`;
  },
};
