# Monthly digests

What changed on the [World Wide Map](https://w3map.dev/) each month. The same text is posted to the
repo's [Discussions](../../discussions/categories/map-updates), where you can comment on it.

- `YYYY-MM.md`: the digest for that month: new and removed specs, status changes (e.g. Working
  Draft → Candidate Recommendation), groups that started or closed, new web features and Baseline
  changes, and the busiest specs on GitHub.
- `snapshot.json`: the map as of the last digest, the baseline for the next one. It is replaced
  every month; git history keeps the old ones.

The monthly build writes and commits these files on the 1st of each month (the `digest` job in
[`.github/workflows/pages.yml`](../.github/workflows/pages.yml)). See
[how the map is built](../docs/how-the-map-is-built.md#5-monthly-digest) for the details.
