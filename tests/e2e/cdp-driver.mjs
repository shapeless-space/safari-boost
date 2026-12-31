/**
 * Zero-dependency Chrome DevTools Protocol (CDP) driver for automated E2E verification.
 * Uses Node's built-in `WebSocket` and `child_process` — zero external packages.
 */

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function discoverChromeBinary() {
  const candidates = [
    process.env.SAFARI_BOOST_CHROME_BIN,
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ].filter(Boolean);

  for (const bin of candidates) {
    if (fs.existsSync(bin)) return bin;
  }

  // Fallback: check Playwright cached chromium_headless_shell on macOS
  const pwRoot = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  if (fs.existsSync(pwRoot)) {
    for (const entry of fs.readdirSync(pwRoot).sort().reverse()) {
      if (entry.startsWith('chromium_headless_shell-')) {
        const sub = path.join(pwRoot, entry);
        for (const archDir of fs.readdirSync(sub)) {
          const bin = path.join(sub, archDir, 'chrome-headless-shell');
          if (fs.existsSync(bin)) return bin;
        }
      }
    }
  }
  return null;
}

function createCdpClient(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let nextId = 1;
    const pending = new Map();
    const listeners = new Map();

    ws.addEventListener('open', () => {
      resolve({
        send(method, params = {}, sessionId = undefined) {
          return new Promise((res, rej) => {
            const id = nextId++;
            pending.set(id, { res, rej, method });
            const msg = sessionId ? { id, method, params, sessionId } : { id, method, params };
            ws.send(JSON.stringify(msg));
          });
        },
        on(event, fn) {
          if (!listeners.has(event)) listeners.set(event, new Set());
          listeners.get(event).add(fn);
          return () => listeners.get(event)?.delete(fn);
        },
        close() {
          try {
            ws.close();
          } catch {
            // ignore
          }
        },
      });
    });

    ws.addEventListener('error', (err) => reject(err));

    ws.addEventListener('message', (evt) => {
      const data = JSON.parse(String(evt.data));
      if (data.id && pending.has(data.id)) {
        const { res, rej, method } = pending.get(data.id);
        pending.delete(data.id);
        if (data.error) rej(new Error(`CDP ${method} failed: ${data.error.message}`));
        else res(data.result);
        return;
      }
      if (data.method && listeners.has(data.method)) {
        for (const fn of listeners.get(data.method)) {
          fn(data.params, data.sessionId);
        }
      }
    });
  });
}

