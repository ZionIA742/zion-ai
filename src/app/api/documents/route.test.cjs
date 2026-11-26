const fs = require("node:fs");
const path = require("node:path");
const assert = require("node:assert/strict");
const test = require("node:test");
const ts = require("typescript");

const source = fs.readFileSync(
  path.join(__dirname,"route-handler.ts"),"utf8"
);

const js = ts.transpileModule(source,{
  compilerOptions:{
    module:ts.ModuleKind.CommonJS,
    target:ts.ScriptTarget.ES2022
  }
}).outputText;

const provenancePath = path.resolve(
  "src/lib/server/sales-quotes/human-quote-edit-provenance.ts"
);

const provenanceJs = ts.transpileModule(
  fs.readFileSync(provenancePath,"utf8"),{
    compilerOptions:{
      module:ts.ModuleKind.CommonJS,
      target:ts.ScriptTarget.ES2022
    }
  }
).outputText;

const provenance = {};

new Function("require","exports",provenanceJs)(
  require,provenance
);

const exportsObject = {};

new Function("require","exports",js)(
  name => {
    if (name === "@/lib/server/store-api-access")
      return {resolveStoreApiAccess:()=>{throw Error("LIVE_AUTH");}};

    if (name === "@/lib/server/store-contract-templates/template-management")
      return {createServiceSupabaseClient:()=>{throw Error("LIVE_DB");}};

    if (name === "@/lib/server/sales-quotes/human-quote-edit-provenance")
      return provenance;

    throw Error("UNEXPECTED_IMPORT: "+name);
  },
  exportsObject
);

const createHandler = exportsObject.createDocumentsListGetHandler;

const org = "11111111-1111-4111-8111-111111111111";
const store = "22222222-2222-4222-8222-222222222222";
const user = "33333333-3333-4333-8333-333333333333";
const id = "44444444-4444-4444-8444-444444444444";
const lead = "55555555-5555-4555-8555-555555555555";
const version = "66666666-6666-4666-8666-666666666666";
const other = "77777777-7777-4777-8777-777777777777";

function row(overrides={}){
  return {
    id,
    organization_id:org,
    store_id:store,
    lead_id:null,
    current_version_id:version,
    quote_number:"ORC-TEST",
    contract_number:"CTR-TEST",
    title:"Documento",
    customer_name:"Cliente de teste",
    total_cents:123450,
    customer_phone:"PRIVATE_PHONE",
    status:"pending_review",
    created_at:"2026-11-25T12:00:00Z",
    internal_notes:"DO_NOT_EXPOSE",
    ...overrides
  };
}

function versionRow(overrides={}){
  return {
    id:version,
    quote_id:id,
    contract_id:id,
    organization_id:org,
    store_id:store,
    version_number:1,
    mime_type:"application/pdf",
    size_bytes:1234,
    storage_bucket:"private-bucket",
    storage_path:"PRIVATE_PATH",
    ...overrides
  };
}

function setup(options={}){
  const calls=[];
  let serviceCalls=0;
  const versionCalls=[];

  const versionQuery={
    select(value){
      versionCalls.push(["select",value]);
      return this;
    },
    eq(key,value){
      versionCalls.push(["eq",key,value]);
      return this;
    },
    in(key,ids){
      versionCalls.push(["in",key,ids]);

      return Promise.resolve({
        data:Object.hasOwn(options,"versions")
          ? options.versions
          : [versionRow()],
        error:options.versionError ?? null
      });
    }
  };

  const query={
    select(value){calls.push(["select",value]);return this;},
    eq(key,value){calls.push(["eq",key,value]);return this;},
    or(value){calls.push(["or",value]);return this;},
    is(key,value){calls.push(["is",key,value]);return this;},
    not(key,op,value){calls.push(["not",key,op,value]);return this;},
    gte(key,value){calls.push(["gte",key,value]);return this;},
    lt(key,value){calls.push(["lt",key,value]);return this;},
    order(key,value){calls.push(["order",key,value]);return this;},
    range(start,end){
      calls.push(["range",start,end]);

      return Promise.resolve({
        data:Object.hasOwn(options,"data")
          ? options.data
          : [row()],
        error:options.error ?? null
      });
    }
  };

  const handler=createHandler({
    resolveAccess:async args=>{
      assert.equal(args.requirement,"active");

      if(options.authThrows)throw Error("AUTH_ERROR");

      return options.access ?? {
        ok:true,
        organizationId:org,
        storeId:store,
        sessionUserId:user
      };
    },
    createServiceClient:()=>{
      serviceCalls++;

      return {
        from(table){
          if(table.endsWith("_versions")){
            versionCalls.push(["from",table]);
            return versionQuery;
          }

          calls.push(["from",table]);
          return query;
        }
      };
    }
  });

  async function run(overrides={},suffix=""){
    const params=new URLSearchParams({
      organizationId:org,
      storeId:store,
      userId:user,
      kind:"quote",
      ...overrides
    });

    return handler(new Request(
      "https://zion.test/api/documents?"+params.toString()+suffix
    ));
  }

  return {run,calls,versionCalls,serviceCalls:()=>serviceCalls};
}

