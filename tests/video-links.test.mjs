import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {setImmediate} from 'node:timers/promises';
import test from 'node:test';
import {runInNewContext} from 'node:vm';

const script = readFileSync(new URL('../script.js', import.meta.url), 'utf8');
const snippet = {
  title: 'Fixture video', channelTitle: 'Fixture channel', publishedAt: '2026-01-01',
  thumbnails: {high: {url: '/fixture.png'}, default: {url: '/fixture.png'}},
};

class Element {
  children = [];
  handlers = {};
  #markup = '';
  #text = '';
  get textContent() { return this.#text; }
  set textContent(value) { this.children = []; this.#text = value; }
  get innerHTML() { return this.#markup; }
  set innerHTML(value) { this.children = []; this.#markup = value; }
  value = '';
  style = {};
  open = false;
  showModal() { this.open = true; }
  close() { this.open = false; this.handlers.close?.(); }
  classList = {add() {}, remove() {}, toggle() {}};
  addEventListener(name, callback) { this.handlers[name] = callback; }
  attrs = new Map();
  setAttribute(name, value) { this.attrs.set(name, value); }
  getAttribute(name) { return this.attrs.get(name); }
  removeAttribute(name) { this.attrs.delete(name); }
  focus() { this.focused = (this.focused ?? 0) + 1; }
  appendChild(child) { this.children.push(child); }
  click() { this.handlers.click?.(); }
}

function setup({home = [], trending = [], respond, demo = false, now = () => 0} = {}) {
  const elements = new Map();
  const urls = [];
  const errors = [];
  const timers = new Map();
  let nextTimer = 0, clock = 0;
  const advanceTime = ms => {
    clock += ms;
    for (const [timer, {callback, deadline}] of timers) {
      if (deadline <= clock) {
        timers.delete(timer);
        callback();
      }
    }
  };
  const get = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  const document = {
    getElementById: get,
    getElementsByClassName() { return [get('close')]; },
    querySelectorAll() { return []; },
    createElement() { return new Element(); },
    addEventListener(name, callback) { if (name === 'DOMContentLoaded') callback(); },
  };
  const windowHandlers = {};
  const source = demo ? script : script.replace(
    'const apiKey = "USE_YOUR_API_KEY";', 'const apiKey = "fixture-key";');
  runInNewContext(source, {
    document, URL, performance: {now}, AbortController,
    setTimeout(callback, ms) { const id = ++nextTimer; timers.set(id, {callback, deadline: clock + ms}); return id; },
    clearTimeout(id) { timers.delete(id); },
    window: {addEventListener(name, listener) { windowHandlers[name] = listener; }},
    console: {error(...args) { errors.push(args); }},
    fetch: async (input, options) => {
      const url = new URL(input);
      urls.push(url);
      if (respond) return respond(url, options?.signal);
      return {ok: true, json: async () => ({items: url.pathname.endsWith('/videos') ? trending : home})};
    },
  });
  const cards = id => get(id).children.flatMap(grid => grid.children);
  const links = id => cards(id).flatMap(card => card.children.filter(child => typeof child.href === 'string'));
  const submitSearch = () => {
    const formHandler = get('search-form').handlers.submit;
    if (!formHandler) {
      get('search-button').click();
      return false;
    }
    let prevented = false;
    formHandler({preventDefault() { prevented = true; }});
    return prevented;
  };
  return {get, urls, errors, links, submitSearch, windowHandlers, advanceTime, timers};
}

test('Trending keeps the video resource string ID in the watch link', async () => {
  const app = setup({trending: [{id: 'trendDef001', snippet}]});
  app.get('trending').click();
  await setImmediate();
  const [link] = app.links('trending-content');
  assert.equal(link.href, 'https://www.youtube.com/watch?v=trendDef001');
  assert.equal(link.rel, 'noopener noreferrer');
  assert.equal(link.target, '_blank');
  assert.equal(app.errors.length, 0);
});

test('Home and Search accept nested video IDs and request video-only results', async () => {
  const app = setup({home: [{id: {videoId: 'searchAbc01'}, snippet}]});
  await setImmediate();
  app.get('search-input').value = 'fixture';
  app.submitSearch();
  await setImmediate();
  assert.equal(app.urls.length, 2);
  assert.ok(app.urls.every(url => url.searchParams.get('type') === 'video'));
  assert.equal(app.links('home-results').length, 1);
  assert.ok(app.links('home-results').every(card => card.href === 'https://www.youtube.com/watch?v=searchAbc01'));
});

test('Non-video and missing IDs do not produce broken watch links', async () => {
  const app = setup({home: [
    {id: {channelId: 'fixture-channel'}, snippet},
    {id: {playlistId: 'fixture-playlist'}, snippet},
    {snippet},
    {id: {videoId: 'validVideo1'}, snippet},
  ]});
  await setImmediate();
  const cards = app.links('home-results');
  assert.equal(cards.length, 1);
  assert.match(cards[0].href, /watch\?v=validVideo1/);
  assert.equal(app.errors.length, 0);
});

function setupDeferred(options = {}) {
  const requests = [];
  const respond = (url, signal) => new Promise((resolve, reject) => {
    requests.push({
      url,
      signal,
      reject,
      finishResponse(response) { resolve(response); },
      finishItems(items) { resolve({ok: true, json: async () => ({items})}); },
      finish(id) { resolve({ok: true, json: async () => ({items: [{id: {videoId: id}, snippet}]})}); },
    });
  });
  const app = setup({respond, ...options});
  const search = query => {
    app.get('search-input').value = query;
    app.submitSearch();
  };
  return {app, requests, search};
}

test('Newer Search wins over startup Home and earlier queries in the shared pane', async () => {
  const {app, requests, search} = setupDeferred();
  search('old query');
  search('new query');
  assert.equal(requests.length, 3);
  requests[2].finish('latestVideo');
  await setImmediate();
  requests[1].finish('oldSearch01');
  requests[0].finish('startupHome');
  await setImmediate();

  const [card] = app.links('home-results');
  assert.match(card.href, /watch\?v=latestVideo/);
  assert.equal(app.errors.length, 0);
});

test('Independent panes keep their own latest pending requests', async () => {
  const {app, requests, search} = setupDeferred();
  app.get('trending').click();
  search('current');
  requests[2].finish('latestVideo');
  requests[1].finish('trendDef001');
  requests[0].finish('startupHome');
  await setImmediate();
  assert.match(app.links('home-results')[0].href, /watch\?v=latestVideo/);
  assert.match(app.links('trending-content')[0].href, /watch\?v=trendDef001/);
});

test('An older failed request does not report an error for the current pane request', async () => {
  const {app, requests, search} = setupDeferred();
  search('current');
  requests[0].reject(new Error('Old request failed'));
  await setImmediate();
  assert.equal(paneStatus(app), 'Loading videos…');
  requests[1].reject(new Error('Current request failed'));
  await setImmediate();
  assert.equal(paneStatus(app), 'Could not load videos. Please try again.');
  assert.equal(app.errors.length, 0);
});

test('Search sends punctuation and Unicode as a single query value', async () => {
  const app = setup();
  app.get('search-input').value = '  C++ & café #1  ';
  app.submitSearch();
  await setImmediate();
  const url = app.urls.at(-1);
  assert.equal(url.searchParams.get('q'), 'C++ & café #1');
  assert.equal(url.searchParams.get('type'), 'video');
  assert.equal(url.hash, '');
  assert.deepEqual([...url.searchParams.keys()].sort(), ['key', 'maxResults', 'part', 'q', 'type']);
});

test('Search uses one accessible form submit and ignores a blank query', async () => {
  const html = readFileSync(new URL('../main.html', import.meta.url), 'utf8');
  assert.match(html, /<form[^>]+id="search-form"[^>]+role="search"/);
  assert.match(html, /<button[^>]+id="search-button"[^>]+type="submit"[^>]+aria-label="Search videos"/);
  const app = setup();
  app.get('search-input').value = '   ';
  assert.equal(app.submitSearch(), true);
  assert.equal(app.urls.length, 1);
  app.get('search-input').value = 'tutorial';
  assert.equal(app.submitSearch(), true);
  assert.equal(app.urls.length, 2);
});

function demoCards(app, pane) {
  const grid = app.get(pane).children[1];
  return (grid?.children ?? []).map(card => card.children[1].children[0].textContent);
}

test('Default Home and Trending offer distinct labeled sample cards without an API request', () => {
  const app = setup({demo: true});
  assert.equal(app.urls.length, 0);
  assert.match(app.get('home-results').children[0].textContent, /Sample videos/);
  const home = demoCards(app, 'home-results');
  assert.equal(home.length, 4);
  app.get('trending').click();
  const trending = demoCards(app, 'trending-content');
  assert.equal(trending.length, 2);
  assert.ok(trending.every(title => home.includes(title)));
  assert.equal(app.urls.length, 0);
  assert.equal(app.links('trending-content').length, 0);
});

test('Keyless Search filters locally, reports no matches, and Home restores the catalog', () => {
  const app = setup({demo: true});
  app.get('search-input').value = '  c++  ';
  app.submitSearch();
  assert.deepEqual(demoCards(app, 'home-results'), ['C++ vectors explained']);
  app.get('search-input').value = 'not a sample';
  app.submitSearch();
  assert.match(app.get('home-results').children[0].textContent, /No sample videos match/);
  assert.equal(demoCards(app, 'home-results').length, 0);
  app.get('home').click();
  assert.equal(demoCards(app, 'home-results').length, 4);
  assert.equal(app.urls.length, 0);
});

test('Video titles and channel labels preserve angle brackets and quotes as literal text', async () => {
  const metadata = {...snippet, title: 'C++ vector<int> & "friends"', channelTitle: 'Code <Club> & Co.'};
  const app = setup({home: [{id: {videoId: 'sampleVideo'}, snippet: metadata}]});
  await setImmediate();
  const [grid] = app.get('home-results').children;
  const [card] = grid.children;
  const [link] = card.children;
  assert.ok(link, 'The watch card is built using DOM elements');
  const [thumbnail, info] = link.children;
  assert.equal(thumbnail.children[0].alt, '');
  const [title, channel] = info.children[0].children;
  assert.equal(title.textContent, metadata.title);
  assert.equal(channel.textContent, metadata.channelTitle);
});

test('A video with only a medium thumbnail still renders alongside full results', async () => {
  const app = setup({home: [
    {id: 'mediumVideo', snippet: {...snippet, thumbnails: {medium: {url: '/medium.png'}}}},
    {id: 'fullVideo', snippet},
  ]});
  await setImmediate();
  const links = app.links('home-results');
  assert.deepEqual(links.map(link => new URL(link.href).searchParams.get('v')), ['mediumVideo', 'fullVideo']);
  assert.equal(links[0].children[0].children[0].src, '/medium.png');
  assert.equal(app.errors.length, 0);
});

test('Missing media and sparse metadata leave readable links and do not stop the grid', async () => {
  const app = setup({home: [
    {id: 'sparseVideo', snippet: {title: '   ', publishedAt: 'not a date'}},
    {id: 'missingSnippet'},
    {id: 'fullVideo', snippet},
  ]});
  await setImmediate();
  const links = app.links('home-results');
  assert.equal(links.length, 3);
  for (const link of links.slice(0, 2)) {
    const [thumbnail, info] = link.children;
    assert.equal(thumbnail.children.length, 0);
    assert.equal(thumbnail.textContent, 'No thumbnail');
    const labels = info.children.at(-1);
    assert.equal(labels.children[0].textContent, 'Untitled video');
    assert.equal(labels.children[1].textContent, 'Unknown channel');
    assert.equal(labels.children.length, 2);
  }
  assert.match(links[2].href, /watch\?v=fullVideo/);
  assert.equal(app.errors.length, 0);
});

const paneStatus = (app, pane = 'home-results') => app.get(pane).children[0]?.textContent;

test('Configured video panes distinguish loading from a successful empty result', async () => {
  const {app, requests} = setupDeferred();
  assert.equal(paneStatus(app), 'Loading videos…');
  requests[0].finishItems([]);
  await setImmediate();
  assert.equal(paneStatus(app), 'No videos found.');
  assert.equal(app.links('home-results').length, 0);
  const invalid = setup({home: [{id: {playlistId: 'not-video'}, snippet}]});
  await setImmediate();
  assert.equal(paneStatus(invalid), 'No videos found.');
});

test('Configured video panes report HTTP, JSON, and network failure without exposing provider details', async () => {
  const {app, requests, search} = setupDeferred();
  requests[0].finishResponse({ok: false, status: 403, json: async () => ({items: [], error: 'fixture diagnostic'})});
  await setImmediate();
  assert.equal(paneStatus(app), 'Could not load videos. Please try again.');
  search('retry invalid JSON');
  assert.equal(paneStatus(app), 'Loading videos…');
  requests[1].finishResponse({ok: true, json: async () => { throw new Error('fixture invalid JSON'); }});
  await setImmediate();
  assert.equal(paneStatus(app), 'Could not load videos. Please try again.');
  search('retry bad schema');
  requests[2].finishResponse({ok: true, json: async () => ({error: 'fixture schema'})});
  await setImmediate();
  assert.equal(paneStatus(app), 'Could not load videos. Please try again.');
  search('retry network');
  requests[3].reject(new Error('fixture disconnected'));
  await setImmediate();
  assert.equal(paneStatus(app), 'Could not load videos. Please try again.');
  assert.equal(app.links('home-results').length, 0);
});

test('A shared grid track and flexible content shell support narrow video panes', () => {
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(css, /\.video-grid\s*\{[^}]*grid-template-columns:\s*repeat\(auto-fill, minmax\(min\(100%, 18rem\), 1fr\)\)/);
  assert.match(css, /\.main-content\s*\{[^}]*min-width:\s*0\b/);
  assert.match(css, /@media\s*\(max-width:\s*900px\)\s*\{[^}]*\.main-content\s*\{[^}]*margin-left:\s*0\b/);
  assert.doesNotMatch(css, /\.sample-grid\s*\{[^}]*grid-template-columns/);
});

test('Sidebar exposes native buttons and labels its closed state', () => {
  const html = readFileSync(new URL('../main.html', import.meta.url), 'utf8');
  assert.match(html, /<button[^>]+id="menu-btn"[^>]+type="button"[^>]+aria-controls="sidebar"[^>]+aria-expanded="false"/);
  assert.match(html, /<nav[^>]+id="sidebar"[^>]+inert/);
  for (const id of ['home', 'trending', 'subscriptions', 'library', 'history', 'settings']) {
    assert.match(html, new RegExp('<button[^>]+id="' + id + '"[^>]+type="button"'));
  }
});

test('Sidebar focuses the active section and restores menu focus on selection or Escape', () => {
  const app = setup({demo: true});
  const menu = app.get('menu-btn');
  const sidebar = app.get('sidebar');
  menu.click();
  assert.equal(menu.getAttribute('aria-expanded'), 'true');
  assert.equal(sidebar.inert, false);
  assert.equal(app.get('home').focused, 1);
  app.get('trending').click();
  assert.equal(menu.getAttribute('aria-expanded'), 'false');
  assert.equal(sidebar.inert, true);
  assert.equal(menu.focused, 1);
  assert.equal(app.get('trending').getAttribute('aria-current'), 'true');
  assert.equal(app.get('home').getAttribute('aria-current'), undefined);
  menu.click();
  assert.equal(app.get('trending').focused, 1);
  let prevented = false;
  app.windowHandlers.keydown({key: 'Escape', preventDefault() { prevented = true; }});
  assert.equal(prevented, true);
  assert.equal(sidebar.inert, true);
  assert.equal(menu.focused, 2);
});

test('Settings uses a labeled native dialog with a real close control', () => {
  const html = readFileSync(new URL('../main.html', import.meta.url), 'utf8');
  assert.match(html, /<dialog[^>]+id="settings-modal"[^>]+aria-labelledby="settings-title"/);
  assert.match(html, /<h2 id="settings-title">Settings<\/h2>/);
  assert.match(html, /<form method="dialog">\s*<button[^>]+type="submit"[^>]+autofocus>Close<\/button>/);
  assert.match(html, /This demo does not connect to a YouTube account/);
});

test('Escape gives an open Settings dialog priority and close restores the launcher', () => {
  const app = setup({demo: true});
  const menu = app.get('menu-btn');
  const settings = app.get('settings');
  const dialog = app.get('settings-modal');
  app.get('menu-btn').click();
  settings.click();
  assert.equal(dialog.open, true);
  app.windowHandlers.keydown({key: 'Escape', preventDefault() { assert.fail('Do not override native dialog Escape'); }});
  assert.equal(menu.getAttribute('aria-expanded'), 'true');
  dialog.close();
  assert.equal(settings.focused, 1);
});

test('Home and Trending reuse only their own fresh results and re-fetch after expiry', async () => {
  let time = 1000;
  const app = setup({home: [{id: 'homeCached', snippet}], trending: [{id: 'trendCached', snippet}], now: () => time});
  await setImmediate();
  app.get('trending').click();
  await setImmediate();
  assert.equal(app.urls.length, 2);
  time += 59_999;
  app.get('home').click();
  app.get('trending').click();
  assert.equal(app.urls.length, 2);
  assert.match(app.links('home-results')[0].href, /homeCached/);
  assert.match(app.links('trending-content')[0].href, /trendCached/);
  time += 1;
  app.get('home').click();
  app.get('trending').click();
  await setImmediate();
  assert.equal(app.urls.length, 4);
});

test('Home cache never serves Search or lets an older Search replace cached Home', async () => {
  const {app, requests, search} = setupDeferred();
  requests[0].finish('cacheHome');
  await setImmediate();
  search('technology');
  assert.equal(requests.length, 2);
  app.get('home').click();
  assert.equal(requests.length, 2);
  assert.match(app.links('home-results')[0].href, /cacheHome/);
  requests[1].finish('oldSearch');
  await setImmediate();
  assert.match(app.links('home-results')[0].href, /cacheHome/);
});

test('Failed configured feeds can be retried immediately', async () => {
  const {app, requests} = setupDeferred();
  requests[0].reject(new Error('offline fixture'));
  await setImmediate();
  app.get('home').click();
  assert.equal(requests.length, 2);
  requests[1].finish('retryHome');
  await setImmediate();
  assert.match(app.links('home-results')[0].href, /retryHome/);
});

test('A new Search aborts the old same-pane request but leaves Trending running', async () => {
  const {app, requests, search} = setupDeferred();
  app.get('trending').click();
  search('second query');
  assert.equal(requests[0].signal?.aborted, true);
  assert.equal(requests[1].signal?.aborted, false);
  assert.equal(requests[2].signal?.aborted, false);
  assert.equal(app.timers.size, 2);
  requests[0].reject(new Error('Superseded fixture'));
  requests[1].finish('trendResult');
  requests[2].finish('searchResult');
  await setImmediate();
  assert.match(app.links('home-results')[0].href, /searchResult/);
  assert.match(app.links('trending-content')[0].href, /trendResult/);
  assert.equal(app.timers.size, 0);
});

test('A timed-out request leaves loading, cannot render a late result, and can be retried', async () => {
  const {app, requests, search} = setupDeferred();
  app.advanceTime(9_999);
  assert.equal(paneStatus(app), 'Loading videos…');
  app.advanceTime(1);
  assert.equal(requests[0].signal?.aborted, true);
  assert.equal(paneStatus(app), 'Video request timed out. Please try again.');
  requests[0].finish('lateResult');
  await setImmediate();
  assert.equal(app.links('home-results').length, 0);
  assert.equal(paneStatus(app), 'Video request timed out. Please try again.');
  search('retry query');
  requests[1].finish('retryResult');
  await setImmediate();
  assert.match(app.links('home-results')[0].href, /retryResult/);
  assert.equal(app.timers.size, 0);
});

test('Later video imagery loads lazily after four valid cards and reserves space', async () => {
  const app = setup({home: [
    {id: {playlistId: 'ignored'}, snippet},
    ...Array.from({length: 6}, (_, i) => ({id: 'fixtureVideo' + i, snippet})),
  ]});
  await setImmediate();
  const links = app.links('home-results');
  assert.equal(links.length, 6);
  for (const [index, link] of links.entries()) {
    const preview = link.children[0].children[0];
    assert.equal(preview.loading, index < 4 ? 'eager' : 'lazy');
    assert.equal(preview.width / preview.height, 16 / 9);
  }
});

test('A video card has one decorative preview and no bogus channel photo', async () => {
  const metadata = {...snippet, thumbnails: {high: {url: '/large.png'}, default: {url: '/small.png'}}};
  const app = setup({home: [{id: 'catalogVideo', snippet: metadata}]});
  await setImmediate();
  const [link] = app.links('home-results');
  const [preview, info] = link.children;
  assert.equal(info.children.length, 1);
  assert.equal(info.children[0].children[1].textContent, 'Fixture channel');
  assert.equal(preview.children[0].alt, '');
  assert.equal(preview.children[0].src, '/large.png');
});

test('A failed thumbnail becomes a local placeholder without replacing its watch link', async () => {
  const app = setup({home: [{id: 'fixtureVideo', snippet}, {id: 'otherVideo', snippet}]});
  await setImmediate();
  const [link, sibling] = app.links('home-results');
  const [thumbnail, info] = link.children;
  const [preview] = thumbnail.children;
  assert.equal(preview.src, '/fixture.png');
  assert.ok(preview.handlers.error);
  preview.handlers.error();
  assert.equal(thumbnail.children.length, 0);
  assert.equal(thumbnail.textContent, 'No thumbnail');
  assert.equal(thumbnail.getAttribute('aria-hidden'), 'true');
  assert.equal(preview.src, '/fixture.png');
  assert.match(link.href, /fixtureVideo/);
  assert.equal(info.children[0].children[0].textContent, snippet.title);
  assert.equal(sibling.children[0].children.length, 1);
});

test('Account-only sections state what the demo does not provide', () => {
  const html = readFileSync(new URL('../main.html', import.meta.url), 'utf8');
  assert.match(html, /<h2>Subscriptions<\/h2>\s*<p>This demo does not sign in to YouTube or load subscriptions\.<\/p>/);
  assert.match(html, /<h2>Library<\/h2>\s*<p>This demo does not save videos or load your playlists\.<\/p>/);
  assert.match(html, /<h2>History<\/h2>\s*<p>This demo does not record or load YouTube watch history\.<\/p>/);
  assert.doesNotMatch(html, /account_circle/);
});

test('Opening account-only sections preserves their static explanations and sends no API request', async () => {
  const app = setup();
  await setImmediate();
  for (const section of ['subscriptions', 'library', 'history']) {
    const pane = app.get(section + '-content');
    pane.innerHTML = 'fixture static content';
    app.get(section).click();
    assert.equal(pane.innerHTML, 'fixture static content');
    assert.equal(app.get(section).getAttribute('aria-current'), 'true');
  }
  assert.equal(app.urls.length, 1, 'Only initial Home loads API results');
});

test('The demo shell has a local unofficial wordmark and no remote style or image dependencies', () => {
  const html = readFileSync(new URL('../main.html', import.meta.url), 'utf8');
  const css = readFileSync(new URL('../styles.css', import.meta.url), 'utf8');
  assert.match(html, /<div class="wordmark">\s*<strong>Video Demo<\/strong>\s*<small>Unofficial<\/small>/);
  assert.doesNotMatch(html, /<(?:link|img|script)\b[^>]+(?:src|href)="(?:https?:)?\/\//i);
  assert.doesNotMatch(html, /material-icons/);
  assert.doesNotMatch(css, /(?:url\(\s*['"]?|@import\s+['"])(?:https?:)?\/\//i);
});

test('Sample Search keeps the submitted query visible as literal text until returning Home', () => {
  const app = setup({demo: true});
  const heading = app.get('search-results-heading');
  assert.equal(heading.hidden, true);
  app.get('search-input').value = '  C++ <T> & café  ';
  app.submitSearch();
  assert.equal(heading.hidden, false);
  assert.equal(heading.textContent, 'Results for “C++ <T> & café”');
  app.get('search-input').value = 'unsent edit';
  assert.equal(heading.textContent, 'Results for “C++ <T> & café”');
  app.get('home').click();
  assert.equal(heading.hidden, true);
  assert.equal(heading.textContent, '');
});

test('Configured Search retains the latest submitted heading across response ordering', async () => {
  const {app, requests, search} = setupDeferred();
  search('first fixture');
  search('second fixture');
  const heading = app.get('search-results-heading');
  assert.equal(heading.textContent, 'Results for “second fixture”');
  requests[2].finish('secondResult');
  requests[1].finish('firstResult');
  await setImmediate();
  assert.equal(heading.textContent, 'Results for “second fixture”');
  assert.equal(heading.hidden, false);
  app.get('home').click();
  assert.equal(heading.hidden, true);
  requests[3].finish('homeResult');
  await setImmediate();
  assert.equal(heading.hidden, true);
});
