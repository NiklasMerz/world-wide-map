/**
 * Two-level Louvain: communities → continents, sub-communities → countries.
 *
 * Edge weights are divided by √(degree × degree) before clustering. Without that, hub specs that
 * everything references (HTML, DOM, Web IDL, Infra) pull unrelated specs into one country; with it,
 * specs that mostly reference each other (WebXR modules, payment specs) come together.
 */
import { join } from 'node:path';
import UndirectedGraph from 'graphology';
import louvain from 'graphology-communities-louvain';
import { BUILD, readJson, rng, writeJson } from '../lib/util.ts';
import { loadFixedContinents, loadNameOverrides } from '../lib/overrides.ts';
import { continentName, nameClusters, type ClusterName, type ClusterToName } from './names.ts';
import type { Continent, Country, Graph, GraphNode } from '../lib/types.ts';

const SEED = 42;
const SEEDS = 12;
const MIN_COUNTRY_SPLIT = 8; // continents smaller than this stay a single country
const MIN_COUNTRY = 4; // smaller countries join the neighbour they link to most
const COUNTRY_RESOLUTION = 1.2; // > 1: more, smaller countries

const data: Graph = await readJson(join(BUILD, 'graph.json'));
const byId = new Map(data.nodes.map((n) => [n.id, n]));

const degree = new Map<string, number>();
for (const e of data.edges) {
  degree.set(e.source, (degree.get(e.source) ?? 0) + 1);
  degree.set(e.target, (degree.get(e.target) ?? 0) + 1);
}
const normalized = (e: Graph['edges'][number]) => e.weight / Math.sqrt(degree.get(e.source)! * degree.get(e.target)!);

function communities(nodeIds: Set<string>, resolution: number): GraphNode[][] {
  const g = new (UndirectedGraph as any)({ type: 'undirected' });
  for (const id of nodeIds) g.addNode(id);
  for (const e of data.edges) {
    if (!nodeIds.has(e.source) || !nodeIds.has(e.target) || e.source === e.target) continue;
    if (g.hasEdge(e.source, e.target)) g.updateEdgeAttribute(e.source, e.target, 'weight', (w: number) => w + normalized(e));
    else g.addEdge(e.source, e.target, { weight: normalized(e) });
  }
  // Louvain depends on the order it visits nodes in; small data changes could reshuffle the map.
  // Try a few seeds and keep the best split, so the result follows the data rather than the dice.
  let assign: Record<string, number> = {}, best = -Infinity;
  for (let seed = SEED; seed < SEED + SEEDS; seed++) {
    const r = louvain.detailed(g, { resolution, rng: rng(seed), getEdgeWeight: 'weight' });
    if (r.modularity > best + 1e-9) [assign, best] = [r.communities, r.modularity];
  }
  const out = new Map<number, GraphNode[]>();
  for (const [id, c] of Object.entries(assign)) (out.get(c) ?? out.set(c, []).get(c)!).push(byId.get(id)!);
  return bySize([...out.values()]);
}

/** Raw link strength between two sets of nodes. */
function linkWeight(a: Set<string>, b: Set<string>) {
  let w = 0;
  for (const e of data.edges) if ((a.has(e.source) && b.has(e.target)) || (a.has(e.target) && b.has(e.source))) w += e.weight;
  return w;
}

/** Louvain leaves star-shaped clusters (WebGL and its 57 extensions) as specks; fold small parts into their best neighbour. */
function mergeSmall(parts: GraphNode[][]): GraphNode[][] {
  const out = parts.map((p) => [...p]);
  const stuck = new Set<GraphNode[]>();
  for (;;) {
    bySize(out);
    let i = out.length - 1;
    while (i >= 0 && (out[i].length >= MIN_COUNTRY || stuck.has(out[i]))) i--;
    if (i < 0 || out.length === 1) return out;
    const ids = new Set(out[i].map((n) => n.id));
    let best = -1, bestW = 0;
    out.forEach((p, j) => {
      if (j === i) return;
      const w = linkWeight(ids, new Set(p.map((n) => n.id)));
      if (w > bestW) [best, bestW] = [j, w];
    });
    if (best < 0) stuck.add(out[i]);
    else out.splice(i, 1).forEach((p) => out[best > i ? best - 1 : best].push(...p));
  }
}

