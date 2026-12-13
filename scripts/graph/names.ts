/**
 * Descriptive names for clusters: a country is named for the topic its specs and groups have in
 * common, read from their titles. Nothing hand-picked unless data/overrides/names.yaml says so.
 *
 *   1. Theme: the words (or two-word phrases) that are common in this cluster's titles and rare in
 *      the others (tf-idf; for countries, rare among the other countries on the same continent too).
 *      "WebXR Anchors", "WebXR Hand Input", … → "WebXR". Up to two themes: "SPARQL & RDF".
 *   2. Hubs: when no word is shared by enough members, the cluster is named for the specs everything
 *      in it links to, its most connected members: "Fetch & URL".
 *   3. Duplicates get the hub added: three WebXR countries → "WebXR", "WebXR Layers", …
 *
 * A continent is broader than its title words: unless a theme is strong ("CSS", "WebGL"), it is
 * named for its central country and the theme or next country: "SPARQL & WoT", "TC39 & WebAssembly".
 */
import type { GraphNode } from '../lib/types.ts';

export type NameSource = 'theme' | 'hub' | 'countries' | 'override';

export interface ClusterToName {
  members: GraphNode[];
  /** members by how connected they are inside the cluster, most connected first, with a score */
  hubs: { node: GraphNode; score: number }[];
  /** clusters with the same scope are siblings (the countries of one continent) */
  scope?: number;
}

export interface ClusterName {
  name: string;
  source: NameSource;
  /** for a theme: the share of members whose titles contain it */
  cover?: number;
}

const STOP = new Set(
  `a an and the of for in on to by with from using via into as at or vs
   api apis module level levels specification specifications spec extension extensions
   working community interest business group workstream task force
   khronos ratified draft format formats registry registration initialization
   web proposal standard standards based recommendation note version profile data`.split(/\s+/),
);

