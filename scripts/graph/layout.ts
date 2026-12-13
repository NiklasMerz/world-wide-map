/**
 * Layout in three nested steps, so that every country is one patch of land and every continent
 * one landmass:
 *
 *   1. specs and groups inside each country: ForceAtlas2 on the country's own links, then fitted
 *      into a disc whose area grows with the number of members (most connected in the middle)
 *   2. countries inside each continent: ForceAtlas2 on the links between countries, so neighbours
 *      are the countries that reference each other most, then packed edge to edge
 *   3. continents: the same with sea between them
 *
 * A single force layout over everything leaves countries interleaved: a spec pulled towards a
 * neighbouring country ends up as a foreign town inside it.
 *
 * Seeded from data/layout-seed.json (relative positions at every level), so scheduled builds keep
 * the geography where it was.
 */
import { join } from 'node:path';
import UndirectedGraph from 'graphology';
import forceAtlas2 from 'graphology-layout-forceatlas2';
import { BUILD, ROOT, exists, hash, readJson, writeJson } from '../lib/util.ts';
import type { Graph, GraphNode } from '../lib/types.ts';

type P = [number, number];

const SEED_FILE = join(ROOT, 'data', 'layout-seed.json');
const SPACING = 10; // distance between neighbouring places
const COUNTRY_GAP = 2; // countries touch, with room for a border
const SEA = 45; // open water between continents
const LONE_SPACING = 3.2; // the unlinked groups are islets, not one landmass
const MAX_STRETCH = 0.35; // countries are ellipses, the long side up to 1.35² ≈ 1.8 × the short one

const data: Graph = await readJson(join(BUILD, 'graph.json'));
const seed: Record<string, P> = exists(SEED_FILE) ? await readJson(SEED_FILE) : {};
const seeded = Object.keys(seed).some((k) => !k.startsWith('@'));
const byId = new Map(data.nodes.map((n) => [n.id, n]));

const centroid = (ps: P[]): P => [ps.reduce((s, p) => s + p[0], 0) / ps.length, ps.reduce((s, p) => s + p[1], 0) / ps.length];
/** Starting point for things the seed doesn't know: a deterministic spot on a ring. */
const ring = (key: string, r: number): P => {
  const a = ((hash(key) % 3600) / 3600) * Math.PI * 2;
  return [Math.cos(a) * r, Math.sin(a) * r];
};

/** ForceAtlas2 over items with weighted links; returns positions by key. */
function force(keys: string[], links: Map<string, number>, start: (k: string) => P, size: (k: string) => number = () => 1): Map<string, P> {
  if (keys.length === 1) return new Map([[keys[0], [0, 0]]]);
  const g = new (UndirectedGraph as any)({ type: 'undirected' });
  for (const k of keys) {
    const [x, y] = start(k);
    g.addNode(k, { x, y, size: size(k) });
  }
  for (const [pair, w] of links) {
    const [a, b] = pair.split('\t');
    if (a !== b && g.hasNode(a) && g.hasNode(b)) g.addEdge(a, b, { weight: w });
  }
  forceAtlas2.assign(g, {
    iterations: seeded ? 200 : 600,
    getEdgeWeight: 'weight',
    settings: { ...forceAtlas2.inferSettings(g), gravity: 1, scalingRatio: 4, edgeWeightInfluence: 1, barnesHutOptimize: keys.length > 300 },
  });
  const out = new Map<string, P>();
  g.forEachNode((k: string, a: any) => out.set(k, [a.x, a.y]));
  return out;
}

/**
 * Push circles apart until none overlap; for the first `pullFor` rounds also pull the loose ones
 * together so they pack tightly. Circles in `fixed` (they were here last time) are never pulled and
 * never make way for loose ones, so a newcomer finds a free spot without reshuffling the rest. Two
 * fixed circles still push each other apart (when one grew).
 */
