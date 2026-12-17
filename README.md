# ocaml-bench.github.io

Source of the OCaml Bench blog at https://ocaml-bench.github.io, built with [YOCaml](https://github.com/xhtmlboi/yocaml).

## Writing a post

Add a Markdown file to `content/posts/`. The file name becomes the URL, so `content/posts/malloc.md` is served at `/posts/malloc.html`. Each post starts with a YAML header:

```yaml
---
title: Does the choice of malloc matter for OCaml/OxCaml?
date: 2026-12-16
synopsis: One line shown on the index and in the feeds.
tags: [malloc, glibc]
---
```

Heading ids are lowercase, so links within a post look like `[The fix](#the-fix)`.

## Building

```bash
opam switch create . 5.4.1 --deps-only
dune exec bin/site.exe            # writes the site to _site/
dune exec bin/site.exe -- serve   # serves it on http://localhost:8000, rebuilding on each request
```

## Dashboards

Static dashboards live in `dashboards/<name>/` and are copied unchanged to `/dashboards/<name>/`.

## Deployment

Every push to `main` builds the site and deploys it to GitHub Pages (see `.github/workflows/deploy.yml`). Pull requests are built but not deployed.
