import { UseGuards } from '@nestjs/common';
import { Args, ID, Mutation, Resolver } from '@nestjs/graphql';
import { FeatureFlag } from '@gauzy/common';
import {
	FEATURE_GRAPHQL,
	FeatureFlagGuard,
	Idempotent,
	PermissionGuard,
	Permissions,
	TenantPermissionGuard
} from '@gauzy/core';
import { ORDER_PERMISSIONS } from '../order.permissions';
import { IOrderConfirmationDelivery, OrderConfirmationService } from './order-confirmation.service';
import { ORDER_FEATURE } from './order-feature';

/**
 * `OrderConfirmation` over GraphQL: the mirror of `POST /orders/:id/confirmation/send`, with the same service
 * method, the same grant and the same retry scope. A mutation states its retry key as `idempotencyKey`,
 * as the order mutations do, because one request may carry several mutations.
 *
 * Gated on the GraphQL endpoint and on `FEATURE_ORDER`, so a tenant with either off is refused the field as the
 * route answers `404`. A provider of `OrderConfirmationModule`, not one of `orderResolvers`: the order module, which
 * the worker hosts, never builds the confirmation.
 */
@Resolver()
@UseGuards(TenantPermissionGuard, PermissionGuard, FeatureFlagGuard)
@FeatureFlag(FEATURE_GRAPHQL)
@FeatureFlag(ORDER_FEATURE)
@Permissions(ORDER_PERMISSIONS.ORDERS_EDIT)
export class OrderConfirmationResolver {
	constructor(private readonly confirmationService: OrderConfirmationService) {}

	/**
	 * Sends a confirmed order's confirmation to its buyer again.
	 *
	 * @param id The order.
	 * @param email The address to send it to, when not the order's own.
	 * @returns Whether the email went, and where.
	 */
	@Idempotent({ scope: 'order.confirmation.send', required: false, resourceType: 'order' })
	@Mutation(() => Object, { name: 'sendOrderConfirmation' })
	async sendOrderConfirmation(
		@Args('id', { type: () => ID }) id: string,
		@Args('email', { type: () => String, nullable: true }) email?: string
	): Promise<IOrderConfirmationDelivery> {
		return this.confirmationService.send(id, email);
	}
}