test("lists quotes with and without lead",async()=>{
  const s=setup({
    data:[row(),row({id:other,lead_id:lead})]
  });

  const response=await s.run();
  const body=await response.json();

  assert.equal(response.status,200);
  assert.equal(response.headers.get("cache-control"),"no-store");
  assert.equal(body.documents.length,2);
  assert.equal(body.documents[0].leadId,null);
  assert.equal(body.documents[1].leadId,lead);
  assert.equal(body.documents[0].number,"ORC-TEST");
  assert.equal(body.userId,user);
  assert.ok(!JSON.stringify(body).includes("DO_NOT_EXPOSE"));

  assert.deepEqual(s.calls.filter(c=>c[0]==="eq"),[
    ["eq","organization_id",org],
    ["eq","store_id",store]
  ]);

  assert.deepEqual(s.calls[0],["from","sales_quotes"]);
});

test("lists contracts independently",async()=>{
  const s=setup();
  const response=await s.run({kind:"contract"});
  const body=await response.json();

  assert.equal(response.status,200);
  assert.equal(body.documents[0].kind,"contract");
  assert.equal(body.documents[0].number,"CTR-TEST");
  assert.deepEqual(s.calls[0],["from","sales_contracts"]);
});

test("denied access never opens privileged client",async()=>{
  for(const status of [401,403,409,503]){
    const s=setup({
      access:{
        ok:false,
        httpStatus:status,
        payload:{ok:false,error:"DENIED",message:"Denied"}
      }
    });

    assert.equal((await s.run()).status,status);
    assert.equal(s.serviceCalls(),0);
  }
});

test("foreign organization is denied",async()=>{
  const s=setup();
  assert.equal((await s.run({organizationId:other})).status,403);
  assert.equal(s.serviceCalls(),0);
});

test("foreign store is denied",async()=>{
  const s=setup();
  assert.equal((await s.run({storeId:other})).status,403);
  assert.equal(s.serviceCalls(),0);
});

test("changed user is denied",async()=>{
  const s=setup();
  assert.equal((await s.run({userId:other})).status,403);
  assert.equal(s.serviceCalls(),0);
});

test("invalid duplicate and unsupported parameters are denied",async()=>{
  const s=setup();

  assert.equal((await s.run({storeId:""})).status,400);
  assert.equal((await s.run({userId:"invalid"})).status,400);
  assert.equal((await s.run({},"&storeId="+store)).status,400);
  assert.equal((await s.run({},"&unknown=1")).status,400);
  assert.equal(s.serviceCalls(),0);
});

test("invalid document kind is denied",async()=>{
  const s=setup();
  assert.equal((await s.run({kind:"external"})).status,400);
  assert.equal(s.serviceCalls(),0);
});

test("database error does not disclose internal details",async()=>{
  const s=setup({error:{message:"PRIVATE_INTERNAL_ERROR"}});
  const response=await s.run();

  assert.equal(response.status,500);
  assert.ok(!(await response.text()).includes("PRIVATE_INTERNAL_ERROR"));
});

test("foreign returned rows are rejected",async()=>{
  for(const values of [
    {organization_id:other},
    {store_id:other}
  ]){
    const s=setup({data:[row(values)]});
    const response=await s.run();

    assert.equal(response.status,500);
    assert.ok(!Object.hasOwn(await response.json(),"documents"));
  }
});

test("malformed data and invalid version identity are rejected",async()=>{
  for(const data of [
    null,
    {},
    [row({current_version_id:"invalid"})],
    [row({lead_id:"invalid"})]
  ]){
    const s=setup({data});
    assert.equal((await s.run()).status,500);
  }
});

test("pagination is bounded and returns next offset",async()=>{
  const s=setup({
    data:[row(),row({id:other}),row({id:lead})]
  });

  const response=await s.run({limit:"2",offset:"5"});
  const body=await response.json();

  assert.equal(response.status,200);
  assert.equal(body.documents.length,2);

  assert.deepEqual(body.pagination,{
    limit:2,offset:5,hasMore:true,nextOffset:7
  });

  assert.deepEqual(s.calls.at(-1),["range",5,7]);
});

test("invalid pagination cannot query the database",async()=>{
  const s=setup();

  for(const params of [
    {limit:"0"},{limit:"101"},{offset:"-1"},{offset:"1.2"}
  ]){
    assert.equal((await s.run(params)).status,400);
  }

  assert.equal(s.serviceCalls(),0);
});

