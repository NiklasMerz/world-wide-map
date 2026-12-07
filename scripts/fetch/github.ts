/**
 * Activity per spec from the GitHub GraphQL API, over the last WINDOW_DAYS days:
 *   - commits on the default branch
 *   - issues and pull requests updated in the window (GitHub search, "updated:>=date")
 *
 * Many specs share one repo (all CSS specs live in w3c/csswg-drafts, SVG 2 and its modules in
 * w3c/svgwg), so repo totals would credit every spec with the whole repo's activity. In a shared repo:
 *   - a spec with its own folder gets the commits touching that folder; specs that share a folder
 *     (e.g. httpwg's specs/rfcXXXX.xml) or sit at the root get the commits touching their own file
 *   - a spec with a label named after it gets the issues/PRs carrying that label
 *   - the repo's main spec (the only one at the root, like SVG 2) also gets everything its siblings
 *     can't claim: commits outside their folders, issues/PRs without their labels
 *   - other specs without a label: an even share of the repo's issues/PRs, or nothing when a main
 *     spec exists (their issues can't be told apart from the main spec's)
 * Each count records which rule produced it, so the UI can say so.
 */
export const WINDOW_DAYS = 90;

export interface ActivityTarget {
  /** node id the result belongs to (spec series shortname or curated spec id) */
  key: string;
  repo: string;
  /** source paths of every level in the series, e.g. ["css-grid-2/Overview.bs", "css-grid-3/Overview.bs"] */
  sourcePaths: string[];
  /** labels to try for issues in a shared repo, one per level, e.g. ["css-grid-2", "css-grid-3"] */
  labels: string[];
}

export type CommitScope = 'repo' | 'path' | 'file' | 'remainder' | 'shared';
export type IssueScope = 'repo' | 'label' | 'remainder' | 'shared' | 'unattributed';

export interface SpecActivity {
  repo: string;
  commits: number;
  /** issues and pull requests updated in the window */
  issues: number;
  commitScope: CommitScope;
  issueScope: IssueScope;
  /** folders or files the commits were counted for */
  paths?: string[];
  /** labels the issues were counted for */
  labels?: string[];
  /** for unattributed issues: the spec that got them */
  mainSpec?: string;
}

export interface GithubActivity {
  since: string;
  fetchedAt: string;
  windowDays: number;
  specs: Record<string, SpecActivity>;
}

const BATCH = 30;

interface Repo { owner: string; name: string; url: string }