/** Members by weighted degree inside the set, specs first: the most connected spec is the anchor. */
function hubsOf(members: GraphNode[], withGroups = false) {
  const ids = new Set(members.map((m) => m.id));
  const deg = new Map<string, number>();
  for (const e of data.edges) {
    if (ids.has(e.source) && ids.has(e.target)) {
      deg.set(e.source, (deg.get(e.source) ?? 0) + e.weight);
      deg.set(e.target, (deg.get(e.target) ?? 0) + e.weight);
    }
  }
  const specs = members.filter((m) => m.type === 'spec');
  const pool = specs.length && !withGroups ? specs : members;
  return pool
    .map((node) => ({ node, score: deg.get(node.id) ?? 0 }))
    .sort((a, b) => b.score - a.score || a.node.id.localeCompare(b.node.id));
}

function subtitleOf(members: GraphNode[]): string {
  const count = new Map<string, number>();
  for (const m of members) for (const g of m.type === 'group' ? [m.label] : (m.groups ?? [])) count.set(g, (count.get(g) ?? 0) + 1);
  const top = [...count.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).slice(0, 2);
  return top.map(([g]) => g).join(' · ');
}

const firstId = (p: GraphNode[]) => p.reduce((m, n) => (n.id < m ? n.id : m), p[0].id);
function bySize<T extends GraphNode[]>(parts: T[]): T[] {
  return parts.sort((a, b) => b.length - a.length || firstId(a).localeCompare(firstId(b)));
}

// --- continents laid out by hand (data/overrides/continents.yaml) ---
// Their members, and every spec all of whose groups are among them, stay out of the clustering.
interface Fixed { name: string; countries: { name: string; members: GraphNode[] }[] }
const fixed: Fixed[] = [];
const taken = new Set<string>();
for (const fc of await loadFixedContinents()) {
  const countries = fc.countries.map((k) => ({
    name: k.name,
    members: k.members.flatMap((id) => {
      const n = byId.get(id);
      if (!n) console.warn(`  continents.yaml: "${id}" is not on the map`);
      return n && !taken.has(id) ? (taken.add(id), [n]) : [];
    }),
  }));
  for (const k of countries) {
    const groups = new Set(k.members.filter((m) => m.type === 'group').map((m) => m.label));
    for (const n of data.nodes)
      if (n.type === 'spec' && !taken.has(n.id) && n.groups?.length && n.groups.every((g) => groups.has(g))) {
        k.members.push(n);
        taken.add(n.id);
      }
  }
  // a spec shared by two of the continent's countries (the Process Document: Advisory Board and
  // Process CG) goes with the first that has all its groups; one spanning both stays unplaced, so:
  const allGroups = new Set(countries.flatMap((k) => k.members.filter((m) => m.type === 'group').map((m) => m.label)));
  for (const n of data.nodes)
    if (n.type === 'spec' && !taken.has(n.id) && n.groups?.length && n.groups.every((g) => allGroups.has(g))) {
      const home = countries.find((k) => k.members.some((m) => m.type === 'group' && n.groups!.includes(m.label)))!;
      home.members.push(n);
      taken.add(n.id);
    }
  fixed.push({ name: fc.name, countries: countries.filter((k) => k.members.length) });
}

// --- continents ---
// nodes without a single link (mostly new community groups) would each be a speck of an island;
// they go together into one archipelago instead
const free = data.nodes.filter((n) => !taken.has(n.id));
const lone = free.filter((n) => !degree.get(n.id));
const linked = new Set(free.filter((n) => degree.get(n.id)).map((n) => n.id));
const found = communities(linked, 1.0);
const fixedParts = fixed.filter((f) => f.countries.length).map((f) => ({ f, members: f.countries.flatMap((k) => k.members) }));
const mainland = bySize([...found.filter((m) => m.length >= 3), ...fixedParts.map((p) => p.members)]);
const islands = found.filter((m) => m.length < 3);
const ordered = [...mainland, ...(lone.length ? [lone] : []), ...islands];
const archipelago = lone.length ? mainland.length : -1;
const fixedAt = new Map(fixedParts.map((p) => [ordered.indexOf(p.members), p.f]));