test("duplicate rows are rejected",async()=>{
  const s=setup({data:[row(),row()]});
  assert.equal((await s.run()).status,500);
});

test("auth exception cannot open service client",async()=>{
  const s=setup({authThrows:true});
  assert.equal((await s.run()).status,500);
  assert.equal(s.serviceCalls(),0);
});

test("empty result is explicit and valid",async()=>{
  const s=setup({data:[]});
  const response=await s.run();
  const body=await response.json();

  assert.equal(response.status,200);
  assert.deepEqual(body.documents,[]);
  assert.equal(body.pagination.hasMore,false);
  assert.equal(body.pagination.nextOffset,null);
});


test("human and legacy provenance remain distinct",async()=>{
  const s=setup({
    data:[
      row({
        metadata:{
          created_via:"api_sales_quotes_create",
          creation_actor_kind:"user",
          creation_actor_user_id:user
        }
      }),
      row({
        id:other,
        current_version_id:null,
        metadata:{
          created_via:"api_sales_quotes_create",
          legacy_human_edit_eligible:true
        }
      }),
      row({
        id:lead,
        current_version_id:null,
        metadata:{
          creation_actor_kind:"user"
        }
      })
    ]
  });

  const response=await s.run();
  const body=await response.json();

  assert.equal(response.status,200);

  assert.deepEqual(
    body.documents.map(d=>[d.origin,d.humanEditEligible]),
    [["human",true],["legacy",true],["unknown",false]]
  );

  assert.ok(!JSON.stringify(body).includes("creation_actor_user_id"));
});

test("unversioned documents do not trigger version queries",async()=>{
  const s=setup({
    data:[row({current_version_id:null})]
  });

  const body=await (await s.run()).json();

  assert.equal(body.documents[0].pdfState,"no_version");
  assert.equal(body.documents[0].currentVersion,null);
  assert.deepEqual(s.versionCalls,[]);
});

test("missing or incompatible versions are unavailable",async()=>{
  for(const versions of [
    [],
    [versionRow({quote_id:other})]
  ]){
    const s=setup({versions});
    const body=await (await s.run()).json();

    assert.equal(
      body.documents[0].pdfState,"version_inconsistent"
    );

    assert.equal(body.documents[0].currentVersion,null);
  }
});

test("PDF metadata is classified without exposing storage paths",async()=>{
  const valid=setup();
  const body=await (await valid.run()).json();

  assert.equal(body.documents[0].pdfState,"metadata_ready");

  assert.deepEqual(body.documents[0].currentVersion,{
    id:version,
    versionNumber:1,
    sizeBytes:1234
  });

  assert.ok(!JSON.stringify(body).includes("PRIVATE_PATH"));
  assert.ok(!JSON.stringify(body).includes("private-bucket"));

  for(const overrides of [
    {mime_type:"image/jpeg"},
    {storage_path:""},
    {storage_bucket:null}
  ]){
    const s=setup({versions:[versionRow(overrides)]});
    const result=await (await s.run()).json();

    assert.equal(
      result.documents[0].pdfState,"metadata_incomplete"
    );
  }
});

test("foreign and duplicate version rows are rejected",async()=>{
  for(const versions of [
    [versionRow({organization_id:other})],
    [versionRow({store_id:other})],
    [versionRow({id:other})],
    [versionRow(),versionRow()]
  ]){
    const s=setup({versions});
    const response=await s.run();

    assert.equal(response.status,500);
    assert.ok(!Object.hasOwn(await response.json(),"documents"));
  }
});

test("version query errors do not disclose database details",async()=>{
  const s=setup({
    versionError:{message:"PRIVATE_VERSION_ERROR"}
  });

  const response=await s.run();

  assert.equal(response.status,500);
  assert.ok(!(await response.text()).includes("PRIVATE_VERSION_ERROR"));
});

test("contracts use their own version identity and manual marker",async()=>{
  const s=setup({
    data:[row({
      metadata:{
        source:"responsible_text_draft",
        created_via:"create_sales_contract_manual_by_system"
      }
    })]
  });

  const response=await s.run({kind:"contract"});
  const body=await response.json();

  assert.equal(response.status,200);
  assert.equal(body.documents[0].origin,"manual_contract_marker");
  assert.equal(body.documents[0].pdfState,"metadata_ready");

  assert.deepEqual(
    s.versionCalls[0],
    ["from","sales_contract_versions"]
  );
});

