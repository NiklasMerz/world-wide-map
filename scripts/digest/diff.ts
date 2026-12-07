/**
 * Monthly digest: what changed on the map since the last snapshot.
 *
 * A snapshot is a compact copy of the parts of public/map/index.json worth comparing: specs (with
 * their maturity, standing and GitHub activity), W3C groups, and web features with their Baseline
 * status. Comparing two snapshots gives the digest; rendering it gives the markdown that is
 * committed to digests/ and posted to GitHub Discussions.
 */
import type { MapIndex } from '../../src/data.ts';

export interface SnapshotSpec {
  label: string;
  url?: string;
  org?: string;
  /** maturity of the published version, e.g. "Candidate Recommendation Draft" */
  trStatus?: string;
  standing?: string;
  continent: string;
  country: string;
  commits?: number;
  /** issues and pull requests updated in the activity window */
  issues?: number;
}

export interface Snapshot {
  version: 1;
  generated: string;
  windowDays?: number;
  specs: Record<string, SnapshotSpec>;
  groups: Record<string, { label: string; type: string; url?: string }>;
  features: Record<string, { name: string; baseline: 'high' | 'low' | false; spec: string }>;
}

const W3C_GROUP_TYPES = new Set(['wg', 'ig', 'cg', 'body']);

export function snapshotFromIndex(index: MapIndex): Snapshot {
  const specs: Snapshot['specs'] = {};
  const groups: Snapshot['groups'] = {};
  for (const [id, n] of Object.entries(index.nodes)) {
    if (n.type === 'spec') {
      specs[id] = {
        label: n.label,
        url: n.url,
        org: n.org,
        trStatus: n.trStatus,
        standing: n.standing,
        continent: index.continents[n.continent]?.name ?? '',
        country: index.countries[n.country]?.name ?? '',
        commits: n.github?.commits,
        issues: n.github?.issues,
      };
    } else if (n.groupType && W3C_GROUP_TYPES.has(n.groupType)) {
      groups[id] = { label: n.label, type: n.groupType, url: n.url };
    }
  }
  const features: Snapshot['features'] = {};
  for (const [id, f] of Object.entries(index.features)) features[id] = { name: f.name, baseline: f.baseline, spec: f.spec };
  return { version: 1, generated: index.generated, windowDays: index.activity?.windowDays, specs, groups, features };
}

export interface SpecItem { id: string; label: string; url?: string; trStatus?: string; continent: string; country: string }
export interface ChangeItem { id: string; label: string; url?: string; what: 'maturity' | 'standing'; from?: string; to?: string }
export interface GroupItem { id: string; label: string; type: string; url?: string }
export interface FeatureItem { id: string; name: string; baseline: 'high' | 'low' | false; from?: 'high' | 'low' | false }
export interface ActivityItem { id: string; label: string; url?: string; commits: number; issues: number; delta?: number }

export interface Digest {
  from: string;
  to: string;
  windowDays?: number;
  specsAdded: SpecItem[];
  specsRemoved: SpecItem[];
  changes: ChangeItem[];
  groupsAdded: GroupItem[];
  groupsClosed: GroupItem[];
  featuresAdded: FeatureItem[];
  baselineChanges: FeatureItem[];
  busiest: ActivityItem[];
  risers: ActivityItem[];
}

const byLabel = <T extends { label?: string; name?: string }>(a: T, b: T) => (a.label ?? a.name ?? '').localeCompare(b.label ?? b.name ?? '');
const total = (s: SnapshotSpec) => (s.commits ?? 0) + (s.issues ?? 0);
const specItem = (id: string, s: SnapshotSpec): SpecItem => ({ id, label: s.label, url: s.url, trStatus: s.trStatus, continent: s.continent, country: s.country });

