# World Wide Map

A fictional map of how the web is built at W3C, WHATWG and more.

## Why?

So much is going on in web standards and build the web and related technology it's hard to keep track and find connections. TPAC and other conferences are great, but more connections should be made on a regular basis.

Sometimes standards are built without looking into related things.

* MiniApps and the web don't connect very well
* web-features

## What?

> The idea of what this could become

* A map that clusters groups, standards and activities visually, shows connections.
* A way to subscribe to topics after logging in with GitHub
* A regular update newsletter for stuff that might interest you
* Submit PRs and issues to add or change information
* Curated homepage, blog or newsletter that shows what's going on

## How?

### Input

Datasources and information to grab:

* webref
* w3c/browser-specs
* web-platform-dx/web-features
* mdn/browser-compat-data
* W3C API (api.w3.org): All groups, chairs, specs, activity.
* GitHub repos

### Output

* A topological map: continents with related ares, groups & projects as countries, hills for high activity, flight and ferry routes for connections
* Clickable areas & peaks for getting links to web-features, repos, groups etc.
* Who to ask (possibly sensitive but usually public info (GH profiles)): people active in something and points of contact
* Statically rendered from compiled json/yaml sources
* User editable consistent data

## Status

The first milestone works: a data pipeline and a clickable map, deployed to GitHub Pages twice a week and on every push to `main`.

```
fetch  ─▶ graph ─▶ cluster ─▶ layout ─▶ geo ─▶ Vite + MapLibre
webref    specs,   Louvain:   Force-     Voronoi land/sea,
web-feat. refs,    continents Atlas2     borders, activity hills,
GitHub    groups   countries  (seeded)   routes → GeoJSON
```

* `scripts/fetch` pulls sources into `data/cache/`
* `scripts/graph` builds the graph (one node per spec series and per group), clusters it and lays it out
* `scripts/geo` turns positions into geography and writes `public/map/*.geojson`
* `src/` is the map front end (Vite, vanilla TS, MapLibre GL)
* `data/overrides/*.yaml` holds the human curation, see [CONTRIBUTING.md](CONTRIBUTING.md)

[docs/how-the-map-is-built.md](docs/how-the-map-is-built.md) explains each step and how to tune the result.

`scripts/prototype/gvmap.sh` renders the same graph with Graphviz GMap for comparison.

## Follow along

On the 1st of each month, a digest of what changed on the map is posted to [Discussions](https://github.com/NiklasMerz/world-wide-map/discussions/categories/map-updates). It lists new and removed specs, status changes (e.g. Working Draft → Candidate Recommendation), W3C groups that started or closed, new web features and Baseline changes, and the busiest specs. Every digest is also kept in [`digests/`](digests).

To get each digest as a GitHub notification:

1. Open the [repository](https://github.com/NiklasMerz/world-wide-map) and click **Watch** at the top right.
2. Choose **Custom**, tick **Discussions** and click **Apply**.

You'll then be notified of every new discussion in the repo, which is mostly the digests. Notifications arrive on github.com and by email, depending on your [notification settings](https://github.com/settings/notifications). To follow the comments on a single digest, click **Subscribe** in the sidebar of that discussion. Commenting on it subscribes you as well.

## Inspiration

* webcompat.dev - A website that show web compat tools and resources in clusters with their connections between each other
* The rooms in the World Forum The Hague - The rooms and wings are named after continents and countries
* Graphviz GMap / gvmap - graphs drawn as maps
