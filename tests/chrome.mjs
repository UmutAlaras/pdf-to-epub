// Minimal Chrome DevTools client, so the tests need no npm packages.
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const candidates = [
  process.env.CHROME_PATH,
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome',
  '/usr/bin/chromium',
];

export async function launch() {
  const binary = candidates.find((path) => path && existsSync(path));
  if (!binary) throw Error('Chrome not found. Set CHROME_PATH.');
  const profile = mkdtempSync(join(tmpdir(), 'pdf-to-epub-'));
  const child = spawn(binary, ['--headless=new', '--remote-debugging-port=0', '--no-first-run', '--user-data-dir=' + profile, 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const url = await new Promise((resolve, reject) => {
    let log = '';
    const timer = setTimeout(() => reject(Error('Chrome did not start')), 20000);
    child.stderr.on('data', (chunk) => {
      log += chunk;
      const match = /listening on (ws:\S+)/.exec(log);
      if (match) {
        clearTimeout(timer);
        resolve(match[1]);
      }
    });
  });
  const socket = new WebSocket(url);
  await new Promise((resolve) => socket.addEventListener('open', resolve));
  let next = 0;
  const waiting = new Map();
  const listeners = [];
  socket.addEventListener('message', ({ data }) => {
    const message = JSON.parse(data);
    if (!message.id) return listeners.forEach((fn) => fn(message));
    const { resolve, reject } = waiting.get(message.id);
    waiting.delete(message.id);
    message.error ? reject(Error(message.error.message)) : resolve(message.result);
  });
  const send = (method, params = {}, sessionId) =>
    new Promise((resolve, reject) => {
      const id = ++next;
      waiting.set(id, { resolve, reject });
      socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  return {
    send,
    async open(pageUrl) {
      const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
      const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
      const page = {
        events: [],
        send: (method, params) => send(method, params, sessionId),
        async eval(expression) {
          const reply = await page.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
          if (reply.exceptionDetails) throw Error(reply.exceptionDetails.exception?.description || reply.exceptionDetails.text);
          return reply.result.value;
        },
        async until(expression, timeout = 30000) {
          const end = Date.now() + timeout;
          while (Date.now() < end) {
            if (await page.eval(expression).catch(() => false)) return;
            await new Promise((resolve) => setTimeout(resolve, 50));
          }
          throw Error('Timed out: ' + expression);
        },
      };
      listeners.push((message) => message.sessionId === sessionId && page.events.push(message));
      for (const domain of ['Page', 'Runtime', 'Network', 'DOM', 'Log']) await page.send(domain + '.enable');
      await page.send('Page.navigate', { url: pageUrl });
      await page.until(`location.href !== 'about:blank' && document.readyState === 'complete'`);
      return page;
    },
    async close() {
      const exited = new Promise((resolve) => child.once('exit', resolve));
      await send('Browser.close').catch(() => {});
      await exited;
      rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    },
  };
}
