import test from 'node:test';
import assert from 'node:assert/strict';

import { classifySemanticColor, contrastRatio } from '../src/core/color.js';
import { buildThemePalette } from '../src/core/palette.js';
import { getSiteAdapter } from '../src/sites/index.js';
import { createBoostEngine } from '../src/content/dom-mapper.js';
import { STYLE_IDS } from '../src/content/stylesheet.js';
import { createDomEnvironment } from './helpers/dom-harness.js';

function buildAmazonFixture(doc) {
  const navbar = doc.createElement('header', { backgroundColor: '#131921', color: '#ffffff' });
  navbar.id = 'navbar';

  const searchInput = doc.createElement('input', { backgroundColor: '#ffffff', color: '#111111' });
  searchInput.id = 'twotabsearchtextbox';
  navbar.appendChild(searchInput);

  const searchResultCard = doc.createElement('div', {
    backgroundColor: '#ffffff',
    color: '#0f1111',
    borderTopColor: '#f5f5f5',
    borderTopWidth: '1px',
  });
  searchResultCard.classList.add('s-result-item', 's-card-container');

  const imageFrame = doc.createElement('div', { backgroundColor: '#ffffff' });
  imageFrame.classList.add('s-product-image-container');
  const productImg = doc.createElement('img', { backgroundColor: '#ffffff' });
  productImg.classList.add('s-image');
  imageFrame.appendChild(productImg);

  const titleLink = doc.createElement('a', { backgroundColor: 'rgba(0,0,0,0)', color: '#0f1111' });
  const starIcon = doc.createElement('i', { backgroundColor: 'rgba(0,0,0,0)', color: '#de7921' });
  starIcon.classList.add('a-icon-star-small');

  const priceBlock = doc.createElement('span', { backgroundColor: 'rgba(0,0,0,0)', color: '#0f1111' });
  priceBlock.classList.add('a-price');
  const savingsPct = doc.createElement('span', { backgroundColor: 'rgba(0,0,0,0)', color: '#cc0c39' });
  savingsPct.classList.add('savingsPercentage');

  searchResultCard.appendChild(imageFrame);
  searchResultCard.appendChild(titleLink);
  searchResultCard.appendChild(starIcon);
  searchResultCard.appendChild(priceBlock);
  searchResultCard.appendChild(savingsPct);

  const buyBox = doc.createElement('aside', {
    backgroundColor: '#ffffff',
    color: '#0f1111',
    borderTopColor: '#d5d9d9',
    borderTopWidth: '1px',
  });
  buyBox.id = 'desktop_buybox';

  const inStock = doc.createElement('span', { backgroundColor: 'rgba(0,0,0,0)', color: '#007600' });
  inStock.classList.add('a-color-success');

  const addToCart = doc.createElement('button', { backgroundColor: '#ffd814', color: '#0f1111' });
  addToCart.id = 'add-to-cart-button';

  buyBox.appendChild(inStock);
  buyBox.appendChild(addToCart);

  const reviewCard = doc.createElement('article', { backgroundColor: '#f7f8f8', color: '#0f1111' });
  reviewCard.id = 'customerReviews';

  const cartPanel = doc.createElement('section', { backgroundColor: '#ffffff', color: '#0f1111' });
  cartPanel.id = 'sc-active-cart';

  doc.body.appendChild(navbar);
  doc.body.appendChild(searchResultCard);
  doc.body.appendChild(buyBox);
  doc.body.appendChild(reviewCard);
  doc.body.appendChild(cartPanel);

  return {
    navbar,
    searchInput,
    searchResultCard,
    imageFrame,
    productImg,
    titleLink,
    starIcon,
    priceBlock,
    savingsPct,
    buyBox,
    inStock,
    addToCart,
    reviewCard,
    cartPanel,
  };
}

