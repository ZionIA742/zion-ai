"use strict";

const test=require("node:test");
const assert=require("node:assert/strict");
const fs=require("node:fs");
const Module=require("node:module");
const ts=require("typescript");

const oldLoader=require.extensions[".ts"];
const oldLoad=Module._load;

let store;
let engine;
let history;

try {
  // Test the pure boundary without activating Next runtime.
  // The production server-only marker remains untouched.
  Module._load=function(id,...rest) {
    if(id==="server-only") return {};
    return oldLoad.call(this,id,...rest);
  };

  require.extensions[".ts"]=(mod,filename)=>{
    const result=ts.transpileModule(
      fs.readFileSync(filename,"utf8"),
      {
        fileName:filename,
        reportDiagnostics:true,
        compilerOptions:{
          target:ts.ScriptTarget.ES2022,
          module:ts.ModuleKind.CommonJS,
          esModuleInterop:true,
        },
      },
    );

    assert.equal(
      (result.diagnostics||[]).filter(
        d=>d.category===ts.DiagnosticCategory.Error,
      ).length,
      0,
    );

    mod._compile(result.outputText,filename);
  };

  store=require(
    "./zion-admin-intelligence-insight-history-store.ts"
  );

  engine=require(
    "./zion-admin-intelligence-insight-engine.ts"
  );

  history=require(
    "./zion-admin-intelligence-insight-history.ts"
  );

} finally {
  Module._load=oldLoad;

  if(oldLoader) {
    require.extensions[".ts"]=oldLoader;
  } else {
    delete require.extensions[".ts"];
  }
}

const persist=store.persistTrustedInsightHistory;

const readEvents=
  store.readTrustedInsightHistoryEventPage;

const R=store.INSIGHT_HISTORY_RPC;

const A={
  kind:"store",
  storeId:"00000000-0000-4000-8000-000000000001",
};

const B={
  kind:"store",
  storeId:"00000000-0000-4000-8000-000000000002",
};

const G={kind:"global"};

const D1="2026-12-01T09:00:00.000000Z";
const D2="2026-12-01T12:00:00.000000Z";
const D3="2026-12-02T09:00:00.000000Z";

function fact(n,scope=A,entity="human_commitments") {
  return {
    ruleId:"Q01",
    scope,
    entityKey:entity,
    evidence:{
      kind:"observed_positive_fact",
      scopeKind:scope.kind,
      fact:{
        metric:{
          value:n,
          availability:"available",
          reason:null,
        },
        proof:"complete_defined_population",
      },
    },
  };
}

function run(inputs,clock=D1,scope=A) {
  return Object.freeze({
    ...engine.evaluateInsightEvidenceBatch(inputs),
    scope,
    asOf:clock,
    evaluatedNuclei:
      engine.INSIGHT_ENGINE_POLICY.requiredNuclei,
    comparedNuclei:
      engine.INSIGHT_ENGINE_POLICY.comparativeNuclei,
  });
}

function planned(inputs,clock=D1,scope=A) {
  return history.planInsightHistory(
    run(inputs,clock,scope),[],
  );
}

function ok(data) {
  return {
    data:JSON.parse(JSON.stringify(data)),
    error:null,
  };
}

function page(heads=[],scope=A,next=null) {
  return ok({
    schemaVersion:1,
    storeId:scope.kind==="global"
      ? null
      : scope.storeId,
    heads,
    nextAfterIdentity:next,
  });
}

function receipt(plan) {
  return {
    schemaVersion:1,
    observedAt:plan.observedAt,
    createdIdentities:
      plan.counts.newIdentities,
    updatedHeads:
      plan.changes.length-plan.counts.newIdentities,
    appendedEvents:
      plan.counts.appendedEvents,
    exactReplays:0,
    sameDayEventsSuppressed:
      plan.counts.sameDayEventsSuppressed,
  };
}

test("01 real engine and history plan reach exactly one trusted writer",async()=>{
  const input=run([fact(1)]);

  const calls=[];

  const result=await persist(
    input,
    async(name,args)=>{
      calls.push({name,args});

      if(name===R.heads) return page();

      assert.equal(name,R.apply);
      assert.deepEqual(
        Object.keys(args),["p_plan"],
      );

      const plan=args.p_plan;
      const change=plan.changes[0];
      const observation=change.next.latestObservation;

      // Actual SQL contract fields, not fabricated fixtures.
      assert.equal(
        observation.presentation.presentationVersion,1,
      );

      assert.equal(
        observation.presentation.classification.reason,
        "RULE_CONDITION_MET",
      );

      assert.equal(
        observation.presentation.recommendation
          .humanDecisionRequired,true,
      );

      assert.equal(
        observation.presentation.recommendation
          .automaticExecution,false,
      );

      assert.equal(
        change.event.evolution,"new",
      );

      return ok(receipt(plan));
    },
  );

  assert.deepEqual(
    calls.map(item=>item.name),
    [R.heads,R.apply],
  );

  assert.deepEqual(calls[0].args,{
    p_store_id:A.storeId,
    p_after_identity:null,
    p_limit:250,
  });

  assert.deepEqual(
    result.plan,
    planned([fact(1)]),
  );

  assert.equal(result.status,"confirmed");
  assert.equal(result.receipt.createdIdentities,1);
  assert.equal(result.receipt.appendedEvents,1);

  console.log(
    "EVIDENCE|ACTUAL_PLANNER_SQL_CONTRACT_FIELDS|PASS",
  );
});

