// A small headless Chrome driver for looking at the page, with no dependencies.
// Needs Google Chrome on this computer and Node 22 or later.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function findChrome() {
  const base = join(homedir(), 'Library/Caches/ms-playwright');
  if (existsSync(base)) for (const d of readdirSync(base).filter((n) => /^chromium-\d+$/.test(n)).sort().reverse()) {
    const p = join(base, d, 'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
    if (existsSync(p)) return p;
  }
  return '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
}

export async function open(size = '1440x900@1', { reduced = false, nojs = false, cpu = 1, net = null, init = '' } = {}) {
  const [wh, dpr = '1'] = size.split('@'); const [W, H] = wh.split('x').map(Number);
  const dir = mkdtempSync(join(tmpdir(), 'onyourtab-'));
  const port = 9500 + Math.floor(Math.random() * 400);
  const chrome = spawn(findChrome(), [`--remote-debugging-port=${port}`, '--headless=new', `--user-data-dir=${dir}`, '--no-first-run', '--hide-scrollbars', '--enable-gpu', '--use-angle=metal', '--disable-background-timer-throttling'], { stdio: 'ignore' });
  let ws; for (let i = 0; i < 200 && !ws; i++) { await sleep(100); try { ws = (await (await fetch(`http://127.0.0.1:${port}/json/version`)).json()).webSocketDebuggerUrl; } catch { /* not up yet */ } }
  if (!ws) throw new Error('Chrome did not start');
  const sock = new WebSocket(ws); await new Promise((r) => { sock.onopen = r; });
  let id = 0; const pend = new Map(), subs = [];
  sock.onmessage = (e) => { const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } else subs.forEach((f) => f(m)); };
  const raw = (method, params = {}, sessionId) => new Promise((r) => { pend.set(++id, r); sock.send(JSON.stringify({ id, method, params, sessionId })); }).then((m) => { if (m.error) throw new Error(`${method}: ${m.error.message}`); return m.result; });
  const { targetId } = await raw('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await raw('Target.attachToTarget', { targetId, flatten: true });
  const send = (m, p) => raw(m, p, sessionId);
  const page = { W, H, dpr: +dpr, send, errors: [], requests: [], on: (f) => subs.push(f) };
  subs.push((m) => {
    if (m.method === 'Runtime.exceptionThrown') page.errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') page.errors.push(m.params.args.map((a) => a.value || a.description).join(' '));
    if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') page.errors.push(`${m.params.entry.text} ${m.params.entry.url || ''}`);
    if (m.method === 'Network.responseReceived') page.requests.push({ url: m.params.response.url, status: m.params.response.status, id: m.params.requestId, bytes: 0 });
    if (m.method === 'Network.loadingFinished') { const r = page.requests.find((x) => x.id === m.params.requestId); if (r) r.bytes = m.params.encodedDataLength; }
  });
  const mobile = W < 768 || H < 500;
  await send('Emulation.setDeviceMetricsOverride', { width: W, height: H, deviceScaleFactor: +dpr, mobile });
  if (mobile) await send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
  if (reduced) await send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  if (nojs) await send('Emulation.setScriptExecutionDisabled', { value: true });
  await send('Page.enable'); await send('Runtime.enable'); await send('Log.enable'); await send('Network.enable');
  if (cpu > 1) await send('Emulation.setCPUThrottlingRate', { rate: cpu });
  if (net) await send('Network.emulateNetworkConditions', { offline: false, latency: net.rtt, downloadThroughput: (net.down * 1e6) / 8, uploadThroughput: (net.up * 1e6) / 8 });
  if (init) await send('Page.addScriptToEvaluateOnNewDocument', { source: init });
  page.goto = async (url, wait = 2500) => { await send('Page.navigate', { url }); await sleep(wait); };
  page.eval = async (expression) => { const r = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text); return r.result.value; };
  page.shot = async (opts = {}) => Buffer.from((await send('Page.captureScreenshot', { format: 'jpeg', quality: 88, ...opts })).data, 'base64');
  page.key = async (key, code = key, vk = 0) => { for (const type of ['keyDown', 'keyUp']) await send('Input.dispatchKeyEvent', { type, key, code, windowsVirtualKeyCode: vk }); };
  page.wheel = (dy, x = W / 2, y = H / 2) => send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY: dy });
  page.close = async () => { try { sock.close(); } catch { /* closing */ } chrome.kill('SIGKILL'); await sleep(150); try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }); } catch { /* temp dir */ } };
  return page;
}
