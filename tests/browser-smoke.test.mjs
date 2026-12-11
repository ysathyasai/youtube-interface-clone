import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {readFile, mkdtemp, rm} from 'node:fs/promises';
import {createServer} from 'node:http';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {setTimeout as delay} from 'node:timers/promises';

const chrome = process.env.CHROME_BIN;
const runBrowser = process.env.RUN_BROWSER_SMOKE === "1";
const marker = '<output id="smoke-result" hidden>waiting</output><script src="/smoke.js"></script>';
const smoke = `
const output = document.querySelector('#smoke-result');
function check(condition, description) {
  if (!condition) throw new Error(description);
}
window.addEventListener('load', () => {
  try {
    const doc = document;
    const find = id => doc.getElementById(id);
    const active = () => doc.querySelector('.tab-pane.active');
    check(window.innerWidth === 320, 'Expected 320px viewport');
    const fits = () => doc.documentElement.scrollWidth === doc.documentElement.clientWidth;
    check(fits(), 'Unexpected horizontal scroll');
    check(active().querySelectorAll('article').length === 4, 'Home did not display four sample cards');
    check(!active().querySelector('article a'), 'Sample cards unexpectedly link out');

    const search = find('search-input');
    search.focus();
    search.value = '  c++  ';
    find('search-form').requestSubmit();
    check(find('search-results-heading').textContent === 'Results for “c++”', 'Search did not label the query');
    check(doc.activeElement === search, 'Search moved focus unexpectedly');
    check(active().querySelectorAll('article').length === 1, 'Search did not filter cards');
    check(active().querySelector('article h3').textContent === 'C++ vectors explained', 'Unexpected search result');

    find('menu-btn').click();
    check(doc.activeElement === find('home'), 'Menu did not focus the current section');
    find('trending').click();
    check(active().id === 'trending-content' && active().querySelectorAll('article').length === 2, 'Trending did not show its own cards');
    check(find('sidebar').inert, 'Sidebar was not inert after selecting Trending');
    check(doc.activeElement === find('menu-btn'), 'Menu focus was not restored');

    find('menu-btn').click();
    find('settings').click();
    const settings = find('settings-modal');
    check(settings.matches(':modal'), 'Settings did not open as a modal');
    settings.querySelector('button').click();
    check(!settings.open, 'Native close button did not dismiss Settings');
    check(fits(), 'Interaction introduced horizontal scroll');
    output.textContent = 'OFFLINE_BROWSER_SMOKE_OK';
  } catch (error) {
    output.textContent = 'OFFLINE_BROWSER_SMOKE_FAILED: ' + error.message;
  }
}, {once: true});
`;

async function devtools(profile) {
  const portFile = join(profile, 'DevToolsActivePort');
  let port, path;
  for (let i = 0; i < 80; i++) {
    try {
      [port, path] = (await readFile(portFile, 'utf8')).trim().split('\n');
      if (/^\d+$/.test(port) && path?.startsWith('/devtools/browser/')) break;
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
    await delay(100);
  }
  assert.match(port ?? '', /^\d+$/, 'Chrome did not open its local debugging port');
  assert.ok(path?.startsWith('/devtools/browser/'));
  const socket = new WebSocket('ws://127.0.0.1:' + port + path);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => { socket.close(); reject(new Error('Chrome socket timed out')); }, 5_000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, {once: true});
    socket.addEventListener('error', () => { clearTimeout(timer); reject(new Error('Chrome socket failed')); }, {once: true});
  });
  const pending = new Map();
  let nextId = 0;
  socket.addEventListener('message', event => {
    const message = JSON.parse(event.data);
    pending.get(message.id)?.(message);
  });
  socket.addEventListener('close', () => {
    for (const callback of pending.values()) callback({error: {message: 'Chrome socket closed'}});
  });
  return {
    close() { socket.close(); },
    send(method, params, sessionId) {
      return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => {
          pending.delete(id);
          reject(new Error('Browser timed out on ' + method));
        }, 5_000);
        pending.set(id, message => {
          clearTimeout(timer);
          pending.delete(id);
          if (message.error) reject(new Error(method + ': ' + message.error.message));
          else resolve(message.result);
        });
        socket.send(JSON.stringify({id, method, params, sessionId}));
      });
    },
  };
}

