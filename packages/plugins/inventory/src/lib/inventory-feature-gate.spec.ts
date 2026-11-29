/**
 * `FEATURE_INVENTORY` gates every inventory route, and a tenant holding inventory data keeps its routes.
 */
import { Type } from '@nestjs/common';
import { MODULE_METADATA } from '@nestjs/common/constants';
import { FeatureModule } from '@gauzy/core';
import { ChannelWarehouseController } from './channel-warehouse/channel-warehouse.controller';
import { ChannelWarehouseModule } from './channel-warehouse/channel-warehouse.module';
import { StockAdjustmentController } from './stock-adjustment/stock-adjustment.controller';
import { StockAdjustmentModule } from './stock-adjustment/stock-adjustment.module';
import { StockAlertController } from './stock-alert/stock-alert.controller';
import { StockAlertModule } from './stock-alert/stock-alert.module';
import { StockCountController } from './stock-count/stock-count.controller';
import { StockCountModule } from './stock-count/stock-count.module';
import { StockCountLineController } from './stock-count-line/stock-count-line.controller';
import { StockCountLineModule } from './stock-count-line/stock-count-line.module';
import { StockLevelController } from './stock-level/stock-level.controller';
import { StockLevelModule } from './stock-level/stock-level.module';
import { StockMovementController } from './stock-movement/stock-movement.controller';
import { StockMovementModule } from './stock-movement/stock-movement.module';
import { StockReservationController } from './stock-reservation/stock-reservation.controller';
import { StockReservationModule } from './stock-reservation/stock-reservation.module';
import { StockTransferController } from './stock-transfer/stock-transfer.controller';
import { StockTransferModule } from './stock-transfer/stock-transfer.module';
import { StockTransferLineController } from './stock-transfer-line/stock-transfer-line.controller';
import { StockTransferLineModule } from './stock-transfer-line/stock-transfer-line.module';

/** Every inventory controller, with the module that hosts it. */
const HOSTED_CONTROLLERS: Array<[Type<unknown>, Type<unknown>]> = [
	[StockLevelController, StockLevelModule],
	[StockMovementController, StockMovementModule],
	[StockAdjustmentController, StockAdjustmentModule],
	[StockAlertController, StockAlertModule],
	[StockCountController, StockCountModule],
	[StockCountLineController, StockCountLineModule],
	[StockReservationController, StockReservationModule],
	[StockTransferController, StockTransferModule],
	[StockTransferLineController, StockTransferLineModule],
	[ChannelWarehouseController, ChannelWarehouseModule]
];

const CONTROLLERS = HOSTED_CONTROLLERS.map(([controller, module]) => [controller.name, controller, module] as const);

describe.each(CONTROLLERS)('%s', (_name, controller, module) => {
	it('is hosted by a module that imports the feature module the guard reads', () => {
		expect(Reflect.getMetadata(MODULE_METADATA.CONTROLLERS, module)).toContain(controller);
		expect(Reflect.getMetadata(MODULE_METADATA.IMPORTS, module)).toContain(FeatureModule);
	});
});
