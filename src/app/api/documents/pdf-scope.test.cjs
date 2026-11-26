const fs=require("node:fs");
const assert=require("node:assert/strict");
const test=require("node:test");
const ts=require("typescript");

const id=n=>String(n).repeat(8)+"-1111-4111-8111-111111111111";

const organizationId=id(1);
const storeId=id(2);
const userId=id(3);
const documentId=id(4);
const versionId=id(5);
const foreignId=id(6);

function compile(file,loader){
  const code=ts.transpileModule(fs.readFileSync(file,"utf8"),{
    compilerOptions:{
      module:ts.ModuleKind.CommonJS,
      target:ts.ScriptTarget.ES2022
    }
  }).outputText;

  const result={exports:{}};

  new Function("require","module","exports",code)(
    loader,result,result.exports
  );

  return result.exports;
}

const helper=compile(
  "src/lib/server/document-pdf-scope.ts",require
);

class AccessError extends Error{
  constructor(a,b,c){
    super(c);
    this.status=a;
    this.code=b;
  }
}

function setup(kind,options={}){
  const calls={access:0,resolve:0,sign:0};
  const contract=kind==="contract";
  const ownerColumn=contract?"contract_id":"quote_id";

  const version={
    id:versionId,
    [ownerColumn]:documentId,
    organization_id:organizationId,
    store_id:storeId,
    storage_bucket:"private",
    storage_path:"org/store/document.pdf",
    mime_type:"application/pdf",
    original_filename:"document.pdf",
    ...options.version
  };

  const document={
    id:documentId,
    organization_id:organizationId,
    store_id:storeId,
    current_version_id:versionId,
    ...options.document
  };

  const query={
    select(){return this;},
    eq(){return this;},
    async maybeSingle(){return {data:version,error:null};}
  };

  const supabase={
    from(){return query;},
    storage:{
      from(){
        return {
          async createSignedUrl(){
            calls.sign++;
            return {
              data:{signedUrl:"https://storage.invalid/document.pdf"},
              error:null
            };
          }
        };
      }
    }
  };

  const scope={
    organizationId,
    store:{id:storeId,organization_id:organizationId},
    user:{id:userId},
    userId,
    quote:document,
    contract:document,
    currentVersion:version,
    supabase,
    ...options.scope
  };

  const access={
    ok:true,
    organizationId,
    storeId,
    sessionUserId:userId
  };

  const resolveAccess=async()=>{
    calls.access++;

    if(options.denied){
      return {
        ok:false,httpStatus:403,
        payload:{ok:false,error:"FORBIDDEN"}
      };
    }

    return access;
  };

  const resolveDocument=async()=>{
    calls.resolve++;
    return scope;
  };

  const file=contract
    ?"src/app/api/sales-contracts/[contractId]/signed-pdf-url/route-handler.ts"
    :"src/app/api/sales-quotes/[quoteId]/signed-pdf-url/route.ts";

  const mod=compile(file,name=>{
    if(name==="next/server")return {NextResponse:Response};

    if(name.endsWith("/document-pdf-scope"))return helper;

    if(name.endsWith("/store-api-access")){
      return {resolveStoreApiAccess:resolveAccess};
    }

    if(name.endsWith("/store-api-response")){
      return {
        createStoreApiDeniedResponse:a=>
          Response.json(a.payload,{status:a.httpStatus})
      };
    }

    if(name.endsWith("/quote-auth")){
      return {
        QuoteAccessError:AccessError,
        resolveAuthorizedExistingQuote:resolveDocument
      };
    }

    if(name.endsWith("/contract-auth")){
      return {
        ContractAccessError:AccessError,
        resolveExistingContractForAuthorizedStoreScope:resolveDocument
      };
    }

    if(name.endsWith("/zion-admin-diagnostic-backend-next")){
      return {withBackendDiagnosticRoute:(_p,_m,handler)=>handler};
    }

    throw Error("UNEXPECTED_IMPORT: "+name);
  });

  const versionParam=contract
    ?"expectedContractVersionId":"expectedQuoteVersionId";

  async function run(overrides={},duplicate=false){
    const url=new URL("https://zion.invalid/pdf");

    for(const [k,v] of Object.entries({
      organizationId,storeId,userId,
      [versionParam]:versionId,
      ...overrides
    })){
      if(v!==null)url.searchParams.set(k,v);
    }

    if(duplicate)url.searchParams.append(versionParam,versionId);

    const response=await mod.GET(
      new Request(url),
      {
        params:Promise.resolve(
          contract?{contractId:documentId}:{quoteId:documentId}
        )
      }
    );

    if(
      response.status===303 ||
      response.headers.get("Content-Type")?.includes("text/html")
    ){
      return {
        http:response.status,
        location:response.headers.get("Location"),
        cache:response.headers.get("Cache-Control"),
        referrer:response.headers.get("Referrer-Policy"),
        html:await response.text()
      };
    }

    return {http:response.status,body:await response.json()};
  }

  return {calls,run,versionParam};
}