function pack(items: { key: string; p: P; r: number }[], gap: number, pullFor: number, fixed: Set<string> = new Set()) {
  if (items.length < 2) return;
  for (let it = 0; it < pullFor + 3000; it++) {
    const c = centroid(items.map((i) => i.p));
    const pull = it < pullFor ? 0.02 : 0; // stop pulling at the end so the last pushes settle overlaps
    for (const i of items) {
      if (fixed.has(i.key)) continue;
      i.p[0] += (c[0] - i.p[0]) * pull;
      i.p[1] += (c[1] - i.p[1]) * pull;
    }
    let moved = false;
    for (let a = 0; a < items.length; a++)
      for (let b = a + 1; b < items.length; b++) {
        const A = items[a], B = items[b];
        let dx = B.p[0] - A.p[0], dy = B.p[1] - A.p[1];
        let d = Math.hypot(dx, dy);
        const min = A.r + B.r + gap;
        if (d >= min) continue;
        if (d < 1e-6) [dx, dy, d] = [1, 0, 1];
        const push = min - d;
        // bigger circles move less; a fixed one doesn't move for a loose one
        const fa = fixed.has(A.key), fb = fixed.has(B.key);
        const wa = fa === fb ? B.r / (A.r + B.r) : fa ? 0 : 1, wb = 1 - wa;
        A.p[0] -= (dx / d) * push * wa;
        A.p[1] -= (dy / d) * push * wa;
        B.p[0] += (dx / d) * push * wb;
        B.p[1] += (dy / d) * push * wb;
        moved = true;
      }
    if (!moved && pull === 0) break;
  }
}

const pairKey = (a: string, b: string) => (a < b ? `${a}\t${b}` : `${b}\t${a}`);
function linksBetween(keyOf: (n: GraphNode) => string | undefined) {
  const links = new Map<string, number>();
  for (const e of data.edges) {
    const a = keyOf(byId.get(e.source)!), b = keyOf(byId.get(e.target)!);
    if (a === undefined || b === undefined || a === b) continue;
    links.set(pairKey(a, b), (links.get(pairKey(a, b)) ?? 0) + e.weight);
  }
  return links;
}

const continents = data.continents!;
const countries = data.countries!;
const membersOf = new Map<number, GraphNode[]>();
for (const n of data.nodes) (membersOf.get(n.country!) ?? membersOf.set(n.country!, []).get(n.country!)!).push(n);
const seedCentroid = (ns: GraphNode[]): P | undefined => {
  const ps = ns.map((n) => seed[n.id]).filter(Boolean);
  return ps.length ? centroid(ps) : undefined;
};

// The seed also records each country's members (as a hash, under "@country:<anchor>"), so a
// country whose membership changed is laid out again instead of keeping a stray place.
const membersFingerprint = (ms: GraphNode[]) => hash(ms.map((m) => m.id).sort().join('\n'));
const countryFingerprint = new Map<number, number>();

// --- 1. places inside each country -------------------------------------------------
const local = new Map<string, P>(); // node → offset from its country's centre (the mean of its places)
const countryRadius = new Map<number, number>();
for (const k of countries) {
  const members = membersOf.get(k.id) ?? [];
  const lone = continents[k.continent].archipelago;
  const spacing = lone ? SPACING * LONE_SPACING : SPACING;
  // disc with one place per spacing² of area
  const R = Math.max(spacing * 0.6, spacing * Math.sqrt(members.length / Math.PI));
  // stretch into an ellipse of the same area, turned at random, so continents aren't heaps of bubbles
  const h = hash(`shape:${k.anchor}`);
  const stretch = lone || members.length < 4 ? 1 : 1 + ((h % 1000) / 1000) * MAX_STRETCH;
  // packing treats countries as circles around the long side; any smaller and an ellipse pointing
  // at its neighbour pokes into it
  countryRadius.set(k.id, R * stretch);
  const sc = seedCentroid(members);

  // exactly the same members as last time: keep the places exactly where they were
  const fingerprint = membersFingerprint(members);
  countryFingerprint.set(k.id, fingerprint);
  if (sc && seed[`@country:${k.anchor}`]?.[0] === fingerprint && members.every((m) => seed[m.id])) {
    for (const m of members) local.set(m.id, [seed[m.id][0] - sc[0], seed[m.id][1] - sc[1]]);
    continue;
  }
  const turn = (((h >>> 10) % 1000) / 1000) * Math.PI;
  const [cos, sin] = [Math.cos(turn), Math.sin(turn)];
  const ids = new Set(members.map((m) => m.id));
  const links = linksBetween((n) => (ids.has(n.id) ? n.id : undefined));
  const pos = force(members.map((m) => m.id), links, (id) => {
    const s = seed[id];
    if (!s || !sc) return ring(id, 10);
    // undo last time's turn and stretch
    const [x, y] = [s[0] - sc[0], s[1] - sc[1]];
    return [(x * cos + y * sin) / stretch, (-x * sin + y * cos) * stretch];
  }, (id) => 1 + (byId.get(id)!.size ?? 0));
  // keep each place's direction from the centre, spread distances evenly over the disc
  const c = centroid([...pos.values()]);
  const order = [...pos].map(([id, p]) => ({ id, a: Math.atan2(p[1] - c[1], p[0] - c[0]), d: Math.hypot(p[0] - c[0], p[1] - c[1]) }))
    .sort((a, b) => a.d - b.d || a.id.localeCompare(b.id));
  const placed = order.map((o, i): [string, P] => {
    const r = order.length === 1 ? 0 : R * Math.sqrt((i + 0.5) / order.length);
    const [u, v] = [Math.cos(o.a) * r * stretch, (Math.sin(o.a) * r) / stretch];
    return [o.id, [u * cos - v * sin, u * sin + v * cos]];
  });
  const mid = centroid(placed.map(([, p]) => p));
  for (const [id, p] of placed) local.set(id, [p[0] - mid[0], p[1] - mid[1]]);
}

