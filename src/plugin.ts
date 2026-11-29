import { dirname, isAbsolute, posix, relative, resolve } from 'node:path';
import MagicString from 'magic-string';
import { normalizePath, Plugin, Rolldown } from 'vite';
import { PluginOptions } from './config.js';
import { checkBundle } from './guards.js';
import { renderLoader } from './loader.js';
import { wrap } from './wrap.js';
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

/**
 * Find the chunk built from the userscript entry.
 *
 * @param chunks All chunks in the bundle
 * @param entryId Normalised, absolute path of the entry module
 * @return The entry chunk, or an error message
 */
function findEntryChunk<T extends Rolldown.RenderedChunk | Rolldown.OutputChunk>(
	chunks: T[],
	entryId: string
): T | string {
	const entries = chunks.filter( ( chunk ) => chunk.isEntry );
	const match = entries.find(
		( chunk ) => chunk.facadeModuleId && normalizePath( chunk.facadeModuleId ) === entryId
	);
	if ( match ) {
		return match;
	}
	if ( entries.length === 1 ) {
		return entries[ 0 ];
	}
	return entries.length === 0 ?
		'The bundle has no entry chunk.' :
		`The bundle has ${entries.length} entry chunks, and none of them is built from ${entryId}.`;
}

/**
 * Collect the file names of the entry chunk and of every chunk that it imports
 * statically, directly or not. These chunks run when the userscript starts.
 *
 * @param entryFileName File name of the entry chunk
 * @param chunks All chunks, by file name
 * @return Chunk file names
 */
function staticChunks(
	entryFileName: string,
	chunks: Record<string, { imports: string[] } | { type: 'asset' }>
): Set<string> {
	const seen = new Set<string>();
	const visit = ( fileName: string ) => {
		if ( seen.has( fileName ) ) {
			return;
		}
		seen.add( fileName );
		const chunk = chunks[ fileName ];
		for ( const imported of chunk && 'imports' in chunk ? chunk.imports : [] ) {
			visit( imported );
		}
	};
	visit( entryFileName );
	return seen;
}

