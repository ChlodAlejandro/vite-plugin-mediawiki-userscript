<template>
	<div id="codex-test-app">
		<h1>Welcome to Codex</h1>
		<p>
			This component will continue to load on all pages; check
			<code>main.ts</code>
			to stop this from happening.
		</p>
		<CdxButton
			action="progressive"
			weight="primary"
			@click="store.increment()">
			<!-- Click me! Count: {{ store.count }} -->
			{{ $i18n( "testscript-clickme", store.count ) }}
		</CdxButton>
		<CdxButton @click="openPanel">
			Open the lazy panel
		</CdxButton>
		<LazyPanel v-if="panelOpen"></LazyPanel>
	</div>
</template>

<script setup lang="ts">
import { defineAsyncComponent, ref } from 'vue';
import { CdxButton } from '@wikimedia/codex';
import { useCounterStore } from './stores/counter';
import { sharedState } from './shared';

// Built as a separate chunk with its own CSS, loaded on first use.
const LazyPanel = defineAsyncComponent( () => import( './LazyPanel.vue' ) );

const store = useCounterStore();
const panelOpen = ref( false );

function openPanel(): void {
	panelOpen.value = true;
	sharedState.panelOpens++;
}
</script>

<style scoped>
#codex-test-app {
    margin: 64px;
}
</style>
