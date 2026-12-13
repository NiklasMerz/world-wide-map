import { test } from 'node:test';
import assert from 'node:assert/strict';
import { continentName, nameClusters, shortName, termsOf } from '../graph/names.ts';
import type { GraphNode } from '../lib/types.ts';

const spec = (id: string, label: string): GraphNode => ({ id, label, type: 'spec', activity: 0 }) as GraphNode;
const group = (id: string, label: string): GraphNode => ({ id, label, type: 'group', activity: 0 }) as GraphNode;
const cluster = (members: GraphNode[], scope?: number) => ({ members, hubs: members.map((node, i) => ({ node, score: members.length - i })), scope });

test('terms skip filler words and keep phrases', () => {
  assert.deepEqual(termsOf('Media Capture and Streams'), ['Media', 'Media Capture', 'Capture', 'Streams']);
  assert.deepEqual(termsOf('CSS Grid Layout Module'), ['CSS', 'CSS Grid', 'Grid', 'Grid Layout', 'Layout']);
});

test('short names drop subtitles and suffixes', () => {
  assert.equal(shortName(spec('a', 'Cookies: HTTP State Management Mechanism')), 'Cookies');
  assert.equal(shortName(spec('a', 'Fullscreen API')), 'Fullscreen');
  assert.equal(shortName(group('g', 'Web Payments Working Group')), 'Web Payments');
  assert.equal(shortName(spec('a', 'Open Screen Application Protocol')), 'Open Screen');
  assert.equal(shortName(spec('a', 'Brotli Compressed Data Format')), 'Brotli');
  assert.equal(shortName(spec('a', 'Web Application Security')), 'Web Application Security');
});

test('a continent keeps a strong theme, else goes by its countries', () => {
  const countries = (...names: string[]) => names.map((name) => ({ name }));
  // in 72% of the titles
  assert.equal(continentName({ name: 'CSS', source: 'theme', cover: 0.72 }, countries('CSS', 'SVG')).name, 'CSS');
  // the theme is the central country already: add the next one
  assert.deepEqual(continentName({ name: 'SPARQL', source: 'theme', cover: 0.23 }, countries('SPARQL', 'WoT', 'SHACL')), { name: 'SPARQL & WoT', source: 'countries' });
  // a weak theme still beats the next country; "Fetch & URL" counts as "Fetch"
  assert.equal(continentName({ name: 'Agents', source: 'theme', cover: 0.14 }, countries('RDF', 'Knowledge Graphs')).name, 'RDF & Agents');
  assert.equal(continentName({ name: 'HTML & Infra', source: 'hub' }, countries('HTML & DOM', 'Fetch & URL')).name, 'HTML & Fetch');
  // too long together: the next pair that fits
  assert.equal(continentName({ name: 'Agents', source: 'theme', cover: 0.14 }, countries('Agentic Integrity Verification', 'RDF')).name, 'Agents & RDF');
});

test('a shared word names the cluster; a phrase beats its words', () => {
  const xr = cluster(['WebXR Device API', 'WebXR Anchors', 'WebXR Hand Input', 'WebXR Layers'].map((l, i) => spec(`x${i}`, l)));
  const screen = cluster(['Second Screen Protocol', 'Second Screen Discovery', 'Presentation API'].map((l, i) => spec(`s${i}`, l)));
  const other = cluster(['Fetch', 'URL', 'Encoding', 'Streams'].map((l, i) => spec(`o${i}`, l)));
  const [a, b, c] = nameClusters([xr, screen, other]);
  assert.deepEqual([a.name, a.source], ['WebXR', 'theme']);
  assert.equal(b.name, 'Second Screen');
  assert.deepEqual(c, { name: 'Fetch & URL', source: 'hub' });
});

test('duplicate names fall back to the hub', () => {
  const one = cluster(['CSS Grid', 'CSS Flexbox', 'CSS Box Alignment', 'CSS Sizing'].map((l, i) => spec(`a${i}`, l)));
  const two = cluster(['CSS Color', 'CSS Images', 'CSS Backgrounds'].map((l, i) => spec(`b${i}`, l)));
  const names = nameClusters([one, two, cluster([spec('z', 'Fetch')])]);
  assert.notEqual(names[0].name, names[1].name);
});