/** Strip what every title has ("Module Level 4", "Working Group", "™") so the topic words remain. */
export function cleanTitle(n: Pick<GraphNode, 'label' | 'type'>): string {
  let s = n.label;
  if (n.type === 'group') s = s.replace(/\((.*?)\)/g, ' ');
  return s
    .replace(/[™®]/g, '')
    .replace(/\b(Level|Version|v)\s*\d+(\.\d+)*\b/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const isWord = (t: string) => !STOP.has(t.toLowerCase()) && !/^[\d.]+$/.test(t) && t.length > 1;

/** Words and two-word phrases of a title, e.g. "Media Capture and Streams" → Media, Capture, Media Capture, Streams. */
export function termsOf(title: string): string[] {
  const t = title.split(/[\s"'’()[\]:,/–—]+|\s-\s/).filter(Boolean).map((w) => w.replace(/^[^\p{L}\d<]+|[^\p{L}\d>+]+$/gu, '')).filter(Boolean);
  const out = new Set<string>();
  for (let i = 0; i < t.length; i++) {
    if (isWord(t[i])) out.add(t[i]);
    if (i + 1 < t.length && isWord(t[i]) && isWord(t[i + 1])) out.add(`${t[i]} ${t[i + 1]}`);
  }
  return [...out];
}

// "Credentials" and "Credential", "Events" and "Event" are one term
const keyOf = (t: string) => t.toLowerCase().replace(/(?<=\w\w)s\b/g, '');

// what a spec title ends with that says nothing about its topic
const TAIL = new Set('api module specification protocol application format data compressed mechanism'.split(' '));

/**
 * A spec's name as a place name: "Cookies: HTTP State Management Mechanism" → "Cookies",
 * "Fullscreen API" → "Fullscreen", "Open Screen Application Protocol" → "Open Screen".
 */
export function shortName(n: Pick<GraphNode, 'label' | 'type'>): string {
  let s = cleanTitle(n);
  if (n.type === 'group') s = s.replace(/\s+(Working|Community|Interest|Business) Group$|\s+Workstream$|\s+Task Force$/, '');
  if (s.includes(':') && s.indexOf(':') > 2) s = s.slice(0, s.indexOf(':'));
  const words = s.replace(/^The\s+/, '').trim().split(/\s+/);
  while (words.length > 1 && TAIL.has(words[words.length - 1].toLowerCase())) words.pop();
  return words.join(' ');
}

interface Term { key: string; form: string; n: number; weight: number; who: Set<string> }

function termTable(c: ClusterToName): Map<string, Term> {
  const score = new Map(c.hubs.map((h) => [h.node.id, h.score]));
  const table = new Map<string, Term>();
  const forms = new Map<string, Map<string, number>>();
  for (const m of c.members) {
    // central members count more; groups a bit less than specs, their names are long and generic
    const w = (1 + Math.log1p(score.get(m.id) ?? 0)) * (m.type === 'group' ? 0.6 : 1);
    for (const t of termsOf(cleanTitle(m))) {
      const k = keyOf(t);
      const cur = table.get(k) ?? { key: k, form: t, n: 0, weight: 0, who: new Set() };
      if (cur.who.has(m.id)) continue;
      cur.who.add(m.id);
      cur.n++;
      cur.weight += w;
      table.set(k, cur);
      const f = forms.get(k) ?? forms.set(k, new Map()).get(k)!;
      f.set(t, (f.get(t) ?? 0) + 1);
    }
  }
  // most common spelling, but plural when any title has it: "Payments", "Verifiable Credentials"
  for (const [k, t] of table)
    t.form = [...forms.get(k)!].sort((a, b) => Number(/s$/.test(b[0])) - Number(/s$/.test(a[0])) || b[1] - a[1] || a[0].localeCompare(b[0]))[0][0];
  return table;
}

/** Two hub names, without the word they share: "CSS Sizing" + "CSS Writing Modes" → "CSS Sizing & Writing Modes". */
function joinHubs(a: string, b: string) {
  const [wa, wb] = [a.split(' '), b.split(' ')];
  return wa.length > 1 && wb.length > 1 && wa[0] === wb[0] ? `${a} & ${wb.slice(1).join(' ')}` : `${a} & ${b}`;
}

/** A theme in at least this share of a continent's titles names it; weaker ones only help. */
export const STRONG_THEME = 0.3;
const MAX_CONTINENT_NAME = 32;

/**
 * A continent's name from its countries, unless its own theme is strong. `countries` must come
 * central first (the one holding the continent's most connected spec), then by size.
 * "SPARQL" (in 23% of titles) on a continent of SPARQL, WoT, SHACL… → "SPARQL & WoT";
 * "Agents" (14%) on one of RDF, Agentic Integrity, … → "RDF & Agents".
 */
export function continentName(theme: ClusterName, countries: { name: string }[]): ClusterName {
  if (theme.source === 'theme' && (theme.cover ?? 0) >= STRONG_THEME) return theme;
  if (!countries.length) return theme;
  // a country called "Fetch & URL" stands for its first topic: "Fetch"
  const short = (name: string) => name.split(' & ')[0];
  const words = (name: string) => name.split(/[\s&]+/).filter(Boolean).map(keyOf);
  const overlap = (a: string, b: string) => words(a).some((w) => words(b).includes(w));
  // by priority: the central country, the theme, the other countries by size
  const parts = [short(countries[0].name), ...(theme.source === 'theme' ? theme.name.split(' & ') : []), ...countries.slice(1).map((k) => short(k.name))];
  // the first pair that is short enough, so a long first name doesn't leave the second out
  for (let i = 0; i < parts.length; i++)
    for (let j = i + 1; j < parts.length; j++) {
      const name = `${parts[i]} & ${parts[j]}`;
      if (!overlap(parts[i], parts[j]) && name.length <= MAX_CONTINENT_NAME) return { name, source: 'countries' };
    }
  return { name: parts[0], source: 'countries' };
}

export interface NameOptions {
  /** share of members a theme word must appear in */
  minCover: number;
}

export function nameClusters(clusters: ClusterToName[], { minCover }: NameOptions = { minCover: 0.25 }): ClusterName[] {
  const tables = clusters.map(termTable);
  const df = new Map<string, number>();
  const scopeDf = new Map<string, number>();
  const scopeSize = new Map<number, number>();
  clusters.forEach((c, i) => {
    if (c.scope !== undefined) scopeSize.set(c.scope, (scopeSize.get(c.scope) ?? 0) + 1);
    for (const k of tables[i].keys()) {
      df.set(k, (df.get(k) ?? 0) + 1);
      if (c.scope !== undefined) scopeDf.set(`${c.scope}|${k}`, (scopeDf.get(`${c.scope}|${k}`) ?? 0) + 1);
    }
  });
  const N = clusters.length;

  const names = clusters.map((c, i): ClusterName => {
    const size = c.members.length;
    const sib = c.scope !== undefined ? scopeSize.get(c.scope)! : 1;
    const scored = [...tables[i].values()]
      .filter((t) => t.n >= 2 || size <= 2)
      .map((t) => {
        let s = t.weight * Math.log(1 + N / df.get(t.key)!);
        if (sib > 1) s *= Math.log(1 + sib / scopeDf.get(`${c.scope}|${t.key}`)!) / Math.log(1 + sib);
        return { ...t, s, cover: t.n / size };
      })
      .sort((a, b) => b.s - a.s || a.key.localeCompare(b.key));
    // a phrase beats its words when it is nearly as common: "Second Screen", not "Screen & Second"
    const pick: typeof scored = [];
    for (const t of scored) {
      if (pick.length === 2) break;
      let best = t;
      if (!t.key.includes(' ')) {
        const phrase = scored.find((p) => p.key.includes(' ') && p.key.split(' ').includes(t.key) && p.n >= 0.6 * t.n);
        if (phrase) best = phrase;
      }
      // no repeats: "WebGPU & GPU", "Verifiable Credentials & Credentials"
      if (pick.some((p) => p.key.includes(best.key) || best.key.includes(p.key) || p.key.split(' ').some((w) => best.key.split(' ').includes(w)))) continue;
      const first = pick[0];
      if (!first && best.cover < minCover) break;
      if (first) {
        // a second theme only when it is nearly as strong and names members the first doesn't
        if (best.s < 0.65 * first.s || best.cover < minCover * 1.2) break;
        if ([...best.who].every((id) => first.who.has(id))) continue;
      }
      pick.push(best);
    }
    if (pick.length) {
      const who = new Set(pick.flatMap((p) => [...p.who]));
      return { name: pick.map((p) => p.form).join(' & '), source: 'theme', cover: who.size / size };
    }
    const [h1, h2] = c.hubs;
    if (!h1) return { name: 'Unnamed', source: 'hub' };
    const one = shortName(h1.node);
    const two = h2 && h2.score >= 0.5 * h1.score && size > 3 ? joinHubs(one, shortName(h2.node)) : one;
    return { name: two.length <= 28 ? two : one, source: 'hub' };
  });

  // duplicates ("Verifiable Credentials" and "Verifiable Credential" count as one): the biggest
  // keeps the name, the others take their hub's name
  const same = (name: string) => name.split(/\s+/).map(keyOf).join(' ');
  const groups = new Map<string, number[]>();
  names.forEach((n, i) => (groups.get(same(n.name)) ?? groups.set(same(n.name), []).get(same(n.name))!).push(i));
  for (const list of groups.values()) {
    if (list.length < 2) continue;
    list.sort((a, b) => clusters[b].members.length - clusters[a].members.length || a - b);
    for (const i of list.slice(1)) {
      const taken = new Set(names.map((n) => same(n.name)));
      const hub = clusters[i].hubs.map((h) => shortName(h.node)).find((h) => !taken.has(same(h)));
      if (hub) names[i] = { name: hub, source: 'hub' };
    }
  }
  return names;
}