export function diffSnapshots(prev: Snapshot, cur: Snapshot): Digest {
  const specsAdded = Object.entries(cur.specs).filter(([id]) => !prev.specs[id]).map(([id, s]) => specItem(id, s)).sort(byLabel);
  const specsRemoved = Object.entries(prev.specs).filter(([id]) => !cur.specs[id]).map(([id, s]) => specItem(id, s)).sort(byLabel);

  const changes: ChangeItem[] = [];
  // a map built before maturity was recorded has none at all; comparing with it would list every spec
  const hasMaturity = (snap: Snapshot) => Object.values(snap.specs).some((s) => s.trStatus);
  const compareMaturity = hasMaturity(prev) && hasMaturity(cur);
  for (const [id, s] of Object.entries(cur.specs)) {
    const p = prev.specs[id];
    if (!p) continue;
    // only report a status the spec has now: losing one is a data glitch more often than news
    if (compareMaturity && s.trStatus && p.trStatus !== s.trStatus) changes.push({ id, label: s.label, url: s.url, what: 'maturity', from: p.trStatus, to: s.trStatus });
    if (p.standing && s.standing && p.standing !== s.standing) changes.push({ id, label: s.label, url: s.url, what: 'standing', from: p.standing, to: s.standing });
  }
  changes.sort(byLabel);

  const groupsAdded = Object.entries(cur.groups).filter(([id]) => !prev.groups[id]).map(([id, g]) => ({ id, ...g })).sort(byLabel);
  // closed groups drop out of the W3C API's list of open groups
  const groupsClosed = Object.entries(prev.groups).filter(([id]) => !cur.groups[id]).map(([id, g]) => ({ id, ...g })).sort(byLabel);

  const featuresAdded = Object.entries(cur.features).filter(([id]) => !prev.features[id]).map(([id, f]) => ({ id, name: f.name, baseline: f.baseline })).sort(byLabel);
  const baselineChanges = Object.entries(cur.features)
    .filter(([id, f]) => prev.features[id] && prev.features[id].baseline !== f.baseline)
    .map(([id, f]) => ({ id, name: f.name, baseline: f.baseline, from: prev.features[id].baseline }))
    .sort(byLabel);

  const active = Object.entries(cur.specs).filter(([, s]) => s.commits !== undefined);
  const busiest = active
    .filter(([, s]) => total(s) > 0)
    .sort((a, b) => total(b[1]) - total(a[1]) || a[0].localeCompare(b[0]))
    .slice(0, 10)
    .map(([id, s]) => ({ id, label: s.label, url: s.url, commits: s.commits ?? 0, issues: s.issues ?? 0 }));
  // risers only make sense when both snapshots counted over the same window
  const risers = prev.windowDays === cur.windowDays
    ? active
        .filter(([id]) => prev.specs[id]?.commits !== undefined)
        .map(([id, s]) => ({ id, label: s.label, url: s.url, commits: s.commits ?? 0, issues: s.issues ?? 0, delta: total(s) - total(prev.specs[id]) }))
        .filter((r) => r.delta > 0)
        .sort((a, b) => b.delta - a.delta || a.id.localeCompare(b.id))
        .slice(0, 5)
    : [];

  return { from: prev.generated, to: cur.generated, windowDays: cur.windowDays, specsAdded, specsRemoved, changes, groupsAdded, groupsClosed, featuresAdded, baselineChanges, busiest, risers };
}

// --- markdown ---------------------------------------------------------------------------

export interface RenderOptions {
  /** map URL with trailing slash, for deep links */
  site: string;
  /** link to the workflow run that made the digest */
  runUrl?: string;
  /** link to docs explaining how the digest is made */
  docsUrl?: string;
  /** when the digest is made; names it (see digestName) */
  now?: Date;
}

const MAX_BODY = 60_000; // GitHub's limit for a discussion body is 65,536 characters
const CAPS = [40, 20, 10];

const md = (s: string) => s.replace(/[\\`*_[\]<>|#]/g, (c) => (c === '<' ? '&lt;' : c === '>' ? '&gt;' : `\\${c}`));
const date = (iso: string) => new Date(iso).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const baselineText = { high: 'Baseline widely available', low: 'Baseline newly available', false: 'limited availability' } as const;
const groupTypeText: Record<string, string> = { wg: 'Working group', ig: 'Interest group', cg: 'Community group', body: 'W3C body' };

/**
 * What a digest is called, from the day it runs. In the first week of a month (the scheduled run
 * on the 1st, or a rerun) it covers the month that ended: "November 2026", file 2026-11.md. Later
 * (a manual run) it gets the date instead, so it can't take the name of the coming monthly digest.
 */
export function digestName(now: Date): { key: string; name: string } {
  const pad = (n: number) => String(n).padStart(2, '0');
  if (now.getUTCDate() <= 7) {
    const d = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
    return { key: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`, name: d.toLocaleDateString('en', { month: 'long', year: 'numeric', timeZone: 'UTC' }) };
  }
  return {
    key: `${now.getUTCFullYear()}-${pad(now.getUTCMonth() + 1)}-${pad(now.getUTCDate())}`,
    name: now.toLocaleDateString('en', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }),
  };
}

export function renderDigest(d: Digest, o: RenderOptions): { title: string; body: string } {
  const title = `Map update: ${digestName(o.now ?? new Date()).name}`;
  for (const cap of CAPS) {
    const body = renderBody(d, o, cap);
    if (body.length <= MAX_BODY || cap === CAPS.at(-1)) return { title, body: body.length <= MAX_BODY ? body : `${body.slice(0, MAX_BODY - 80)}\n\n…(cut short: too many changes for one post)\n` };
  }
  throw new Error('unreachable');
}

