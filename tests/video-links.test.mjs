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

function setup({home = [], trending = []} = {}) {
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
