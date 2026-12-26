/**
 * Smart computed-style DOM remapper with original-state WeakMap tracking,
 * idempotent live re-theming, batched MutationObserver, and 100% clean teardown.
 */

import { parseColor } from '../core/color.js';
import {
  isProtectedMediaElement,
  remapBackgroundColor,
  remapBackgroundImage,
  remapBorderColor,
  remapBoxShadow,
  remapTextColor,
} from '../core/mapper.js';
import { STYLE_IDS, buildBaseStylesheet, buildSiteStylesheet, removeAllBoostStyles, upsertStyleElement } from './stylesheet.js';

const SKIP_TAGS = new Set([
  'SCRIPT',
  'STYLE',
  'LINK',
  'META',
  'TITLE',
  'HEAD',
  'NOSCRIPT',
  'TEMPLATE',
  'BR',
  'WBR',
]);

const INTERACTIVE_TAGS = new Set(['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA']);

const TRACKED_INLINE_PROPS = [
  ['backgroundColor', 'background-color'],
  ['color', 'color'],
  ['borderTopColor', 'border-top-color'],
  ['borderRightColor', 'border-right-color'],
  ['borderBottomColor', 'border-bottom-color'],
  ['borderLeftColor', 'border-left-color'],
  ['backgroundImage', 'background-image'],
  ['boxShadow', 'box-shadow'],
];

function isTransparent(cssColor) {
  const parsed = parseColor(cssColor);
  return !parsed || parsed.a <= 0.01;
}

function setImportantStyle(el, cssProp, value) {
  if (el.style && typeof el.style.setProperty === 'function') {
    el.style.setProperty(cssProp, value, 'important');
  } else if (el.style) {
    const camel = cssProp.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
    el.style[camel] = value;
  }
}

function restoreInlineProp(el, camelProp, cssProp, originalValue, originalPriority) {
  if (!el.style) return;
  if (originalValue) {
    if (typeof el.style.setProperty === 'function') {
      el.style.setProperty(cssProp, originalValue, originalPriority || '');
    } else {
      el.style[camelProp] = originalValue;
    }
  } else if (typeof el.style.removeProperty === 'function') {
    el.style.removeProperty(cssProp);
  } else {
    el.style[camelProp] = '';
  }
}

/**
 * Creates a self-contained DOM theme controller bound to a `document` and `window`.
 */
