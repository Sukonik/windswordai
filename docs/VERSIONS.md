# Versions page

`/versions` lists every release newest first, modelled on CodeMark's versions page. It is driven by `lib/versions.json`.

To add a release after a merge: add an entry at the top of `lib/versions.json` (`id`, `version`, `name`, `date`, `commit`, `pr`, `summary`, `highlights`), and optionally copy synthetic screenshots into `public/versions/<dir>/` and list their file names (`dir` defaults to `id`). `tests/versions-catalog.test.mjs` checks ids, ordering, commits and that every screenshot exists.

Not built yet: frozen, playable snapshots of each release (CodeMark's `snapshot_version.py` idea). Today each entry links to its pull request and exact source commit.
