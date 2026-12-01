import { Component, OnChanges, OnInit, Output, EventEmitter, Input, ChangeDetectionStrategy } from '@angular/core';
import {
	AbstractControl,
	UntypedFormBuilder,
	FormControl,
	FormGroup,
	ValidationErrors,
	ValidatorFn,
	Validators
} from '@angular/forms';
import { filter, tap } from 'rxjs/operators';
import { UntilDestroy, untilDestroyed } from '@ngneat/until-destroy';
import {
	IEmployee,
	IOrganization,
	IImageAsset,
	IOrganizationProject,
	IOrganizationTeam,
	IOrganizationTeamUpdateInput,
	ITag,
	PermissionsEnum
} from '@gauzy/contracts';
import { distinctUntilChange, getPlaceholderProfileImageUrl, isNotEmpty } from '@gauzy/ui-core/common';
import { environment } from '@gauzy/ui-config';
import { Store, ToastrService } from '@gauzy/ui-core/core';

/** What only the edit form changes: the API stores all of these on an update, but not on a create. */
type TeamDetails = Pick<
	IOrganizationTeamUpdateInput,
	| 'prefix'
	| 'teamSize'
	| 'color'
	| 'emoji'
	| 'defaultProjectId'
	| 'public'
	| 'shareProfileView'
	| 'requirePlanToTrack'
>;

const HEX_COLOR = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;

