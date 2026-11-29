module.exports = {
	extends: [
		'../.eslintrc.cjs',
		'wikimedia/client/es6',
		'wikimedia/mediawiki',
		'wikimedia/vue3/es6'
	],
	rules: {
		// Transpilation by TypeScript takes care of this.
		'es-x/no-optional-chaining': 'off',
		// Vite bundles dynamic imports into lazily loaded chunks.
		'es-x/no-dynamic-import': 'off'
	}
};
