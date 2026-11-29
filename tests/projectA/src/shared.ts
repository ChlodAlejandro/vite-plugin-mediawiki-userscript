// Exercises each import form that the plugin rewrites for ResourceLoader modules.
import * as Vue from 'vue';
import mwString, { byteLength, charAt as mwCharAt } from 'mediawiki.String';
import './shared.css';

export { computed as sharedComputed } from 'vue';
export { default as mwStringModule } from 'mediawiki.String';

// Plain reactive state shared by the entry and the lazily loaded panel.
export const sharedState = Vue.reactive( {
	panelOpens: 0
} );

export function describeLength( text: string ): string {
	// Default and named imports of the same module refer to the same function.
	const length = byteLength( text );
	if ( length !== mwString.byteLength( text ) ) {
		throw new Error( 'mediawiki.String imports disagree' );
	}
	return `${ mwCharAt( text, 0 ) }… is ${ length } bytes long`;
}
