import { GauzyCorePlugin as Plugin } from '@gauzy/plugin';
import { InventoryValuationModule } from './inventory-valuation.module';
import { INVENTORY_VALUATION_FEATURES } from './inventory-valuation.features';

/**
 * Stock valuation: a value layer on every movement of the inventory plugin's stock ledger.
 *
 * It reaches the inventory plugin only through the ports that plugin declares, bound in the installation's
 * composition module, so `dependsOn` names the package rather than importing it. Every installation loads it,
 * and nothing changes for a tenant until `FEATURE_INVENTORY_VALUATION` is switched on.
 */
@Plugin({
	imports: [InventoryValuationModule],
	features: [...INVENTORY_VALUATION_FEATURES],
	dependsOn: ['@gauzy/plugin-inventory']
})
export class InventoryValuationPlugin {}
