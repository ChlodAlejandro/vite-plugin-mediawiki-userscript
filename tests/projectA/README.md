# projectA
A Vue + Codex userscript that tests the plugin. `npm test` in the repository
root builds it, and `tests/build-output.test.mjs` checks the output in `dist/`.
It also works as a project for testing the plugin by hand on a real wiki.

It imports the plugin from `../../dist/plugin.js`, so build the plugin first
(`npm run build` in the repository root).

## What it covers
- `using` lists `vue`, `pinia`, `@wikimedia/codex`, `mediawiki.String` and
  `mediawiki.util`, so all of them come from ResourceLoader instead of npm.
- `src/main.ts` mounts the app with `createMwApp`, which only MediaWiki's
  build of Vue has (`src/vue-mw.d.ts` declares it).
- `src/shared.ts` uses each import form that the plugin rewrites for
  ResourceLoader modules: default, named, renamed, namespace, and
  `export … from`.
- `src/LazyPanel.vue` is loaded with a dynamic import, so it builds as a lazy
  chunk with its own CSS. It is the only chunk that imports `mediawiki.util`,
  so the loader shouldn't preload that module.
- `src/shared.ts` and `src/stores/counter.ts` are used by the entry and by the
  lazy panel, so they go into a shared chunk. The Pinia store has to stay a
  single instance across both.

## Commands
Run these in this directory, or from the repository root with
`npm run -w tests/projectA <script>`.

```sh
npm run build    # type-check and build into dist/
npm run preview  # serve dist/ at http://localhost:4173/, the baseUrl
npm run dev      # start the dev server at http://localhost:5173/
```

`npm run dev` in the repository root rebuilds the plugin on changes and
starts this project's dev server.

## Trying it on a wiki
After `npm run build` and `npm run preview`, add this to your `common.js`:

```js
mw.loader.load( 'http://localhost:4173/plugin-test.js' );
```

Or, with `npm run dev`, load the dev loader instead:

```js
mw.loader.load( 'http://localhost:5173/plugin-test.js' );
```

The app is mounted above the page content on every page. Open the lazy panel
to load the lazy chunk.
