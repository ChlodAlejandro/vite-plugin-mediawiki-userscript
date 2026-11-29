/**
 * Prefix of the virtual module ids that stand in for ResourceLoader modules.
 */
export const VIRTUAL_PREFIX = '\0mw-userscript:';

/**
 * Packages whose exports the ResourceLoader `vue` module (the `vue` package)
 * re-exports in full. Imports of these resolve to `vue`, so that they don't
 * bundle a second copy of Vue. Other `@vue/*` packages, such as
 * `@vue/devtools-api` or `@vue/shared`, are not part of the `vue` module and
 * stay bundled.
 */
const VUE_PACKAGES = [ '@vue/runtime-dom', '@vue/runtime-core', '@vue/reactivity' ];

/**
 * Map an import specifier to the ResourceLoader module it stands for.
 *
 * @param using ResourceLoader modules from the plugin options
 * @return A function that returns the ResourceLoader module name for an
 *  import specifier, or `undefined` if the specifier isn't one.
 */
export function createModuleMatcher( using: string[] ): ( source: string ) => string | undefined {
	const modules = new Map( using.map( ( name ) => [ name, name ] ) );
	if ( modules.has( 'vue' ) ) {
		for ( const name of VUE_PACKAGES ) {
			modules.set( name, 'vue' );
		}
	}
	return ( source ) => modules.get( source );
}

/**
 * All import specifiers that `createModuleMatcher` maps to a ResourceLoader module.
 *
 * @param using ResourceLoader modules from the plugin options
 * @return Import specifiers
 */
export function moduleSpecifiers( using: string[] ): string[] {
	return using.includes( 'vue' ) ? [ ...using, ...VUE_PACKAGES ] : [ ...using ];
}

/**
 * Code of the virtual module that stands in for a ResourceLoader module.
 * Its default export is the module's `module.exports`.
 *
 * @param name ResourceLoader module name
 * @param serve Whether this is for the dev server
 * @param debugCookieAge max-age of the `resourceLoaderDebug` cookie to set in dev
 * @return Module code
 */
export function virtualModuleCode( name: string, serve: boolean, debugCookieAge?: number ): string {
	const quoted = JSON.stringify( name );
	if ( !serve ) {
		return `export default (await mw.loader.using(${quoted}))(${quoted});\n`;
	}

	let code = '';
	if ( debugCookieAge ) {
		code += `document.cookie = "resourceLoaderDebug=2;max-age=${debugCookieAge}";\n`;
	}
	code += `const __mw_module = (await mw.loader.using(${quoted}))(${quoted});\n`;
	if ( name === 'vue' ) {
		code +=
			'if (typeof __VUE_HMR_RUNTIME__ !== "object") {\n' +
			'console.error("[vite-mw-userscript] ResourceLoader debug mode is not enabled. Without it, ' +
			'RL will load the production version of Vue. Debug mode Vue is required for HMR to work.\\n\\n';

		if ( debugCookieAge ) {
			code += `\`resourceLoaderDebugCookieAge\` is set to \`${debugCookieAge}\`, but Vue was loaded without it. Try reloading the page.`;
		} else {
			code +=
				'Add `?debug=2` to your URL or set a cookie `resourceLoaderDebug=2` to enable it. More information: ' +
				'https://www.mediawiki.org/wiki/ResourceLoader/Architecture#Debug_mode';
		}
		code += '");\n';
		code += '}\n';
	}
	code += 'export default __mw_module;\n';
	return code;
}
