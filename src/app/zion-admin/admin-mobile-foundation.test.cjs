'use strict';
const {test}=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),ts=require('typescript');
const read=n=>fs.readFileSync(path.join(__dirname,n),'utf8');
const src=read('ZionAdminDashboardClient.tsx'), login=read('login/page.tsx'), css=read('admin-mobile-foundation.css');
const sidebar=src.slice(src.indexOf('<aside className="zion-adm-sidebar'),src.indexOf('</aside>',src.indexOf('<aside className="zion-adm-sidebar'))+8);
test('mobile shell JSX parses and keeps canonical permissions',()=>{for(const [n,s] of [['dashboard.tsx',src],['login.tsx',login]])assert.equal(ts.createSourceFile(n,s,ts.ScriptTarget.Latest,true,ts.ScriptKind.TSX).parseDiagnostics.length,0);assert(sidebar.includes('canManageAccounts ? <button'));assert(sidebar.includes('section !== "intelligence" || canManageAccounts'));assert(sidebar.includes('section !== "agenda" || canManageAccounts'));});
test('mobile menu action uses real handlers, no new request',()=>{for(const token of ['aria-expanded={mobileMenuOpen}','aria-controls="zion-adm-navigation"','setMobileMenuOpen(current => !current)','setCreateAccountError(null); setCreateAccountSuccess(null); setIsCreateAccountOpen(true);','void handleSignOut();','setActiveGlobalSection(section)','setSelectedStore(null)','event.key === "Escape"'])assert(sidebar.includes(token),token);assert(!sidebar.includes('fetch('));});
test('all six original sections remain in the single navigation',()=>{for(const label of ['Visão geral','Custos','Alertas','Inteligência','Comparações','Agenda'])assert(sidebar.includes(label));assert.equal((sidebar.match(/<nav /g)||[]).length,1);});
test('single store table retains all ten fields and original selection',()=>{const table=src.slice(src.indexOf('<table className="zion-adm-mobile-store-table'),src.indexOf('</table>',src.indexOf('<table className="zion-adm-mobile-store-table')));assert.equal((table.match(/data-mobile-label=/g)||[]).length,10);for(const label of ['Loja','Organização','Status','Saúde','Configuração','IA','Uso','Pendências','Última IA','Ações'])assert(table.includes(`data-mobile-label="${label}"`));assert(table.includes('visibleStores.map'));assert(table.includes('onSelectStore(store)'));assert.equal((src.match(/<DashboardMetricCard label=/g)||[]).length,6);});
test('CSS changes limited to mobile widths except hidden new controls',()=>{assert(css.includes('@media (max-width: 1023px)'));assert(css.includes('@media (max-width: 639px)'));assert(css.includes('.zion-adm-mobile-controls,.zion-adm-mobile-menu-account,.zion-adm-mobile-login-mark { display:none; }'));assert(css.includes('[data-mobile-menu="closed"] > nav { display:none; }'));assert(css.includes('min-width:0!important'));assert(!/\bbody\s*\{|:root\s*\{/.test(css));});
test('login retains original form and access authority, official mark only on mobile',()=>{for(const token of ['supabase.auth.signInWithPassword','zion_internal_admins','supabase.auth.signOut()','router.push("/zion-admin")','autoComplete="email"','autoComplete="current-password"','setShowPassword','/privacy-policy','/terms-of-service','/data-deletion','<ZionMark />'])assert(login.includes(token),token);assert(css.includes('background-position:center 112px'));assert(css.includes('-webkit-text-fill-color:#174c85'));});

const storeDetail=src.slice(src.indexOf('function StoreDetailsDrawer('),src.indexOf('export function OverviewDetailsDrawer('));
const storeMobile=css.slice(css.indexOf('/* Mobile R3: store detail only;'));
test('R3 real store detail keeps the six original sections and one navigation',()=>{
 assert(storeDetail.includes('aria-label="Seções da loja"'));
 for(const [id,label] of [['actions','Ações'],['health','Saúde operacional'],['settings','Configurações'],['account','Conta'],['usage','Uso e IA'],['pending','Pendências']]) {assert(storeDetail.includes(`['${id}', '${label}']`.replace(/'/g,'"')));assert(storeDetail.includes(`activeStoreTab === "${id}"`));}
 assert(storeDetail.includes('onClick={() => setActiveStoreTab(tab)}'));
});
test('R3 preserves real first access, account and store operation handlers and permission conditions',()=>{
 for(const token of ['firstAccessControl.disabled','onResendFirstAccess(store)','onToggleAccountAccess(store)','onToggleStoreSubscription(store)','canManageAccounts','canManageWhatsappPins','whatsappPinRecoveryMetaEnabled','whatsappPinRotationEnabled','whatsappPinRotationExecutionEnabled','window.confirm'])assert(storeDetail.includes(token),token);
});
test('R3 mobile rules scoped to store detail and never hide controls',()=>{
 assert(storeMobile.includes('@media (max-width: 1023px)'));assert(storeMobile.includes('@media (max-width: 479px)'));
 for(const line of storeMobile.split('\n').filter(l=>l.trim().startsWith('.')))assert(line.trim().startsWith('.zion-adm-mobile-content > .zion-admin-light-detail ' )||line.trim().startsWith('.zion-adm-mobile-content > .zion-admin-light-detail {'),line);
 assert(!/display\s*:\s*none|visibility\s*:\s*hidden|pointer-events\s*:\s*none|overflow\s*:\s*hidden/.test(storeMobile));
});
test('R3 touch targets, wrapping and two-column navigation preserve mobile readability',()=>{
 for(const token of ['min-height:48px','min-height:44px','font-size:16px','repeat(2,minmax(0,1fr))','grid-template-columns:minmax(0,1fr)','overflow-wrap:anywhere','focus-visible'])assert(storeMobile.includes(token),token);
 assert(storeMobile.includes('.grid.grid-cols-2:not(nav)'));
});

const r4cost=read('admin-costs-history-light.css').split('/* Mobile R4: financial presentation only,')[1];
const r4alert=read('admin-alerts-light.css').split('/* Mobile R4: alerts presentation only;')[1];
test('R4 financial and alerts overrides are mobile-only and never hide operations',()=>{
 for(const [chunk,root] of [[r4cost,'.zion-costs-v2'],[r4alert,'.zion-alerts']]) {
  const block=chunk.slice(chunk.indexOf('@media'));
  assert(block.startsWith('@media (max-width: 767px) {'));
  for(const line of block.split('\n').filter(l=>l.trim().startsWith('.')))assert(line.trim().startsWith(root+' ')||line.trim().startsWith(root+' {'),line);
  assert(!/display\s*:\s*none|visibility\s*:\s*hidden|pointer-events\s*:\s*none/.test(block));
 }
});
test('R4 real finance components retain period, history, official usage and dialog actions',()=>{
 const section=read('ZionAdminCostsSection.tsx'), history=read('ZionAdminFinancialHistory.tsx'),visual=read('ZionAdminCostsVisual.tsx');
 for(const token of ['zion-costs-v2','zion-costs-period-filters','setPeriod(key)','ZionAdminFinancialHistory','zion-costs-v5-editor'])assert(section.includes(token),token);
 for(const token of ['showCurrentMonth','showYears','stepMonth','openMonth','zion-costs-origin','zion-costs-monthrow'])assert(history.includes(token),token);
 for(const token of ['showModal()','onCancel','onClose','zion-costs-v5-dialog'])assert(visual.includes(token),token);
 assert(read('ZionAdminOpenAiOfficialCosts.tsx').includes('zion-costs-r2-daily'));
});
test('R4 finance touch controls and wide tables keep all values and native dialog scrolling',()=>{
 for(const token of ['min-height:44px','font-size:16px!important','overflow-x:auto','min-width:820px!important','zion-costs-origin','100dvh','safe-area-inset-bottom','focus-visible'])assert(r4cost.includes(token),token);
});
test('R4 alerts retain original category, diagnostic details, paging and scheduler UI',()=>{
 for(const token of ['className="zion-alerts','zion-alert-categories'])assert(src.includes(token),token);
 for(const token of ['zion-alert-pagination','zion-alert-diagnostic-table'])assert(read('ZionAdminDiagnosticIncidents.tsx').includes(token),token);
 for(const token of ['showModal()','onClose','zion-alert-dialog'])assert(read('ZionAdminAlertsVisual.tsx').includes(token),token);
 for(const token of ['AlertDetails','copyDetails','Atualizar agendamentos'])assert(read('ZionAdminSchedulerFailures.tsx').includes(token),token);
});
test('R4 alerts wrap actions and preserve readable technical evidence',()=>{
 for(const token of ['min-height:44px','font-size:16px','flex-wrap:wrap','grid-template-columns:minmax(0,1fr)','white-space:pre-wrap','100dvh','safe-area-inset-bottom','focus-visible'])assert(r4alert.includes(token),token);
});

const r5intelCss=read('admin-intelligence-light.css');
const r5intelRuntime=JSON.parse(read('admin-intelligence-light-runtime.ts').match(/export const INTELLIGENCE_SCOPED_CSS = (.*);\s*$/)[1]);
const r5compRuntime=JSON.parse(read('admin-comparisons-light-runtime.ts').match(/export const COMPARISON_STYLE = (.*);\s*$/)[1]);
const r5intel=r5intelCss.split('/* Mobile R5: intelligence presentation,')[1];
const r5comp=r5compRuntime.split('/* Mobile R5: comparison presentation,')[1];
test('R5 intelligence source and mounted runtime are identical; original comparison runtime remains mounted',()=>{
 assert.equal(r5intelCss,r5intelRuntime);
 assert(read('ZionAdminIntelligenceSection.tsx').includes('{INTELLIGENCE_SCOPED_CSS}'));
 assert(read('ZionAdminComparisonsSection.tsx').includes('{COMPARISON_STYLE}'));
});
test('R5 overrides are mobile-only, root-scoped and do not hide controls',()=>{
 for(const [chunk,root] of [[r5intel,'.zion-intelligence'],[r5comp,'.zc-root']]) {
  const block=chunk.slice(chunk.indexOf('@media'));
  assert(block.startsWith('@media (max-width: 767px) {'));
  for(const line of block.split('\n').filter(l=>l.trim().startsWith('.'))) {
   const selector=line.slice(0,line.indexOf('{')).trim();assert(selector.startsWith(root+' ')||selector===root,line);
  }
  assert(!/display\s*:\s*none|visibility\s*:\s*hidden|pointer-events\s*:\s*none/.test(block));
 }
});
test('R5 intelligence touch targets, wrapped history and native dialog remain accessible',()=>{
 for(const token of ['.zi-tabs','.zi-fields','.zi-kpis-5','.zi-groups','.zi-history-actions','.zi-dialog-frame','min-height:44px','font-size:16px','100dvh','safe-area-inset-bottom','overflow:auto'])assert(r5intel.includes(token),token);
 assert(read('ZionAdminIntelligenceVisual.tsx').includes('showModal()'));
});
test('R5 comparison metric labels, store controls, wide tables and export controls retain touch layout',()=>{
 for(const token of ['.zc-metric-grid','.zc-category-grid','.zc-storelist','.zc-export','.zc-reference','.overflow-x-auto','min-width:max-content','min-height:44px','font-size:16px','100dvh','safe-area-inset-bottom'])assert(r5comp.includes(token),token);
 assert(read('ZionAdminComparisonResults.tsx').includes('overflow-x-auto'));
 assert(read('ZionAdminComparisonMetricSelector.tsx').includes('type="checkbox"'));
});

const r6agendaSource=read('ZionAdminAgendaSection.tsx');
const r6agendaCss=JSON.parse(read('admin-agenda-outlook-runtime.ts').match(/export const AGENDA_STYLE = (.*);\s*$/)[1]);
const r6agenda=r6agendaCss.split('/* Mobile R6: agenda presentation only;')[1];
test('Mobile R6 agenda runtime stays mounted and canonical interactions remain reachable',()=>{
 assert(r6agendaSource.includes('{AGENDA_STYLE}'));
 for(const token of ['Novo compromisso','Mini calendário','Resumo mensal','Compromissos do dia','Histórico de alterações','setSideOpen','setPaneOpen','setSelectedId','setEditor','onCancel','showModal()','createAt(d)','showDay(d)','Reagendar','Concluir','Cancelar'])assert(r6agendaSource.includes(token),token);
});
test('Mobile R6 agenda overrides are mobile only, scoped and do not suppress operations',()=>{
 const block=r6agenda.slice(r6agenda.indexOf('@media'));
 assert(block.startsWith('@media (max-width: 767px) {'));
 for(const line of block.split('\n').filter(l=>l.trim().startsWith('.')))for(const selector of line.slice(0,line.indexOf('{')).split(','))assert(selector.trim().startsWith('.za-root '),selector);
 assert(!/display\s*:\s*none|visibility\s*:\s*hidden|pointer-events\s*:\s*none/.test(block));
});
test('Mobile R6 month, week, summary, day details and dialogs preserve touch layout',()=>{
 for(const token of ['grid-template-columns:minmax(0,1fr)','grid-auto-rows:minmax(112px,auto)','min-width:700px','overflow-x:auto','.calendar-side-toggle','.daypanel','.mini-popover','.agenda-expanded','.dialog-foot','min-height:44px','font-size:16px','90dvh','safe-area-inset-bottom'])assert(r6agenda.includes(token),token);
});

const r8comp=r5compRuntime.split('/* Mobile R8: prevent flex header compression')[1];
const r8agenda=r6agendaCss.split('/* Mobile R8: compact month cells')[1];
test('R8 comparison panel header has dedicated full width rows for counter and actions',()=>{
 for(const token of ['grid-template-columns:42px minmax(0,1fr)','grid-column:1 / -1','overflow-wrap:break-word','word-break:normal'])assert(r8comp.includes(token),token);
 for(const name of ['ZionAdminComparisonSelector.tsx','ZionAdminComparisonMetricSelector.tsx','ZionAdminComparisonResults.tsx'])assert(read(name).includes('zc-panelhead'),name);
});
test('R8 agenda summary and month are compact without suppressing existing details',()=>{
 for(const token of ['max-height:none; overflow:visible','max-height:124px; overflow-y:auto','grid-auto-rows:minmax(72px,auto)','min-height:44px'])assert(r8agenda.includes(token),token);
 assert(r6agendaSource.includes('summary-categories'));assert(r6agendaSource.includes('more-events'));
});

const r10alert=read('admin-alerts-light.css').split('/* Mobile R10: real-phone diagnostic header')[1];
test('R10 diagnostic header gives description full width and controls their own row on mobile only',()=>{
 assert(r10alert.includes('@media (max-width: 767px)'));
 for(const token of ['grid-template-columns:44px minmax(0,1fr)','display:contents','grid-column:1 / -1; grid-row:2','grid-column:1; grid-row:3','grid-column:2; grid-row:3','min-height:44px','word-break:normal'])assert(r10alert.includes(token),token);
 assert(!/display\s*:\s*none|visibility\s*:\s*hidden|pointer-events\s*:\s*none/.test(r10alert));
 for(const line of r10alert.split('\n').filter(l=>l.trim().startsWith('.')))assert(line.trim().startsWith('.zion-alerts .zion-alert-diagnostics > .zion-alert-panel-head'),line);
});
test('R10 real diagnostic header retains conditional source badge and refresh handler',()=>{
 const diag=read('ZionAdminDiagnosticIncidents.tsx');
 const header=diag.slice(diag.indexOf('<div className="zion-alert-panel-head">'),diag.indexOf('<div className="zion-alert-filters">'));
 for(const token of ['zion-alert-icon','className="flex-1 min-w-0"','Diagnósticos registrados','Ocorrências guardadas para investigação','!loading && !error && result?.source','Leitor unificado V2','Atualizar diagnósticos','setCopyStatus(null);setRefresh(n=>n+1)'])assert(header.includes(token),token);
 assert(read('ZionAdminAlertsVisual.tsx').includes('zion-alert-refresh'));
});
