# vite-plugin-mediawiki-userscript
Create MediaWiki userscripts built by Vite.

[MediaWiki user scripts](https://w.wiki/4s8Q) are user-generated JavaScript
files stored on a MediaWiki wiki. They allow users to create their own
client-side code to automate tasks, customize the interface, or improve the
reading experience.

This plugin allows you to use [Vite](https://vitejs.dev/) to build MediaWiki
userscripts. The build is a set of ES modules that you host somewhere (for
example on [Toolforge](https://wikitech.wikimedia.org/wiki/Help:Toolforge)),
plus a two-line loader that you save on-wiki: it starts loading the
ResourceLoader modules that the userscript needs at startup, and `import()`s the
entry chunk. The browser loads everything else (shared chunks, lazily loaded
chunks and CSS) through the ES module graph.

Requires Vite 8 and Node.js `^20.19.0 || >=22.12.0`.

This plugin was primarily made for use with the [Ultraviolet userscript](https://w.wiki/4xbt),
but should be applicable to general MW userscripts. See [Ultraviolet's Gitlab](https://gitlab.wikimedia.org/repos/10nm/ultraviolet)
to see the plugin in action.

## Usage
### Installation
```sh
npm install --save-dev vite-plugin-mediawiki-userscript
```

### Configuration
`name` and `entry` are required, and `baseUrl` is required for builds. All
other options are optional.
- `name` is the name of the userscript. The loader is output to
  `dist/<name>.js`, and the entry chunk to `dist/<name>-[hash].js`.
- `entry` is the entry point of the userscript. This is the file that will be
  executed once modules are loaded.
- `baseUrl` is the absolute URL that the contents of `dist/` will be served
  from. The loader imports the entry chunk from this URL. Use a path
  per commit or per release rather than one that is overwritten, so that an
  on-wiki loader keeps working when a newer build is uploaded.
```js
import mediawikiUserscript from 'vite-plugin-mediawiki-userscript';

export default defineConfig({
	plugins: [
		mediawikiUserscript({
			name: 'my-userscript-name',
			entry: './src/main.ts',
			baseUrl: `https://tools-static.wmflabs.org/my-tool/builds/${process.env.CI_COMMIT_SHA}/`
			// Configuration options
		}),
	]
});
```

After `vite build`, upload `dist/` to `baseUrl` and save `dist/<name>.js` as
the on-wiki userscript (or load it with `mw.loader.load`). The server at
`baseUrl` must allow cross-origin requests from the wiki
(`Access-Control-Allow-Origin`), because browsers load module scripts with
CORS.

The generated loader looks like this:
```js
// <nowiki>
mw.loader.load(["vue","@wikimedia/codex"]);
import("https://tools-static.wmflabs.org/my-tool/builds/<commit>/my-userscript-name-<hash>.js");
// </nowiki>
```

`mw.loader.load()` lists the `using` modules that the entry chunk, or a chunk it
imports statically, imports, so that they load in parallel with the module
graph. Modules that only lazily loaded chunks use are left out, and load when
those chunks run. If no startup chunk uses a ResourceLoader module, the loader
is just the `import()`.

The loader uses the same syntax as the rest of the build (`import()` needs an
ES2020 browser), so it is not ES5. ResourceLoader accepts `import()` in on-wiki
user scripts.

### ResourceLoader modules

You may require some ResourceLoader modules as soon as your code loads.
By providing a `using` option, imports of these modules will automatically use
the version loaded from ResourceLoader, instead of bundling the version
installed from npm. Packages not listed in `using` are bundled as usual. This
is useful in cases where you want to use the Vue.js or
[Codex](https://www.mediawiki.org/wiki/Codex) libraries bundled into MediaWiki.

```js
import mediawikiUserscript from 'vite-plugin-mediawiki-userscript';

export default defineConfig({
	plugins: [
		mediawikiUserscript({
			name: 'my-userscript-name',
			entry: './src/main.ts',
			baseUrl: 'https://example.com/my-userscript/',
			using: [
				'vue',
				'pinia',
				'@wikimedia/codex',
				'mediawiki.api'
			]
		}),
	]
});
```

You can then import them normally in your code, from any chunk. If the Vue
plugin of Vite is enabled, you will be able to use SFC (`.vue`) files seamlessly
with the MediaWiki-provided Vue.js. When `vue` is listed, imports of `@vue/runtime-dom`,
`@vue/runtime-core` and `@vue/reactivity` also use the ResourceLoader `vue`
module.

Each RL module becomes a small ES module that loads  it with top-level await:
`export default (await mw.loader.using(name))(name)`. A module's exports are
only known at runtime, so the plugin rewrites imports of these modules to use the default
export:

| You write | The plugin turns it into |
|---|---|
| `import Vue from 'vue'` | (unchanged) |
| `import { ref, computed as c } from 'vue'` | `import m from 'vue'; const { ref, computed: c } = m;` |
| `import * as Vue from 'vue'` | `import Vue from 'vue'` |
| `export { ref } from 'vue'` | a default import, and an export of a constant |
| `import('vue')` | `import('vue').then((m) => m.default)` |
| `export * from 'vue'` | a build error: export the names you need instead |

Named imports are therefore constants rather than live bindings, which makes
no difference for ResourceLoader modules.

Note that you should avoid importing styles from these modules, such as
`@wikimedia/codex/dist/codex.style.css`, as this would have already been
loaded by MediaWiki. Importing these styles would only cause additional
overhead.

### Code splitting

Code splitting works as it does in any Vite app. Dynamic imports become
lazily loaded chunks, modules that several chunks use go into shared chunks,
and each chunk gets its own CSS file. The entry chunk and the chunks it imports
statically load their own CSS with `mw.loader.load( url, 'text/css' )` when they
run; Vite loads the CSS of a lazily loaded chunk before the chunk runs. Asset
and CSS URLs resolve relative to the chunk that uses them (the plugin sets
`base: './'` for builds unless you set `base` yourself), so only the loader
contains `baseUrl`.

```vue
<script setup lang="ts">
import { defineAsyncComponent } from 'vue';

// Built as a separate chunk with its own CSS, loaded on first use.
const PreferencesPanel = defineAsyncComponent( () => import( './PreferencesPanel.vue' ) );
</script>
```

The plugin fails the build if a chunk still imports a ResourceLoader module by
name (for example because `build.rolldownOptions.external` lists it), or calls
`require()` with a relative path.

### Development usage

In Vite's `serve` mode, the dev server serves a dev loader at `/<name>.js`. It
has the same shape as the built loader, but imports `/@vite/client` and your
entry from the dev server:

```js
// <nowiki>
import("http://localhost:5173/@vite/client");
import("http://localhost:5173/src/main.ts");
// </nowiki>
```

Add this to your `common.js` to load your script:

```js
mw.loader.load( 'http://localhost:5173/my-userscript-name.js' );
```

The wiki loads the entry and the modules it imports as cross-origin module
scripts, so the dev server must send CORS headers for the wiki's origin, for
example with `server.cors` or `server.headers`:

```js
export default defineConfig({
	server: {
		headers: {
			'Access-Control-Allow-Origin': '*'
		}
	}
});
```

Note that Vue HMR is not included by default in the ResourceLoader module. You
need to enable [ResourceLoader debug mode](https://www.mediawiki.org/wiki/ResourceLoader/Architecture#Debug_mode)
to get the development build of Vue from ResourceLoader by adding `?debug=2` to
the end of the URL (e.g. `https://en.wikipedia.org/wiki/Main_Page?debug=2`)
or by setting a `resourceLoaderDebug=2` cookie. You can also use this plugin to
automatically set this cookie, by changing the `resourceLoaderDebugCookieAge`
to any truthy value (recommended is 60 seconds). This will inject the cookie for
the specified seconds every time a RL module is loaded. Real builds will not be
affected, this only applies in serve mode.
```js
import mediawikiUserscript from 'vite-plugin-mediawiki-userscript';

export default defineConfig({
	plugins: [
		mediawikiUserscript({
			name: 'my-userscript-name',
			entry: './src/main.ts',

			// automatically set the debug cookie for 60 seconds, see #Development usage
			// default is null (don't set cookie)
			resourceLoaderDebugCookieAge: 60
		}),
	]
});
```

### Output options

You can add a header and footer to the loader with the `banner` and `footer`
options. Each line becomes a `//` comment.
```js
import mediawikiUserscript from 'vite-plugin-mediawiki-userscript';

export default defineConfig({
	plugins: [
		mediawikiUserscript({
			name: 'my-userscript-name',
			entry: './src/main.ts',
			baseUrl: 'https://example.com/my-userscript/',
			banner: 'my-userscript, see [[WP:my-userscript]]',
			footer: 'end of script'
		}),
	]
});
```

If you'd like to take full control of the file that is saved on-wiki, you can
pass a `template`. These placeholders are replaced:

- `'script';` (required, exactly once, on its own line): the loader code, the
  `import()` of the entry. It doesn't need a `mw.loader.using()` wrapper.
- `'modules'` (optional): a JSON array of the `using` modules.
- `'header';` and `'footer';`: the `banner` and `footer` options.

The default template is:
```js
'header';
// <nowiki>
'script';
// </nowiki>
'footer';
```

The dev loader uses the same template.

## Advanced configuration
### Taking control of bundle outputs
The plugin sets `build.rolldownOptions.input` to `{ [name]: entry }`, and
defaults `output.format` to `'es'` and `output.entryFileNames` and
`output.chunkFileNames` to `[name]-[hash].js`. If you set
`build.rolldownOptions.input` or `build.lib` yourself, the plugin leaves them
alone and prints a warning; set `ignoreBuildOptions: true` to silence it. The
loader is generated for the entry chunk built from `entry`. The output format
must stay `'es'`.

## Migrating from 0.x

1.0 builds an ES module graph and a loader instead of one CommonJS file, and
needs Vite 8 (Rolldown).

- Vite 8 and Node.js `^20.19.0 || >=22.12.0` are required.
- `baseUrl` is required for builds. The on-wiki file is now the loader
  (`dist/<name>.js`), and the rest of `dist/` must be served from `baseUrl`.
- Library mode and the CommonJS output are gone. The entry chunk is
  `<name>-[hash].js`, and the plugin sets `base: './'` for builds.
- `esmChunks` and `esmUnhoistChunks` are removed: code splitting works without
  them, including chunks shared with the entry.
- `vite-plugin-css-injected-by-js` is no longer used. CSS is emitted as files:
  startup chunks load their own CSS, and Vite loads the CSS of lazy chunks.
- The output uses top-level await, and the plugin no longer sets `build.target`
  to `es6`.
- In the `template`, `'script'` now receives the loader (an `import()` of the
  entry) rather than the bundle, and no longer needs a `require` parameter.
  `'script';` must be on its own line.
- `ignoreBuildOptions` now refers to `build.rolldownOptions.input` instead of
  `build.lib`.
- `export * from` a ResourceLoader module is a build error.
- The on-wiki loader is an `import()` of the entry, not ES5 code. It preloads
  only the `using` modules that startup chunks import, and each chunk waits for
  the modules it imports with `mw.loader.using()`.
- In development, load `http://localhost:5173/<name>.js` instead of adding
  module scripts for `/@vite/client` and the entry by hand.

# License
Copyright 2023-2026 Chlod Alejandro, sportshead

Permission is hereby granted, free of charge, to any person obtaining a
copy of this software and associated documentation files (the
“Software”), to deal in the Software without restriction, including
without limitation the rights to use, copy, modify, merge, publish,
distribute, sublicense, and/or sell copies of the Software, and to
permit persons to whom the Software is furnished to do so, subject to
the following conditions:

The above copyright notice and this permission notice shall be included
in all copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED “AS IS”, WITHOUT WARRANTY OF ANY KIND, EXPRESS
OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF
MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT.
IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY
CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT,
TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE
SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
