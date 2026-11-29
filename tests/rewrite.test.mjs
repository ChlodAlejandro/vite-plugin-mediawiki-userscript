// Unit tests for the ResourceLoader import rewrite. Run `npm run build` first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rewriteModuleImports } from '../dist/rewrite.js';

const isModule = ( source ) => [ 'vue', 'mediawiki.String' ].includes( source );
const rewrite = ( code ) => rewriteModuleImports( code, '/src/test.js', isModule )?.code ?? null;

test( 'leaves default and side-effect imports alone', () => {
	assert.equal( rewrite( "import Vue from 'vue';\nimport 'vue';\n" ), null );
} );

test( 'leaves other modules alone', () => {
	assert.equal( rewrite( "import { ref } from './vue.js';\nexport * from 'pinia';\n" ), null );
} );

test( 'rewrites named imports to destructuring', () => {
	assert.equal(
		rewrite( "import { ref, computed as c, 'x-y' as xy } from 'vue';" ),
		'import __mw_module0 from "vue"; const { ref, computed: c, "x-y": xy } = __mw_module0;'
	);
} );

test( 'reuses the default import for named imports', () => {
	assert.equal(
		rewrite( "import mwString, { byteLength, default as again } from 'mediawiki.String';" ),
		'import mwString from "mediawiki.String"; const again = mwString, { byteLength } = mwString;'
	);
} );

test( 'rewrites namespace imports to default imports', () => {
	assert.equal( rewrite( "import * as Vue from 'vue';" ), 'import Vue from "vue";' );
	assert.equal(
		rewrite( "import V, * as Vue from 'vue';" ),
		'import V from "vue"; const Vue = V;'
	);
} );

test( 'rewrites re-exports', () => {
	assert.equal(
		rewrite( "export { ref, computed as c, default as d } from 'vue';" ),
		'import __mw_module0 from "vue"; ' +
		'const __mw_module1 = __mw_module0.ref, __mw_module2 = __mw_module0.computed, ' +
		'__mw_module3 = __mw_module0; ' +
		'export { __mw_module1 as ref, __mw_module2 as c, __mw_module3 as d };'
	);
	assert.equal(
		rewrite( "export * as Vue from 'vue';" ),
		'import __mw_module0 from "vue"; export { __mw_module0 as Vue };'
	);
} );

test( 'rejects export * from a ResourceLoader module', () => {
	assert.throws( () => rewrite( "export * from 'vue';" ), /export \* from "vue"/ );
} );

test( 'unwraps the default export of dynamic imports', () => {
	assert.equal(
		rewrite( "const Vue = await import('vue');" ),
		"const Vue = await (import('vue')).then((m) => m.default);"
	);
} );

test( 'avoids names that the module already uses', () => {
	assert.equal(
		rewrite( "import { ref } from 'vue';\nconst __mw_module0 = 1;" ),
		'import __mw_module1 from "vue"; const { ref } = __mw_module1;\nconst __mw_module0 = 1;'
	);
} );

test( 'produces a source map', () => {
	const result = rewriteModuleImports( "import { ref } from 'vue';\nref(1);\n", '/src/test.js', isModule );
	assert.deepEqual( result.map.sources, [ '/src/test.js' ] );
} );
