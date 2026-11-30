import { NgModule } from '@angular/core';
import { Routes, RouterModule } from '@angular/router';
import { GoalSettingsComponent } from './goal-settings.component';
import { GoalTemplateViewPageComponent } from './goal-template-view/goal-template-view-page.component';
import { TimeFrameViewPageComponent } from './time-frame-view/time-frame-view-page.component';
import { KpiViewPageComponent } from './kpi-view/kpi-view-page.component';
import { KpiTemplateViewPageComponent } from './kpi-template-view/kpi-template-view-page.component';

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
		component: KpiTemplateViewPageComponent,
		data: { selectors: { project: false, team: false, employee: false, date: false } }
	}
];

@NgModule({
	imports: [RouterModule.forChild(routes)],
	exports: [RouterModule]
})
export class GoalSettingsRoutingModule {}
