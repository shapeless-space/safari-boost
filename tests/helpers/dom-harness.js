/**
 * Lightweight zero-dependency DOM / CSSOM / MutationObserver test harness
 * for verifying Safari Boost's content script, DOM remapper, idempotency,
 * live re-theming, and Amazon DOM fixtures.
 */

function toCamel(cssProp) {
  return cssProp.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
}

function toKebab(camelProp) {
  return camelProp.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);
}

class FakeStyleDeclaration {
  constructor(ownerEl) {
    this._owner = ownerEl;
    this._props = new Map();
    return new Proxy(this, {
      get(target, prop) {
        if (prop in target) return target[prop];
        if (typeof prop === 'string') {
          const entry = target._props.get(toKebab(prop));
          return entry ? entry.value : '';
        }
        return undefined;
      },
      set(target, prop, value) {
        if (prop in target) {
          target[prop] = value;
          return true;
        }
        if (typeof prop === 'string') {
          const cssProp = toKebab(prop);
          if (value === '' || value == null) {
            target._props.delete(cssProp);
          } else {
            target._props.set(cssProp, { value: String(value), priority: '' });
            target._owner._attributes.set('style', target.cssText);
          }
          return true;
        }
        return false;
      },
    });
  }

  setProperty(prop, value, priority = '') {
    const k = toKebab(prop);
    if (value === '' || value == null) {
      this._props.delete(k);
    } else {
      this._props.set(k, { value: String(value), priority: String(priority || '') });
    }
    const text = this.cssText;
    if (text) this._owner._attributes.set('style', text);
    else this._owner._attributes.delete('style');
  }

  getPropertyValue(prop) {
    const entry = this._props.get(toKebab(prop));
    return entry ? entry.value : '';
  }

  getPropertyPriority(prop) {
    const entry = this._props.get(toKebab(prop));
    return entry ? entry.priority : '';
  }

  removeProperty(prop) {
    const k = toKebab(prop);
    const prev = this.getPropertyValue(k);
    this._props.delete(k);
    const text = this.cssText;
    if (text) this._owner._attributes.set('style', text);
    else this._owner._attributes.delete('style');
    return prev;
  }

  get cssText() {
    const parts = [];
    for (const [k, v] of this._props.entries()) {
      parts.push(`${k}: ${v.value}${v.priority ? ` !${v.priority}` : ''}`);
    }
    return parts.join('; ');
  }
}

class FakeClassList {
  constructor(ownerEl) {
    this._owner = ownerEl;
    this._set = new Set();
  }
  add(...names) {
    for (const n of names) {
      if (n) this._set.add(n);
    }
    this._sync();
  }
  remove(...names) {
    for (const n of names) this._set.delete(n);
    this._sync();
  }
  contains(name) {
    return this._set.has(name);
  }
  _sync() {
    if (this._set.size > 0) this._owner._attributes.set('class', Array.from(this._set).join(' '));
    else this._owner._attributes.delete('class');
  }
}

export class FakeElement {
  constructor(tagName, doc, computedDefaults = {}) {
    this.nodeType = 1;
    this.tagName = String(tagName).toUpperCase();
    this.ownerDocument = doc;
    this.parentElement = null;
    this.parentNode = null;
    this.children = [];
    this._attributes = new Map();
    this.classList = new FakeClassList(this);
    this.style = new FakeStyleDeclaration(this);
    this.textContent = '';
    this._computedBase = {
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
      filter: 'none',
      ...computedDefaults,
    };
  }

  get id() {
    return this._attributes.get('id') || '';
  }
  set id(val) {
    if (val) this._attributes.set('id', String(val));
    else this._attributes.delete('id');
  }

  get isConnected() {
    let cur = this;
    while (cur) {
      if (cur === this.ownerDocument.documentElement) return true;
      cur = cur.parentElement;
    }
    return false;
  }

  setAttribute(name, value) {
    this._attributes.set(name, String(value));
    if (name === 'class') {
      this.classList._set = new Set(String(value).split(/\s+/).filter(Boolean));
    }
  }

  getAttribute(name) {
    return this._attributes.has(name) ? this._attributes.get(name) : null;
  }

  hasAttribute(name) {
    return this._attributes.has(name);
  }

  removeAttribute(name) {
    this._attributes.delete(name);
    if (name === 'style') {
      this.style._props.clear();
    }
  }

  appendChild(child) {
    if (child.parentElement) child.parentElement.removeChild(child);
    child.parentElement = this;
    child.parentNode = this;
    this.children.push(child);
    this.ownerDocument._notifyMutations([{ type: 'childList', target: this, addedNodes: [child], removedNodes: [] }]);
    return child;
  }

  removeChild(child) {
    const idx = this.children.indexOf(child);
    if (idx !== -1) {
      this.children.splice(idx, 1);
      child.parentElement = null;
      child.parentNode = null;
      this.ownerDocument._notifyMutations([{ type: 'childList', target: this, addedNodes: [], removedNodes: [child] }]);
    }
    return child;
  }
}

export function createDomEnvironment({ includeBody = true, prefersDark = true } = {}) {
  const observers = new Set();
  const rafQueue = [];

  class FakeMutationObserver {
    constructor(cb) {
      this._cb = cb;
      this._active = false;
    }
    observe(_target, _opts) {
      this._active = true;
      observers.add(this);
    }
    disconnect() {
      this._active = false;
      observers.delete(this);
    }
    _trigger(records) {
      if (this._active) this._cb(records, this);
    }
  }

  const doc = {
    documentElement: null,
    head: null,
    body: null,
    createElement(tag, computedDefaults = {}) {
      return new FakeElement(tag, doc, computedDefaults);
    },
    getElementById(id) {
      const search = (node) => {
        if (!node) return null;
        if (node.id === id) return node;
        for (const ch of node.children) {
          const found = search(ch);
          if (found) return found;
        }
        return null;
      };
      return search(doc.documentElement);
    },
    _notifyMutations(records) {
      for (const obs of Array.from(observers)) {
        obs._trigger(records);
      }
    },
  };

  doc.documentElement = new FakeElement('html', doc);
  doc.head = new FakeElement('head', doc);
  doc.documentElement.appendChild(doc.head);
  if (includeBody) {
    doc.body = new FakeElement('body', doc, { backgroundColor: '#ffffff', color: '#0f1111' });
    doc.documentElement.appendChild(doc.body);
  }

  const win = {
    MutationObserver: FakeMutationObserver,
    requestAnimationFrame(fn) {
      rafQueue.push(fn);
      return rafQueue.length;
    },
    flushRaf() {
      while (rafQueue.length > 0) {
        const fn = rafQueue.shift();
        fn();
      }
    },
    getComputedStyle(el) {
      const base = { ...(el._computedBase || {}) };
      for (const [cssProp, entry] of el.style._props.entries()) {
        base[toCamel(cssProp)] = entry.value;
      }
      return base;
    },
    matchMedia(query) {
      return {
        media: query,
        matches: query.includes('dark') ? prefersDark : !prefersDark,
        addEventListener() {},
        removeEventListener() {},
      };
    },
    getActiveObserverCount() {
      return observers.size;
    },
  };

  return { doc, win };
}
