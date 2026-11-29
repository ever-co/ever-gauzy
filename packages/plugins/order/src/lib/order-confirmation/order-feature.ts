import { FeatureEnum } from '@gauzy/contracts';

/** The code every order route and field is gated on, as the platform feature enum the guard reads. */
export const ORDER_FEATURE = 'FEATURE_ORDER' as unknown as FeatureEnum;
