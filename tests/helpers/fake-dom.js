/**
 * Pure factory-based fake DOM & Window adapter for seam tests (zero classes, zero inheritance).
 */

function toCamel(prop) {
  return prop.replace(/-([a-z])/g, (_, ch) => ch.toUpperCase());
}

function toKebab(prop) {
  return prop.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}

function createFakeStyle(owner) {
  const props = new Map();
  const syncAttr = () => {
    const parts = [];
    for (const [k, v] of props.entries()) {
      parts.push(`${k}: ${v.value}${v.priority ? ` !${v.priority}` : ''}`);
    }
    const text = parts.join('; ');
    if (text) owner._attrs.set('style', text);
    else owner._attrs.delete('style');
  };

  return {
    _props: props,
    setProperty(prop, value, priority = '') {
      const k = toKebab(prop);
      if (value === '' || value == null) props.delete(k);
      else props.set(k, { value: String(value), priority: String(priority || '') });
      syncAttr();
    },
    getPropertyValue(prop) {
      return props.get(toKebab(prop))?.value || '';
    },
    getPropertyPriority(prop) {
      return props.get(toKebab(prop))?.priority || '';
    },
    removeProperty(prop) {
      const k = toKebab(prop);
      const prev = props.get(k)?.value || '';
      props.delete(k);
      syncAttr();
      return prev;
    },
    get cssText() {
      return owner._attrs.get('style') || '';
    },
  };
}

function createFakeClassList(owner) {
  const set = new Set();
  const sync = () => {
    if (set.size > 0) owner._attrs.set('class', Array.from(set).join(' '));
    else owner._attrs.delete('class');
  };
  return {
    add(...names) {
      for (const n of names) if (n) set.add(n);
      sync();
    },
    remove(...names) {
      for (const n of names) set.delete(n);
      sync();
    },
    contains: (name) => set.has(name),
  };
}

function matchesSimpleSelector(el, selector) {
  const trimmed = selector.trim();
  const list = /^:is\((.*)\)$/.exec(trimmed);
  if (list) return list[1].split(',').some((part) => matchesSimpleSelector(el, part));
  if (/^\[[\w-]+\]$/.test(trimmed)) return el.hasAttribute(trimmed.slice(1, -1));
  if (trimmed.startsWith('#')) return el.id === trimmed.slice(1);
  if (trimmed.startsWith('.')) return el.classList.contains(trimmed.slice(1));
  return el.tagName === trimmed.toUpperCase();
}

export function createFakeElement(tagName, doc, computedDefaults = {}) {
  const el = {
    nodeType: 1,
    tagName: String(tagName).toUpperCase(),
    ownerDocument: doc,
    parentElement: null,
    parentNode: null,
    children: [],
    _attrs: new Map(),
    textContent: '',
    _computedBase: {
      backgroundColor: 'rgba(0, 0, 0, 0)',
      color: 'rgb(15, 17, 17)',
      borderTopColor: 'rgba(0, 0, 0, 0)',
      borderRightColor: 'rgba(0, 0, 0, 0)',
      borderBottomColor: 'rgba(0, 0, 0, 0)',
      borderLeftColor: 'rgba(0, 0, 0, 0)',
      borderTopWidth: '0px',
      borderRightWidth: '0px',
      borderBottomWidth: '0px',
      borderLeftWidth: '0px',
      backgroundImage: 'none',
      boxShadow: 'none',
      fontSize: '14px',
      ...computedDefaults,
    },
  };

  el.style = createFakeStyle(el);
  el.classList = createFakeClassList(el);

  Object.defineProperty(el, 'id', {
    get: () => el._attrs.get('id') || '',
    set: (v) => {
      if (v) el._attrs.set('id', String(v));
      else el._attrs.delete('id');
    },
  });

  Object.defineProperty(el, 'isConnected', {
    get: () => {
      let cur = el;
      while (cur) {
        if (cur === doc.documentElement) return true;
        cur = cur.parentElement;
      }
      return false;
    },
  });

  el.setAttribute = (name, value) => {
    el._attrs.set(name, String(value));
  };
  el.getAttribute = (name) => (el._attrs.has(name) ? el._attrs.get(name) : null);
  el.hasAttribute = (name) => el._attrs.has(name);
  el.removeAttribute = (name) => {
    el._attrs.delete(name);
    if (name === 'style') el.style._props.clear();
  };
  el.getElementsByTagName = () => el.children.flatMap((child) => [child, ...child.getElementsByTagName('*')]);
  el.matches = (selector) => matchesSimpleSelector(el, selector);
  el.querySelectorAll = (selector) => el.getElementsByTagName('*').filter((node) => node.matches(selector));
  el.closest = (selectorList) => {
    const selectors = selectorList.split(',');
    let cur = el;
    while (cur) {
      if (selectors.some((sel) => matchesSimpleSelector(cur, sel))) return cur;
      cur = cur.parentElement;
    }
    return null;
  };
  el.appendChild = (child) => {
    if (child.parentElement) child.parentElement.removeChild(child);
    child.parentElement = el;
    child.parentNode = el;
    el.children.push(child);
    doc._notify([{ type: 'childList', target: el, addedNodes: [child], removedNodes: [] }]);
    return child;
  };
  el.removeChild = (child) => {
    const idx = el.children.indexOf(child);
    if (idx !== -1) {
      el.children.splice(idx, 1);
      child.parentElement = null;
      child.parentNode = null;
      doc._notify([{ type: 'childList', target: el, addedNodes: [], removedNodes: [child] }]);
    }
    return child;
  };

  return el;
}

