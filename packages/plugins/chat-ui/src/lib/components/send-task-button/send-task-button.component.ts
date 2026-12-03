import { ChangeDetectionStrategy, Component, DestroyRef, Injector, effect, inject, untracked } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import {
	NbButtonModule,
	NbComponentPortal,
	NbDialogRef,
	NbIconModule,
	NbOverlayRef,
	NbOverlayService,
	NbPositionBuilderService,
	NbTooltipModule
} from '@nebular/theme';
import { TranslatePipe } from '@ngx-translate/core';
import { distinctUntilChanged, map } from 'rxjs/operators';
import { ToastrService } from '@gauzy/ui-core/core';
import { SendTaskToChatDialogComponent, SendTaskToChatResult } from '../../dialogs/chat-task-dialogs.component';
import { ChatAvailabilityService } from '../../services/chat-availability.service';
import { CHAT_DOCK_EDGE, ChatDockService } from '../../services/chat-dock.service';

/** The route parameter the task's own page carries the task id in (`/pages/tasks/view/:id`). */
export const TASK_VIEW_ID_PARAM = 'id';

/** Whether a key went to a place that edits text (an input, a text box, a select, an editable element). */
function isEditable(target: EventTarget | null): boolean {
	const element = target as HTMLElement | null;
	if (!element?.tagName) return false;
	return /^(INPUT|TEXTAREA|SELECT)$/.test(element.tagName) || element.isContentEditable;
}

/**
 * "Send to chat" on a task's page (the `task-view-actions` extension slot): opens the conversation picker and posts
 * the task's card there in my name; the page stays where it is. The picker opens where the docked chat window does —
 * a card at the bottom right of the screen, over the page and without a backdrop — and closes with the page. Shown
 * only where the API serves the chat to the signed-in user; the task is the one of the page's route.
 */
@Component({
	selector: 'ngx-chat-send-task-button',
	changeDetection: ChangeDetectionStrategy.OnPush,
	imports: [NbButtonModule, NbIconModule, NbTooltipModule, TranslatePipe],
	host: { '(document:keydown)': 'onDocumentKey($event)' },
	template: `
		@if (available() && taskId()) {
			<button
				nbButton
				ghost
				size="tiny"
				status="basic"
				type="button"
				data-test="send-task-to-chat"
				aria-keyshortcuts="S"
				[nbTooltip]="'CHAT.TASKS.SEND_SHORTCUT' | translate"
				nbTooltipPlacement="top"
				[attr.aria-label]="'CHAT.TASKS.SEND_TITLE' | translate"
				(click)="open()"
			>
				<nb-icon icon="message-circle-outline"></nb-icon>
			</button>
		}
	`
})
export class SendTaskButtonComponent {
	private readonly overlay = inject(NbOverlayService);
	private readonly positions = inject(NbPositionBuilderService);
	private readonly injector = inject(Injector);
	private readonly dock = inject(ChatDockService);
	private readonly toastr = inject(ToastrService);

	/** The open picker, if any: one at a time. */
	private ref: NbDialogRef<SendTaskToChatDialogComponent> | null = null;

	protected readonly available = toSignal(inject(ChatAvailabilityService).available$, { initialValue: false });
	protected readonly taskId = toSignal(
		inject(ActivatedRoute).paramMap.pipe(
			map((params) => params.get(TASK_VIEW_ID_PARAM)),
			distinctUntilChanged()
		),
		{ initialValue: null }
	);

	constructor() {
		// Leaving the task's page, or turning to another task, closes its picker, as it closes the docked window.
		effect(() => {
			this.taskId();
			untracked(() => this.ref?.close(null));
		});
		inject(DestroyRef).onDestroy(() => this.ref?.close(null));
	}

	/**
	 * `S` on the task's page opens the picker, as a click does: not while typing (a text box, a select, an editable
	 * element), with a modifier, over a dialog, or while the picker is open already.
	 */
	protected onDocumentKey(event: KeyboardEvent): void {
		if (event.defaultPrevented || event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
		if (event.key !== 's' && event.key !== 'S') return;
		if (isEditable(event.target) || this.ref || !this.available() || !this.taskId()) return;
		if (document.querySelector('nb-dialog-container')) return;
		event.preventDefault();
		this.open();
	}

	protected open(): void {
		const taskId = this.taskId();
		if (!taskId) return;
		// Another task's picker, or the docked window, gives the corner up to this one.
		this.ref?.close(null);
		this.dock.close();

		const overlayRef: NbOverlayRef = this.overlay.create({
			positionStrategy: this.positions.global().bottom(CHAT_DOCK_EDGE).right(CHAT_DOCK_EDGE),
			scrollStrategy: this.overlay.scrollStrategies.noop(),
			hasBackdrop: false
		});
		const ref = new NbDialogRef<SendTaskToChatDialogComponent>(overlayRef);
		const portal = new NbComponentPortal(
			SendTaskToChatDialogComponent,
			null,
			Injector.create({ providers: [{ provide: NbDialogRef, useValue: ref }], parent: this.injector })
		);
		ref.componentRef = overlayRef.attach(portal);
		ref.componentRef.instance.taskId = taskId;
		this.ref = ref;

		ref.onClose.subscribe((result: SendTaskToChatResult | null | undefined) => {
			if (this.ref === ref) this.ref = null;
			if (!result?.conversationId) return;
			this.toastr.success('CHAT.TASKS.SENT', { name: result.title });
		});
	}
}
