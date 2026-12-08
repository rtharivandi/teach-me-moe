/* chrome.mjs — a tiny Chrome DevTools Protocol driver for the browser tests (no npm packages).
   openChrome({ width, height }) starts headless Chrome and returns
   { goto, evaluate, screenshot, errors, close }. errors() lists uncaught exceptions and
   console.error messages since the last call. */
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CHROME = process.env.CHROME || '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
export const sleep = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));

export async function openChrome({ width = 1440, height = 900 } = {}) {
  const port = 9600 + Math.floor(Math.random() * 300);
  const profile = mkdtempSync(join(tmpdir(), 'teachme-chrome-'));
  const chrome = spawn(CHROME, ['--headless=new', `--remote-debugging-port=${port}`, `--user-data-dir=${profile}`,
    `--window-size=${width},${height}`, '--hide-scrollbars',
    '--host-resolver-rules=MAP upload.wikimedia.org 127.0.0.1, MAP thumb.wikimedia.org 127.0.0.1', /* lesson pictures: never fetched in tests */
    'about:blank'], { stdio: 'ignore' });

  let targets = null;
  for (let attempt = 0; attempt < 60 && !targets; attempt++) {
    try {
      targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
    } catch {
      await sleep(250);
    }
  }
  const page = targets.find((target) => target.type === 'page');
  const socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => (socket.onopen = resolve));

  let nextId = 1;
  const pending = new Map();
  let problems = [];
  socket.onmessage = (event) => {
    const message = JSON.parse(event.data);
    if (message.id && pending.has(message.id)) {
      pending.get(message.id)(message);
      pending.delete(message.id);
    }
    if (message.method === 'Runtime.exceptionThrown') {
      const details = message.params.exceptionDetails;
      problems.push('exception: ' + ((details.exception && details.exception.description) || details.text));
    }
    if (message.method === 'Runtime.consoleAPICalled' && message.params.type === 'error') {
      problems.push('console.error: ' + message.params.args.map((argument) => argument.value ?? argument.description).join(' '));
    }
  };
  const send = (method, params = {}) =>
    new Promise((resolve) => {
      const id = nextId++;
      pending.set(id, resolve);
      socket.send(JSON.stringify({ id, method, params }));
    });

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });

  return {
    async goto(url, waitMs = 1500) {
      await send('Page.navigate', { url });
      await sleep(waitMs);
    },
    async evaluate(expression) {
      const reply = await send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
      if (reply.result.exceptionDetails) {
        const details = reply.result.exceptionDetails;
        throw new Error('in page: ' + ((details.exception && details.exception.description) || details.text));
      }
      return reply.result.result.value;
    },
    async screenshot(file) {
      const reply = await send('Page.captureScreenshot', { format: 'png' });
      writeFileSync(file, Buffer.from(reply.result.data, 'base64'));
    },
    errors() {
      const found = problems;
      problems = [];
      return found;
    },
    async close() {
      socket.close();
      chrome.kill();
      await sleep(300);
      rmSync(profile, { recursive: true, force: true });
    },
  };
}
