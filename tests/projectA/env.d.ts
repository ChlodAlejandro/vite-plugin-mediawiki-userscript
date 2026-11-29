/// <reference types="vite/client" />

// ResourceLoader module from MediaWiki core. Its module.exports is the default export.
declare module 'mediawiki.String' {
	interface MwString {
		byteLength( str: string ): number;
		charAt( string: string, offset: number, backwards?: boolean ): string;
	}
	const mwString: MwString;
	export default mwString;
	export const byteLength: MwString[ 'byteLength' ];
	export const charAt: MwString[ 'charAt' ];
}

// Only the lazily loaded panel uses this one, so the loader must not preload it.
declare module 'mediawiki.util' {
	export function getUrl( pageName?: string | null ): string;
}
