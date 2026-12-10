'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto'),ts=require('typescript');
const read=n=>fs.readFileSync(path.join(__dirname,n),'utf8');
const metrics=require('./comparison-metrics.ts');
const engine=require('../../lib/zion-admin-comparison-engine.ts');
const request=require('../../lib/zion-admin-comparison-request.ts');
const selection=require('./comparison-selection.ts');
const results=require('./comparison-results.ts');
const hash=s=>crypto.createHash('sha256').update(s).digest('hex').toUpperCase();
const manifest={"ZionAdminComparisonsSection": "7E0566EE34BA8F4E204E38513C1AC8F1E2043C28C4DE1E5685A7B7DA6D6EA871", "ZionAdminComparisonResults": "168D201E3212D55C2744D6B1B3BAF2C8DAECA664E47F07FC398C3AB83C8CB329", "files": {"comparison-client.ts": "C940936B56C3F80C626F0F9672C8E909357FC03DCB11EBBB1021F1AB7ADED6E0", "comparison-metrics.ts": "E5F3D704980C08AB94D489C1746109F20CBF93711A6F3D7AC637ED4D02DC23C1", "comparison-results.ts": "66CB64497BC923593AE1E198CD11D550E9F420FDAAE0FDA00D7029CE7D77983E", "comparison-selection.ts": "E935A2202A7C4322703BE6F52A98E18808C2A8BE70071CB51AAA31256653B313", "../../lib/zion-admin-comparison-engine.ts": "9AAC99A55093F93123E60FCF514C0F02C1AADEDFA603416481876ECD76133A6D", "../../lib/zion-admin-comparison-request.ts": "DDA7C85700421B63B22504886B2E83B48A510B9701A3BC623926D4BDD33EF352", "../api/zion-admin/comparisons/route-handler.ts": "64932C2EC8459B6C717DD065F05FEEE10D696DAC19A10D5CBCD5BB4679890D69", "../api/zion-admin/comparisons/route.ts": "0E5B1ECEABA75AF69337CDA9661BB79B32625BE7E8B5589930B447384BAF6173", "../../../supabase/migrations/20261126001000_zion_admin_comparison_metrics_v1.sql": "76862C4380811DDFFD1AB15434DF5A6D4A2311DC8A501CED124E93087B9E84AF"}};
const prefix=(s,n)=>{const start=s.indexOf('export default function '+n+'(');assert.ok(start>=0);const end=s.indexOf('\n return (',start);assert.ok(end>=0);return s.slice(start,end);};
test('original comparison orchestration and result computation prefixes remain exact',()=>{
 for(const n of ['ZionAdminComparisonsSection','ZionAdminComparisonResults'])assert.equal(hash(prefix(read(n+'.tsx'),n)),manifest[n],n);
});
test('catalog, request IDs, all 15 periods, six pure modules and SQL authority remain exact',()=>{
 assert.equal(metrics.COMPARISON_METRICS.length,64);assert.equal(metrics.COMPARISON_CATEGORIES.length,7);assert.equal(metrics.COMPARISON_METRICS.filter(m=>m.supported).length,55);assert.equal(engine.COMPARISON_PRESETS.length,15);
 assert.deepEqual(metrics.COMPARISON_METRICS.map(m=>m.id).sort(),[...request.COMPARISON_METRIC_IDS].sort());
 for(const [p,h] of Object.entries(manifest.files))assert.equal(hash(fs.readFileSync(path.resolve(__dirname,p))),h,p);
});
function harness(){
 let state=[],i=0;const jsx=(type,props,key)=>({type,props:props||{},key});
 const react={useState:init=>{const j=i++;return [j<state.length?state[j]:typeof init==='function'?init():init,v=>{state[j]=typeof v==='function'?v(state[j]):v;}];},useRef:v=>({current:v}),useMemo:f=>f(),useEffect:()=>{}};
 const jsxRuntime={jsx,jsxs:jsx,Fragment:Symbol('Fragment')};
 const mocks={'./comparison-metrics':metrics,'./comparison-selection':selection,'./comparison-results':results,'@/lib/zion-admin-comparison-engine':engine,'./ZionAdminComparisonVisual':{ComparisonTile:()=>null,ComparisonIcon:()=>null}};
 function load(n){const m={exports:{}};const r=ts.transpileModule(read(n),{fileName:n,compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022},reportDiagnostics:true});assert.deepEqual(r.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[]);new Function('require','module','exports',r.outputText)(id=>id==='react'?react:id==='react/jsx-runtime'?jsxRuntime:Object.hasOwn(mocks,id)?mocks[id]:require(id),m,m.exports);return m.exports.default;}
 function render(fn,props,states=[]){state=states;i=0;return fn(props);}
 function find(n,p,out=[]){if(Array.isArray(n))for(const x of n)find(x,p,out);else if(n&&typeof n==='object'&&n.props){if(p(n))out.push(n);find(n.props.children,p,out);}return out;}
 function text(n){if(Array.isArray(n))return n.map(text).join(' ');if(n&&typeof n==='object'&&n.props)return text(n.props.children);return typeof n==='string'||typeof n==='number'?String(n):'';}
 return {load,render,find,text};
}
test('all 64 real metric checkboxes remain reachable through the seven category buttons and preserve selection',()=>{
 const h=harness(),C=h.load('ZionAdminComparisonMetricSelector.tsx');let selected=[...metrics.DEFAULT_COMPARISON_METRICS];let seen=[];const props={selected,onChange:v=>{selected=v;}};
 const initial=h.render(C,props,[null]);const triggers=h.find(initial,n=>n.props.className==='zc-open-category');assert.equal(triggers.length,7);assert.equal(h.find(initial,n=>n.type==='fieldset').length,0);
 for(const category of metrics.COMPARISON_CATEGORIES){
  const states=[null];const initial=h.render(C,{...props,selected},states);const trigger=h.find(initial,n=>n.props.className==='zc-open-category'&&h.text(n).includes(category.label))[0];assert.ok(trigger);trigger.props.onClick();assert.equal(states[0],category.id);
  const tree=h.render(C,{...props,selected},states);const fields=h.find(tree,n=>n.type==='fieldset');assert.equal(fields.length,1);
  const labels=h.find(fields[0],n=>n.type==='label');const expected=metrics.COMPARISON_METRICS.filter(m=>m.category===category.id);assert.equal(labels.length,expected.length);
  for(const [i,n] of labels.entries()){const m=expected[i];seen.push(n.key);assert.equal(n.key,m.id);assert.ok(h.text(n).includes(m.label));assert.ok(h.text(n).includes(m.note));assert.equal(h.text(n).includes('Sem fonte consolidada'),!m.supported);const input=h.find(n,x=>x.type==='input')[0];assert.equal(input.props.checked,selected.includes(m.id));}
  const first=labels[0],input=h.find(first,n=>n.type==='input')[0];input.props.onChange({target:{checked:!input.props.checked}});assert.equal(selected.includes(first.key),!input.props.checked);
  const updated=h.render(C,{...props,selected},states);const box=h.find(updated,n=>n.type==='input'&&n.props['aria-label']==='Selecionar categoria '+category.label)[0];box.props.onChange();assert.equal(expected.every(m=>selected.includes(m.id)),!box.props.checked);
 }
 assert.deepEqual(seen.sort(),metrics.COMPARISON_METRICS.map(m=>m.id).sort());
 for(const [label,expected] of [['Selecionar todos',64],['Limpar seleção',0],['Seleção inicial',7]]){const tree=h.render(C,{...props,selected});h.find(tree,n=>n.type==='button'&&h.text(n)===label)[0].props.onClick();assert.equal(selected.length,expected);}
});
test('real store selector preserves search, independent stores, all presets and custom dates in modal flow',()=>{
 const h=harness(),C=h.load('ZionAdminComparisonSelector.tsx');const stores=[{id:'a',name:'Loja Azul',organizationId:'o1',organizationName:'Grupo Azul',createdAt:'2026-01-01T03:00:00Z'},{id:'b',name:'Loja Azul',organizationId:'o2',organizationName:'Grupo Verde',createdAt:'2026-01-01T03:00:00Z'}];let drafts=[];const props=()=>({stores,drafts,onChange:v=>{drafts=v;}});
 let tree=h.render(C,props());assert.equal(h.find(tree,n=>n.type==='dialog').length,1);assert.equal(h.find(tree,n=>n.type==='button'&&n.props['aria-haspopup']==='dialog').length,1);assert.equal(h.find(tree,n=>n.props.className==='zc-store').length,2);
 tree=h.render(C,props(),['Grupo Verde']);assert.equal(h.find(tree,n=>n.props.className==='zc-store').length,1);h.find(tree,n=>n.props.className==='zc-store')[0].props.onClick();assert.equal(drafts[0].storeId,'b');
 tree=h.render(C,props());h.find(tree,n=>n.props.className==='zc-store')[0].props.onClick();assert.equal(drafts.length,2);assert.equal(drafts[1].storeId,'a');
 tree=h.render(C,props());const select=h.find(tree,n=>n.type==='select')[0];assert.equal(h.find(select,n=>n.type==='option').length,15);select.props.onChange({target:{value:'custom'}});tree=h.render(C,props());assert.equal(h.find(tree,n=>n.type==='input'&&n.props.type==='date').length,2);h.find(tree,n=>n.type==='button'&&h.text(n).includes('Comparar outro período'))[0].props.onClick();assert.equal(drafts.length,3);
 tree=h.render(C,props());h.find(tree,n=>n.type==='button'&&h.text(n)==='Remover')[0].props.onClick();assert.equal(drafts.length,2);
});
test('all 64 indicators remain accessible in bars, table, cards, and temporal chart fixtures',()=>{
 const h=harness(),C=h.load('ZionAdminComparisonResults.tsx');const ids=metrics.COMPARISON_METRICS.map(m=>m.id),period={startDate:'2026-11-01',endDate:'2026-11-02',endDateExclusive:'2026-11-03',days:2,includesCurrentDay:false};const all=Object.fromEntries(metrics.COMPARISON_METRICS.map((m,i)=>[m.id,{value:m.supported?i:null,availability:m.supported?'available':'unavailable',reason:null}]));const result={schemaVersion:1,timezone:'America/Sao_Paulo',asOf:'2026-12-09T12:00:00Z',cells:['a','b'].map((id,i)=>({storeId:id,organizationId:'org'+i,period,observedFrom:'2026-11-01T03:00:00Z',observedUntil:'2026-11-03T03:00:00Z',metrics:all}))};const stores=result.cells.map(c=>({id:c.storeId,name:'Loja '+c.storeId,organizationName:c.organizationId}));const props={result,metricIds:ids,stores};
 for(const [view,chart] of [['charts','bars'],['table','bars'],['cards','bars'],['charts','lines']]){
  const timeline={0:[{startDate:period.startDate,endDate:period.endDate,metrics:all}],1:[{startDate:period.startDate,endDate:period.endDate,metrics:all}]};const tree=h.render(C,{...props,timeline},[view,chart,0]);
  if(view==='cards'){const nodes=h.find(tree,n=>n.type==='div'&&ids.includes(n.key));assert.equal(nodes.length,128);for(const id of ids)assert.equal(nodes.filter(n=>n.key===id).length,2);}
  else {const nodes=h.find(tree,n=>(view==='table'?n.type==='tr':n.type==='article')&&ids.includes(n.key));assert.deepEqual(nodes.map(n=>n.key).sort(),[...ids].sort());}
  assert.equal(h.find(tree,n=>n.type==='select').length,1);
 }
 let calls=0;const tree=h.render(C,{...props,onLoadTimeline:()=>calls++},['charts','lines',0]);h.find(tree,n=>n.type==='button'&&h.text(n)==='Consultar evolução')[0].props.onClick();assert.equal(calls,1);
});
test('runtime CSS is scoped, seven TS/TSX targets transpile and comparisons shell is light',()=>{
 for(const n of ['ZionAdminDashboardClient.tsx','ZionAdminComparisonSelector.tsx','ZionAdminComparisonMetricSelector.tsx','ZionAdminComparisonResults.tsx','ZionAdminComparisonsSection.tsx','ZionAdminComparisonVisual.tsx','admin-comparisons-light-runtime.ts']){const r=ts.transpileModule(read(n),{fileName:n,compilerOptions:{jsx:ts.JsxEmit.ReactJSX},reportDiagnostics:true});assert.deepEqual(r.diagnostics.filter(d=>d.category===ts.DiagnosticCategory.Error),[],n);}
 assert.match(read('ZionAdminComparisonsSection.tsx'),/<style>\{COMPARISON_STYLE\}<\/style>/);assert.match(read('ZionAdminDashboardClient.tsx'),/activeGlobalSection === "comparisons" \? "Central de comparações"/);assert.match(read('ZionAdminDashboardClient.tsx'),/activeGlobalSection === "comparisons" \|\| activeGlobalSection === "alerts" \|\| activeGlobalSection === "intelligence" \?/);
});