test('Amazon fixture receives layered polish, protects product images & stars, preserves semantic stock/deal colors, and tears down cleanly', () => {
  const adapter = getSiteAdapter('www.amazon.com');
  assert.ok(adapter && adapter.id === 'amazon');
  assert.equal(getSiteAdapter('amazon.co.jp').id, 'amazon');
  assert.equal(getSiteAdapter('example.com'), null);

  const { doc, win } = createDomEnvironment({ includeBody: true });
  const f = buildAmazonFixture(doc);

  const engine = createBoostEngine(doc, win);
  const amazonGold = buildThemePalette({
    presetId: 'amazon-amber',
    mode: 'dark',
    adjustments: { contrast: 1.0, brightness: 1.0, imageDim: 0.12, preserveWhiteProductCards: true },
  });

  engine.apply(amazonGold, adapter);

  // 1. Root attributes and layered stylesheets injected
  assert.equal(doc.documentElement.getAttribute('data-safari-boost'), 'on');
  assert.equal(doc.documentElement.getAttribute('data-safari-boost-site'), 'amazon');
  assert.equal(doc.documentElement.getAttribute('data-safari-boost-product-frames'), 'on');

  const baseCss = doc.getElementById(STYLE_IDS.base).textContent;
  const siteCss = doc.getElementById(STYLE_IDS.site).textContent;

  // CRITICAL: No color inversion filter anywhere in CSS!
  assert.equal(/invert\s*\(/i.test(baseCss), false, 'Base CSS must never use filter: invert()');
  assert.equal(/invert\s*\(/i.test(siteCss), false, 'Amazon site CSS must never use filter: invert()');

  // Amazon CSS covers all key surfaces + regression protections from live visual verification
  for (const selector of [
    '#navbar',
    '#twotabsearchtextbox',
    '#nav-search-submit-button',
    '.s-product-image-container',
    'mix-blend-mode: multiply',
    '.a-icon-checkbox',
    '#desktop_buybox',
    '.a-price',
    '.a-icon-star',
    '#customerReviews',
    '#sc-active-cart',
  ]) {
    assert.ok(siteCss.includes(selector), `Amazon CSS should style ${selector}`);
  }

  // 2. Product image, white cutout frame, gold star icon, and primary CTA are preserved for Amazon CSS layer
  assert.equal(f.productImg.hasAttribute('data-sb-mapped'), false);
  assert.equal(f.imageFrame.hasAttribute('data-sb-mapped'), false);
  assert.equal(f.starIcon.hasAttribute('data-sb-mapped'), false);
  assert.equal(f.addToCart.hasAttribute('data-sb-mapped'), false);

  // 3. Semantic stock (green) & deal savings (red) remain hue-accurate AND pass WCAG AA on dark surfaces
  const buyBoxBg = f.buyBox.style.getPropertyValue('background-color');
  const stockColor = f.inStock.style.getPropertyValue('color');
  assert.equal(classifySemanticColor(stockColor), 'success');
  assert.ok(contrastRatio(stockColor, buyBoxBg) >= 4.5);

  const cardBg = f.searchResultCard.style.getPropertyValue('background-color');
  const dealColor = f.savingsPct.style.getPropertyValue('color');
  assert.equal(classifySemanticColor(dealColor), 'danger');
  assert.ok(contrastRatio(dealColor, cardBg) >= 4.5);

  // 4. Primary CTA accent tokens maintain high-contrast text
  assert.ok(contrastRatio(amazonGold.tokens.accentText, amazonGold.tokens.accent) >= 4.5);

  // 5. Re-theming Amazon live with another Arc preset (Plum) updates CSS tokens cleanly
  const plum = buildThemePalette({ presetId: 'plum', mode: 'dark' });
  engine.apply(plum, adapter);
  assert.ok(doc.getElementById(STYLE_IDS.base).textContent.includes(plum.tokens.bg0));
  assert.ok(doc.getElementById(STYLE_IDS.base).textContent.includes(plum.tokens.accent));

  // 6. Clean full revert restores Amazon DOM completely
  engine.revert();
  assert.equal(doc.documentElement.getAttribute('data-safari-boost'), null);
  assert.equal(doc.documentElement.getAttribute('data-safari-boost-site'), null);
  assert.equal(doc.getElementById(STYLE_IDS.site), null);
  assert.equal(f.buyBox.hasAttribute('style'), false);
  assert.equal(f.inStock.hasAttribute('style'), false);
  assert.equal(f.reviewCard.hasAttribute('style'), false);
});
