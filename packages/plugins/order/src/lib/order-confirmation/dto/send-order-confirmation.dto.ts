import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsOptional, MaxLength } from 'class-validator';

/** Where an order's confirmation is sent again. */
export class SendOrderConfirmationDTO {
	@ApiPropertyOptional({
		type: () => String,
		description: "The address to send it to; the order's own when omitted."
	})
	@IsOptional()
	@IsEmail()
	@MaxLength(255)
	readonly email?: string;
}