test('Headless Chrome completes the keyless demo at a 320px viewport', {
  skip: runBrowser ? false : 'Set RUN_BROWSER_SMOKE=1 and CHROME_BIN to run the local browser smoke test',
  timeout: 35_000,
}, async () => {
  assert.ok(chrome, "CHROME_BIN must point to a Chrome/Chromium executable");
  const files = new Map([
    ['/smoke.js', ['text/javascript', smoke]],
    ...await Promise.all([
      ['main.html', 'text/html'], ['styles.css', 'text/css'], ['script.js', 'text/javascript'],
    ].map(async ([file, type]) => ['/' + file, [type, await readFile(new URL('../' + file, import.meta.url))]])),
  ]);
  const html = files.get('/main.html')[1].toString('utf8');
  assert.ok(html.includes('</body>'));
  files.set('/', ['text/html', html.replace('</body>', marker + '</body>')]);
  const server = createServer((req, res) => {
    const file = files.get(req.url);
    if (!file) { res.writeHead(404).end(); return; }
    res.writeHead(200, {
      'Content-Type': file[0],
      'Content-Security-Policy': "default-src 'self'; connect-src 'none'; frame-src 'self'; style-src 'self' 'unsafe-inline'",
    }).end(file[1]);
  });
  const profile = await mkdtemp(join(tmpdir(), 'clone-smoke-'));
  let browser, session;
  let chromeDiagnostics = "";
  try {
    await new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(0, '127.0.0.1', resolve);
    });
    const url = 'http://127.0.0.1:' + server.address().port + '/';
    browser = spawn(chrome, [
      '--headless', '--no-sandbox', '--disable-dev-shm-usage', '--disable-background-networking',
      '--enable-features=NetworkServiceInProcess',
      '--no-first-run', '--no-default-browser-check', '--no-proxy-server', '--disable-crashpad-for-testing',
      '--user-data-dir=' + profile, '--remote-debugging-address=127.0.0.1', '--remote-debugging-port=0', 'about:blank',
    ], {stdio: ['ignore', 'ignore', 'pipe'], env: {...process.env, CHROME_LOG_FILE: join(profile, 'chrome.log')}});
    browser.stderr.setEncoding('utf8');
    browser.stderr.on('data', chunk => { chromeDiagnostics = (chromeDiagnostics + chunk).slice(-3000); });
    await once(browser, 'spawn');
    session = await devtools(profile);
    const {targetId} = await session.send('Target.createTarget', {url: 'about:blank'});
    const {sessionId} = await session.send('Target.attachToTarget', {targetId, flatten: true});
    await session.send('Emulation.setDeviceMetricsOverride', {width: 320, height: 640, deviceScaleFactor: 1, mobile: false}, sessionId);
    await session.send('Page.navigate', {url}, sessionId);
    let result;
    for (let i = 0; i < 80; i++) {
      const state = await session.send('Runtime.evaluate', {
        expression: "document.querySelector('#smoke-result')?.textContent",
        returnByValue: true,
      }, sessionId);
      result = state.result.value;
      if (result?.startsWith('OFFLINE_BROWSER_SMOKE_')) break;
      await delay(100);
    }
    assert.equal(result, 'OFFLINE_BROWSER_SMOKE_OK');
  } catch (error) {
    throw new Error(error.message + (chromeDiagnostics ? '\nChrome diagnostics:\n' + chromeDiagnostics : ''), {cause: error});
  } finally {
    session?.close();
    if (browser && browser.exitCode === null && browser.signalCode === null) {
      const closed = once(browser, 'close').catch(() => {});
      browser.kill('SIGKILL');
      await closed;
    }
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    await rm(profile, {force: true, recursive: true});
  }
});