/**
 * Place circles (countries in a continent, or continents in the world). With a complete seed they
 * stay where they were; new ones start next to what they link to; overlaps are then pushed apart.
 * Without any seed: ForceAtlas2 on the links, scaled to the circles' sizes, then packed tightly.
 */
function arrange(keys: string[], radius: (k: string) => number, links: Map<string, number>, seedPos: (k: string) => P | undefined, gap: number, ringR: number): Map<string, P> {
  const known = new Map(keys.flatMap((k) => (seedPos(k) ? [[k, seedPos(k)!] as [string, P]] : [])));
  // Things that moved here from elsewhere (countries now on another continent) sit far from the
  // rest. Only the biggest group of known circles that touch each other keeps its places; the others
  // are placed like newcomers, or a continent made of three old ones would sprawl across the map.
  if (known.size > 1) {
    const touching = (a: string, b: string) => {
      const [p, q] = [known.get(a)!, known.get(b)!];
      return Math.hypot(p[0] - q[0], p[1] - q[1]) <= radius(a) + radius(b) + gap * 1.5 + SPACING;
    };
    const left = new Set(known.keys());
    let best: string[] = [], bestArea = -1;
    while (left.size) {
      const [start] = left;
      const group = [start];
      left.delete(start);
      for (let i = 0; i < group.length; i++)
        for (const o of [...left]) if (touching(group[i], o)) { group.push(o); left.delete(o); }
      const area = group.reduce((s, k) => s + radius(k) ** 2, 0);
      if (area > bestArea) [best, bestArea] = [group, area];
    }
    for (const k of [...known.keys()]) if (!best.includes(k)) known.delete(k);
  }
  let items: { key: string; p: P; r: number }[];
  if (known.size) {
    const near = (k: string): P => {
      let x = 0, y = 0, w = 0;
      for (const [o, p] of known) {
        const lw = links.get(pairKey(k, o)) ?? 0;
        [x, y, w] = [x + p[0] * lw, y + p[1] * lw, w + lw];
      }
      const mid = centroid([...known.values()]);
      return w ? [x / w, y / w] : mid;
    };
    // Each newcomer (biggest first) takes the free spot nearest to what it links to, or to the
    // middle when it links to nothing here, searching outwards in a spiral. Pushing it into place
    // instead would either shove the others aside or, without a pull, leave it far out at sea.
    const placed: { key: string; p: P; r: number }[] = [...known].map(([k, p]) => ({ key: k, p: [...p] as P, r: radius(k) }));
    const fresh = keys.filter((k) => !known.has(k)).sort((a, b) => radius(b) - radius(a) || a.localeCompare(b));
    for (const k of fresh) {
      const target = near(k), r = radius(k);
      const free = (p: P) => placed.every((o) => Math.hypot(p[0] - o.p[0], p[1] - o.p[1]) >= o.r + r + gap);
      const step = Math.max(1, (r + gap) / 6);
      const turn = ring(k, 1); // where on each circle to start, from the key
      let spot: P = target;
      search: for (let d = 0; ; d += step) {
        const n = d === 0 ? 1 : Math.max(8, Math.ceil((2 * Math.PI * d) / step));
        for (let i = 0; i < n; i++) {
          const a = Math.atan2(turn[1], turn[0]) + (2 * Math.PI * i) / n;
          const p: P = [target[0] + d * Math.cos(a), target[1] + d * Math.sin(a)];
          if (free(p)) { spot = p; break search; }
        }
      }
      placed.push({ key: k, p: spot, r });
    }
    const at = new Map(placed.map((i) => [i.key, i.p]));
    items = keys.map((k) => ({ key: k, p: at.get(k)!, r: radius(k) }));
    // the newcomers fit; only push apart known circles that grew into each other
    pack(items, gap, 0, new Set(known.keys()));
  } else {
    const pos = force(keys, links, (k) => ring(k, ringR), (k) => radius(k) / SPACING);
    // force layouts work in their own units; scale to the circles' sizes before packing
    const ps = [...pos.values()], mid = centroid(ps);
    const spread = Math.max(1e-6, ...ps.map((p) => Math.hypot(p[0] - mid[0], p[1] - mid[1])));
    const total = Math.sqrt(keys.reduce((s, k) => s + (radius(k) + gap) ** 2, 0));
    items = keys.map((k) => {
      const p = pos.get(k)!;
      return { key: k, p: [((p[0] - mid[0]) / spread) * total, ((p[1] - mid[1]) / spread) * total] as P, r: radius(k) };
    });
    pack(items, gap, 450);
  }
  return new Map(items.map((i) => [i.key, i.p]));
}

