/**
 * W3C groups from api.w3.org, no key needed: working, interest and community groups, and the
 * bodies that run W3C (type "other": TAG, Advisory Board, Advisory Committee, Board of Directors).
 * Participants are only kept as hashed ids, used to measure how much groups overlap.
 * For the bodies, their published documents are kept too: few of them are in browser-specs.
 */
import { hash, pool } from '../lib/util.ts';

export interface W3CDocument {
  shortname: string;
  title: string;
  url: string;
  /** maturity of the latest version: "Note", "Statement", "Recommendation", "Retired", … */
  status?: string;
  description: string;
}

export interface W3CGroup {
  type: 'wg' | 'ig' | 'cg' | 'other';
  shortname: string;
  name: string;
  homepage?: string;
  description: string;
  /** hashed participant ids */
  participants: number[];
  /** published documents, only fetched for type "other" */
  documents?: W3CDocument[];
}

const API = 'https://api.w3.org';

async function get(url: string): Promise<any> {
  const res = await fetch(url, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json();
}

const stripHtml = (s: string) => s.replace(/<[^>]+>/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

export async function fetchW3CGroups(): Promise<W3CGroup[]> {
  const groups: W3CGroup[] = [];
  for (const type of ['wg', 'ig', 'cg', 'other'] as const) {
    const list = await get(`${API}/groups/${type}?items=1000&embed=true`);
    for (const g of list._embedded?.groups ?? []) {
      if (g.is_closed) continue;
      groups.push({ type, shortname: g.shortname, name: g.name, homepage: g._links?.homepage?.href, description: stripHtml(g.description ?? ''), participants: [] });
    }
  }
  for (const g of groups.filter((g) => g.type === 'other')) {
    g.documents = [];
    let url: string | undefined = `${API}/groups/other/${g.shortname}/specifications?embed=true&items=100`;
    while (url) {
      const page = await get(url);
      for (const d of page._embedded?.specifications ?? [])
        g.documents.push({ shortname: d.shortname, title: d.title, url: d.shortlink, status: d._links?.['latest-version']?.title, description: stripHtml(d.description ?? '') });
      url = page.page < page.pages ? page._links?.next?.href : undefined;
    }
  }
  let done = 0;
  await pool(groups, 8, async (g) => {
    try {
      let url: string | undefined = `${API}/groups/${g.type}/${g.shortname}/users?items=1000`;
      while (url) {
        const page = await get(url);
        for (const u of page._links?.users ?? []) if (!u.former) g.participants.push(hash(u.href));
        url = page.page < page.pages ? page._links?.next?.href : undefined;
      }
    } catch (e) {
      // the Advisory Committee's member list is not public
      console.warn(`  w3c: participants failed for ${g.shortname}: ${(e as Error).message}`);
    }
    if (++done % 50 === 0) console.log(`  w3c participants ${done}/${groups.length}`);
  });
  return groups;
}