test("version enrichment is batched and limited to visible documents",async()=>{
  const s=setup({
    data:[
      row(),
      row({id:other,current_version_id:other})
    ]
  });

  const response=await s.run({limit:"1"});
  const body=await response.json();

  assert.equal(response.status,200);
  assert.equal(body.documents.length,1);
  assert.equal(body.pagination.hasMore,true);

  assert.deepEqual(
    s.versionCalls.filter(c=>c[0]==="eq"),
    [
      ["eq","organization_id",org],
      ["eq","store_id",store]
    ]
  );

  assert.deepEqual(
    s.versionCalls.filter(c=>c[0]==="in"),
    [["in","id",[version]]]
  );
});


test("search covers quote number title and customer",async()=>{
  const s=setup();
  const response=await s.run({q:"Maria da Silva"});

  assert.equal(response.status,200);

  assert.deepEqual(
    s.calls.filter(c=>c[0]==="or"),
    [[
      "or",
      'quote_number.ilike."%Maria da Silva%",'+
      'title.ilike."%Maria da Silva%",'+
      'customer_name.ilike."%Maria da Silva%"'
    ]]
  );

  const body=await response.json();

  assert.equal(body.documents[0].customerName,"Cliente de teste");
  assert.equal(body.documents[0].totalCents,123450);
  assert.ok(!JSON.stringify(body).includes("PRIVATE_PHONE"));
});

test("contract search uses contract number and accepts accented names",async()=>{
  const s=setup();

  const response=await s.run({
    kind:"contract",
    q:"Jo\u00e3o D'\u00c1vila"
  });

  assert.equal(response.status,200);

  const filter=s.calls.find(c=>c[0]==="or")[1];

  assert.ok(filter.startsWith("contract_number.ilike."));
  assert.ok(filter.includes("Jo\u00e3o D'\u00c1vila"));
  assert.ok(!filter.includes("quote_number"));
});

test("invalid search syntax cannot reach the database",async()=>{
  for(const q of [
    "name,store_id.eq.fake",
    "test%",
    "test_",
    "test*",
    'test"',
    "test\\",
    "test\nname",
    "a".repeat(101)
  ]){
    const s=setup();

    const response=await s.run({q});

    assert.equal(response.status,400,q);
    assert.equal(s.serviceCalls(),0,q);
  }
});

test("linkage filters cover linked unlinked and all records",async()=>{
  const linked=setup();
  const unlinked=setup();
  const all=setup();

  assert.equal((await linked.run({linkage:"linked"})).status,200);
  assert.equal((await unlinked.run({linkage:"unlinked"})).status,200);
  assert.equal((await all.run({linkage:"all"})).status,200);

  assert.deepEqual(
    linked.calls.find(c=>c[0]==="not"),
    ["not","lead_id","is",null]
  );

  assert.deepEqual(
    unlinked.calls.find(c=>c[0]==="is"),
    ["is","lead_id",null]
  );

  assert.ok(!all.calls.some(c=>["not","is"].includes(c[0])));
});

test("date filter uses inclusive start and exclusive end",async()=>{
  const s=setup();

  const from="2026-11-01T03:00:00.000Z";
  const before="2026-12-01T03:00:00.000Z";

  const response=await s.run({from,before});

  assert.equal(response.status,200);

  assert.deepEqual(
    s.calls.find(c=>c[0]==="gte"),
    ["gte","created_at",from]
  );

  assert.deepEqual(
    s.calls.find(c=>c[0]==="lt"),
    ["lt","created_at",before]
  );
});

test("invalid linkage and date ranges are rejected before database access",async()=>{
  for(const params of [
    {linkage:"unknown"},
    {from:"2026-02-30T03:00:00.000Z"},
    {before:"invalid"},
    {from:"2026-11-01"},
    {
      from:"2026-12-01T03:00:00.000Z",
      before:"2026-11-01T03:00:00.000Z"
    },
    {
      from:"2026-11-01T03:00:00.000Z",
      before:"2026-11-01T03:00:00.000Z"
    }
  ]){
    const s=setup();

    assert.equal((await s.run(params)).status,400);
    assert.equal(s.serviceCalls(),0);
  }
});

test("combined filters execute before stable pagination",async()=>{
  const s=setup();

  const response=await s.run({
    q:"ORC-000063",
    linkage:"unlinked",
    from:"2026-11-01T03:00:00.000Z",
    before:"2026-12-01T03:00:00.000Z",
    limit:"10",
    offset:"20"
  });

  assert.equal(response.status,200);

  assert.deepEqual(
    s.calls.map(c=>c[0]),
    [
      "from","select","eq","eq",
      "or","is","gte","lt",
      "order","order","range"
    ]
  );

  assert.deepEqual(s.calls.at(-1),["range",20,30]);

  assert.deepEqual(
    s.calls.filter(c=>c[0]==="eq"),
    [
      ["eq","organization_id",org],
      ["eq","store_id",store]
    ]
  );
});
