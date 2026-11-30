import { inject, NgModule } from '@angular/core';
import { ResolveFn, Routes, RouterModule } from '@angular/router';
import { TranslateService } from '@ngx-translate/core';
import { GoalSettingsComponent } from './goal-settings.component';
import { GoalTemplateViewPageComponent } from './goal-template-view/goal-template-view-page.component';
import { TimeFrameViewPageComponent } from './time-frame-view/time-frame-view-page.component';
import { KpiViewPageComponent } from './kpi-view/kpi-view-page.component';
import { KpiTemplateViewPageComponent } from './kpi-template-view/kpi-template-view-page.component';

/** The tab title of a page, in the viewer's language; the page puts the previous one back when it is left. */
const pageTitle =
	(key: string): ResolveFn<string> =>
	() =>
		inject(TranslateService).get(key);

const routes: Routes = [
	{ path: '', component: GoalSettingsComponent },
	// One KPI / time frame / template, full width: where the settings drawer's "expand to full width" icon leads.
	{
		path: 'kpi/:id',
		title: pageTitle('GOALS_PAGE.SETTINGS.KPI'),
		component: KpiViewPageComponent,
		data: { selectors: { project: false, team: false, employee: false, date: false } }
	},
	{
		path: 'time-frame/:id',
		title: pageTitle('GOALS_PAGE.TIME_FRAME'),
		component: TimeFrameViewPageComponent,
		data: { selectors: { project: false, team: false, employee: false, date: false } }
	},
	{
		path: 'template/:id',
		title: pageTitle('GOALS_PAGE.SETTINGS.TEMPLATE'),
		component: GoalTemplateViewPageComponent,
		data: { selectors: { project: false, team: false, employee: false, date: false } }
	},
	{
		path: 'kpi-template/:id',
		title: pageTitle('GOALS_PAGE.SETTINGS.KPI_TEMPLATE'),
		component: KpiTemplateViewPageComponent,
		data: { selectors: { project: false, team: false, employee: false, date: false } }
	}
];

@NgModule({
	imports: [RouterModule.forChild(routes)],
	exports: [RouterModule]
})
export class GoalSettingsRoutingModule {}
