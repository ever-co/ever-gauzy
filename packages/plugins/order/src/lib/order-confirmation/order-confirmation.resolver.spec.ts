/**
 * `sendOrderConfirmation`, the GraphQL mirror of `POST /orders/:id/confirmation/send`.
 *
 * The gate is decided by the kernel's real `FeatureFlagGuard` over a GraphQL execution context, the feature
 * resolution and the service are doubles. The resolver is loaded over the real kernel barrel, as the order
 * feature-gate spec loads the order resolvers.
 */
import { NotFoundException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { Reflector } from '@nestjs/core';
import { print } from 'graphql';
import { FEATURE_METADATA, PERMISSIONS_METADATA } from '@gauzy/constants';
import { featureFlagsOf } from '@gauzy/common';
import { FEATURE_GRAPHQL, FeatureFlagGuard, PermissionGuard, TenantPermissionGuard } from '@gauzy/core';
import { orderResolvers } from '../graphql';
import { orderSchemaExtensions } from '../graphql/schema-extensions';
import { ORDER_PERMISSIONS } from '../order.permissions';
import { OrderConfirmationModule } from './order-confirmation.module';
import { OrderConfirmationResolver } from './order-confirmation.resolver';

const ORDER_FEATURE_CODE = 'FEATURE_ORDER';

const FIELD = 'sendOrderConfirmation';

/** What a tenant's toggles answer, by code; a code not listed is off. */
let toggles: Record<string, boolean> = {};

const featureService = {
	isFeatureEnabled: jest.fn(async (code: string) => toggles[code] === true)
};

const cachedFlags = new Map<string, unknown>();

const cacheManager = {
	get: async (key: string) => cachedFlags.get(key),
	set: async (key: string, value: unknown) => {
		cachedFlags.set(key, value);
	},
	del: async (key: string) => {
		cachedFlags.delete(key);
	}
};

function setToggles(next: Record<string, boolean>): void {
	toggles = next;
	cachedFlags.clear();
}

/** A GraphQL execution context for the mutation: its fourth argument is the field's resolve info. */
function graphqlContext() {
	const resolveInfo = { fieldName: FIELD };
	const args = [undefined, undefined, undefined, resolveInfo];

	return {
		getType: () => 'graphql',
		getClass: () => OrderConfirmationResolver,
		getHandler: () => OrderConfirmationResolver.prototype.sendOrderConfirmation,
		getArgByIndex: (index: number) => args[index]
	} as never;
}

describe('sendOrderConfirmation over GraphQL', () => {
	const guard = new FeatureFlagGuard(cacheManager as never, new Reflector(), featureService as never);

	it('is refused with the GraphQL endpoint or FEATURE_ORDER off, and served with both on', async () => {
		setToggles({ [FEATURE_GRAPHQL]: true });
		await expect(guard.canActivate(graphqlContext())).rejects.toThrow(
			new NotFoundException(`Cannot query field ${FIELD}`)
		);

		setToggles({ [ORDER_FEATURE_CODE]: true });
		await expect(guard.canActivate(graphqlContext())).rejects.toThrow(
			new NotFoundException(`Cannot query field ${FIELD}`)
		);

		setToggles({ [FEATURE_GRAPHQL]: true, [ORDER_FEATURE_CODE]: true });
		await expect(guard.canActivate(graphqlContext())).resolves.toBe(true);
	});

	it('answers what the service answers, for the address the mutation names', async () => {
		const send = jest.fn(async () => ({ sent: true, recipient: 'accounts@acme.test' }));
		const resolver = new OrderConfirmationResolver({ send } as never);

		await expect(resolver.sendOrderConfirmation('order-1', 'accounts@acme.test')).resolves.toEqual({
			sent: true,
			recipient: 'accounts@acme.test'
		});
		expect(send).toHaveBeenCalledWith('order-1', 'accounts@acme.test');
	});

	it('states the route’s guards, codes and grant', () => {
		expect(featureFlagsOf(Reflect.getOwnMetadata(FEATURE_METADATA, OrderConfirmationResolver))).toEqual([
			FEATURE_GRAPHQL,
			ORDER_FEATURE_CODE
		]);
		expect(Reflect.getMetadata(GUARDS_METADATA, OrderConfirmationResolver)).toEqual([
			TenantPermissionGuard,
			PermissionGuard,
			FeatureFlagGuard
		]);
		expect(Reflect.getMetadata(PERMISSIONS_METADATA, OrderConfirmationResolver)).toEqual([
			ORDER_PERMISSIONS.ORDERS_EDIT
		]);
	});

	it('is declared in the order schema, and resolved only where the confirmation module is built', () => {
		const schema = print(orderSchemaExtensions);

		expect(schema).toContain(
			'sendOrderConfirmation(id: ID!, email: String, idempotencyKey: String): OrderConfirmationDelivery!'
		);
		expect(schema).toContain('type OrderConfirmationDelivery {');
		expect(Reflect.getMetadata('providers', OrderConfirmationModule)).toContain(OrderConfirmationResolver);
		expect(orderResolvers).not.toContain(OrderConfirmationResolver);
	});
});
