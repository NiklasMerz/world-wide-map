/**
 * Monthly digest of what changed on the map.
 *
 *   npm run digest -- [--index public/map/index.json] [--dir digests]
 *       Compares the map with digests/snapshot.json, writes digests/YYYY-MM.md, then replaces the
 *       snapshot. Without a snapshot it only saves one (the baseline for next month).
 *
 *   npm run digest -- --post digests/YYYY-MM.md
 *       Posts that digest to GitHub Discussions, in the category DIGEST_CATEGORY (slug, default
 *       "map-updates"). Needs GITHUB_TOKEN with discussions: write and GITHUB_REPOSITORY.
 *       Does nothing if a discussion with the same title already exists.
 *
 * In GitHub Actions, the file written and its title are also set as step outputs.
 */
import { appendFile, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { exists, readJson, writeJson } from '../lib/util.ts';
import { graphql } from '../fetch/github.ts';
import { diffSnapshots, digestName, renderDigest, snapshotFromIndex, type Snapshot } from './diff.ts';
import type { MapIndex } from '../../src/data.ts';

const args = process.argv.slice(2);
const arg = (name: string, fallback?: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const env = process.env;
const SITE = env.SITE_URL ?? 'https://w3map.dev/';
const repoUrl = env.GITHUB_REPOSITORY ? `${env.GITHUB_SERVER_URL ?? 'https://github.com'}/${env.GITHUB_REPOSITORY}` : undefined;

async function output(values: Record<string, string>) {
  if (env.GITHUB_OUTPUT) await appendFile(env.GITHUB_OUTPUT, Object.entries(values).map(([k, v]) => `${k}=${v}\n`).join(''));
}

async function write() {
  const indexPath = arg('index', 'public/map/index.json')!;
  const dir = arg('dir', 'digests')!;
  const snapshotPath = join(dir, 'snapshot.json');
  const cur = snapshotFromIndex(await readJson<MapIndex>(indexPath));

  if (!exists(snapshotPath)) {
    await writeJson(snapshotPath, cur, true);
    console.log(`digest: no snapshot yet; saved ${snapshotPath} as the baseline for next month`);
    await output({ baseline: 'true' });
    return;
  }
  const prev: Snapshot = await readJson(snapshotPath);
  // the live map can lag behind (a deploy still running): never compare backwards in time
  if (cur.generated <= prev.generated) {
    console.log(`digest: the map (built ${cur.generated}) is not newer than the snapshot (${prev.generated}); nothing to do`);
    return;
  }
  const digest = diffSnapshots(prev, cur);
  const now = new Date();
  const { title, body } = renderDigest(digest, {
    now,
    site: SITE,
    runUrl: repoUrl && env.GITHUB_RUN_ID ? `${repoUrl}/actions/runs/${env.GITHUB_RUN_ID}` : undefined,
    docsUrl: repoUrl ? `${repoUrl}/blob/main/docs/how-the-map-is-built.md#5-monthly-digest` : undefined,
  });
  const file = join(dir, `${digestName(now).key}.md`);
  await writeFile(file, `# ${title}\n\n${body}`);
  await writeJson(snapshotPath, cur, true);
  console.log(`digest: wrote ${file} (${body.length} characters) and updated ${snapshotPath}`);
  await output({ file, title });
}

async function post(file: string) {
  const token = env.GITHUB_TOKEN;
  const [owner, name] = (env.GITHUB_REPOSITORY ?? '').split('/');
  if (!token || !owner || !name) throw new Error('posting needs GITHUB_TOKEN and GITHUB_REPOSITORY (owner/name)');
  const category = env.DIGEST_CATEGORY ?? 'map-updates';

  const text = await readFile(file, 'utf8');
  const [first, ...rest] = text.split('\n');
  const title = first.replace(/^#\s*/, '');
  const body = `${rest.join('\n').trim()}\n\n<sub>Also in the repo: [${file}](${repoUrl}/blob/main/${file}). Questions and comments welcome below.</sub>\n`;

  const check = (r: any) => {
    if (r.errors?.length) throw new Error(`GitHub GraphQL: ${r.errors.map((e: any) => e.message).join('; ')}`);
    return r.data;
  };
  const data = check(await graphql(
    `query($owner: String!, $name: String!) { repository(owner: $owner, name: $name) {
      id hasDiscussionsEnabled
      discussionCategories(first: 50) { nodes { id slug name } }
      discussions(first: 30, orderBy: { field: CREATED_AT, direction: DESC }) { nodes { title url } }
    } }`,
    token,
    { owner, name },
  ));
  const repo = data.repository;
  if (!repo.hasDiscussionsEnabled) throw new Error(`Discussions are turned off for ${owner}/${name}: enable them in Settings → General → Features`);
  const cat = repo.discussionCategories.nodes.find((c: any) => c.slug === category);
  if (!cat) throw new Error(`no discussion category "${category}" in ${owner}/${name} (found: ${repo.discussionCategories.nodes.map((c: any) => c.slug).join(', ')})`);
  const existing = repo.discussions.nodes.find((d: any) => d.title === title);
  if (existing) {
    console.log(`digest: "${title}" is already posted at ${existing.url}`);
    return;
  }
  const created = check(await graphql(
    `mutation($repo: ID!, $cat: ID!, $title: String!, $body: String!) {
      createDiscussion(input: { repositoryId: $repo, categoryId: $cat, title: $title, body: $body }) { discussion { url } }
    }`,
    token,
    { repo: repo.id, cat: cat.id, title, body },
  ));
  console.log(`digest: posted ${created.createDiscussion.discussion.url}`);
}

const postFile = arg('post');
if (postFile) await post(postFile);
else await write();