export function createFakeDomEnv({ includeBody = true, prefersDark = true } = {}) {
  const observers = new Set();
  const listeners = new Set();
  const listen = (types, cb) => {
    const entry = { types, cb };
    listeners.add(entry);
    return { disconnect: () => listeners.delete(entry) };
  };
  const rafQueue = [];

  const doc = {
    documentElement: null,
    head: null,
    body: null,
    createElement: (tag, computedDefaults = {}) => createFakeElement(tag, doc, computedDefaults),
    getElementById(id) {
      const find = (node) => {
        if (!node) return null;
        if (node.id === id) return node;
        for (const ch of node.children) {
          const hit = find(ch);
          if (hit) return hit;
        }
        return null;
      };
      return find(doc.documentElement);
    },
    _notify(records) {
      for (const obs of Array.from(observers)) {
        obs._trigger(records);
      }
    },
  };

  doc.documentElement = createFakeElement('html', doc);
  doc.head = createFakeElement('head', doc);
  doc.documentElement.appendChild(doc.head);
  if (includeBody) {
    doc.body = createFakeElement('body', doc, { backgroundColor: '#ffffff', color: '#0f1111' });
    doc.documentElement.appendChild(doc.body);
  }

  const win = {
    observeMutations(target, cb) {
      let active = true;
      const obs = {
        _trigger: (records) => {
          if (active) cb(records);
        },
        disconnect: () => {
          active = false;
          observers.delete(obs);
        },
      };
      observers.add(obs);
      return obs;
    },
    observeEvents: (types, cb) => listen(types, cb),
    observeMedia: (media, cb) => listen([media], cb),
    /** Reports an event such as `load` on `node`, or that a media query switched. */
    emit(type, node) {
      for (const entry of Array.from(listeners)) if (entry.types.includes(type)) entry.cb(node);
    },
    listenerCount: () => listeners.size,
    scheduleFrame(fn) {
      rafQueue.push(fn);
    },
    flushFrames() {
      while (rafQueue.length > 0) {
        rafQueue.shift()();
      }
    },
    delay(fn) {
      rafQueue.push(fn);
    },
    getComputedStyle(el, pseudo) {
      if (pseudo) return { content: 'none', ...(el._pseudo && el._pseudo[pseudo]) };
      const base = { ...(el._computedBase || {}) };
      for (const [k, entry] of el.style._props.entries()) {
        base[toCamel(k)] = entry.value;
      }
      return base;
    },
    prefersDark: () => prefersDark,
    activeObserverCount: () => observers.size,
  };

  return { doc, win };
}
