import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NbButtonModule } from '@nebular/theme';
import { TranslatePipe } from '@ngx-translate/core';
import { browserStorage } from './browser-storage';
import { dismissNotice, noticeAction, noticeText, readDismissals, shouldShowNotice } from './licence.logic';
import { EverConnectLicenceService } from './licence.service';

/**
 * The one licence suggestion of the admin area, a strip above the page for owners and administrators of
 * a self-hosted installation:
 *
 * - more members than the licence covers: "You have 27 members. Your licence covers 25. Add 2 members:
 *   $5 per member per month." with "Add members" (app.ever.co);
 * - more than 25 members and no licence: "You have 31 members. Free under AGPL. Running it for your
 *   business? A licence covers 25 members, and $5 per additional member per month." with "See licences";
 * - at or under the number: nothing.
 *
 * Dismiss hides it for this person in this browser for at least 30 days, and it comes back only if the
 * gap has grown since. It is a suggestion: it covers nothing, opens nothing by itself and blocks nothing.
 */
@Component({
	selector: 'ngx-ever-connect-members-notice',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [NbButtonModule, TranslatePipe],
	template: `
		@if (view(); as notice) {
			<div class="members-notice" role="status" aria-live="polite" data-test="members-notice">
				<p class="notice-text" data-test="members-notice-text">
					{{ notice.text.key | translate: notice.text.params }}
				</p>
				<div class="notice-actions">
					<a
						nbButton
						size="tiny"
						status="primary"
						[href]="notice.action.url"
						target="_blank"
						rel="noopener noreferrer"
						data-test="members-notice-action"
						>{{ notice.action.label | translate }}</a
					>
					<button
						nbButton
						ghost
						size="tiny"
						type="button"
						data-test="members-notice-dismiss"
						(click)="dismiss()"
					>
						{{ 'EVER_CONNECT.MEMBERS_NOTICE.DISMISS' | translate }}
					</button>
				</div>
			</div>
		}
	`,
	styles: [
		`
			:host {
				display: block;
			}
			.members-notice {
				display: flex;
				flex-wrap: wrap;
				align-items: center;
				justify-content: space-between;
				gap: 0.25rem 0.75rem;
				margin-bottom: 0.75rem;
				padding: 0.375rem 0.75rem;
				border: 1px solid var(--border-basic-color-4, #e4e9f2);
				border-radius: 0.375rem;
				background: var(--background-basic-color-2, #f7f9fc);
				color: var(--text-basic-color);
				font-size: 0.75rem;
				line-height: 1.125rem;
			}
			.notice-text {
				margin: 0;
				flex: 1 1 18rem;
				font-size: inherit;
				line-height: inherit;
				font-variant-numeric: tabular-nums;
			}
			.notice-actions {
				display: flex;
				flex-wrap: wrap;
				align-items: center;
				gap: 0.375rem;
			}
		`
	]
})
export class MembersNoticeComponent {
	private readonly licence = inject(EverConnectLicenceService);
	private readonly current = toSignal(this.licence.summary$, { initialValue: null });
	/**
	 * The person who dismissed the strip on this page: it leaves at once, also in a browser that keeps
	 * nothing (there it is back when the page is loaded again).
	 */
	private readonly dismissedBy = signal<string | null>(null);

	/** The notice to show now, or `null`. */
	protected readonly view = computed(() => {
		const current = this.current();
		const notice = current?.summary.notice;
		if (!current || !notice || this.dismissedBy() === current.userId) {
			return null;
		}
		const action = noticeAction(current.summary);
		if (!action || !shouldShowNotice(notice, readDismissals(browserStorage(), current.userId), Date.now())) {
			return null;
		}
		return { text: noticeText(notice, current.summary.pricing), action };
	});

	protected dismiss(): void {
		const current = this.current();
		const notice = current?.summary.notice;
		if (!current || !notice) {
			return;
		}
		dismissNotice(browserStorage(), current.userId, notice, Date.now());
		this.dismissedBy.set(current.userId);
	}
}
