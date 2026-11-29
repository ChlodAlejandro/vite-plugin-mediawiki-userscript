import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PluginOptions } from './config.js';

/**
 * Wrap loader code in the userscript template.
 *
 * @param options
 * @param code Loader code
 * @return The userscript
 */
export function wrap( options: PluginOptions, code: string ): string {
	const template =
		options.template ??
		readFileSync(
			resolve(
				dirname( fileURLToPath( import.meta.url ) ),
				'../assets/userscript.js'
			)
		).toString( 'utf8' );

	const header =
		options.banner
			?.split( '\n' )
			?.map( ( v ) => `// ${v}`.trim() )
			?.join( '\n' )
			?.trimEnd() ?? '';
	const footer =
		options.footer
			?.split( '\n' )
			?.map( ( v ) => `// ${v}`.trim() )
			?.join( '\n' )
			?.trimStart() ?? '';

	// Replacer functions, so that `$` in the values is not a replacement pattern.
	const processedTemplate = template
		.replace( /'modules'/g, () => JSON.stringify( options.using ?? [], null, '\t' ) )
		.replace( /'header';\r?\n?/g, () => ( header ? `${header}\n` : '' ) )
		.replace( /'footer';(\r\n$|\n$)?/g, () => footer );

	if ( Array.from( processedTemplate.matchAll( /'script'/g ) ).length !== 1 ) {
		throw new Error(
			"Userscript template does not have exactly one 'script' tag."
		);
	}

	const emitSplit = processedTemplate.split( /^[ \t]*'script';/m, 2 );
	if ( emitSplit.length !== 2 ) {
		throw new Error(
			"The 'script' tag in the userscript template must be on its own line, as `'script';`."
		);
	}
	return `${emitSplit[ 0 ]}${code}${emitSplit[ 1 ]}`;
}
