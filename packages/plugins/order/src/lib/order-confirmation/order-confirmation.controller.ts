import { Body, Controller, HttpCode, HttpStatus, Param, Post, UseGuards } from '@nestjs/common';
import { ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { FeatureFlag } from '@gauzy/common';
import { ID } from '@gauzy/contracts';
import {
	FeatureFlagGuard,
	Idempotent,
	PermissionGuard,
	Permissions,
	TenantPermissionGuard,
	UUIDValidationPipe,
	UseValidationPipe
} from '@gauzy/core';
import { ORDER_PERMISSIONS } from '../order.permissions';
import { SendOrderConfirmationDTO } from './dto';
import { IOrderConfirmationDelivery, OrderConfirmationService } from './order-confirmation.service';
import { ORDER_FEATURE } from './order-feature';

/**
 * Sends an order's confirmation to its buyer again.
 *
 * A controller of its own beside the order controller, under the same path and the same guards: the route answers
 * `404` while `FEATURE_ORDER` is off for the tenant, and requires `ORDERS_EDIT`.
 */
@ApiTags('Order')
@UseGuards(TenantPermissionGuard, PermissionGuard, FeatureFlagGuard)
@FeatureFlag(ORDER_FEATURE)
@Permissions(ORDER_PERMISSIONS.ORDERS_EDIT)
@Controller('/orders')
export class OrderConfirmationController {
	constructor(private readonly confirmationService: OrderConfirmationService) {}

	/**
	 * Emails a confirmed order's confirmation to the order's address, or to the one the body names.
	 *
	 * @param id The order.
	 * @param body The address to send it to, when not the order's own.
	 * @returns Whether the email went, and where.
	 */
	@ApiOperation({ summary: "Send an order's confirmation to its buyer again" })
	@ApiResponse({ status: HttpStatus.OK, description: '`sent` says whether the email went, and `recipient` where' })
	@ApiResponse({ status: HttpStatus.CONFLICT, description: 'The order is not confirmed, being worked or completed' })
	@ApiResponse({ status: HttpStatus.NOT_FOUND, description: 'No such order of the tenant' })
	@Idempotent({ scope: 'order.confirmation.send', required: false, resourceType: 'order' })
	@Post(':id/confirmation/send')
	@HttpCode(HttpStatus.OK)
	@UseValidationPipe({ transform: true, whitelist: true })
	async send(
		@Param('id', UUIDValidationPipe) id: ID,
		@Body() body: SendOrderConfirmationDTO
	): Promise<IOrderConfirmationDelivery> {
		return this.confirmationService.send(id, body?.email);
	}
}
