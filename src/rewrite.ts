import MagicString from 'magic-string';
import { parseSync, Visitor, type ESTree } from 'vite';

export interface RewriteResult {
	code: string;
	map: ReturnType<MagicString[ 'generateMap' ]>;
}

type ModuleExportName = ESTree.ModuleExportName;

const IDENTIFIER = /^[\p{ID_Start}$_][\p{ID_Continue}$\u200C\u200D]*$/u;

function exportName( node: ModuleExportName ): string {
	return node.type === 'Literal' ? node.value : node.name;
}

/**
 * Render a module export name for use in an `export { … }` clause or as a
 * property key.
 *
 * @param name
 * @return An identifier or a string literal
 */
function exportNameCode( name: string ): string {
	return IDENTIFIER.test( name ) ? name : JSON.stringify( name );
}

/**
 * Render a property access on `object` for the named export `name`.
 *
 * @param object
 * @param name
 * @return A member expression, or `object` for the default export
 */
function member( object: string, name: string ): string {
	if ( name === 'default' ) {
		// The default export of a ResourceLoader module is the module itself.
		return object;
	}
	return IDENTIFIER.test( name ) ?
		`${object}.${name}` :
		`${object}[${JSON.stringify( name )}]`;
}

function stringValue( node: ESTree.Expression ): string | undefined {
	if ( node.type === 'Literal' && typeof node.value === 'string' ) {
		return node.value;
	}
	if ( node.type === 'TemplateLiteral' && node.expressions.length === 0 ) {
		return node.quasis[ 0 ].value.cooked ?? undefined;
	}
	return undefined;
}

function parse( id: string, code: string ): ESTree.Program {
	const filename = id.replace( /[?#].*$/, '' );
	// Code reaching a post transform should be JS, but fall back to TS in case a
	// plugin left type annotations in.
	let result = parseSync( filename, code, { lang: 'js', sourceType: 'module' } );
	if ( result.errors.length > 0 ) {
		const tsResult = parseSync( filename, code, { lang: 'ts', sourceType: 'module' } );
		if ( tsResult.errors.length === 0 ) {
			result = tsResult;
		}
	}
	if ( result.errors.length > 0 ) {
		throw new Error( `Failed to parse ${id}: ${result.errors[ 0 ].message}` );
	}
	return result.program;
}

/**
 * Rewrite imports from ResourceLoader modules so that they only use the default
 * export. The virtual module for a ResourceLoader module can't know the names
 * that the module exports, so it only has a default export: the value of
 * `module.exports`.
 *
 * - `import d, { a, b as c } from 'vue'` →
 *   `import d from 'vue'; const { a, b: c } = d;`
 * - `import * as ns from 'vue'` → `import ns from 'vue'`
 * - `export { a, b as c } from 'vue'` → a default import, and an export of
 *   constants
 * - `export * as ns from 'vue'` → `import ns from 'vue'; export { ns };`
 * - `import('vue')` → `import('vue').then((m) => m.default)`
 * - `export * from 'vue'` throws, because the exported names are unknown.
 *
 * @param code Module code
 * @param id Module id
 * @param isModule Whether an import specifier stands for a ResourceLoader module
 * @return The rewritten code and its source map, or `null` if nothing changed.
 */
export function rewriteModuleImports(
	code: string,
	id: string,
	isModule: ( source: string ) => boolean
): RewriteResult | null {
	const program = parse( id, code );
	const s = new MagicString( code );

	let counter = 0;
	const freshName = (): string => {
		let name: string;
		do {
			name = `__mw_module${counter++}`;
		} while ( code.includes( name ) );
		return name;
	};

	for ( const node of program.body ) {
		if ( node.type === 'ImportDeclaration' ) {
			const source = node.source.value;
			if ( node.importKind === 'type' || !isModule( source ) ) {
				continue;
			}
			const specifiers = node.specifiers.filter(
				( spec ) => spec.type !== 'ImportSpecifier' || spec.importKind !== 'type'
			);
			const defaultSpec = specifiers.find( ( spec ) => spec.type === 'ImportDefaultSpecifier' );
			const namespaceSpec = specifiers.find( ( spec ) => spec.type === 'ImportNamespaceSpecifier' );
			const namedSpecs = specifiers.filter( ( spec ) => spec.type === 'ImportSpecifier' );
			if ( !namespaceSpec && namedSpecs.length === 0 ) {
				// Default-only or side-effect import: already supported.
				continue;
			}

			const base = defaultSpec?.local.name ?? namespaceSpec?.local.name ?? freshName();
			let replacement = `import ${base} from ${JSON.stringify( source )};`;
			const declarators: string[] = [];
			if ( defaultSpec && namespaceSpec ) {
				declarators.push( `${namespaceSpec.local.name} = ${base}` );
			}
			const properties: string[] = [];
			for ( const spec of namedSpecs ) {
				const imported = exportName( spec.imported );
				const local = spec.local.name;
				if ( imported === 'default' ) {
					declarators.push( `${local} = ${base}` );
				} else if ( imported === local ) {
					properties.push( local );
				} else {
					properties.push( `${exportNameCode( imported )}: ${local}` );
				}
			}
			if ( properties.length > 0 ) {
				declarators.push( `{ ${properties.join( ', ' )} } = ${base}` );
			}
			if ( declarators.length > 0 ) {
				replacement += ` const ${declarators.join( ', ' )};`;
			}
			s.overwrite( node.start, node.end, replacement );
		} else if ( node.type === 'ExportNamedDeclaration' && node.source ) {
			const source = node.source.value;
			if ( node.exportKind === 'type' || !isModule( source ) ) {
				continue;
			}
			const specifiers = node.specifiers.filter( ( spec ) => spec.exportKind !== 'type' );
			const base = freshName();
			let replacement = `import ${base} from ${JSON.stringify( source )};`;
			const declarators: string[] = [];
			const exports: string[] = [];
			for ( const spec of specifiers ) {
				const local = freshName();
				declarators.push( `${local} = ${member( base, exportName( spec.local ) )}` );
				exports.push( `${local} as ${exportNameCode( exportName( spec.exported ) )}` );
			}
			if ( declarators.length > 0 ) {
				replacement += ` const ${declarators.join( ', ' )};`;
			}
			replacement += ` export { ${exports.join( ', ' )} };`;
			s.overwrite( node.start, node.end, replacement );
		} else if ( node.type === 'ExportAllDeclaration' ) {
			const source = node.source.value;
			if ( node.exportKind === 'type' || !isModule( source ) ) {
				continue;
			}
			if ( !node.exported ) {
				throw new Error(
					`\`export * from ${JSON.stringify( source )}\` is not supported: the names that ` +
					'a ResourceLoader module exports are only known at runtime. Export the names you ' +
					`need with \`export { … } from ${JSON.stringify( source )}\` instead.`
				);
			}
			const base = freshName();
			s.overwrite(
				node.start,
				node.end,
				`import ${base} from ${JSON.stringify( source )}; ` +
				`export { ${base} as ${exportNameCode( exportName( node.exported ) )} };`
			);
		}
	}

	new Visitor( {
		ImportExpression( node ) {
			const source = stringValue( node.source );
			if ( source !== undefined && isModule( source ) ) {
				s.appendLeft( node.start, '(' );
				s.appendRight( node.end, ').then((m) => m.default)' );
			}
		}
	} ).visit( program );

	if ( !s.hasChanged() ) {
		return null;
	}
	return {
		code: s.toString(),
		map: s.generateMap( { hires: 'boundary', source: id, includeContent: true } )
	};
}