/** One emoji: a flag, a keycap, or a pictograph with its modifiers, possibly joined with others (a family). */
const SINGLE_EMOJI =
	/^(?:\p{Regional_Indicator}{2}|[0-9#*]\uFE0F?\u20E3|\p{Extended_Pictographic}[\p{Emoji_Modifier}\uFE0F]*(?:\u200D\p{Extended_Pictographic}[\p{Emoji_Modifier}\uFE0F]*)*)$/u;

/**
 * Accepts a value that matches, or none. A value the team was loaded with (the control still pristine) is left
 * alone, whatever it is: the team's other fields must stay editable.
 */
function matchesWhenChanged(pattern: RegExp): ValidatorFn {
	return ({ pristine, value }: AbstractControl): ValidationErrors | null => {
		const text = (value ?? '').trim();
		return pristine || !text || pattern.test(text) ? null : { pattern: true };
	};
}

@UntilDestroy({ checkProperties: true })
@Component({
    selector: 'ga-teams-mutation',
    templateUrl: './teams-mutation.component.html',
    styleUrls: ['./teams-mutation.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false
})
export class TeamsMutationComponent implements OnChanges, OnInit {
	@Input() employees: IEmployee[] = [];
	@Input() projects: IOrganizationProject[] = [];
	@Input() team?: IOrganizationTeam;
	@Output() canceled = new EventEmitter();
	@Output() addOrEditTeam = new EventEmitter();

	public organization: IOrganization;
	public imageUrl: string;
	/** The projects offered as the team's default one. */
	public defaultProjectOptions: IOrganizationProject[] = [];
	/** The details the team was loaded with, to send only what changed. */
	private loadedDetails: TeamDetails = {};
	/*
	 * Team Mutation Form
	 */
	public form: FormGroup = TeamsMutationComponent.buildForm(this.fb);
	static buildForm(fb: UntypedFormBuilder): FormGroup {
		const form = fb.group({
			name: [null, Validators.required],
			memberIds: [[], Validators.required],
			managerIds: [[]],
			projects: [[]],
			tags: [[]],
			imageUrl: [{ value: null, disabled: true }],
			imageId: [],
			details: fb.group({
				prefix: [null],
				teamSize: [null],
				color: [null, matchesWhenChanged(HEX_COLOR)],
				emoji: [null, matchesWhenChanged(SINGLE_EMOJI)],
				defaultProjectId: [null],
				public: [false],
				shareProfileView: [true],
				requirePlanToTrack: [false]
			})
		});
		return form;
	}

	constructor(
		private readonly fb: UntypedFormBuilder,
		private readonly store: Store,
		private readonly toastrService: ToastrService
	) {}

	/** The color in the form, when it is one the picker and the swatch can show. */
	get color(): string {
		const color = (this.form.get('details.color').value ?? '').trim();
		return HEX_COLOR.test(color) ? color : '';
	}

	ngOnChanges(): void {
		this.setDefaultProjectOptions();
	}

	ngOnInit() {
		this.store.selectedOrganization$
			.pipe(
				distinctUntilChange(),
				filter((organization: IOrganization) => !!organization),
				tap((organization: IOrganization) => (this.organization = organization)),
				tap(() => this.patchFormValue()),
				untilDestroyed(this)
			)
			.subscribe();
	}

	ngAfterViewInit(): void {
		const members = <FormControl>this.form.get('memberIds');
		const managers = <FormControl>this.form.get('managerIds');

		managers.valueChanges.subscribe((value) => {
			if (isNotEmpty(value)) {
				members.setValidators(null);
			} else {
				members.setValidators([Validators.required]);
			}
			members.updateValueAndValidity();
		});

		// Set the default manager if the user is an employee and does not have the CHANGE_SELECTED_EMPLOYEE permission
		this.setDefaultManagerIfEmployee();
	}

	/**
	 * Automatically sets the current user as a manager if they are an employee
	 * and do NOT have the CHANGE_SELECTED_EMPLOYEE permission.
	 */
	setDefaultManagerIfEmployee(): void {
		// Exit early if the user can change the selected employee
		if (this.store.hasPermission(PermissionsEnum.CHANGE_SELECTED_EMPLOYEE)) {
			return;
		}

		this.store.user$
			.pipe(
				filter((user) => !!user?.employee),
				tap(({ employee }) => {
					const managers = <FormControl>this.form.get('managerIds');
					if (managers) {
						managers.patchValue([employee.id]);
						managers.updateValueAndValidity();
					}
				}),
				untilDestroyed(this)
			)
			.subscribe();
	}

	/**
	 * Set Form Values based on an existing team.
	 */
	patchFormValue() {
		// Check if there is a valid team
		if (this.team) {
			// Extract employee and manager IDs from the team
			const selectedManagers = [...new Set(this.team.managers.map((manager) => manager.id))];

			const selectedEmployees = [
				...new Set(
					this.team.members
						.filter((member) => !selectedManagers.includes(member.id))
						.map((member) => member.id)
				)
			];

			// Patch form values with team information
			this.form.patchValue({
				name: this.team.name,
				tags: this.team.tags,
				memberIds: selectedEmployees,
				managerIds: selectedManagers,
				imageUrl: this.team.image?.fullUrl,
				imageId: this.team.image?.id,
				projects: this.team.projects.map((project: IOrganizationProject) => project.id)
			});

			this.loadedDetails = {
				prefix: this.team.prefix ?? null,
				teamSize: this.team.teamSize ?? null,
				color: this.team.color ?? null,
				emoji: this.team.emoji ?? null,
				defaultProjectId: this.team.defaultProjectId ?? null,
				public: !!this.team.public,
				shareProfileView: this.team.shareProfileView !== false,
				requirePlanToTrack: !!this.team.requirePlanToTrack
			};
			this.form.get('details').patchValue(this.loadedDetails);
		}
	}

	/**
	 * Add or edit teams based on the form values.
	 * Emits an event with the team information.
	 */
	addOrEditTeams() {
		// Check if there is a valid organization
		if (!this.organization) {
			return;
		}

		// Extract organizationId and tenantId from the organization and user store
		const { id: organizationId } = this.organization;
		const { tenantId } = this.store.user;

		const { details, projects, ...value } = this.form.value;

		// Prepare team information and emit the event
		this.addOrEditTeam.emit({
			...value, // Include form values
			...(this.team ? this.changedDetails(details) : {}),
			projects: projects.map((id: string) => this.projects.find((p) => p.id === id)).filter((p) => !!p), // Map project IDs to projects and filter out null values
			organizationId,
			tenantId
		});
	}

	/**
	 * The details that differ from the ones the team was loaded with. The others are left out of the update: a team
	 * with no prefix of its own is loaded with one made from its name, which must not be saved as if it was chosen.
	 */
	private changedDetails(details: TeamDetails): Partial<TeamDetails> {
		const changed = Object.entries(details)
			.map(([key, value]) => [key, typeof value === 'string' ? value.trim() || null : (value ?? null)] as const)
			.filter(([key, value]) => value !== this.loadedDetails[key as keyof TeamDetails]);
		return Object.fromEntries(changed) as Partial<TeamDetails>;
	}

	/** The organization's projects, and the team's default one when it is no longer among them (archived). */
	private setDefaultProjectOptions(): void {
		const projects = this.projects ?? [];
		const defaultProjectId = this.team?.defaultProjectId;
		const isListed = !defaultProjectId || projects.some(({ id }) => id === defaultProjectId);
		const unlisted = isListed ? undefined : this.team.projects?.find(({ id }) => id === defaultProjectId);

		this.defaultProjectOptions = unlisted ? [unlisted, ...projects] : projects;
	}

	/**
	 * On Picked Color Handler
	 *
	 * @param color
	 */
	onColorPicked(color: string) {
		const control = this.form.get('details.color');
		// The picker also reports the color it opens with: only another one is a change.
		if (color && color.toLowerCase() !== (control.value ?? '').toLowerCase()) {
			control.markAsDirty();
			control.setValue(color);
		}
	}

	/**
	 * On Selected Members Handler
	 *
	 * @param members
	 */
	onMembersSelected(members: string[]) {
		this.form.get('memberIds').setValue(members);
		this.form.get('memberIds').updateValueAndValidity();
	}

	/**
	 * On Selected Managers Handler
	 *
	 * @param managers
	 */
	onManagersSelected(managers: string[]) {
		this.form.get('managerIds').setValue(managers);
		this.form.get('managerIds').updateValueAndValidity();
	}

	/**
	 * On Selected Projects Handler
	 *
	 * @param projects
	 */
	onProjectsSelected(projects: IOrganizationProject[]) {
		this.form.get('projects').setValue(projects);
		this.form.get('projects').updateValueAndValidity();
	}

	cancel() {
		this.canceled.emit();
	}

	/**
	 * On Selected Tags Handler
	 *
	 * @param tags
	 */
	selectedTagsEvent(tags: ITag[]) {
		this.form.get('tags').setValue(tags);
		this.form.get('tags').updateValueAndValidity();
	}

	/**
	 *
	 * @param image
	 */
	updateImageAsset(image: IImageAsset) {
		try {
			if (image && image.id) {
				this.form.get('imageId').setValue(image.id);
				this.form.get('imageUrl').setValue(image.fullUrl);
			} else {
				this.form.get('imageUrl').setValue(getPlaceholderProfileImageUrl(environment.API_BASE_URL));
			}
			this.form.updateValueAndValidity();
		} catch (error) {
			console.log("Error while updating team's avatars");
			this.handleImageUploadError(error);
		}
	}

	/**
	 *
	 * @param error
	 */
	handleImageUploadError(error: any) {
		this.toastrService.danger(error);
	}
}
