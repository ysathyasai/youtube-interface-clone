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
  get innerHTML() { return this.#markup; }
  set innerHTML(value) { this.children = []; this.#markup = value; }
  value = '';
  classList = {add() {}, remove() {}, toggle() {}};
  addEventListener(name, callback) { this.handlers[name] = callback; }
  appendChild(child) { this.children.push(child); }
  click() { this.handlers.click?.(); }
}

function setup({home = [], trending = [], respond} = {}) {
  const elements = new Map();
  const urls = [];
  const errors = [];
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
  runInNewContext(script, {
    document,
    window: {addEventListener() {}},
    console: {error(...args) { errors.push(args); }},
    fetch: async input => {
      const url = new URL(input);
      urls.push(url);
      if (respond) return respond(url);
      return {ok: true, json: async () => ({items: url.pathname.endsWith('/videos') ? trending : home})};
    },
  });
  const markup = id => get(id).children.flatMap(grid => grid.children.map(card => card.innerHTML));
  return {get, urls, errors, markup};
}

test('Trending keeps the video resource string ID in the watch link', async () => {
  const app = setup({trending: [{id: 'trendDef001', snippet}]});
  app.get('trending').click();
  await setImmediate();
  const [card] = app.markup('trending-content');
  assert.match(card, /href="https:\/\/www\.youtube\.com\/watch\?v=trendDef001"/);
  assert.match(card, /rel="noopener noreferrer"/);
  assert.equal(app.errors.length, 0);
});

test('Home and Search accept nested video IDs and request video-only results', async () => {
  const app = setup({home: [{id: {videoId: 'searchAbc01'}, snippet}]});
  await setImmediate();
  app.get('search-input').value = 'fixture';
  app.get('search-button').click();
  await setImmediate();
  assert.equal(app.urls.length, 2);
  assert.ok(app.urls.every(url => url.searchParams.get('type') === 'video'));
  assert.equal(app.markup('home-content').length, 1);
  assert.ok(app.markup('home-content').every(card => card.includes('watch?v=searchAbc01')));
});

test('Non-video and missing IDs do not produce broken watch links', async () => {
  const app = setup({home: [
    {id: {channelId: 'fixture-channel'}, snippet},
    {id: {playlistId: 'fixture-playlist'}, snippet},
    {snippet},
    {id: {videoId: 'validVideo1'}, snippet},
  ]});
  await setImmediate();
  const cards = app.markup('home-content');
  assert.equal(cards.length, 1);
  assert.match(cards[0], /watch\?v=validVideo1/);
  assert.equal(app.errors.length, 0);
});

function setupDeferred() {
  const requests = [];
  const respond = url => new Promise((resolve, reject) => {
    requests.push({
      url,
      reject,
      finish(id) { resolve({ok: true, json: async () => ({items: [{id: {videoId: id}, snippet}]})}); },
    });
  });
  const app = setup({respond});
  const search = query => {
    app.get('search-input').value = query;
    app.get('search-button').click();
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

  const [card] = app.markup('home-content');
  assert.match(card, /watch\?v=latestVideo/);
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
  assert.match(app.markup('home-content')[0], /watch\?v=latestVideo/);
  assert.match(app.markup('trending-content')[0], /watch\?v=trendDef001/);
});

test('An older failed request does not report an error for the current pane request', async () => {
  const {app, requests, search} = setupDeferred();
  search('current');
  requests[0].reject(new Error('Old request failed'));
  await setImmediate();
  assert.equal(app.errors.length, 0);
  requests[1].reject(new Error('Current request failed'));
  await setImmediate();
  assert.equal(app.errors.length, 1);
  assert.equal(app.errors[0][1].message, 'Current request failed');
});
