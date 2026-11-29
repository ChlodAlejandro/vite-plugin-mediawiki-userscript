// Checks the build output of tests/projectA. Run `npm run build` and
// `npm run -w tests/projectA build` first; `npm test` does both.
/* eslint-disable security/detect-non-literal-fs-filename */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'acorn';

const dist = join( dirname( fileURLToPath( import.meta.url ) ), 'projectA', 'dist' );
const LOADER = 'plugin-test.js';
// Used by the entry or the shared chunk, so the loader preloads them.
const STARTUP_RL_MODULES = [ 'vue', 'pinia', '@wikimedia/codex', 'mediawiki.String' ];
// Used only by the lazily loaded panel.
const LAZY_RL_MODULES = [ 'mediawiki.util' ];
const RL_MODULES = [ ...STARTUP_RL_MODULES, ...LAZY_RL_MODULES ];

function listFiles( dir ) {
	return readdirSync( dir, { withFileTypes: true } ).flatMap( ( dirent ) => {
		const path = join( dir, dirent.name );
		return dirent.isDirectory() ? listFiles( path ) : [ relative( dist, path ) ];
	} );
}

function read( file ) {
	return readFileSync( join( dist, file ), 'utf8' );
}

/**
 * Collect the module specifiers of every import, export-from and import() in a program.
 *
 * @param {Object} node An acorn AST node
 * @param {string[]} [specifiers]
 * @return {string[]}
 */
function moduleSpecifiers( node, specifiers = [] ) {
	if ( !node || typeof node.type !== 'string' ) {
		return specifiers;
	}
	if (
		[ 'ImportDeclaration', 'ExportNamedDeclaration', 'ExportAllDeclaration', 'ImportExpression' ]
			.includes( node.type ) &&
		node.source
	) {
		const source = node.source;
		if ( source.type === 'Literal' ) {
			specifiers.push( source.value );
		} else if ( source.type === 'TemplateLiteral' && source.expressions.length === 0 ) {
			specifiers.push( source.quasis[ 0 ].value.cooked );
		} else {
			specifiers.push( '<computed>' );
		}
	}
	for ( const value of Object.values( node ) ) {
		for ( const child of Array.isArray( value ) ? value : [ value ] ) {
			if ( child && typeof child === 'object' ) {
				moduleSpecifiers( child, specifiers );
			}
		}
	}
	return specifiers;
}

const files = listFiles( dist );
const manifest = JSON.parse( read( '.vite/manifest.json' ) );
const entry = manifest[ 'src/main.ts' ];
const lazy = manifest[ 'src/LazyPanel.vue' ];
const loader = read( LOADER );
const chunks = files.filter( ( file ) => file.endsWith( '.js' ) && file !== LOADER );

test( 'emits only ES module chunks, CSS, source maps, the manifest and the loader', () => {
	for ( const file of files ) {
		assert.match( file, /^(?:plugin-test\.js|[\w-]+\.js(?:\.map)?|assets\/[\w-]+\.css|\.vite\/manifest\.json)$/, file );
	}
	for ( const chunk of chunks ) {
		const code = read( chunk );
		assert.doesNotThrow(
			() => parse( code, { ecmaVersion: 'latest', sourceType: 'module' } ),
			`${chunk} is not an ES module`
		);
		assert.doesNotMatch( code, /\bmodule\.exports\b|\bexports\.\w+\s*=/, `${chunk} looks like CommonJS` );
	}
} );

test( 'imports nothing but relative chunks', () => {
	for ( const chunk of chunks ) {
		const ast = parse( read( chunk ), { ecmaVersion: 'latest', sourceType: 'module' } );
		for ( const specifier of moduleSpecifiers( ast ) ) {
			assert.match( specifier, /^\.\.?\//, `${chunk} imports ${specifier}` );
			assert.ok( !RL_MODULES.includes( specifier ), `${chunk} imports ${specifier} by name` );
		}
	}
} );

test( 'has no relative require()', () => {
	for ( const chunk of [ ...chunks, LOADER ] ) {
		assert.doesNotMatch( read( chunk ), /\brequire\s*\(\s*["'`]\.{1,2}\//, chunk );
	}
} );

test( 'loads ResourceLoader modules through mw.loader.using', () => {
	const code = chunks.map( read ).join( '\n' );
	for ( const name of RL_MODULES ) {
		assert.ok(
			code.includes( `await mw.loader.using(\`${name}\`)` ),
			`no mw.loader.using for ${name}`
		);
	}
} );

test( 'emits a loader that preloads the startup modules and imports the entry chunk', () => {
	assert.doesNotThrow( () => parse( loader, { ecmaVersion: 'latest', sourceType: 'script' } ) );
	assert.equal(
		loader,
		'// <nowiki>\n' +
		`mw.loader.load(${ JSON.stringify( STARTUP_RL_MODULES ) });\n` +
		`import("http://localhost:4173/${ entry.file }");\n` +
		'// </nowiki>\n'
	);
} );

test( 'modules that only the lazy chunk uses are not preloaded', () => {
	for ( const name of LAZY_RL_MODULES ) {
		assert.ok( !loader.includes( name ), `the loader preloads ${ name }` );
		assert.ok( read( lazy.file ).includes( `await mw.loader.using(\`${ name }\`)` ) );
	}
} );

function cssLoads( file ) {
	return [ ...read( file ).matchAll( /mw\.loader\.load\(new URL\(["'`]([^"'`]+)["'`],import\.meta\.url\)\.href,["'`]text\/css["'`]\)/g ) ]
		.map( ( match ) => match[ 1 ] );
}

test( 'chunks that run at startup load their own CSS', () => {
	assert.equal( entry.css.length, 1 );
	assert.deepEqual( cssLoads( entry.file ), [ `./${ entry.css[ 0 ] }` ] );
	assert.ok( !loader.includes( '.css' ), 'the loader loads CSS' );
	const shared = manifest[ entry.imports[ 0 ] ];
	assert.equal( shared.css.length, 1 );
	assert.deepEqual( cssLoads( shared.file ), [ `./${ shared.css[ 0 ] }` ] );
	assert.match( read( shared.css[ 0 ] ), /\.projecta-shared\{/ );
} );

test( 'the lazy chunk\'s CSS is separate, and loaded by Vite\'s preload helper', () => {
	assert.equal( lazy.css.length, 1 );
	assert.notEqual( entry.css[ 0 ], lazy.css[ 0 ] );
	assert.match( read( lazy.css[ 0 ] ), /\.projecta-lazy-panel\{/ );
	assert.doesNotMatch( read( entry.css[ 0 ] ), /projecta-lazy-panel/ );
	assert.deepEqual( cssLoads( lazy.file ), [] );
	// Vite's preload helper adds the lazy chunk's CSS before the chunk runs.
	assert.ok( read( entry.file ).includes( `"./${ lazy.css[ 0 ] }"` ) );
} );

test( 'the lazy chunk shares the store with the entry', () => {
	assert.ok( lazy.isDynamicEntry );
	assert.ok( entry.dynamicImports.includes( 'src/LazyPanel.vue' ) );
	const sharedChunks = lazy.imports.filter( ( key ) => entry.imports.includes( key ) );
	assert.ok( sharedChunks.length > 0, 'the lazy chunk and the entry share no chunk' );
	const storeDefinitions = chunks.filter( ( chunk ) => /["'`]projecta-counter["'`]/.test( read( chunk ) ) );
	assert.deepEqual( storeDefinitions, sharedChunks.map( ( key ) => manifest[ key ].file ) );
} );