test("02 empty and exact-replay plans make no write",async()=>{
  const first=planned([fact(1)]);

  let writes=0;

  const empty=await persist(
    run([]),
    async name=>{
      if(name===R.apply) writes++;
      return page();
    },
  );

  assert.equal(empty.status,"no_changes");

  const replay=await persist(
    run([fact(1)]),
    async name=>{
      if(name===R.apply) writes++;

      return page(
        first.changes.map(c=>c.next),
      );
    },
  );

  assert.equal(replay.status,"no_changes");
  assert.equal(replay.plan.counts.exactReplays,1);
  assert.equal(replay.receipt,null);
  assert.equal(writes,0);
});

test("03 same-day dedup and new-day persistence retain compare-and-swap",async()=>{
  const first=planned([fact(1)]);

  let current=first.changes.map(c=>c.next);

  const rpc=async(name,args)=>{
    if(name===R.heads) return page(current);

    assert.equal(name,R.apply);

    const plan=args.p_plan;

    assert.equal(
      plan.changes[0].expectedLatestObservedAt,
      current[0].latestObservedAt,
    );

    current=plan.changes.map(c=>c.next);

    return ok(receipt(plan));
  };

  const sameDay=await persist(
    run([fact(1)],D2),rpc,
  );

  assert.equal(
    sameDay.receipt.sameDayEventsSuppressed,1,
  );

  assert.equal(
    sameDay.receipt.appendedEvents,0,
  );

  const nextDay=await persist(
    run([fact(1)],D3),rpc,
  );

  assert.equal(
    nextDay.receipt.appendedEvents,1,
  );

  assert.equal(
    nextDay.plan.changes[0].event.evolution,
    "persistent",
  );
});

test("04 global history loads more than one page without truncation",async()=>{
  const inputs=Array.from(
    {length:251},
    (_,i)=>fact(
      1,A,
      "commitment_group_"+String(i).padStart(4,"0"),
    ),
  );

  const heads=planned(inputs,D1,G)
    .changes.map(item=>item.next)
    .sort((a,b)=>Buffer.compare(
      Buffer.from(a.identity),
      Buffer.from(b.identity),
    ));

  assert.equal(heads.length,251);

  const calls=[];

  const result=await persist(
    run([],D2,G),
    async(name,args)=>{
      calls.push({name,args});

      assert.equal(name,R.heads);
      assert.equal(args.p_store_id,null);

      if(args.p_after_identity===null) {
        return page(
          heads.slice(0,250),
          G,
          heads[249].identity,
        );
      }

      assert.equal(
        args.p_after_identity,
        heads[249].identity,
      );

      return page(heads.slice(250),G);
    },
  );

  assert.equal(result.readPages,2);
  assert.equal(result.previousHeadCount,251);
  assert.equal(
    result.plan.unobservedPreviousIdentities.length,
    251,
  );

  assert.equal(result.status,"no_changes");
  assert.equal(calls.length,2);

  console.log(
    "EVIDENCE|PAGINATION_WITHOUT_TRUNCATION|251",
  );
});

test("05 malformed and nonadvancing pages fail before writes",async()=>{
  const head=planned([fact(1)]).changes[0].next;

  let writes=0;

  const cases=[
    page([head],A,head.identity),
    page([head,head]),
    ok({
      schemaVersion:1,
      storeId:A.storeId,
      heads:[],
      nextAfterIdentity:null,
      unexpected:true,
    }),
  ];

  for(const response of cases) {
    await assert.rejects(
      ()=>persist(
        run([fact(1)],D2),
        async name=>{
          if(name===R.apply) writes++;
          return response;
        },
      ),
      /INSIGHT_HISTORY_STORE:/,
    );
  }

  assert.equal(writes,0);
});

test("06 store isolation and historical presentation parity",async()=>{
  const foreign=planned(
    [fact(1,B)],D1,B,
  ).changes[0].next;

  let writes=0;

  await assert.rejects(
    ()=>persist(
      run([fact(1)],D2),
      async name=>{
        if(name===R.apply) writes++;
        return page([foreign]);
      },
    ),
    /SCOPE_LEAK/,
  );

  const head=structuredClone(
    planned([fact(1)]).changes[0].next,
  );

  head.latestObservation.presentation
    .recommendation.automaticExecution=true;

  await assert.rejects(
    ()=>persist(
      run([fact(1)],D2),
      async name=>{
        if(name===R.apply) writes++;
        return page([head]);
      },
    ),
    /OBSERVATION_PARITY_FAILURE/,
  );

  assert.equal(writes,0);
});

