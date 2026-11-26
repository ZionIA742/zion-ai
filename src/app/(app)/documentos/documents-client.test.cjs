const fs=require("node:fs");
const path=require("node:path");
const assert=require("node:assert/strict");
const test=require("node:test");
const ts=require("typescript");

const source=fs.readFileSync(
  path.join(__dirname,"documents-client.ts"),"utf8"
);

const js=ts.transpileModule(source,{
  compilerOptions:{
    module:ts.ModuleKind.CommonJS,
    target:ts.ScriptTarget.ES2022
  }
}).outputText;

const exportsObject={};
new Function("exports",js)(exportsObject);

const {
  loadDocuments,
  documentListUrl,
  periodBounds,
  filterDocumentOrigin
}=exportsObject;

const scope={
  organizationId:"11111111-1111-4111-8111-111111111111",
  storeId:"22222222-2222-4222-8222-222222222222",
  userId:"33333333-3333-4333-8333-333333333333"
};

const version="44444444-4444-4444-8444-444444444444";
const filters={q:"",linkage:"all"};

function row(kind,n,overrides={}){
  return {
    kind,
    id:"55555555-5555-4555-8555-"+String(n).padStart(12,"0"),
    number:"DOC-"+n,
    title:"Documento",
    customerName:null,
    totalCents:1000,
    status:"pending_review",
    createdAt:"2026-11-25T13:00:00Z",
    leadId:null,
    currentVersionId:version,
    origin:"human",
    humanEditEligible:true,
    pdfState:"metadata_ready",
    currentVersion:{
      id:version,
      versionNumber:1,
      sizeBytes:100
    },
    ...overrides
  };
}

function response(url,documents,hasMore=false,overrides={}){
  const params=new URL(url,"https://zion.test").searchParams;
  const offset=Number(params.get("offset"));

  return Response.json({
    ok:true,
    ...scope,
    kind:params.get("kind"),
    documents,
    pagination:{
      limit:100,
      offset,
      hasMore,
      nextOffset:hasMore?offset+100:null
    },
    ...overrides
  });
}

const signal=()=>new AbortController().signal;

test("URL preserves exact scope and search filters",()=>{
  const url=documentListUrl(
    scope,"quote",
    {q:"Jo\u00e3o D'\u00c1vila",linkage:"unlinked",
      from:"2026-11-01T03:00:00.000Z"},
    100
  );

  const params=new URL(url,"https://zion.test").searchParams;

  for(const [key,value] of Object.entries(scope)){
    assert.equal(params.get(key),value);
  }

  assert.equal(params.get("q"),"Jo\u00e3o D'\u00c1vila");
  assert.equal(params.get("linkage"),"unlinked");
  assert.equal(params.get("offset"),"100");
  assert.equal(params.get("limit"),"100");
});

test("period uses Sao Paulo calendar boundaries",()=>{
  assert.deepEqual(
    periodBounds(7,new Date("2026-11-26T01:00:00Z")),
    {
      from:"2026-11-19T03:00:00.000Z",
      before:"2026-11-26T03:00:00.000Z"
    }
  );

  assert.deepEqual(periodBounds(0),{});
});

test("all combines both document types in chronological order",async()=>{
  const calls=[];

  const rows=await loadDocuments(
    scope,"all",filters,signal(),
    async url=>{
      const kind=new URL(url,"https://zion.test")
        .searchParams.get("kind");

      calls.push(kind);

      return response(url,[
        row(kind,1,{
          createdAt:kind==="quote"
            ?"2026-11-26T00:00:00Z"
            :"2026-11-25T00:00:00Z"
        })
      ]);
    }
  );

  assert.deepEqual(calls.sort(),["contract","quote"]);
  assert.deepEqual(rows.map(r=>r.kind),["quote","contract"]);
});

test("loads all relevant pages before filtering origin",async()=>{
  const calls=[];

  const rows=await loadDocuments(
    scope,"quote",filters,signal(),
    async url=>{
      const offset=Number(new URL(url,"https://zion.test")
        .searchParams.get("offset"));

      calls.push(offset);

      return offset===0
        ?response(url,Array.from(
          {length:100},(_,i)=>row("quote",i+1,{origin:"legacy"})
        ),true)
        :response(url,[row("quote",101)]);
    }
  );

  assert.equal(rows.length,101);
  assert.deepEqual(calls,[0,100]);
  assert.equal(filterDocumentOrigin(rows,"human").length,1);
});

test("foreign scope or user is rejected",async()=>{
  for(const key of Object.keys(scope)){
    await assert.rejects(
      loadDocuments(scope,"quote",filters,signal(),
        async url=>response(url,[],false,{[key]:version})),
      /DOCUMENTS_RESPONSE_INVALID/
    );
  }
});

test("wrong type duplicate and mismatched version are rejected",async()=>{
  for(const rows of [
    [row("contract",1)],
    [row("quote",1),row("quote",1)],
    [row("quote",1,{currentVersionId:scope.userId})]
  ]){
    await assert.rejects(
      loadDocuments(scope,"quote",filters,signal(),
        async url=>response(url,rows)),
      /DOCUMENTS_RESPONSE_INVALID/
    );
  }
});

test("access failure and malformed pagination fail closed",async()=>{
  await assert.rejects(
    loadDocuments(scope,"quote",filters,signal(),
      async()=>new Response(null,{status:403})),
    /DOCUMENTS_ACCESS_DENIED/
  );

  await assert.rejects(
    loadDocuments(scope,"quote",filters,signal(),
      async url=>response(url,[],true)),
    /DOCUMENTS_RESPONSE_INVALID/
  );
});

test("query cap never returns silently truncated results",async()=>{
  let calls=0;

  await assert.rejects(
    loadDocuments(scope,"quote",filters,signal(),
      async url=>{
        const start=calls++*100;

        return response(url,Array.from(
          {length:100},(_,i)=>row("quote",start+i+1)
        ),true);
      }
    ),
    /DOCUMENTS_QUERY_TOO_BROAD/
  );

  assert.equal(calls,20);
});

test("aborted request cannot return data",async()=>{
  const controller=new AbortController();

  await assert.rejects(
    loadDocuments(scope,"quote",filters,controller.signal,
      async url=>{
        controller.abort();
        return response(url,[row("quote",1)]);
      }
    )
  );
});