for(const kind of ["quote","contract"]){

  test(kind+" exact scoped PDF is signed",async()=>{
    const h=setup(kind);
    const r=await h.run();

    assert.equal(r.http,200);
    assert.equal(r.body[kind+"Id"],documentId);
    assert.equal(r.body[kind+"VersionId"],versionId);
    assert.equal(r.body.organizationId,organizationId);
    assert.equal(r.body.storeId,storeId);
    assert.equal(r.body.userId,userId);
    assert.equal(r.body.mimeType,"application/pdf");
    assert.equal(h.calls.sign,1);
  });

  test(kind+" denied access cannot resolve or sign",async()=>{
    const h=setup(kind,{denied:true});
    assert.equal((await h.run()).http,403);
    assert.equal(h.calls.resolve,0);
    assert.equal(h.calls.sign,0);
  });

  test(kind+" wrong user organization or store cannot resolve",async()=>{
    for(const key of ["organizationId","storeId","userId"]){
      const h=setup(kind);
      assert.equal((await h.run({[key]:foreignId})).http,403);
      assert.equal(h.calls.resolve,0);
      assert.equal(h.calls.sign,0);
    }
  });

  test(kind+" incomplete or duplicate strict scope is denied",async()=>{
    const cases=[
      {userId:null},
      {storeId:"invalid"},
      {organizationId:null},
      {unexpected:"parameter"}
    ];

    for(const input of cases){
      const h=setup(kind);
      assert.equal((await h.run(input)).http,400);
      assert.equal(h.calls.resolve,0);
      assert.equal(h.calls.sign,0);
    }

    const h=setup(kind);
    assert.equal((await h.run({},true)).http,400);
    assert.equal(h.calls.sign,0);
  });

  test(kind+" stale or absent expected version never signs",async()=>{
    const h=setup(kind);
    assert.equal((await h.run({[h.versionParam]:foreignId})).http,409);
    assert.equal(h.calls.sign,0);

    const missing=setup(kind);
    assert.equal(
      (await missing.run({[missing.versionParam]:null})).http,400
    );
    assert.equal(missing.calls.sign,0);
  });

  test(kind+" invalid MIME never signs",async()=>{
    for(const mime_type of [null,"text/html"]){
      const h=setup(kind,{version:{mime_type}});
      assert.equal((await h.run()).http,409);
      assert.equal(h.calls.sign,0);
    }
  });

  test(kind+" foreign document identity never signs",async()=>{
    for(const document of [
      {id:foreignId},
      {store_id:foreignId},
      {organization_id:foreignId}
    ]){
      const h=setup(kind,{document});
      assert.equal((await h.run()).http,403);
      assert.equal(h.calls.sign,0);
    }
  });

  test(kind+" foreign version identity never signs",async()=>{
    const owner=kind==="quote"?"quote_id":"contract_id";

    for(const version of [
      {[owner]:foreignId},
      {store_id:foreignId},
      {organization_id:foreignId},
      {id:foreignId}
    ]){
      const h=setup(kind,{version});
      const r=await h.run();

      assert.ok([403,409].includes(r.http));
      assert.equal(h.calls.sign,0);
    }
  });
}


for(const kind of ["quote","contract"]){

  test(kind+" browser redirect requires authorization",async()=>{
    const h=setup(kind);
    const r=await h.run({view:"1"});

    assert.equal(r.http,303);
    assert.equal(r.location,"https://storage.invalid/document.pdf");
    assert.equal(r.cache,"no-store");
    assert.equal(r.referrer,"no-referrer");
    assert.equal(h.calls.sign,1);
    assert.equal(h.calls.access,1);
  });

  test(kind+" browser redirect cannot bypass scope",async()=>{
    for(const overrides of [
      {userId:foreignId},
      {organizationId:null,storeId:null,userId:null},
      {view:"0"},
      {storeId:foreignId}
    ]){
      const h=setup(kind);
      const r=await h.run({view:"1",...overrides});

      assert.ok([400,403].includes(r.http));
      assert.equal(r.location,null);
      assert.equal(h.calls.sign,0);
      assert.ok(r.html.includes("ZION"));
    }
  });

  test(kind+" stale browser version never redirects",async()=>{
    const h=setup(kind);
    const r=await h.run({
      view:"1",
      [h.versionParam]:foreignId
    });

    assert.equal(r.http,409);
    assert.equal(r.location,null);
    assert.equal(h.calls.sign,0);
    assert.ok(r.html.includes("Atualize a lista"));
  });
}