test("07 failed reads and uncertain writes never retry or leak private errors",async()=>{
  let calls=0;

  await assert.rejects(
    ()=>persist(
      run([fact(1)]),
      async()=>{
        calls++;
        throw new Error("PRIVATE_TEST_SECRET");
      },
    ),
    error=>
      error.message==="INSIGHT_HISTORY_STORE:READ_FAILED",
  );

  assert.equal(calls,1);

  const scenarios=[
    async()=>{
      throw new Error("PRIVATE_TEST_SECRET");
    },
    async()=>({
      data:null,
      error:{
        message:"ZION_INSIGHT_VERSION_CONFLICT",
      },
    }),
  ];

  for(const failure of scenarios) {
    calls=0;

    await assert.rejects(
      ()=>persist(
        run([fact(1)]),
        async name=>{
          calls++;

          if(name===R.heads) return page();

          return failure();
        },
      ),
      error=>error.message===
        "INSIGHT_HISTORY_STORE:WRITE_OUTCOME_UNCONFIRMED",
    );

    assert.equal(calls,2);
  }

  console.log(
    "EVIDENCE|NO_AUTOMATIC_WRITE_RETRY|PASS",
  );
});

test("08 write receipt reconciliation rejects forged results and accepts SQL replay",async()=>{
  const input=run([fact(1)]);

  const changes=[
    {createdIdentities:2},
    {appendedEvents:0},
    {observedAt:D3},
    {updatedHeads:-1},
    {unexpected:true},
  ];

  for(const mutation of changes) {
    let calls=0;

    await assert.rejects(
      ()=>persist(
        input,
        async(name,args)=>{
          calls++;

          if(name===R.heads) return page();

          return ok({
            ...receipt(args.p_plan),
            ...mutation,
          });
        },
      ),
      /WRITE_OUTCOME_UNCONFIRMED/,
    );

    assert.equal(calls,2);
  }

  const replay=await persist(
    input,
    async(name,args)=>{
      if(name===R.heads) return page();

      return ok({
        ...receipt(args.p_plan),
        createdIdentities:0,
        appendedEvents:0,
        exactReplays:1,
      });
    },
  );

  assert.equal(replay.status,"confirmed");
  assert.equal(replay.receipt.exactReplays,1);

  console.log(
    "EVIDENCE|WRITE_RECEIPT_RECONCILIATION|PASS",
  );
});

test("09 stale history and invalid run fail without applying writes",async()=>{
  const later=planned(
    [fact(1)],D3,
  ).changes[0].next;

  let writes=0;

  await assert.rejects(
    ()=>persist(
      run([fact(1)],D2),
      async name=>{
        if(name===R.apply) writes++;
        return page([later]);
      },
    ),
    /STALE_OBSERVATION/,
  );

  assert.equal(writes,0);

  let calls=0;

  await assert.rejects(
    ()=>persist(
      {
        ...run([fact(1)]),
        schemaVersion:99,
      },
      async()=>{
        calls++;
        return page();
      },
    ),
    /INVALID_HISTORY_INPUT/,
  );

  assert.equal(calls,0);
});

