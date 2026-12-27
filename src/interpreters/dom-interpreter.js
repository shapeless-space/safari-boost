/**
 * DOM Interpreter: executes pure `RenderPlan` and `SurfaceDecision` ADTs against a `DomPort`.
 * Records every element's original inline styles, computed snapshot, and applied paint so that
 * re-theming starts from the page's own styles and teardown never clobbers later page writes.
 */

import { defineAdt, match } from '../foundation/adt.js';
import { Err, Ok, isOk, tryCatchResult } from '../foundation/result.js';
import { compositeOver, parseCssColor } from '../domain/color.js';
import {
  decideBackground,
  decideBackgroundImage,
  decideBlendMode,
  decideBorder,
  decideBoxShadow,
  decideText,
  gradientBackdrop,
  isProtectedMedia,
} from '../domain/surface.js';
import { STYLE_IDS, compileStylesheets } from './stylesheet.js';

export const DomError = defineAdt('DomError', {
  DocumentUnavailable: () => ({ code: 'DOM_UNAVAILABLE', message: 'Document root is unavailable' }),
  ExecutionFailed: (message) => ({ code: 'DOM_EXECUTION_FAILED', message }),
});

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

const TRACKED_PROPS = Object.freeze([
  'background-color',
  'color',
  'border-top-color',
  'border-right-color',
  'border-bottom-color',
  'border-left-color',
  'background-image',
  'box-shadow',
  'mix-blend-mode',
]);

const TRANSITION_GUARD_CSS = '*, *::before, *::after { transition: none !important; }';

function restoreProp(el, cssProp, orig) {
  if (orig.value) {
    el.style.setProperty(cssProp, orig.value, orig.priority || '');
  } else {
    el.style.removeProperty(cssProp);
  }
}

function upsertStyle(doc, id, css) {
  const existing = doc.getElementById(id);
  if (!css || !css.trim()) {
    if (existing && existing.parentNode) existing.parentNode.removeChild(existing);
    return;
  }
  const el = existing || doc.createElement('style');
  if (!existing) {
    el.id = id;
    el.setAttribute('data-safari-boost-style', '1');
    const host = doc.head || doc.documentElement;
    if (host) host.appendChild(el);
  }
  if (el.textContent !== css) el.textContent = css;
}

function removeAllStyles(doc) {
  for (const id of Object.values(STYLE_IDS)) {
    const el = doc.getElementById(id);
    if (el && el.parentNode) el.parentNode.removeChild(el);
  }
}

/**
 * Factory creating a DOM interpreter bound to `{ doc, win }` port.
 */
