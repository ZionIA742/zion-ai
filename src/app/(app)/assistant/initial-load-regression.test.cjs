const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const ts = require('typescript');

// Execute the actual component's scope reset, initial effect and loader with
// deterministic mocked RPCs and refs. This is not a browser/React mount test.
const source = fs.readFileSync(process.env.ZION_TEST_SOURCE || path.join(__dirname, 'page.tsx'), 'utf8').replace(/\r\n/g, '\n');
function slice(start, end) {
  const a = source.indexOf(start), b = source.indexOf(end, a + start.length);
  assert.ok(a >= 0 && b > a, `missing source boundary: ${start}`);
  return source.slice(a,b);
}
const scopeStart = source.indexOf('  useEffect(() => {', source.indexOf('  }, [messages]);'));
assert.ok(scopeStart >= 0);
const reset = source.slice(scopeStart, source.indexOf('  const scrollChatToBottom',scopeStart));
const loader = slice('  const loadAssistant = useCallback(', '  const loadCommercialPriority = useCallback(');
const bootstrapStart = source.lastIndexOf('  useEffect(() => {',source.indexOf('  }, [canLoad, loadAssistant, loadCommercialPriority]);'));
const bootstrap = source.slice(bootstrapStart,source.indexOf('  }, [canLoad, loadAssistant, loadCommercialPriority]);')+'  }, [canLoad, loadAssistant, loadCommercialPriority]);'.length);
const combined = reset + loader + bootstrap;
const refNames = [...new Set(combined.match(/\b[a-zA-Z]+Ref\b/g))];
const setterNames = [...new Set(combined.match(/\bset[A-Z][A-Za-z]+(?=\()/g))];
const compile = ts.transpileModule(`function render(h, organizationId, activeStoreId, canLoad) {
 const assistantScopeKey = organizationId && activeStoreId ? organizationId+':'+activeStoreId : null;
 const {supabase,mergeAssistantMessages,isCurrentAssistantScope,loadCommercialPriority}=h;
 const ASSISTANT_PAGE_MESSAGE_LIMIT=50;
 const useCallback = fn => fn;
 const effects = [];
 const useEffect = fn => effects.push(fn);
 ${refNames.map(n=>`const ${n}=h.refs.${n};`).join('\n')}
 ${setterNames.map(n=>`const ${n}=h.setters.${n};`).join('\n')}
 ${combined}
 return {reset:effects[0],boot:effects[1],load:loadAssistant};
}`, {compilerOptions:{target:ts.ScriptTarget.ES2022},reportDiagnostics:true});
assert.equal((compile.diagnostics || []).filter(x=>x.category===ts.DiagnosticCategory.Error).length,0);
const render = new Function(compile.outputText+'\nreturn render;')();
function harness() {
 const refs=Object.fromEntries(refNames.map(n=>[n,{current:null}]));
 for(const n of refNames) if(/(?:Seq|Token|Generation|Count)Ref$/.test(n)) refs[n].current=0;
 for(const n of ['messagesRef','assistantMediaUrlsRef','assistantMediaLoadingRef','assistantMediaAutoFailedRef']) if(refs[n]) refs[n].current=n==='messagesRef'?[]:{};
 for(const n of ['initialMessagesLoadedRef','reachedConversationStartRef']) refs[n].current=false;
 // Match the original useRef initializer for the pre-fix reproduction.
 if(source.includes('useRef<string | null>(assistantScopeKey)')) refs.assistantScopeKeyRef.current='org:a';
 const state={messages:[],summary:null,loading:true,refreshing:false,errorText:null};
 const setters=Object.fromEntries(setterNames.map(n=>[n,v=>{const key=n.slice(3,4).toLowerCase()+n.slice(4); state[key]=typeof v==='function'?v(state[key]):v;if(key==='messages')refs.messagesRef.current=state.messages;} ]));
 const requests=[];
 const supabase={rpc:(name,args)=>new Promise((resolve,reject)=>requests.push({name,args,resolve,reject}))};
 const h={refs,state,setters,requests,supabase,mergeAssistantMessages:(a,b)=>[...new Map([...a,...b].map(x=>[x.id,x])).values()],isCurrentAssistantScope:k=>!!k&&refs.assistantScopeKeyRef.current===k,loadCommercialPriority:()=>{}};
 h.render=(store='a',ready=true)=>render(h,'org',store,ready);
 h.finish=(i,ids,total=ids.length)=>{requests[i].resolve({data:[{total_messages:total}],error:null});requests[i+1].resolve({data:ids.map(id=>({id,created_at:'2026-12-05T00:00:00Z'})),error:null});};
 return h;
}
const tick=()=>new Promise(resolve=>setImmediate(resolve));
test('mount effect replay during first RPC does not discard existing history',async()=>{
 const h=harness(), a=h.render(); a.reset();a.boot();a.reset();a.boot();
 assert.equal(h.requests.length,2); h.finish(0,['old-message']);await tick();
 assert.deepEqual(h.state.messages.map(x=>x.id),['old-message']);assert.equal(h.state.loading,false);assert.equal(h.refs.initialMessagesLoadedRef.current,true);
});
test('late store readiness triggers first load automatically',async()=>{
 const h=harness(), a=h.render('a',false); a.reset();a.boot();assert.equal(h.requests.length,0);
 const ready=h.render();ready.boot();assert.equal(h.requests.length,2);h.finish(0,['a']);await tick();assert.equal(h.state.messages[0].id,'a');
});
test('A to B to A rejects old response and old finally',async()=>{
 const h=harness(),a=h.render();a.reset();a.boot();const b=h.render('b');b.reset();b.boot();const a2=h.render();a2.reset();a2.boot();assert.equal(h.requests.length,6);
 h.finish(0,['old-a']);h.finish(2,['old-b']);await tick();assert.deepEqual(h.state.messages,[]);assert.equal(h.state.loading,true);h.finish(4,['new-a']);await tick();assert.equal(h.state.messages[0].id,'new-a');assert.equal(h.state.loading,false);
});
test('a waiting refresh cannot resume across A-B-A',async()=>{
 const h=harness(),a=h.render();a.reset();a.boot();const waiting=a.load({silent:true,waitForInFlight:true});const b=h.render('b');b.reset();b.boot();const a2=h.render();a2.reset();a2.boot();h.finish(0,['old']);await waiting;assert.equal(h.requests.length,6);h.finish(2,['b']);h.finish(4,['a']);await tick();assert.equal(h.state.messages[0].id,'a');
});
test('network rejection leaves recoverable error and releases lock',async()=>{
 const h=harness(),a=h.render();a.reset();a.boot();h.requests[0].reject(Error('transport unavailable'));h.requests[1].resolve({data:[],error:null});await tick();assert.match(h.state.errorText,/transport unavailable/);assert.equal(h.refs.initialMessagesLoadedRef.current,false);assert.equal(h.refs.assistantLoadInFlightRef.current,null);assert.equal(h.state.loading,false);const recovery=a.load({silent:true});h.finish(2,['recovered']);await recovery;assert.equal(h.state.messages[0].id,'recovered');assert.equal(h.state.errorText,null);
});
test('positive total with missing page is not a confirmed empty conversation',async()=>{
 const h=harness(),a=h.render();a.reset();a.boot();h.finish(0,[],3);await tick();assert.ok(h.state.errorText);assert.equal(h.refs.initialMessagesLoadedRef.current,false);const recovery=a.load({silent:true});h.finish(2,['message'],3);await recovery;assert.equal(h.state.messages[0].id,'message');
});
test('confirmed zero is a valid empty conversation',async()=>{
 const h=harness(),a=h.render();a.reset();a.boot();h.finish(0,[],0);await tick();assert.equal(h.refs.initialMessagesLoadedRef.current,true);assert.equal(h.state.errorText,null);assert.deepEqual(h.state.messages,[]);
});
test('successful refresh preserves pagination and uses incremental cursor',async()=>{
 const h=harness(),a=h.render();a.reset();a.boot();h.finish(0,['a'],2);await tick();const refresh=a.load({silent:true});assert.equal(h.requests[3].args.p_after_id,'a');h.finish(2,['b'],2);await refresh;assert.deepEqual(h.state.messages.map(x=>x.id),['a','b']);
});
