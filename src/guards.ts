import type { Rolldown } from 'vite';

const RELATIVE_REQUIRE_REGEX = /\brequire\s*\(\s*["'`]\.{1,2}\//;

export interface BundleProblems {
	errors: string[];
	warnings: string[];
}

/**
 * Check the bundle for output that can't work as a userscript.
 *
 * @param bundle
 * @param isModule Whether an import specifier stands for a ResourceLoader module
 * @return Problems found, as error and warning messages
 */
export function checkBundle(
	bundle: Rolldown.OutputBundle,
	isModule: ( source: string ) => boolean
): BundleProblems {
	const errors: string[] = [];
	const warnings: string[] = [];
	const chunks = Object.values( bundle )
		.filter( ( file ): file is Rolldown.OutputChunk => file.type === 'chunk' );

	for ( const chunk of chunks ) {
		const bare = [ ...chunk.imports, ...chunk.dynamicImports ].filter( isModule );
		if ( bare.length > 0 ) {
			errors.push(
				`${chunk.fileName} imports ResourceLoader modules by name (${bare.join( ', ' )}). ` +
				'Browsers can\'t resolve these. Is another plugin or `build.rolldownOptions.external` ' +
				'marking them as external?'
			);
		}
		if ( RELATIVE_REQUIRE_REGEX.test( chunk.code ) ) {
			errors.push(
				`${chunk.fileName} calls require() with a relative path, which fails at runtime. ` +
				'Check that the output format is \'es\'.'
			);
		}
	}

	const attachedCss = new Set(
		chunks.flatMap( ( chunk ) => [ ...( chunk.viteMetadata?.importedCss ?? [] ) ] )
	);
	for ( const file of Object.values( bundle ) ) {
		if ( file.type === 'asset' && file.fileName.endsWith( '.css' ) && !attachedCss.has( file.fileName ) ) {
			warnings.push(
				`${file.fileName} is not imported by any chunk, so neither the loader nor a chunk will load it.`
			);
		}
	}

	return { errors, warnings };
}
