import { NgModule } from '@angular/core';
import { Routes, RouterModule } from '@angular/router';
import { GoalSettingsComponent } from './goal-settings.component';
import { RecordViewRoutePageComponent } from '@gauzy/ui-core/shared';
import { GoalTemplateViewPageComponent } from './goal-template-view/goal-template-view-page.component';
import { TimeFrameViewPageComponent } from './time-frame-view/time-frame-view-page.component';
import { KpiViewPageComponent } from './kpi-view/kpi-view-page.component';
import { KPI_TEMPLATE_RECORD_VIEW } from './goal-settings-record-view';

const routes: Routes = [
	{ path: '', component: GoalSettingsComponent },
	// One KPI / time frame / template, full width: where the settings drawer's "expand to full width" icon leads.
	{
		path: 'kpi/:id',
		component: KpiViewPageComponent,
		data: { selectors: { project: false, team: false, employee: false, date: false } }
	},
	{
		path: 'time-frame/:id',
		component: TimeFrameViewPageComponent,
		data: { selectors: { project: false, team: false, employee: false, date: false } }
	},
	{
		path: 'template/:id',
		component: GoalTemplateViewPageComponent,
		data: { selectors: { project: false, team: false, employee: false, date: false } }
	},
	{
		path: 'kpi-template/:id',
		component: RecordViewRoutePageComponent,
		data: {
			selectors: { project: false, team: false, employee: false, date: false },
			recordView: KPI_TEMPLATE_RECORD_VIEW
		}
	}
];

@NgModule({
	imports: [RouterModule.forChild(routes)],
	exports: [RouterModule]
})
export class GoalSettingsRoutingModule {}
