import type { createApp } from 'vue';

// `vue` re-exports `@vue/runtime-dom`, and TypeScript only picks up new exports
// on the module that declares them.
declare module '@vue/runtime-dom' {
	// Added by MediaWiki's build of Vue.
	export const createMwApp: typeof createApp;
}

declare module 'vue' {
	interface ComponentCustomProperties {
		// eslint-disable-next-line no-unused-vars
		$i18n: ( key: string, ...params: unknown[] ) => string;
	}
}