export async function launchHeadlessBrowser() {
  const chromeBin = discoverChromeBinary();
  if (!chromeBin) {
    throw new Error('No local Chrome/Chromium binary found. Set SAFARI_BOOST_CHROME_BIN to run browser E2E tests.');
  }

  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'safari-boost-e2e-'));
  const proc = spawn(
    chromeBin,
    [
      '--headless=new',
      '--remote-debugging-port=0',
      `--user-data-dir=${userDataDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-gpu',
      '--disable-background-networking',
      '--disable-sync',
      '--mute-audio',
      'about:blank',
    ],
    { stdio: ['ignore', 'pipe', 'pipe'] }
  );

  const wsUrl = await new Promise((resolve, reject) => {
    let stderr = '';
    const timeout = setTimeout(() => reject(new Error(`Timed out waiting for Chrome DevTools WS. stderr:\n${stderr}`)), 15000);
    proc.stderr.on('data', (chunk) => {
      stderr += chunk.toString();
      const m = stderr.match(/DevTools listening on (ws:\/\/[^\s]+)/);
      if (m) {
        clearTimeout(timeout);
        resolve(m[1]);
      }
    });
    proc.on('exit', (code) => {
      clearTimeout(timeout);
      reject(new Error(`Chrome exited early (${code}). stderr:\n${stderr}`));
    });
  });

  const client = await createCdpClient(wsUrl);

  async function openPage() {
    const { targetId } = await client.send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await client.send('Target.attachToTarget', { targetId, flatten: true });
    const send = (method, params = {}) => client.send(method, params, sessionId);

    const errors = [];
    const offException = client.on('Runtime.exceptionThrown', (params, sid) => {
      if (sid === sessionId) {
        errors.push(params.exceptionDetails?.exception?.description || params.exceptionDetails?.text || 'Runtime error');
      }
    });
    const offConsole = client.on('Runtime.consoleAPICalled', (params, sid) => {
      if (sid === sessionId && params.type === 'error') {
        errors.push(params.args.map((a) => a.value || a.description || '').join(' '));
      }
    });

    await send('Page.enable');
    await send('Runtime.enable');

    let fetchUnsub = null;

    async function interceptUrls(routes) {
      if (fetchUnsub) fetchUnsub();
      await send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] });
      fetchUnsub = client.on('Fetch.requestPaused', async (params, sid) => {
        if (sid !== sessionId) return;
        const url = params.request.url;
        const hit = routes[url];
        if (hit) {
          if (hit.delayMs) await new Promise((resolve) => setTimeout(resolve, hit.delayMs));
          const body = Buffer.isBuffer(hit.body) ? hit.body : Buffer.from(String(hit.body), 'utf8');
          await send('Fetch.fulfillRequest', {
            requestId: params.requestId,
            responseCode: hit.status || 200,
            responseHeaders: [{ name: 'Content-Type', value: hit.contentType || 'text/html; charset=utf-8' }],
            body: body.toString('base64'),
          });
        } else {
          await send('Fetch.failRequest', { requestId: params.requestId, errorReason: 'BlockedByClient' });
        }
      });
    }

    async function clearInterception() {
      if (fetchUnsub) {
        fetchUnsub();
        fetchUnsub = null;
      }
      await send('Fetch.disable').catch(() => {});
    }

    async function setViewport(width, height, deviceScaleFactor = 1) {
      await send('Emulation.setDeviceMetricsOverride', {
        width,
        height,
        deviceScaleFactor,
        mobile: false,
      });
    }

    async function setEmulatedMedia(features) {
      await send('Emulation.setEmulatedMedia', { features });
    }

    async function addInitScript(source) {
      await send('Page.addScriptToEvaluateOnNewDocument', { source });
    }

    async function goto(url, timeoutMs = 20000) {
      const loaded = new Promise((resolve, reject) => {
        const t = setTimeout(() => {
          unsub();
          reject(new Error(`Navigation timeout for ${url}`));
        }, timeoutMs);
        const unsub = client.on('Page.loadEventFired', (_p, sid) => {
          if (sid === sessionId) {
            clearTimeout(t);
            unsub();
            resolve();
          }
        });
      });
      await send('Page.navigate', { url });
      await loaded;
    }

    async function evaluate(fnOrCode, arg) {
      const expression =
        typeof fnOrCode === 'function'
          ? `(${fnOrCode.toString()})(${arg === undefined ? '' : JSON.stringify(arg)})`
          : fnOrCode;
      const res = await send('Runtime.evaluate', {
        expression,
        awaitPromise: true,
        returnByValue: true,
      });
      if (res.exceptionDetails) {
        throw new Error(res.exceptionDetails.exception?.description || res.exceptionDetails.text || 'Evaluation failed');
      }
      return res.result ? res.result.value : undefined;
    }

    async function clickSelector(selector, offsetXRatio = 0.5, offsetYRatio = 0.5) {
      const box = await evaluate(
        ({ sel }) => {
          const el = document.querySelector(sel);
          if (!el) return null;
          const r = el.getBoundingClientRect();
          return { x: r.left, y: r.top, w: r.width, h: r.height };
        },
        { sel: selector }
      );
      if (!box) throw new Error(`clickSelector: element not found for ${selector}`);
      const x = box.x + box.w * offsetXRatio;
      const y = box.y + box.h * offsetYRatio;
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1 });
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1 });
    }

    const pointAt = async (selector) =>
      selector
        ? evaluate(({ sel }) => {
            const r = document.querySelector(sel).getBoundingClientRect();
            return { x: r.left + Math.min(4, r.width / 2), y: r.top + r.height / 2 };
          }, { sel: selector })
        : { x: 1, y: 1 };

    /** Moves the real pointer over an element, or to the page corner when no selector is given. */
    async function hover(selector = null) {
      await send('Input.dispatchMouseEvent', { type: 'mouseMoved', ...(await pointAt(selector)) });
    }

    /** Presses or releases the real mouse button, over an element or at the page corner. */
    async function mouse(type, selector = null) {
      const at = await pointAt(selector);
      await send('Input.dispatchMouseEvent', { type, ...at, button: 'left', clickCount: 1 });
    }

    async function screenshot(filePath) {
      const { data } = await send('Page.captureScreenshot', { format: 'png' });
      fs.mkdirSync(path.dirname(filePath), { recursive: true });
      fs.writeFileSync(filePath, Buffer.from(data, 'base64'));
      return filePath;
    }

    async function closePage() {
      offException();
      offConsole();
      if (fetchUnsub) fetchUnsub();
      await client.send('Target.closeTarget', { targetId }).catch(() => {});
    }

    return Object.freeze({
      setViewport,
      setEmulatedMedia,
      interceptUrls,
      clearInterception,
      addInitScript,
      goto,
      evaluate,
      clickSelector,
      hover,
      mouse,
      screenshot,
      getErrors: () => [...errors],
      close: closePage,
    });
  }

  async function close() {
    client.close();
    const exited = new Promise((resolve) => {
      if (proc.exitCode !== null) return resolve();
      const t = setTimeout(resolve, 1500);
      proc.once('exit', () => {
        clearTimeout(t);
        resolve();
      });
    });
    try {
      proc.kill('SIGTERM');
    } catch {
      // ignore
    }
    await exited;
    // A Chrome that ignored the polite signal would keep this process alive through its output pipes
    if (proc.exitCode === null && proc.signalCode === null) proc.kill('SIGKILL');
    proc.stdout.destroy();
    proc.stderr.destroy();
    try {
      fs.rmSync(userDataDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    } catch {
      // ignore temp dir cleanup race
    }
  }

  return Object.freeze({ openPage, close, chromeBin });
}
