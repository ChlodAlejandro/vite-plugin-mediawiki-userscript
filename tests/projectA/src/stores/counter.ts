import { defineStore } from 'pinia';
import { computed, ref } from 'vue';

// Used by the entry and by the lazily loaded panel, so both must share one instance.
export const useCounterStore = defineStore( 'projecta-counter', () => {
	const count = ref( 0 );
	const double = computed( () => count.value * 2 );

	function increment(): void {
		count.value++;
	}

	return { count, double, increment };
} );