test("10 event pagination preserves clock identity evolution and scope",async()=>{
  const change=planned(
    [fact(1)],
  ).changes[0];

  const next=history.planInsightHistory(
    run([fact(2)],D2),
    [change.next],
  ).changes[0];

  const identity=change.identity;

  function eventResponse(events,nextBefore=null) {
    return ok({
      schemaVersion:1,
      storeId:A.storeId,
      identity,
      events,
      nextBefore,
    });
  }

  const first=await readEvents(
    A,identity,null,1,
    async(name,args)=>{
      assert.equal(name,R.events);

      assert.deepEqual(args,{
        p_identity:identity,
        p_store_id:A.storeId,
        p_before:null,
        p_limit:1,
      });

      return eventResponse(
        [next.event],D2,
      );
    },
  );

  assert.equal(first.nextBefore,D2);

  const second=await readEvents(
    A,identity,D2,1,
    async(name,args)=>{
      assert.equal(args.p_before,D2);
      return eventResponse([change.event]);
    },
  );

  assert.equal(second.nextBefore,null);

  assert.deepEqual(
    second.events[0],
    change.event,
  );

  await assert.rejects(
    ()=>readEvents(
      A,identity,D2,1,
      async()=>eventResponse([next.event]),
    ),
    /EVENT_PARITY_FAILURE/,
  );

  await assert.rejects(
    ()=>readEvents(
      A,identity,null,1,
      async()=>eventResponse([{
        ...change.event,
        evolution:"improved",
      }]),
    ),
    /EVENT_PREVIOUS_SEVERITY_MISMATCH/,
  );

  let calls=0;

  await assert.rejects(
    ()=>readEvents(
      B,identity,null,1,
      async()=>{
        calls++;
        return eventResponse([]);
      },
    ),
    /SCOPE_LEAK/,
  );

  assert.equal(calls,0);

  assert.equal(
    store.INSIGHT_HISTORY_STORE_POLICY
      .productionWiringEnabled,
    false,
  );

  assert.equal(
    store.INSIGHT_HISTORY_STORE_POLICY
      .automaticWriteRetry,
    false,
  );

  assert.equal(
    store.INSIGHT_HISTORY_STORE_POLICY
      .normalizationEnabled,
    true,
  );

  const source=fs.readFileSync(
    require.resolve(
      "./zion-admin-intelligence-insight-history-store.ts",
    ),
    "utf8",
  );

  assert.match(source,/^import "server-only";/);

  const forbidden = /process\.env|createClient\(|fetch\(|\.from\(|setInterval\(/;

  // Exempt only the two exact, legitimate UTF-8 conversions.
  // All other occurrences of .from( remain forbidden.
  let auditedSource = source;
  for (const call of [
    'Buffer.from(a,"utf8")',
    'Buffer.from(b,"utf8")',
  ]) {
    assert.equal(auditedSource.split(call).length,2);
    auditedSource=auditedSource.replace(call,"BUFFER_UTF8_CONVERSION");
  }

  assert.doesNotMatch(auditedSource,forbidden);

  for (const sample of [
    'supabase.from("stores")',
    'client.from("messages")',
    'createClient(url,key)',
    'fetch(url)',
    'process.env.SECRET',
    'setInterval(callback,1000)',
  ]) {
    assert.match(sample,forbidden);
  }

  console.log("EVIDENCE|EXACT_BUFFER_EXEMPTION_AND_FORBIDDEN_GUARDS|PASS");

  console.log(
    "EVIDENCE|EVENT_READER_SCOPE_AND_CURSOR|PASS",
  );

  console.log(
    "LIMITATION|INJECTED_TRANSPORT_NOT_POSTGRES_RUNTIME",
  );
});


test("11 lifecycle survives RPC roundtrip, uncertainty, same-day recurrence and replay",async()=>{
  let current=[]; const events=[]; let writes=0;
  const rpc=async(name,args)=>{
    if(name===R.heads) return page(current);
    assert.equal(name,R.apply); writes++;
    const p=args.p_plan;
    current=p.changes.map(c=>structuredClone(c.next));
    events.push(...p.changes.filter(c=>c.event!==null).map(c=>c.event));
    return ok(receipt(p));
  };
  await persist(run([fact(1)],D1),rpc);
  await persist(run([fact(0)],"2026-12-01T10:00:00.000000Z"),rpc);
  const unknown=structuredClone(fact(0));
  unknown.evidence.fact={metric:{value:null,availability:"unavailable",reason:"NO_TEST_EVIDENCE"},proof:"unverified"};
  await persist(run([unknown],"2026-12-01T11:00:00.000000Z"),rpc);
  assert.equal(current[0].lifecycle.status,"normalized");
  await persist(run([fact(1)],D2),rpc);
  assert.equal(current[0].lifecycle.status,"active");
  assert.equal(current[0].lifecycle.recurrenceCount,1);
  assert.deepEqual(events.map(e=>e.evolution),["new","normalized","evidence_insufficient","recurring"]);
  assert.equal((await persist(run([fact(1)],D2),rpc)).status,"no_changes");
  assert.equal(writes,4);
  const read=await readEvents(A,current[0].identity,null,10,async()=>ok({
    schemaVersion:1,storeId:A.storeId,identity:current[0].identity,
    events:[...events].reverse(),nextBefore:null,
  }));
  assert.deepEqual(read.events.map(e=>e.evolution),["recurring","evidence_insufficient","normalized","new"]);
});

test("12 forged or absent lifecycle fails before any write, including unobserved heads",async()=>{
  const head=planned([fact(1)]).changes[0].next;
  const missing=structuredClone(head);delete missing.lifecycle;
  const forged=structuredClone(head);forged.lifecycle.recurrenceCount=1;
  const wrong=structuredClone(head);wrong.lifecycle.identity="foreign";
  const partial=structuredClone(head);partial.latestObservation.evaluations=[];
  for(const bad of [missing,forged,wrong,partial]) {
    let writes=0;
    await assert.rejects(()=>persist(run([],D2),async name=>{
      if(name===R.apply) writes++;
      return page([bad]);
    }));
    assert.equal(writes,0);
  }
});
