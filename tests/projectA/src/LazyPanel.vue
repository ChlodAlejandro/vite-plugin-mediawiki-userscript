<template>
	<div class="projecta-lazy-panel">
		<p>
			Lazily loaded panel. Count: {{ store.count }}, double: {{ store.double }},
			panel opens: {{ sharedState.panelOpens }}.
		</p>
		<p>{{ length }}</p>
		<p><a :href="helpUrl">Help</a></p>
		<CdxButton @click="store.increment()">
			Increment from the panel
		</CdxButton>
	</div>
</template>

<script setup lang="ts">
import { CdxButton } from '@wikimedia/codex';
import { getUrl } from 'mediawiki.util';
import { useCounterStore } from './stores/counter';
import { describeLength, sharedComputed, sharedState } from './shared';

const store = useCounterStore();
const helpUrl = getUrl( 'Help:Contents' );
const length = sharedComputed( () => describeLength( `Count ${ store.count }` ) );
</script>

<style>
.projecta-lazy-panel {
	border: 1px solid #a2a9b1;
	padding: 8px;
}
</style>
