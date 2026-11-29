import { ID } from './base-entity.model';

/**
 * One record of any record type: a core entity (`Task`, `OrganizationContact`, the `BaseEntityEnum` values) or a
 * type a plugin registers, named by its key.
 */
export interface IRecordRef {
	recordType: string;
	recordId: ID;
}
