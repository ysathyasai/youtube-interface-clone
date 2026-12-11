import assert from 'node:assert/strict';
import {existsSync, readFileSync} from 'node:fs';
import test from 'node:test';

const html = readFileSync(new URL('../main.html', import.meta.url), 'utf8');

test('Navigation and dialog references resolve to unique real elements', () => {
  const ids = [...html.matchAll(/\bid="([^"]+)"/g)].map(match => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'IDs must be unique');
  const references = [...html.matchAll(/\b(?:for|aria-controls|aria-labelledby|aria-describedby)="([^"]+)"/g)]
    .flatMap(match => match[1].trim().split(/\s+/));
  for (const id of references) assert.ok(ids.includes(id), 'Missing reference: ' + id);
  assert.ok(references.includes('sidebar') && references.includes('settings-title') && references.includes('settings-note'));
});

test('The default shell has a language, page title and real local entry assets', () => {
  assert.match(html, /<html\s+lang="en">/);
  assert.match(html, /<title>[^<]+<\/title>/);
  const assets = [
    ...[...html.matchAll(/<script\s+src="([^"]+)"/g)].map(match => match[1]),
    ...[...html.matchAll(/<link\s+rel="stylesheet"\s+href="([^"]+)"/g)].map(match => match[1]),
  ];
  assert.deepEqual(assets.sort(), ['script.js', 'styles.css']);
  for (const asset of assets) assert.ok(existsSync(new URL('../' + asset, import.meta.url)));
});
