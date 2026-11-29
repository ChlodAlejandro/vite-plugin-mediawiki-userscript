/**
 * Render the loader: start loading ResourceLoader modules, then a dynamic
 * import of each URL, in order.
 *
 * The browser fetches the rest of the module graph from there. The virtual
 * modules of ResourceLoader modules wait for them with mw.loader.using(), so
 * preloading only makes them load in parallel with the module graph.
 *
 * @param urls Absolute URLs of the module scripts to import
 * @param modules ResourceLoader modules to start loading first
 * @return Loader code
 */
export function renderLoader( urls: string[], modules: string[] = [] ): string {
	const statements = urls.map( ( url ) => `import(${ JSON.stringify( url ) });` );
	if ( modules.length > 0 ) {
		statements.unshift( `mw.loader.load(${ JSON.stringify( modules ) });` );
	}
	return statements.join( '\n' );
}
