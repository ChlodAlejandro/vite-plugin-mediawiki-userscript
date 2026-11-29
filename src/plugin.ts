import { Plugin } from 'vite';
import { PluginOptions } from './config.js';
import { warn } from './warn.js';
import {
	createModuleMatcher,
	moduleSpecifiers,
	VIRTUAL_PREFIX,
	virtualModuleCode
} from './modules.js';
import { rewriteModuleImports } from './rewrite.js';

function escapeRegExp( string: string ): string {
	return string.replace( /[.*+?^${}()|[\]\\/]/g, '\\$&' );
}

export default function mediawikiUserscript( options: PluginOptions ): Plugin[] {
	const using = Array.from( options.using ?? [] );
	const matchModule = createModuleMatcher( using );
	const specifiers = moduleSpecifiers( using );
	// Cheap pre-check for the import rewrite: a quoted specifier of a ResourceLoader module.
	const specifierRegex = specifiers.length > 0 ?
		// eslint-disable-next-line security/detect-non-literal-regexp -- specifiers are escaped
		new RegExp( `(["'\`])(?:${specifiers.map( escapeRegExp ).join( '|' )})\\1` ) :
		/(?!)/;

	let serve = false;

	// ensure trailing slash
	options.baseUrl = options.baseUrl ? options.baseUrl.replace( /\/?$/, '/' ) : '';

	const mainPlugin: Plugin = {
		enforce: 'pre',
		name: 'mediawiki-userscript',
		config( config, env ) {
			config.build ??= {};
			const build = config.build;
			// `rollupOptions` is a deprecated alias of `rolldownOptions`.
			build.rolldownOptions ??= build.rollupOptions ?? {};
			const rolldownOptions = build.rolldownOptions;

			if ( build.lib && !options.ignoreBuildOptions ) {
				warn(
					'build.lib is set, but library mode is not supported by vite-plugin-mediawiki-userscript. ' +
					'Set `ignoreBuildOptions` to `true` to remove this warning.'
				);
			}

			if ( rolldownOptions.input !== undefined ) {
				if ( !options.ignoreBuildOptions ) {
					warn(
						'build.rolldownOptions.input already set. Not touching it! ' +
						'Set `ignoreBuildOptions` to `true` to remove this warning.'
					);
				}
			} else {
				// Naming the input after the userscript names the entry chunk `<name>-[hash].js`.
				rolldownOptions.input = { [ options.name ]: options.entry };
			}

			if ( Array.isArray( rolldownOptions.output ) ) {
				if ( !options.ignoreBuildOptions ) {
					warn(
						'build.rolldownOptions.output is an array. Not touching it! ' +
						'Set `ignoreBuildOptions` to `true` to remove this warning.'
					);
				}
			} else {
				rolldownOptions.output ??= {};
				rolldownOptions.output.format ??= 'es';
				rolldownOptions.output.entryFileNames ??= '[name]-[hash].js';
				rolldownOptions.output.chunkFileNames ??= '[name]-[hash].js';
			}

			build.cssCodeSplit ??= true;

			if ( env.command === 'build' ) {
				// Resolve asset and preload URLs relative to the chunk that uses them, so that
				// the build works from wherever it is served.
				config.base ??= './';
			}

			config.optimizeDeps ??= {};
			// No index.html: tell the dependency scanner where the script starts.
			config.optimizeDeps.entries ??= [ options.entry ];
			// ResourceLoader modules must not be pre-bundled from node_modules.
			config.optimizeDeps.exclude = [
				...( config.optimizeDeps.exclude ?? [] ),
				...specifiers
			];
		},
		configResolved( config ) {
			serve = config.command === 'serve';
		},
		resolveId( source ) {
			const name = matchModule( source );
			if ( name !== undefined ) {
				return VIRTUAL_PREFIX + name;
			}
		},
		load( id ) {
			if ( id.startsWith( VIRTUAL_PREFIX ) ) {
				const name = id.slice( VIRTUAL_PREFIX.length );
				return {
					code: virtualModuleCode( name, serve, options.resourceLoaderDebugCookieAge ),
					// Rolldown infers the module type from the extension, which a virtual id lacks.
					moduleType: 'js'
				};
			}
		},
		generateBundle( opts ) {
			if ( opts.format !== 'es' ) {
				this.error(
					`Output format must be 'es', got '${opts.format}'. ` +
					'Userscript chunks are loaded as ES modules.'
				);
			}
		}
	};

	// The virtual module of a ResourceLoader module only has a default export, so named and
	// namespace imports have to become a default import. This runs after other plugins, such
	// as @vitejs/plugin-vue, have produced JavaScript, and in dev before Vite rewrites
	// import specifiers to URLs.
	const importsPlugin: Plugin = {
		enforce: 'post',
		name: 'mediawiki-userscript:imports',
		transform: {
			filter: { code: specifierRegex },
			handler( code, id ) {
				if ( id.startsWith( VIRTUAL_PREFIX ) ) {
					return;
				}
				try {
					return rewriteModuleImports(
						code,
						id,
						( source ) => matchModule( source ) !== undefined
					);
				} catch ( e ) {
					this.error( e instanceof Error ? e.message : String( e ) );
				}
			}
		}
	};

	return [ mainPlugin, importsPlugin ];
}