function renderBody(d: Digest, o: RenderOptions, cap: number): string {
  // items link to the spec, group or feature itself; the map is linked once, at the top
  const link = (label: string, url?: string) => (url ? `[${md(label)}](${url})` : md(label));
  const featureLink = (id: string, name: string) => link(name, `https://web-platform-dx.github.io/web-features-explorer/features/${encodeURIComponent(id)}/`);
  const list = <T>(items: T[], line: (t: T) => string) =>
    [...items.slice(0, cap).map((t) => `- ${line(t)}`), ...(items.length > cap ? [`- …and ${items.length - cap} more`] : [])].join('\n');
  const out: string[] = [];

  out.push(`Changes on the [World Wide Map](${o.site}) between ${date(d.from)} and ${date(d.to)}.`);
  const counts = [
    [d.specsAdded.length, 'new spec', 'new specs'],
    [d.specsRemoved.length, 'removed spec', 'removed specs'],
    [d.changes.length, 'status change', 'status changes'],
    [d.groupsAdded.length, 'new group', 'new groups'],
    [d.groupsClosed.length, 'closed group', 'closed groups'],
    [d.featuresAdded.length, 'new web feature', 'new web features'],
    [d.baselineChanges.length, 'Baseline change', 'Baseline changes'],
  ].filter(([n]) => n) as [number, string, string][];
  out.push(counts.length ? `**${counts.map(([n, one, many]) => `${n} ${n === 1 ? one : many}`).join(' · ')}**` : 'No new specs, groups or web features this month.');

  if (d.specsAdded.length) {
    out.push(`## New specs (${d.specsAdded.length})`);
    // grouped by where they landed on the map
    const where = new Map<string, SpecItem[]>();
    for (const s of d.specsAdded.slice(0, cap)) {
      const k = s.continent === s.country ? s.country : `${s.continent} › ${s.country}`;
      (where.get(k) ?? where.set(k, []).get(k)!).push(s);
    }
    for (const [k, items] of [...where].sort((a, b) => a[0].localeCompare(b[0]))) {
      out.push(`**${md(k)}**`);
      out.push(list(items, (s) => `${link(s.label, s.url)}${s.trStatus ? ` · ${md(s.trStatus)}` : ''}`));
    }
    if (d.specsAdded.length > cap) out.push(`…and ${d.specsAdded.length - cap} more`);
  }
  if (d.specsRemoved.length) {
    out.push(`## Removed specs (${d.specsRemoved.length})`);
    out.push(list(d.specsRemoved, (s) => (s.url ? `[${md(s.label)}](${s.url})` : md(s.label))));
  }
  if (d.changes.length) {
    out.push(`## Status changes (${d.changes.length})`);
    out.push(list(d.changes, (c) => {
      const what = c.what === 'standing' ? ' (standing)' : '';
      if (c.what === 'maturity' && !c.from) return `${link(c.label, c.url)}: first published as ${md(c.to!)}`;
      return `${link(c.label, c.url)}${what}: ${md(c.from ?? '–')} → ${md(c.to ?? '–')}`;
    }));
  }
  if (d.groupsAdded.length || d.groupsClosed.length) {
    out.push('## Groups');
    const line = (g: GroupItem) => `${g.url ? `[${md(g.label)}](${g.url})` : md(g.label)} · ${groupTypeText[g.type] ?? g.type}`;
    if (d.groupsAdded.length) out.push(`### Started (${d.groupsAdded.length})`, list(d.groupsAdded, line));
    if (d.groupsClosed.length) out.push(`### Closed (${d.groupsClosed.length})`, list(d.groupsClosed, line));
  }
  if (d.featuresAdded.length || d.baselineChanges.length) {
    out.push('## Web features');
    if (d.featuresAdded.length) out.push(`### New (${d.featuresAdded.length})`, list(d.featuresAdded, (f) => `${featureLink(f.id, f.name)} · ${baselineText[String(f.baseline) as 'high']}`));
    if (d.baselineChanges.length)
      out.push(`### Baseline changes (${d.baselineChanges.length})`, list(d.baselineChanges, (f) => `${featureLink(f.id, f.name)}: ${baselineText[String(f.from) as 'high']} → **${baselineText[String(f.baseline) as 'high']}**`));
  }
  if (d.busiest.length) {
    const days = d.windowDays ?? 90;
    out.push(`## Busiest specs (last ${days} days)`);
    out.push('| Spec | Commits | Issues and PRs |\n|---|--:|--:|\n' + d.busiest.map((a) => `| ${link(a.label, a.url)} | ${a.commits} | ${a.issues} |`).join('\n'));
    if (d.risers.length) out.push(`Biggest increases since the last digest: ${d.risers.map((r) => `${link(r.label, r.url)} (+${r.delta})`).join(', ')}.`);
    out.push(`<sub>Commits and updated issues and pull requests in each spec's GitHub repo over the last ${days} days. For specs that share a repo, only their own folder and label count.</sub>`);
  }

  out.push('---');
  out.push([o.runUrl ? `Made by the [monthly build](${o.runUrl})` : 'Made by the monthly build', o.docsUrl ? `[how this works](${o.docsUrl})` : ''].filter(Boolean).join(' · ') + '.');
  return out.join('\n\n') + '\n';
}