// --- 2. countries inside each continent -----------------------------------------------
const countryOffset = new Map<number, P>(); // country → offset from its continent's centre (the mean of its countries)
const continentRadius = new Map<number, number>();
const countryLinks = linksBetween((n) => String(n.country));
const countrySeed = new Map(countries.map((k) => [k.id, seedCentroid(membersOf.get(k.id) ?? [])]));
const continentSeed = new Map(continents.map((c) => {
  const ps = countries.filter((k) => k.continent === c.id).map((k) => countrySeed.get(k.id)).filter((p): p is P => !!p);
  return [c.id, ps.length ? centroid(ps) : undefined];
}));
for (const c of continents) {
  const ks = countries.filter((k) => k.continent === c.id);
  const cs = continentSeed.get(c.id);
  const pos = arrange(
    ks.map((k) => String(k.id)),
    (key) => countryRadius.get(+key)!,
    countryLinks,
    (key) => {
      const s = countrySeed.get(+key);
      return s && cs ? [s[0] - cs[0], s[1] - cs[1]] : undefined;
    },
    COUNTRY_GAP,
    30,
  );
  const m = centroid([...pos.values()]);
  let R = 0;
  for (const [key, p] of pos) {
    const off: P = [p[0] - m[0], p[1] - m[1]];
    countryOffset.set(+key, off);
    R = Math.max(R, Math.hypot(...off) + countryRadius.get(+key)!);
  }
  continentRadius.set(c.id, R);
}

// --- 3. continents -----------------------------------------------------------------------
const contPos = arrange(
  continents.map((c) => String(c.id)),
  (key) => continentRadius.get(+key)!,
  linksBetween((n) => String(n.continent)),
  (key) => continentSeed.get(+key),
  SEA,
  300,
);

// --- compose -----------------------------------------------------------------------------
const next: Record<string, P> = {};
for (const k of countries) next[`@country:${k.anchor}`] = [countryFingerprint.get(k.id)!, (membersOf.get(k.id) ?? []).length];
for (const n of data.nodes) {
  const cp = contPos.get(String(n.continent))!, ko = countryOffset.get(n.country!)!, lo = local.get(n.id)!;
  n.x = cp[0] + ko[0] + lo[0];
  n.y = cp[1] + ko[1] + lo[1];
  next[n.id] = [Math.round(n.x * 100) / 100, Math.round(n.y * 100) / 100];
}

// Stable key order keeps the seed file diff small
const sorted = Object.fromEntries(Object.entries(next).sort(([a], [b]) => a.localeCompare(b)));
await writeJson(SEED_FILE, sorted, true);
await writeJson(join(BUILD, 'graph.json'), data);
console.log(`layout: ${data.nodes.length} nodes in ${countries.length} countries on ${continents.length} continents (${seeded ? 'seeded' : 'fresh'})`);