function parseRepo(url: string): Repo | undefined {
  const m = url.match(/github\.com\/([^/]+)\/([^/#?]+)/);
  if (!m) return undefined;
  const name = m[2].replace(/\.git$/, '');
  return { owner: m[1], name, url: `https://github.com/${m[1]}/${name}`.toLowerCase() };
}

const dirOf = (p?: string) => (p && p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '');

export async function graphql(query: string, token: string, variables?: Record<string, unknown>): Promise<any> {
  for (let attempt = 0; attempt < 4; attempt++) {
    const res = await fetch('https://api.github.com/graphql', {
      method: 'POST',
      headers: { authorization: `bearer ${token}`, 'content-type': 'application/json', 'user-agent': 'worldwidemap' },
      body: JSON.stringify({ query, variables }),
    });
    if (res.ok) return res.json();
    // secondary rate limits come back as 403 with retry-after
    if (res.status === 403 || res.status >= 500) {
      await new Promise((r) => setTimeout(r, 1000 * Number(res.headers.get('retry-after') ?? 5 * (attempt + 1))));
      continue;
    }
    throw new Error(`GitHub GraphQL ${res.status}: ${await res.text()}`);
  }
  throw new Error('GitHub GraphQL kept failing');
}

/** Run aliased sub-queries in batches; returns one result (or null) per query. */
async function batched(parts: string[], token: string): Promise<any[]> {
  const out: any[] = [];
  for (let i = 0; i < parts.length; i += BATCH) {
    const chunk = parts.slice(i, i + BATCH);
    const json = await graphql(`{ ${chunk.map((q, j) => `q${j}: ${q}`).join('\n')} }`, token);
    chunk.forEach((_, j) => out.push(json.data?.[`q${j}`] ?? null));
  }
  return out;
}

const q = JSON.stringify;
const history = (since: string, path?: string) =>
  `defaultBranchRef { target { ... on Commit { history(since: ${q(since)}${path ? `, path: ${q(path)}` : ''}) { totalCount } } } }`;
// several labels in one qualifier means OR in GitHub search
const searchCount = (repo: Repo, day: string, labels?: string[]) =>
  `search(type: ISSUE, first: 0, query: ${q(`repo:${repo.owner}/${repo.name} updated:>=${day}${labels?.length ? ` label:${labels.map((l) => `"${l}"`).join(',')}` : ''}`)}) { issueCount }`;

export async function fetchGithubActivity(targets: ActivityTarget[], token: string): Promise<GithubActivity> {
  const since = new Date(Date.now() - WINDOW_DAYS * 864e5).toISOString();
  const day = since.slice(0, 10);
  const valid = targets.map((t) => ({ ...t, r: parseRepo(t.repo)! })).filter((t) => t.r);
  const byRepo = new Map<string, typeof valid>();
  for (const t of valid) (byRepo.get(t.r.url) ?? byRepo.set(t.r.url, []).get(t.r.url)!).push(t);
  const repos = [...byRepo.values()].map((list) => list[0].r);

  // 1. repo totals: commits, and issues + PRs updated in the window
  const totals = await batched(
    repos.flatMap((r) => [`repository(owner: ${q(r.owner)}, name: ${q(r.name)}) { ${history(since)} }`, searchCount(r, day)]),
    token,
  );
  const repoTotal = new Map(repos.map((r, i) => [r.url, {
    found: !!totals[2 * i],
    commits: totals[2 * i]?.defaultBranchRef?.target?.history?.totalCount ?? 0,
    issues: totals[2 * i + 1]?.issueCount ?? 0,
  }]));

  // 2. scope each spec in a shared repo to its folder (or file) and label
  const sharedTargets = valid.filter((t) => byRepo.get(t.r.url)!.length > 1);
  // a folder belongs to a spec only if no other spec in the repo has sources in it
  const folderOwners = new Map<string, Set<string>>();
  for (const t of sharedTargets)
    for (const p of t.sourcePaths) {
      const k = `${t.r.url}|${dirOf(p)}`;
      (folderOwners.get(k) ?? folderOwners.set(k, new Set()).get(k)!).add(t.key);
    }
  const scopesOf = (t: (typeof valid)[number]) => {
    const scopes = new Map<string, 'path' | 'file'>();
    for (const p of t.sourcePaths) {
      const dir = dirOf(p);
      if (dir && folderOwners.get(`${t.r.url}|${dir}`)!.size === 1) scopes.set(dir, 'path');
      else scopes.set(p, 'file');
    }
    return [...scopes].map(([path, kind]) => ({ path, kind }));
  };
  const scoped = await batched(
    sharedTargets.map((t) => `repository(owner: ${q(t.r.owner)}, name: ${q(t.r.name)}) {
        ${scopesOf(t).map((sc, k) => `h${k}: ${history(since, sc.path)}`).join('\n')}
        ${t.labels.map((l, k) => `l${k}: label(name: ${q(l)}) { name }`).join('\n')}
        nameWithOwner
      }`),
    token,
  );
  const per = new Map(sharedTargets.map((t, i) => {
    const r = scoped[i];
    const scopes = scopesOf(t);
    const labels = t.labels.map((_, k) => r?.[`l${k}`]?.name as string | undefined).filter((l): l is string => !!l);
    return [t.key, {
      scopes,
      // commits touching several of a series' folders are counted once per folder; rare enough to accept
      commits: r ? scopes.reduce((sum, _, k) => sum + (r[`h${k}`]?.target?.history?.totalCount ?? 0), 0) : undefined,
      labels: labels.length ? [...new Set(labels)] : undefined,
    }];
  }));

  // 3. issues + PRs per existing label
  const labelled = sharedTargets.filter((t) => per.get(t.key)!.labels);
  const labelCounts = await batched(labelled.map((t) => searchCount(t.r, day, per.get(t.key)!.labels)), token);
  labelled.forEach((t, i) => Object.assign(per.get(t.key)!, { labelIssues: labelCounts[i]?.issueCount ?? 0 }));

  // 4. attribute
  const specs: Record<string, SpecActivity> = {};
  for (const [url, list] of byRepo) {
    const total = repoTotal.get(url)!;
    if (!total.found) continue;
    if (list.length === 1) {
      specs[list[0].key] = { repo: url, commits: total.commits, issues: total.issues, commitScope: 'repo', issueScope: 'repo' };
      continue;
    }
    const info = list.map((t) => ({ t, ...per.get(t.key)! }) as { t: typeof t; scopes: { path: string; kind: 'path' | 'file' }[]; commits?: number; labels?: string[]; labelIssues?: number });
    const rootLevel = info.filter((i) => i.t.sourcePaths.some((p) => !dirOf(p)));
    const main = rootLevel.length === 1 ? rootLevel[0] : undefined;
    const folderCommits = info.filter((i) => i !== main && i.scopes.some((sc) => sc.kind === 'path')).reduce((s, i) => s + (i.commits ?? 0), 0);
    const labelledIssues = info.filter((i) => i !== main).reduce((s, i) => s + (i.labelIssues ?? 0), 0);
    const unlabelled = info.filter((i) => i !== main && !i.labels);

    for (const i of info) {
      const a: SpecActivity = { repo: url, commits: 0, issues: 0, commitScope: 'shared', issueScope: 'shared' };
      if (i === main) {
        const remainder = Math.max(0, total.commits - folderCommits);
        a.commits = Math.max(i.commits ?? 0, remainder);
        a.commitScope = 'remainder';
        a.issues = Math.max(i.labelIssues ?? 0, total.issues - labelledIssues);
        a.issueScope = 'remainder';
      } else {
        if (i.scopes.length && i.commits !== undefined) {
          a.commits = i.commits;
          a.commitScope = i.scopes.every((sc) => sc.kind === 'file') ? 'file' : 'path';
          a.paths = i.scopes.map((sc) => sc.path);
        } else a.commits = Math.round(total.commits / list.length);
        if (i.labels) {
          a.issues = i.labelIssues ?? 0;
          a.issueScope = 'label';
          a.labels = i.labels;
        } else if (main) {
          a.issueScope = 'unattributed';
          a.mainSpec = main.t.key;
        } else a.issues = Math.round(Math.max(0, total.issues - labelledIssues) / unlabelled.length);
      }
      specs[i.t.key] = a;
    }
  }
  return { since, fetchedAt: new Date().toISOString(), windowDays: WINDOW_DAYS, specs };
}