export function createBoostEngine(doc, win) {
  const originalRecords = new WeakMap();
  const mappedElements = new Set();

  let currentPalette = null;
  let currentSiteAdapter = null;
  let currentCustomCss = '';
  let observer = null;
  let pendingNodes = new Set();
  let flushScheduled = false;
  let isApplying = false;

  const scheduleFlush = () => {
    if (flushScheduled) return;
    flushScheduled = true;
    const raf =
      typeof win.requestAnimationFrame === 'function'
        ? win.requestAnimationFrame.bind(win)
        : (fn) => setTimeout(fn, 16);

    raf(() => {
      flushScheduled = false;
      if (!currentPalette || !currentPalette.active) {
        pendingNodes.clear();
        return;
      }
      const batch = Array.from(pendingNodes);
      pendingNodes.clear();
      isApplying = true;
      try {
        for (const node of batch) {
          if (node && node.nodeType === 1 && (!node.isConnected || node.isConnected === true)) {
            remapSubtree(node, resolveInheritedEffectiveBg(node));
          }
        }
      } finally {
        isApplying = false;
      }
    });
  };

  function captureOriginalSnapshot(el) {
    if (originalRecords.has(el)) return originalRecords.get(el);

    const computed = typeof win.getComputedStyle === 'function' ? win.getComputedStyle(el) : {};
    const hadStyleAttr = typeof el.hasAttribute === 'function' ? el.hasAttribute('style') : Boolean(el.style && el.style.cssText);
    const inlineProps = {};

    for (const [camel, cssProp] of TRACKED_INLINE_PROPS) {
      const value =
        el.style && typeof el.style.getPropertyValue === 'function'
          ? el.style.getPropertyValue(cssProp)
          : (el.style && el.style[camel]) || '';
      const priority =
        el.style && typeof el.style.getPropertyPriority === 'function'
          ? el.style.getPropertyPriority(cssProp)
          : '';
      inlineProps[camel] = { value, priority };
    }

    const record = {
      hadStyleAttr,
      inlineProps,
      originalComputed: {
        backgroundColor: computed.backgroundColor || '',
        color: computed.color || '',
        borderTopColor: computed.borderTopColor || '',
        borderRightColor: computed.borderRightColor || '',
        borderBottomColor: computed.borderBottomColor || '',
        borderLeftColor: computed.borderLeftColor || '',
        borderTopWidth: computed.borderTopWidth || '0px',
        borderRightWidth: computed.borderRightWidth || '0px',
        borderBottomWidth: computed.borderBottomWidth || '0px',
        borderLeftWidth: computed.borderLeftWidth || '0px',
        backgroundImage: computed.backgroundImage || 'none',
        boxShadow: computed.boxShadow || 'none',
        fontSize: computed.fontSize || '16px',
      },
      effectiveBg: null,
    };

    originalRecords.set(el, record);
    return record;
  }

  function resolveInheritedEffectiveBg(el) {
    let cursor = el && el.parentElement;
    while (cursor) {
      const rec = originalRecords.get(cursor);
      if (rec && rec.effectiveBg) return rec.effectiveBg;
      cursor = cursor.parentElement;
    }
    return currentPalette ? currentPalette.tokens.bg0 : '#111216';
  }

  function remapElement(el, parentEffectiveBg) {
    if (!el || el.nodeType !== 1 || !currentPalette || !currentPalette.active) {
      return parentEffectiveBg;
    }
    const tag = String(el.tagName || '').toUpperCase();
    if (SKIP_TAGS.has(tag)) return parentEffectiveBg;
    if (el.getAttribute && el.getAttribute('data-safari-boost-style') === '1') {
      return parentEffectiveBg;
    }

    // Root & body are managed declaratively by Layer 1 base stylesheet
    if (tag === 'HTML' || tag === 'BODY') {
      return currentPalette.tokens.bg0;
    }

    const record = captureOriginalSnapshot(el);
    const orig = record.originalComputed;

    // Never touch media elements or site-adapter-preserved elements (e.g., star sprites, product frames)
    if (isProtectedMediaElement(el, orig)) {
      record.effectiveBg = parentEffectiveBg;
      return parentEffectiveBg;
    }
    if (currentSiteAdapter && typeof currentSiteAdapter.shouldPreserveElement === 'function') {
      if (currentSiteAdapter.shouldPreserveElement(el)) {
        record.effectiveBg = parentEffectiveBg;
        return parentEffectiveBg;
      }
    }

    const isInteractive = INTERACTIVE_TAGS.has(tag) || (el.getAttribute && el.getAttribute('role') === 'button');
    const isLink = tag === 'A';
    const fontSizePx = parseFloat(orig.fontSize) || 16;
    const isLargeText = fontSizePx >= 24;

    let touched = false;
    let effectiveBg = parentEffectiveBg;

    // 1. Background color
    if (!isTransparent(orig.backgroundColor)) {
      const mappedBg = remapBackgroundColor(orig.backgroundColor, currentPalette, {
        isInteractiveControl: isInteractive,
      });
      if (mappedBg) {
        setImportantStyle(el, 'background-color', mappedBg);
        effectiveBg = mappedBg;
        touched = true;
      } else {
        effectiveBg = orig.backgroundColor;
      }
    } else if (mappedElements.has(el)) {
      restoreInlineProp(el, 'backgroundColor', 'background-color', record.inlineProps.backgroundColor.value, record.inlineProps.backgroundColor.priority);
    }

    // 2. Neutral CSS gradients (never url(...) images)
    if (orig.backgroundImage && orig.backgroundImage !== 'none') {
      const mappedGrad = remapBackgroundImage(orig.backgroundImage, currentPalette);
      if (mappedGrad) {
        setImportantStyle(el, 'background-image', mappedGrad);
        touched = true;
      }
    }

    // 3. Text foreground color (verified against effectiveBg for WCAG AA contrast!)
    if (!isTransparent(orig.color)) {
      const mappedText = remapTextColor(orig.color, effectiveBg, currentPalette, {
        isLink,
        isLargeText,
      });
      if (mappedText) {
        setImportantStyle(el, 'color', mappedText);
        touched = true;
      }
    }

    // 4. Visible borders
    const borderSides = [
      ['borderTopColor', 'border-top-color', orig.borderTopWidth],
      ['borderRightColor', 'border-right-color', orig.borderRightWidth],
      ['borderBottomColor', 'border-bottom-color', orig.borderBottomWidth],
      ['borderLeftColor', 'border-left-color', orig.borderLeftWidth],
    ];
    for (const [camel, cssProp, widthStr] of borderSides) {
      if (parseFloat(widthStr) > 0 && !isTransparent(orig[camel])) {
        const mappedBorder = remapBorderColor(orig[camel], effectiveBg, currentPalette);
        if (mappedBorder) {
          setImportantStyle(el, cssProp, mappedBorder);
          touched = true;
        }
      }
    }

    // 5. Box shadow softening
    if (orig.boxShadow && orig.boxShadow !== 'none') {
      const mappedShadow = remapBoxShadow(orig.boxShadow, currentPalette);
      if (mappedShadow) {
        setImportantStyle(el, 'box-shadow', mappedShadow);
        touched = true;
      }
    }

    record.effectiveBg = effectiveBg;
    if (touched) {
      mappedElements.add(el);
      if (typeof el.setAttribute === 'function') {
        el.setAttribute('data-sb-mapped', '1');
      }
    }
    return effectiveBg;
  }

  function remapSubtree(rootEl, inheritedBg) {
    if (!rootEl || rootEl.nodeType !== 1) return;
    const nextBg = remapElement(rootEl, inheritedBg);
    const children = rootEl.children;
    if (!children || !children.length) return;
    for (let i = 0; i < children.length; i++) {
      remapSubtree(children[i], nextBg);
    }
  }

  function startObserver() {
    if (observer || typeof win.MutationObserver !== 'function') return;
    const target = doc.documentElement || doc.body;
    if (!target) return;

    observer = new win.MutationObserver((mutations) => {
      if (isApplying || !currentPalette || !currentPalette.active) return;
      let queued = false;
      for (const m of mutations) {
        if (m.type === 'childList' && m.addedNodes) {
          for (let i = 0; i < m.addedNodes.length; i++) {
            const node = m.addedNodes[i];
            if (node && node.nodeType === 1) {
              if (node.getAttribute && node.getAttribute('data-safari-boost-style') === '1') {
                continue;
              }
              pendingNodes.add(node);
              queued = true;
            }
          }
        }
      }
      if (queued) scheduleFlush();
    });

    observer.observe(target, { childList: true, subtree: true });
  }

  function stopObserver() {
    if (observer) {
      observer.disconnect();
      observer = null;
    }
    pendingNodes.clear();
  }

  function applyRootAttributes(palette, siteAdapter) {
    const html = doc.documentElement;
    if (!html || typeof html.setAttribute !== 'function') return;
    html.setAttribute('data-safari-boost', 'on');
    html.setAttribute('data-safari-boost-mode', palette.isDark ? 'dark' : 'light');
    if (siteAdapter) {
      html.setAttribute('data-safari-boost-site', siteAdapter.id);
    } else if (typeof html.removeAttribute === 'function') {
      html.removeAttribute('data-safari-boost-site');
    }
    if (palette.adjustments && palette.adjustments.preserveWhiteProductCards) {
      html.setAttribute('data-safari-boost-product-frames', 'on');
    } else if (typeof html.removeAttribute === 'function') {
      html.removeAttribute('data-safari-boost-product-frames');
    }
  }

  function clearRootAttributes() {
    const html = doc.documentElement;
    if (!html || typeof html.removeAttribute !== 'function') return;
    html.removeAttribute('data-safari-boost');
    html.removeAttribute('data-safari-boost-mode');
    html.removeAttribute('data-safari-boost-site');
    html.removeAttribute('data-safari-boost-product-frames');
  }

  /**
   * Early paint at document_start: applies root attributes and declarative CSS
   * immediately before `document.body` exists to prevent white-flash FOUC.
   */
  function applyEarlyStyles(palette, siteAdapter = null, customCss = '') {
    if (!palette || !palette.active) {
      revert();
      return;
    }
    currentPalette = palette;
    currentSiteAdapter = siteAdapter;
    currentCustomCss = customCss || '';

    applyRootAttributes(palette, siteAdapter);
    upsertStyleElement(doc, STYLE_IDS.base, buildBaseStylesheet(palette));
    upsertStyleElement(doc, STYLE_IDS.site, buildSiteStylesheet(palette, siteAdapter));
    upsertStyleElement(doc, STYLE_IDS.custom, currentCustomCss);
  }

  /**
   * Full theme application: declarative sheets + smart computed-style DOM remapping
   * + MutationObserver for dynamically loaded elements.
   */
  function apply(palette, siteAdapter = null, customCss = '') {
    if (!palette || !palette.active) {
      revert();
      return;
    }

    isApplying = true;
    try {
      applyEarlyStyles(palette, siteAdapter, customCss);

      if (doc.body) {
        remapSubtree(doc.body, palette.tokens.bg0);
      }
      startObserver();
    } finally {
      isApplying = false;
    }
  }

  /**
   * Completely removes Safari Boost styling, restores every touched element's
   * exact original inline styles, clears root attributes, and disconnects observers.
   */
  function revert() {
    stopObserver();
    isApplying = true;
    try {
      for (const el of mappedElements) {
        const record = originalRecords.get(el);
        if (record) {
          for (const [camel, cssProp] of TRACKED_INLINE_PROPS) {
            const origProp = record.inlineProps[camel];
            restoreInlineProp(el, camel, cssProp, origProp.value, origProp.priority);
          }
          if (!record.hadStyleAttr && typeof el.removeAttribute === 'function') {
            if (!el.style || !el.style.cssText) {
              el.removeAttribute('style');
            }
          }
        }
        if (typeof el.removeAttribute === 'function') {
          el.removeAttribute('data-sb-mapped');
        }
      }
      mappedElements.clear();
      removeAllBoostStyles(doc);
      clearRootAttributes();
      currentPalette = null;
      currentSiteAdapter = null;
      currentCustomCss = '';
    } finally {
      isApplying = false;
    }
  }

  /**
   * Synchronous helper for tests or immediate dynamic-node processing.
   */
  function flushPending() {
    if (!currentPalette || !currentPalette.active) return;
    const batch = Array.from(pendingNodes);
    pendingNodes.clear();
    isApplying = true;
    try {
      for (const node of batch) {
        if (node && node.nodeType === 1) {
          remapSubtree(node, resolveInheritedEffectiveBg(node));
        }
      }
    } finally {
      isApplying = false;
    }
  }

  return {
    applyEarlyStyles,
    apply,
    revert,
    flushPending,
    isActive: () => Boolean(currentPalette && currentPalette.active),
    getMappedCount: () => mappedElements.size,
  };
}