export default function mediawikiUserscript( options: PluginOptions ): Plugin[] {
	const using = Array.from( options.using ?? [] );
	const matchModule = createModuleMatcher( using );
	const isModule = ( source: string ) => matchModule( source ) !== undefined;
	const specifiers = moduleSpecifiers( using );
	// Cheap pre-check for the import rewrite: a quoted specifier of a ResourceLoader module.
	const specifierRegex = specifiers.length > 0 ?
		// eslint-disable-next-line security/detect-non-literal-regexp -- specifiers are escaped
		new RegExp( `(["'\`])(?:${specifiers.map( escapeRegExp ).join( '|' )})\\1` ) :
		/(?!)/;

	let serve = false;
	let root = process.cwd();

	// ensure trailing slash
	const baseUrl = options.baseUrl?.replace( /\/?$/, '/' );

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
			root = config.root;

			if ( config.command === 'build' ) {
				if ( !baseUrl ) {
					throw new Error(
						'[vite-plugin-mediawiki-userscript] The `baseUrl` option is required for builds. ' +
						'Set it to the absolute URL that the build output will be served from.'
					);
				}
				if ( !/^https?:\/\//.test( baseUrl ) && !baseUrl.startsWith( '//' ) ) {
					throw new Error(
						`[vite-plugin-mediawiki-userscript] \`baseUrl\` must be an absolute URL, got ${JSON.stringify( baseUrl )}.`
					);
				}
			}
		},
		configureServer( server ) {
			const loaderPath = `${server.config.base}${options.name}.js`;

			// Serve a loader of the same shape as the build's, which imports the Vite client and
			// the entry from the dev server.
			server.middlewares.use( ( req, res, next ) => {
				const path = req.url?.replace( /[?#].*$/, '' );
				if ( path !== loaderPath || ( req.method !== 'GET' && req.method !== 'HEAD' ) ) {
					next();
					return;
				}

				let origin = server.config.server.origin;
				if ( !origin ) {
					const header = ( name: string ) => {
						const value = req.headers[ name ];
						return ( Array.isArray( value ) ? value[ 0 ] : value )?.split( ',' )[ 0 ].trim();
					};
					const protocol = header( 'x-forwarded-proto' ) ??
						( server.config.server.https ? 'https' : 'http' );
					origin = `${protocol}://${header( 'x-forwarded-host' ) ?? header( 'host' )}`;
				}

				const entryPath = resolve( server.config.root, options.entry );
				const relativeEntry = normalizePath( relative( server.config.root, entryPath ) );
				const entrySrc = relativeEntry.startsWith( '../' ) || isAbsolute( relativeEntry ) ?
					`@fs/${normalizePath( entryPath ).replace( /^\//, '' )}` :
					relativeEntry;

				const base = `${origin.replace( /\/$/, '' )}${server.config.base}`;
				const loader = renderLoader( [ `${base}@vite/client`, `${base}${entrySrc}` ] );

				res.statusCode = 200;
				res.setHeader( 'Content-Type', 'text/javascript; charset=utf-8' );
				res.setHeader( 'Cache-Control', 'no-cache' );
				res.end( req.method === 'HEAD' ? undefined : wrap( options, loader ) );
			} );

			server.httpServer?.once( 'listening', () => {
				setTimeout( () => {
					const url = server.resolvedUrls?.local[ 0 ];
					if ( url ) {
						server.config.logger.info(
							`  Userscript dev loader: ${new URL( `${options.name}.js`, url )}`
						);
					}
				} );
			} );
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
		generateBundle: {
			// Run last, so that the guards see the final output.
			order: 'post',
			handler( opts, bundle ) {
				if ( opts.format !== 'es' ) {
					this.error(
						`Output format must be 'es', got '${opts.format}'. ` +
						'Userscript chunks are loaded as ES modules.'
					);
				}

				const problems = checkBundle( bundle, isModule );
				for ( const warning of problems.warnings ) {
					this.warn( warning );
				}
				if ( problems.errors.length > 0 ) {
					this.error( problems.errors.join( '\n' ) );
				}

				const chunks = Object.values( bundle )
					.filter( ( file ): file is Rolldown.OutputChunk => file.type === 'chunk' );
				const entry = findEntryChunk(
					chunks,
					normalizePath( resolve( root, options.entry ) )
				);
				if ( typeof entry === 'string' ) {
					this.error( entry );
				}

				// Start loading the ResourceLoader modules that the startup chunks wait for, in
				// parallel with the module graph. Modules that only lazy chunks use stay on demand.
				const startupChunks = staticChunks( entry.fileName, bundle );
				const startupModules = new Set<string>();
				for ( const chunk of chunks ) {
					if ( !startupChunks.has( chunk.fileName ) ) {
						continue;
					}
					for ( const id of chunk.moduleIds ) {
						if ( id.startsWith( VIRTUAL_PREFIX ) ) {
							startupModules.add( id.slice( VIRTUAL_PREFIX.length ) );
						}
					}
				}
				// In the order of `using`, which aliases such as @vue/runtime-dom don't appear in.
				const preload = [ ...new Set( using.map( ( name ) => matchModule( name ) ) ) ]
					.filter(
						( name ): name is string => name !== undefined && startupModules.has( name )
					);

				const loader = renderLoader( [ `${baseUrl}${entry.fileName}` ], preload );

				const fileName = `${options.name}.js`;
				if ( bundle[ fileName ] ) {
					this.error(
						`Can't emit the loader as ${fileName}: the bundle already has a file with that name.`
					);
				}
				this.emitFile( {
					type: 'prebuilt-chunk',
					fileName,
					code: wrap( options, loader )
				} );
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
					return rewriteModuleImports( code, id, isModule );
				} catch ( e ) {
					this.error( e instanceof Error ? e.message : String( e ) );
				}
			}
		}
	};

	// Without an HTML page, nothing links the CSS of the chunks that run at startup: the
	// entry and the chunks it imports statically. Each of them loads its own CSS instead.
	// Vite's preload helper already loads the CSS of lazily loaded chunks.
	const cssPlugin: Plugin = {
		enforce: 'post',
		name: 'mediawiki-userscript:css',
		apply: 'build',
		renderChunk: {
			// After vite:css-post, which fills in viteMetadata.importedCss.
			order: 'post',
			handler( code, chunk, outputOptions, { chunks } ) {
				const css = [ ...( chunk.viteMetadata?.importedCss ?? [] ) ];
				if ( css.length === 0 ) {
					return;
				}
				const entry = findEntryChunk(
					Object.values( chunks ),
					normalizePath( resolve( root, options.entry ) )
				);
				if ( typeof entry === 'string' || !staticChunks( entry.fileName, chunks ).has( chunk.fileName ) ) {
					return;
				}

				const chunkDir = dirname( chunk.fileName );
				const statements = css.map( ( fileName ) => {
					let path = posix.relative( chunkDir === '.' ? '' : chunkDir, fileName );
					if ( !path.startsWith( '.' ) ) {
						path = `./${path}`;
					}
					return `mw.loader.load(new URL(${JSON.stringify( path )}, import.meta.url).href, "text/css");`;
				} );
				const s = new MagicString( code );
				s.prepend( `${statements.join( '' )}\n` );
				return {
					code: s.toString(),
					map: outputOptions.sourcemap ? s.generateMap( { hires: 'boundary' } ) : null
				};
			}
		}
	};

	return [ mainPlugin, importsPlugin, cssPlugin ];
}
