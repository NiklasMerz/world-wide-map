# How the map is built

Nobody draws the continents. They come out of the connections between specs and groups. The pipeline runs in four steps, each a script in `scripts/`:

```
graph ─▶ cluster ─▶ layout ─▶ geo
```

For adding specs, links or exclusions, see [CONTRIBUTING.md](../CONTRIBUTING.md#overrides).

## 1. Graph

`scripts/graph/build.ts` → `data/build/graph.json`

The graph has one node per spec series and one per group. Edges are weighted:

| Edge | Weight |
|---|---|
| Informative reference (webref) | 1 |
| Spec ↔ its group | 2 |
| Normative reference (webref) | 3 |
| Groups sharing participants (W3C API) | 0.5 – 3.5 |
| Curated link (`links.yaml`) | 1 – 5, default 2 |

If two edges connect the same nodes, the higher weight wins.

## 2. Continents and countries

`scripts/graph/cluster.ts`

- Before clustering, each edge weight is divided by √(degree of one end × degree of the other). Hub specs that nearly everything references (HTML, DOM, Web IDL, Infra) would otherwise pull unrelated specs into the same country; with this, specs that mostly reference *each other* end up together (the WebXR modules, the payment specs, the timing specs).
- [Louvain community detection](https://en.wikipedia.org/wiki/Louvain_method) runs on that graph (resolution 1.0). Each community becomes a **continent**. Louvain's result depends on the order it visits nodes in, so it runs with 12 fixed seeds and keeps the split with the best modularity.
- Continents listed in `data/overrides/continents.yaml` are set aside first: their members, and every spec whose groups are all among them, skip Louvain and form the countries listed there. This gives the W3C bodies (TAG, Advisory Board, Board of Directors, Advisory Committee) and the Process and Patent Policy groups their own continent.
- Communities with fewer than 3 nodes are **islands**. Nodes with no links at all (mostly new community groups) are gathered into one **archipelago**, "Unlinked groups", rather than scattered as specks.
- Louvain runs a second time inside each continent (resolution 1.2) to split it into **countries**. Continents with fewer than `MIN_COUNTRY_SPLIT` (8) nodes stay a single country. Countries with fewer than `MIN_COUNTRY` (4) nodes join the neighbour they link to most; otherwise star-shaped clusters like WebGL and its 57 extensions fall apart into specks.
- Continents are numbered by size, so 0 is the biggest. Each continent and country gets an **anchor**, its most connected spec (the capital, a dark dot on the map), and a **subtitle**, its two most common groups.

The same graph always gives the same clusters.

### Names

`scripts/graph/names.ts`

A country is the area where a set of specs comes together, and it is named for what they share:

1. **Theme:** the words and two-word phrases common in the titles of its specs and groups, and rare elsewhere (tf-idf, with "Module", "Level 3", "API", "Working Group" and similar filler removed). For a country, a word must also be rare among the other countries of its continent, so not every CSS country is called "CSS". A word must appear in at least a quarter of the members (an eighth for continents). A phrase wins over its words when it is nearly as common ("Second Screen", not "Screen"), and a second theme is added when it is nearly as strong and covers other members ("SPARQL & RDF").
2. **Hubs:** when no word is shared widely enough, the name comes from the one or two members everything else links to most ("HTML & Web IDL", "TC39"). Spec names lose their generic tails: "Open Screen Application Protocol" is "Open Screen".
3. **No duplicates:** when two countries end up with the same name, the bigger keeps it and the other takes its hub's name.

A continent with only one country, and every island, goes by that country's name.

A bigger continent mixes several topics, so one word rarely fits it. It keeps its theme only when that is in at least 30% of its titles (`STRONG_THEME`): "CSS", "WebGL", "Capture & WebRTC". Otherwise it is named for its countries (`continentName`): the central country (the one holding the continent's most connected spec), then its theme, then the other countries by size, taking the first pair that fits in 32 characters. A country "Fetch & URL" counts as "Fetch". So "SPARQL" (in 23% of the titles) becomes "SPARQL & WoT", and the continent whose most connected spec is CDDL is "Open Screen & Color on the Web".

The panel says which rule named a country. Names can be replaced by hand in `data/overrides/names.yaml`.

## 3. Positions

`scripts/graph/layout.ts`

A single force layout over everything leaves countries interleaved: a spec pulled towards a neighbouring country ends up as a foreign town inside it. So the layout works in three nested steps:

1. **Places inside each country:** [ForceAtlas2](https://graphology.github.io/standard-library/layout-forceatlas2.html) on the country's own links, then fitted into a disc with one place per `SPACING`² of area. Each place keeps its direction from the centre, and distances are spread evenly, so the most connected spec sits in the middle. The disc is then stretched into an ellipse (up to about 1.8 : 1) and turned, both chosen from a hash of the anchor, so continents don't look like heaps of bubbles. The archipelago's places are spaced 3.2 times wider so each group is its own islet.
2. **Countries inside each continent:** ForceAtlas2 on the links between countries, so the countries that reference each other most are neighbours; then the countries are packed edge to edge as circles.
3. **Continents:** the same, with `SEA` (45 units) of open water between them.

**Keeping the map stable:** every run writes the final positions to `data/layout-seed.json`. The next build reads them back:

- A country whose places were all in the seed keeps them exactly where they were.
- A country with new places is laid out again, starting from the old positions.
- Countries and continents stay at their old positions. Of those that touch each other, only the biggest connected group counts as known, so countries gathered from several old continents don't stretch their new one across the map.
- New ones (and the rest) take the free spot nearest to what they link to most, or to the middle, found by searching outwards in a spiral. They never push known ones aside; known ones only push each other apart when one grew.

So an unchanged graph gives exactly the same map. A new spec reshapes only its own country, and only nudges its neighbours. CI keeps its own copy of the seed between runs, and the committed file is the fallback.

## 4. Land

`scripts/geo/terrain.ts` → `public/map/*.geojson`

1. **Coasts:** a point counts as land if it lies within a radius of its nearest node. The radius grows with the node's size (activity for specs, participants for groups) and is wobbled with simplex noise for natural coastlines.
2. **Shapes:** the space is cut into Voronoi cells over a jittered grid. Land cells are merged into polygons by continent and country (`scripts/geo/polygons.ts`).
3. **Details:** activity becomes hills (see below). Elevation is split into six bands by share of the land: the lowest 40% stays green lowland, and the highest 2.5% is dark brown peak, like the tints on an old school atlas. Specs become cities, groups become guild halls and features become villages.

### Activity

Hills show where specs are busy. The legend on the map and each spec's panel show the time window and the raw numbers.

* **What counts:** commits on the default branch, plus issues and pull requests updated (opened, commented on, merged or closed) in the **90 days** before the fetch (`WINDOW_DAYS` in `scripts/fetch/github.ts`). Issues and PRs are counted with GitHub search (`updated:>=date`).
* **All levels of a series count:** CSS Grid includes `css-grid-1`, `-2` and `-3`, since new work usually happens in the newest level.
* **Specs sharing a repo:** 339 of about 690 specs live in one of 27 shared repos (all CSS specs are in `w3c/csswg-drafts`, SVG 2 and its modules in `w3c/svgwg`). For those:
  * **Commits** count when they touch the spec's own folders. When a folder holds several specs (the HTTP WG keeps all RFCs in `specs/`) or a spec sits at the repo root, only its own file counts.
  * **Issues and PRs** count when they carry a label named after one of the spec's levels, like `css-grid-3`.
  * **The repo's main spec**, the only one at the repo root (SVG 2 in `w3c/svgwg`), also gets everything its siblings can't claim: commits outside their folders and issues without their labels.
  * **Other specs without a label** get an even share of the repo's remaining issues, marked as an estimate in the panel. If the repo has a main spec, they get none, because their issues can't be told apart from the main spec's.
* **Score:** `log(1 + commits + issues)` per spec. The log keeps HTML (about 1,000 events per quarter) from flattening everything else.
* **Hills:** each spec raises the ground around it by its score, with a Gaussian falloff (`SIGMA` in `terrain.ts`), so clusters of busy specs merge into ranges. The colour bands are relative: they compare places on this map, not absolute counts.
* **Groups** don't raise hills. Their dot size comes from their participant count, a separate scale.
* **Without `GITHUB_TOKEN`**, the build falls back to how often a spec is referenced plus its number of web features, and the legend says so.

### Flight and ferry routes

Routes show connections between **countries**, not between single specs. A spec's own connections are listed in the side panel. Routes don't follow the terrain: they are curves drawn straight from one capital to the other, like flight paths on an airline map.

1. Every edge between two different countries adds its weight to that country pair. Spec ↔ group edges are skipped, because they only say who owns what.
2. Pairs are taken strongest first. A pair needs a total weight of at least 6, and each country gets at most 4 routes, so the strongest connections win.
3. A route runs between the two countries' capitals (their anchor specs) as a gentle curve. The curve bends left or right depending on the pair, so parallel routes don't overlap.
4. A route between two countries on the same continent is a solid **flight** line. A route between continents is a dashed **ferry** line.
5. Routes appear from zoom 3.5. They get wider with the square root of their weight.

## 5. Monthly digest

`scripts/digest/` → `digests/` and GitHub Discussions

On the 1st of each month, a separate workflow writes a digest of what changed since the last one. Each digest is committed to `digests/YYYY-MM.md` and posted to the repo's Discussions, in the "Map updates" category, so people can follow and discuss it.

- **Baseline:** `digests/snapshot.json` is a compact copy of the last digest's map. It holds the specs (with their maturity, standing and GitHub activity), the W3C groups, and the web features with their Baseline status. Each digest compares the live `index.json` on the site with it, then replaces it. The map may be from the build a few days before the 1st; the digest's first line gives the dates of both maps. Git history keeps the earlier snapshots.
- **What's listed:**
  - new and removed specs, grouped by where new ones landed on the map
  - changes in maturity (the status of the latest published version, e.g. Working Draft → Candidate Recommendation Draft) and standing (e.g. discontinued)
  - W3C groups that started or closed (closed groups drop out of the W3C API's list of open groups)
  - new web features, and Baseline changes
  - the ten busiest specs
- **Activity:** the counts cover the last 90 days, like the hills, not just the past month, and the digest says so. "Biggest increases" compares them with the counts in the last snapshot.
- **Length:** lists stop at 40 items (fewer if the post would exceed GitHub's limit), with "…and N more".
- **If a month fails:** the next digest compares against the last snapshot that exists, and its first line gives the real date range.

`.github/workflows/digest.yml` runs it. It doesn't build anything: it downloads the deployed `index.json`. Its commit uses `GITHUB_TOKEN`, so it doesn't start a build either.

- **Running it by hand** (Actions → Monthly digest → Run workflow) writes a digest at once. Without a snapshot, it saves the baseline instead.
- **Names:** in the first week of a month a digest covers the month that ended ("November 2026", `2026-11.md`). Later in the month it is named by date (`2026-12-15.md`), so it can't take the next monthly digest's name.
- **No duplicates:** it won't post a title that is already in Discussions.

## Changing the map

Most changes are a YAML edit and a rebuild.

| You want to… | Change | Effect |
|---|---|---|
| Pull two things onto the same continent or country | Add a link in `data/overrides/links.yaml` with weight 3–5 | Louvain clusters on edge weights, so a strong link can move a spec to another continent |
| Add a spec the crawl doesn't know | Add it to `data/overrides/specs.yaml`, plus a link or two | Without links it only sits next to its group |
| Remove a spec | Add it to `data/overrides/exclude.yaml` | Dropped before clustering |
| Rename a country or continent | Add its anchor and a name to `data/overrides/names.yaml` | The anchor is shown in the panel as "centred on" |
| Get bigger or smaller continents in general | Change the `communities(linked, 1.0)` resolution in `cluster.ts` | Higher gives more, smaller continents; lower gives fewer, bigger ones |
| Split continents into more or fewer countries | Change `COUNTRY_RESOLUTION`, `MIN_COUNTRY` or `MIN_COUNTRY_SPLIT` in `cluster.ts` | |
| Get wider seas or roomier countries | Change `SEA`, `SPACING` or `COUNTRY_GAP` in `layout.ts` | Then lay the map out from scratch (below) |
| Get more or fewer routes | Change the minimum weight (`w < 6`) or the per-country limit (`>= 4`) in the routes section of `terrain.ts` | |
| Get bigger islands or rougher coasts | Change `radius()` or the noise wobble in `terrain.ts` | |

Rebuild from the cache, which needs no network:

```sh
npm run data:offline
npm run dev
```

### The layout seed

`data/layout-seed.json` keeps places, countries and continents where they were last time. After a clustering change, existing places start from their old positions, so the map may look patched together rather than freshly arranged.

To see a clean result, lay the map out from scratch, as on the first build:

```sh
rm data/layout-seed.json && npm run data:build
```

That throws the old geography away, so the whole map looks different. Only commit the new seed if you want it as the new baseline. Otherwise, bring the old one back:

```sh
git checkout data/layout-seed.json
```
