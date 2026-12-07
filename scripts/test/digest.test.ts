import { test } from 'node:test';
import assert from 'node:assert/strict';
import { diffSnapshots, digestName, renderDigest, type Snapshot } from '../digest/diff.ts';

const spec = (label: string, extra: Partial<Snapshot['specs'][string]> = {}) => ({ label, continent: 'CSS', country: 'Layout', url: `https://example.org/${label}`, ...extra });
const snap = (over: Partial<Snapshot> = {}): Snapshot => ({
  version: 1,
  generated: '2026-11-01T05:00:00Z',
  windowDays: 90,
  specs: {
    grid: spec('CSS Grid', { trStatus: 'Working Draft', standing: 'good', commits: 5, issues: 10 }),
    old: spec('Old Spec', { standing: 'good' }),
  },
  groups: { 'group:CSS': { label: 'CSS Working Group', type: 'wg' }, 'group:Gone': { label: 'Gone Community Group', type: 'cg' } },
  features: { grid: { name: 'Grid', baseline: 'low', spec: 'grid' }, has: { name: ':has()', baseline: false, spec: 'selectors' } },
  ...over,
});

test('the diff finds new, removed and changed things', () => {
  const prev = snap();
  const cur = snap({
    generated: '2026-12-01T05:00:00Z',
    specs: {
      grid: spec('CSS Grid', { trStatus: 'Candidate Recommendation Draft', standing: 'good', commits: 9, issues: 30 }),
      old: spec('Old Spec', { standing: 'discontinued' }),
      anchor: spec('CSS Anchor Positioning', { trStatus: 'Working Draft', commits: 50, issues: 3 }),
    },
    groups: { 'group:CSS': { label: 'CSS Working Group', type: 'wg' }, 'group:New': { label: 'New Community Group', type: 'cg' } },
    features: { grid: { name: 'Grid', baseline: 'high', spec: 'grid' }, has: { name: ':has()', baseline: false, spec: 'selectors' }, anchor: { name: 'Anchor positioning', baseline: false, spec: 'anchor' } },
  });
  const d = diffSnapshots(prev, cur);
  assert.deepEqual(d.specsAdded.map((s) => s.id), ['anchor']);
  assert.deepEqual(d.specsRemoved, []);
  assert.deepEqual(d.changes.map((c) => [c.id, c.what, c.from, c.to]), [
    ['grid', 'maturity', 'Working Draft', 'Candidate Recommendation Draft'],
    ['old', 'standing', 'good', 'discontinued'],
  ]);
  assert.deepEqual(d.groupsAdded.map((g) => g.id), ['group:New']);
  assert.deepEqual(d.groupsClosed.map((g) => g.id), ['group:Gone']);
  assert.deepEqual(d.featuresAdded.map((f) => f.id), ['anchor']);
  assert.deepEqual(d.baselineChanges.map((f) => [f.id, f.from, f.baseline]), [['grid', 'low', 'high']]);
  assert.deepEqual(d.busiest.map((a) => a.id), ['anchor', 'grid']);
  assert.deepEqual(d.risers.map((r) => [r.id, r.delta]), [['grid', 24]]);
});

test('the digest leaves out empty sections and names the month that ended', () => {
  const d = diffSnapshots(snap(), snap({ generated: '2026-12-01T05:00:00Z' }));
  const { title, body } = renderDigest(d, { site: 'https://w3map.dev/', now: new Date('2026-12-01T09:00:00Z') });
  assert.equal(title, 'Map update: November 2026');
  assert.deepEqual(digestName(new Date('2027-01-01T09:00:00Z')), { key: '2026-12', name: 'December 2026' });
  // a manual run mid-month is named by its date, so it can't take the next monthly digest's name
  assert.deepEqual(digestName(new Date('2026-12-15T10:00:00Z')), { key: '2026-12-15', name: 'December 15, 2026' });
  assert.match(body, /No new specs, groups or web features/);
  assert.doesNotMatch(body, /## New specs|## Groups|## Web features/);
  assert.match(body, /## Busiest specs \(last 90 days\)/);
});

test('long lists are capped and the body stays within GitHub limits', () => {
  const many = Object.fromEntries(Array.from({ length: 3000 }, (_, i) => [`s${i}`, spec(`Spec number ${i} with a fairly long title to fill the post`)]));
  const d = diffSnapshots(snap({ specs: {} }), snap({ generated: '2026-12-01T05:00:00Z', specs: many }));
  const { body } = renderDigest(d, { site: 'https://w3map.dev/' });
  assert.ok(body.length <= 60_000);
  assert.match(body, /…and \d+ more/);
});

test('labels are escaped so they cannot break the markdown', () => {
  const d = diffSnapshots(snap(), snap({ generated: '2026-12-01T05:00:00Z', features: { ...snap().features, a: { name: '<a>', baseline: 'high', spec: 'html' } } }));
  const { body } = renderDigest(d, { site: 'https://w3map.dev/' });
  assert.match(body, /\[&lt;a&gt;\]\(https:\/\/web-platform-dx\.github\.io\/web-features-explorer\/features\/a\/\)/);
});

test('items link to the spec itself, not the map', () => {
  const d = diffSnapshots(snap(), snap({ generated: '2026-12-01T05:00:00Z', specs: { ...snap().specs, x: spec('New One') } }));
  const { body } = renderDigest(d, { site: 'https://w3map.dev/' });
  assert.match(body, /\[New One\]\(https:\/\/example\.org\/New One\)/);
  assert.doesNotMatch(body, /w3map\.dev\/#/);
});

test('maturity is not compared with a map that never recorded it', () => {
  const prev = snap({ specs: { grid: spec('CSS Grid', { standing: 'good' }) } });
  const cur = snap({ generated: '2026-12-01T05:00:00Z', specs: { grid: spec('CSS Grid', { standing: 'good', trStatus: 'Working Draft' }) } });
  assert.deepEqual(diffSnapshots(prev, cur).changes, []);
  assert.deepEqual(diffSnapshots(cur, { ...prev, generated: '2027-01-01T05:00:00Z' }).changes, []);
});