export function createDomInterpreter({ doc, win }) {
  let snapshots = new WeakMap();
  const mappedElements = new Set();

  let activeTheme = null;
  let activeProfile = null;
  let observerHandle = null;
  const pendingNodes = new Set();
  const removedNodes = new Set();
  let frameScheduled = false;
  let internalMutation = false;

  function captureSnapshot(el) {
    const existing = snapshots.get(el);
    if (existing) return existing;

    const computed = win.getComputedStyle(el) || {};
    const hadStyleAttr = el.hasAttribute('style');
    const inlineProps = {};
    for (const cssProp of TRACKED_PROPS) {
      inlineProps[cssProp] = {
        value: el.style.getPropertyValue(cssProp),
        priority: el.style.getPropertyPriority(cssProp),
      };
    }

    const record = {
      hadStyleAttr,
      inlineProps,
      applied: new Map(),
      computed: {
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
        mixBlendMode: computed.mixBlendMode || 'normal',
        fontSize: computed.fontSize || '16px',
      },
      effectiveBgColor: null,
    };
    snapshots.set(el, record);
    return record;
  }

  function isPaintable(node) {
    if (!node || node.nodeType !== 1 || !node.style) return false;
    const tag = String(node.tagName || '').toUpperCase();
    return !SKIP_TAGS.has(tag) && tag !== 'HTML' && tag !== 'BODY' && node.getAttribute('data-safari-boost-style') !== '1';
  }

  function walkElements(node, visit) {
    if (!node || node.nodeType !== 1) return;
    visit(node);
    const children = node.children || [];
    for (let i = 0; i < children.length; i++) walkElements(children[i], visit);
  }

  // Reads the whole subtree before any write, so children never observe a painted parent
  // and the browser recalculates style once instead of once per element.
  function captureSubtree(root) {
    walkElements(root, (el) => {
      if (isPaintable(el)) captureSnapshot(el);
    });
  }

  function clearPaint(el, rec, cssProp) {
    if (!rec.applied.has(cssProp)) return;
    // A differing value means the page has since written its own style: leave it alone
    if (el.style.getPropertyValue(cssProp) === rec.applied.get(cssProp)) {
      restoreProp(el, cssProp, rec.inlineProps[cssProp]);
    }
    rec.applied.delete(cssProp);
  }

  function applyPaint(el, rec, cssProp, value) {
    if (value === null) {
      clearPaint(el, rec, cssProp);
      return;
    }
    el.style.setProperty(cssProp, value, 'important');
    rec.applied.set(cssProp, el.style.getPropertyValue(cssProp));
  }

  function interpretDecision(el, rec, cssProp, decision) {
    applyPaint(
      el,
      rec,
      cssProp,
      match(decision, {
        Preserve: () => null,
        Transparent: () => null,
        RemapSolid: ({ css }) => css,
        RemapGradient: ({ css }) => css,
        RemapShadow: ({ css }) => css,
        RemapBlendMode: ({ value }) => value,
      })
    );
  }

  function syncMapped(el, rec) {
    if (rec.applied.size > 0) {
      mappedElements.add(el);
      el.setAttribute('data-sb-mapped', '1');
      return;
    }
    mappedElements.delete(el);
    el.removeAttribute('data-sb-mapped');
    if (!rec.hadStyleAttr && !el.style.cssText) el.removeAttribute('style');
  }

  function releaseElement(el) {
    const rec = snapshots.get(el);
    if (!rec) return;
    for (const cssProp of TRACKED_PROPS) clearPaint(el, rec, cssProp);
    if (mappedElements.has(el)) syncMapped(el, rec);
    snapshots.delete(el);
  }

  function releaseAll() {
    for (const el of Array.from(mappedElements)) releaseElement(el);
    snapshots = new WeakMap();
  }

  function inheritedBgColor(el) {
    let cursor = el && el.parentElement;
    while (cursor) {
      const rec = snapshots.get(cursor);
      if (rec && rec.effectiveBgColor) return rec.effectiveBgColor;
      cursor = cursor.parentElement;
    }
    return activeTheme ? activeTheme.colors.bg0 : null;
  }

  function interpretElement(el, parentBgColor) {
    if (!activeTheme || !isPaintable(el)) return parentBgColor;
    const tag = String(el.tagName).toUpperCase();
    const rec = captureSnapshot(el);
    const orig = rec.computed;

    if (activeProfile && activeProfile.shouldPreserve(el)) {
      rec.effectiveBgColor = parentBgColor;
      return parentBgColor;
    }

    // Neutralize darkening blend modes over dark surfaces, for media and regular elements alike
    interpretDecision(el, rec, 'mix-blend-mode', decideBlendMode(orig.mixBlendMode, parentBgColor, activeTheme));

    if (isProtectedMedia(tag, orig.backgroundImage)) {
      syncMapped(el, rec);
      rec.effectiveBgColor = parentBgColor;
      return parentBgColor;
    }

    const isInteractive = INTERACTIVE_TAGS.has(tag) || el.getAttribute('role') === 'button';
    const isLink = tag === 'A';
    const isLargeText = (parseFloat(orig.fontSize) || 16) >= 24;

    // 1. Background color, composited so translucent fills yield the color actually seen
    const bgDecision = decideBackground(orig.backgroundColor, activeTheme, { isInteractive });
    interpretDecision(el, rec, 'background-color', bgDecision);
    const solidBg = match(bgDecision, {
      RemapSolid: ({ color }) => compositeOver(color, parentBgColor),
      Preserve: () => {
        const parsed = parseCssColor(orig.backgroundColor);
        return isOk(parsed) ? compositeOver(parsed.value, parentBgColor) : parentBgColor;
      },
      _: () => parentBgColor,
    });

    // 2. Gradient layered above the background color
    const gradDecision = decideBackgroundImage(orig.backgroundImage, activeTheme);
    interpretDecision(el, rec, 'background-image', gradDecision);
    const paintedImage = match(gradDecision, {
      RemapGradient: ({ css }) => css,
      _: () => orig.backgroundImage,
    });
    const effectiveBgColor = gradientBackdrop(paintedImage, solidBg);

    // 3. Text (WCAG AA contrast-verified against effectiveBgColor)
    interpretDecision(el, rec, 'color', decideText(orig.color, effectiveBgColor, activeTheme, { isLink, isLargeText }));

    // 4. Visible borders
    const sides = [
      ['border-top-color', orig.borderTopColor, orig.borderTopWidth],
      ['border-right-color', orig.borderRightColor, orig.borderRightWidth],
      ['border-bottom-color', orig.borderBottomColor, orig.borderBottomWidth],
      ['border-left-color', orig.borderLeftColor, orig.borderLeftWidth],
    ];
    for (const [cssProp, color, width] of sides) {
      if (parseFloat(width) > 0) {
        interpretDecision(el, rec, cssProp, decideBorder(color, effectiveBgColor, activeTheme));
      }
    }

    // 5. Box shadow
    interpretDecision(el, rec, 'box-shadow', decideBoxShadow(orig.boxShadow, activeTheme));

    syncMapped(el, rec);
    rec.effectiveBgColor = effectiveBgColor;
    return effectiveBgColor;
  }

  function interpretSubtree(node, parentBgColor) {
    if (!node || node.nodeType !== 1) return;
    const nextBg = interpretElement(node, parentBgColor);
    const children = node.children || [];
    for (let i = 0; i < children.length; i++) {
      interpretSubtree(children[i], nextBg);
    }
  }

  function flushPending() {
    frameScheduled = false;
    const batch = Array.from(pendingNodes);
    const removed = Array.from(removedNodes);
    pendingNodes.clear();
    removedNodes.clear();
    if (!activeTheme) return;
    internalMutation = true;
    try {
      // Nodes that left the page (not merely moved) must not stay referenced by mappedElements
      for (const node of removed) {
        if (!node.isConnected) walkElements(node, releaseElement);
      }
      const connected = batch.filter((node) => node.isConnected);
      connected.forEach(captureSubtree);
      for (const node of connected) interpretSubtree(node, inheritedBgColor(node));
    } finally {
      internalMutation = false;
    }
  }

  function ensureObserver() {
    if (observerHandle || !doc.documentElement) return;
    observerHandle = win.observeMutations(doc.documentElement, (records) => {
      if (internalMutation || !activeTheme) return;
      let queued = false;
      for (const rec of records) {
        for (const [nodes, queue] of [[rec.addedNodes, pendingNodes], [rec.removedNodes, removedNodes]]) {
          for (const node of Array.from(nodes || [])) {
            if (node.nodeType === 1 && node.getAttribute('data-safari-boost-style') !== '1') {
              queue.add(node);
              queued = true;
            }
          }
        }
      }
      if (queued && !frameScheduled) {
        frameScheduled = true;
        win.scheduleFrame(flushPending);
      }
    });
  }

  function stopObserver() {
    if (observerHandle) {
      observerHandle.disconnect();
      observerHandle = null;
    }
    pendingNodes.clear();
    removedNodes.clear();
  }

  function paintSheetsAndRoot(theme, siteProfile, customCss) {
    const html = doc.documentElement;
    html.setAttribute('data-safari-boost', 'on');
    html.setAttribute('data-safari-boost-mode', theme.isDark ? 'dark' : 'light');
    if (siteProfile && siteProfile.id !== 'generic') {
      html.setAttribute('data-safari-boost-site', siteProfile.id);
    } else {
      html.removeAttribute('data-safari-boost-site');
    }
    if (theme.tuning.preserveWhiteProductCards) {
      html.setAttribute('data-safari-boost-product-frames', 'on');
    } else {
      html.removeAttribute('data-safari-boost-product-frames');
    }
    for (const sheet of compileStylesheets(theme, siteProfile, customCss)) {
      upsertStyle(doc, sheet.id, sheet.css);
    }
  }

  /**
   * Repaints from the page's own styles: drops all previous paint, then captures and maps the tree.
   * Transitions are suppressed meanwhile, since a running one would make computed colors stale.
   */
  function repaintDocument(theme, siteProfile, customCss) {
    const guard = doc.createElement('style');
    guard.setAttribute('data-safari-boost-style', '1');
    guard.textContent = TRANSITION_GUARD_CSS;
    (doc.head || doc.documentElement).appendChild(guard);
    try {
      releaseAll();
      paintSheetsAndRoot(theme, siteProfile, customCss);
      if (doc.body) {
        captureSubtree(doc.body);
        interpretSubtree(doc.body, theme.colors.bg0);
        // Commit the painted styles before transitions come back, or they would animate from the old ones
        void doc.body.offsetHeight;
      }
    } finally {
      guard.parentNode.removeChild(guard);
    }
  }

  function revertAll() {
    stopObserver();
    internalMutation = true;
    try {
      releaseAll();
      removeAllStyles(doc);
      const html = doc.documentElement;
      if (html) {
        html.removeAttribute('data-safari-boost');
        html.removeAttribute('data-safari-boost-mode');
        html.removeAttribute('data-safari-boost-site');
        html.removeAttribute('data-safari-boost-product-frames');
      }
      activeTheme = null;
      activeProfile = null;
    } finally {
      internalMutation = false;
    }
  }

  function execute(plan) {
    if (!doc || !doc.documentElement) {
      return Err(DomError.DocumentUnavailable());
    }

    return tryCatchResult(
      () =>
        match(plan, {
          Revert: () => {
            revertAll();
            return { applied: false, mappedCount: 0 };
          },
          PaintEarly: ({ theme, siteProfile, customCss }) => {
            activeTheme = theme;
            activeProfile = siteProfile;
            internalMutation = true;
            try {
              paintSheetsAndRoot(theme, siteProfile, customCss);
            } finally {
              internalMutation = false;
            }
            return { applied: true, mappedCount: mappedElements.size };
          },
          PaintFull: ({ theme, siteProfile, customCss }) => {
            activeTheme = theme;
            activeProfile = siteProfile;
            internalMutation = true;
            try {
              repaintDocument(theme, siteProfile, customCss);
              ensureObserver();
            } finally {
              internalMutation = false;
            }
            return { applied: true, mappedCount: mappedElements.size };
          },
        }),
      (err) => DomError.ExecutionFailed(String(err && err.message ? err.message : err))
    );
  }

  return Object.freeze({
    execute,
    isActive: () => Boolean(activeTheme),
    mappedCount: () => mappedElements.size,
  });
}