// --- countries inside each continent ---
const countryParts = ordered.map((members, ci) => {
  const f = fixedAt.get(ci);
  if (f) return f.countries.map((k) => k.members);
  if (ci === archipelago || members.length < MIN_COUNTRY_SPLIT) return [members];
  return mergeSmall(communities(new Set(members.map((m) => m.id)), COUNTRY_RESOLUTION));
});

// --- names ---
const overrides = await loadNameOverrides();
const continentHubs = ordered.map((m) => hubsOf(m));
// for names, groups count as hubs too: TC39's proposals only link to TC39
const continentNames = nameClusters(ordered.map((members) => ({ members, hubs: hubsOf(members, true) })), { minCover: 0.12 });
const flat: (ClusterToName & { ci: number; anchor: string })[] = countryParts.flatMap((parts, ci) =>
  parts.map((members) => ({ members, hubs: hubsOf(members, true), anchor: hubsOf(members)[0].node.id, scope: ci, ci })),
);
const countryNames = nameClusters(flat, { minCover: 0.25 });
for (const [ci, f] of fixedAt) {
  continentNames[ci] = { name: f.name, source: 'override' };
  flat.forEach((c, i) => {
    if (c.ci === ci) countryNames[i] = { name: f.countries[countryParts[ci].indexOf(c.members)].name, source: 'override' };
  });
}
if (archipelago >= 0) {
  continentNames[archipelago] = { name: 'Unlinked groups', source: 'theme' };
  countryNames[flat.findIndex((c) => c.ci === archipelago)] = { name: 'Unlinked groups', source: 'theme' };
}
const usedOverrides = new Set<string>();
const override = (kind: 'countries' | 'continents', anchor: string, fallback: ClusterName): ClusterName => {
  const name = overrides[kind][anchor];
  if (!name) return fallback;
  usedOverrides.add(`${kind}.${anchor}`);
  return { name, source: 'override' };
};

const countries: Country[] = flat.map((c, id) => {
  for (const m of c.members) m.country = id;
  const { name, source } = override('countries', c.anchor, countryNames[id]);
  return { id, continent: c.ci, anchor: c.anchor, name, nameSource: source, subtitle: subtitleOf(c.members) };
});
const continents: Continent[] = ordered.map((members, ci) => {
  const anchor = continentHubs[ci][0].node.id;
  for (const m of members) m.continent = ci;
  // a continent with one country (every island) goes by that country's name
  const only = countryParts[ci].length === 1 && ci !== archipelago && !fixedAt.has(ci) ? countries.find((k) => k.continent === ci)! : undefined;
  // otherwise its own theme if strong, else its central country and the theme or next country
  const size = (k: Country) => flat[k.id].members.length;
  const own = countries
    .filter((k) => k.continent === ci)
    .sort((a, b) => Number(flat[b.id].members.some((m) => m.id === anchor)) - Number(flat[a.id].members.some((m) => m.id === anchor)) || size(b) - size(a) || a.id - b.id);
  const fallback = only
    ? { name: only.name, source: only.nameSource }
    : ci === archipelago || fixedAt.has(ci) ? continentNames[ci] : continentName(continentNames[ci], own);
  const { name, source } = override('continents', anchor, fallback);
  return { id: ci, island: members.length < 3, archipelago: ci === archipelago || undefined, anchor, name, nameSource: source, subtitle: subtitleOf(members) };
});
data.countries = countries;
data.continents = continents;
for (const kind of ['countries', 'continents'] as const)
  for (const anchor of Object.keys(overrides[kind]))
    if (!usedOverrides.has(`${kind}.${anchor}`)) console.warn(`  names.yaml: no ${kind === 'countries' ? 'country' : 'continent'} is centred on "${anchor}" any more`);

await writeJson(join(BUILD, 'graph.json'), data);
const nIslands = continents.filter((c) => c.island).length;
console.log(`cluster: ${continents.length - nIslands} continents, ${nIslands} islands, ${countries.length} countries`);
for (const c of continents.filter((c) => !c.island)) {
  const ks = countries.filter((k) => k.continent === c.id);
  console.log(`  ${c.name} (${data.nodes.filter((n) => n.continent === c.id).length}): ${ks.map((k) => `${k.name} [${data.nodes.filter((n) => n.country === k.id).length}]`).join(', ')}`);
}
