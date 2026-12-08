const fs=require("node:fs");
const path=require("node:path");
const assert=require("node:assert/strict");
const test=require("node:test");
const ts=require("typescript");

const source=fs.readFileSync(
  path.join(__dirname,"DocumentsClient.tsx"),"utf8"
);

let context={};

const js=ts.transpileModule(source,{
  compilerOptions:{
    module:ts.ModuleKind.CommonJS,
    target:ts.ScriptTarget.ES2022,
    jsx:ts.JsxEmit.ReactJSX
  }
}).outputText;

function jsx(type,props,key){
  return {type,props,key};
}

const exportsObject={};

new Function("require","exports",js)(
  name=>{
    if(name==="react/jsx-runtime"){
      return {jsx,jsxs:jsx};
    }

    if(name==="react")return {};

    if(name==="@/components/StoreProvider"){
      return {useStoreContext:()=>context};
    }

    if(name==="@/lib/supabaseBrowser"){
      return {supabase:{}};
    }

    if(name==="./documents-client")return {};

    throw Error("UNEXPECTED_IMPORT: "+name);
  },
  exportsObject
);

const render=exportsObject.default;

const valid={
  organizationId:"org-a",
  activeStoreId:"store-a",
  loading:false,
  error:null
};

test("temporary same-scope loading preserves component identity",()=>{
  context=valid;
  const before=render();

  context={...valid,loading:true};
  const during=render();

  context=valid;
  const after=render();

  assert.equal(typeof before.type,"function");
  assert.equal(during.type,before.type);
  assert.equal(during.key,before.key);
  assert.equal(after.key,before.key);
});

test("initial unresolved context cannot mount documents",()=>{
  context={
    loading:true,error:null,
    organizationId:null,activeStoreId:null
  };

  assert.equal(render().props.role,"status");
});

test("invalid context and access errors remove documents",()=>{
  for(const change of [
    {error:"ACCESS_DENIED"},
    {activeStoreId:null},
    {organizationId:null}
  ]){
    context={...valid,...change};
    assert.equal(render().props.role,"alert");
  }
});

test("real store or organization changes invalidate scoped identity",()=>{
  context=valid;
  const initial=render();

  context={...valid,activeStoreId:"store-b"};
  assert.notEqual(render().key,initial.key);

  context={...valid,organizationId:"org-b"};
  assert.notEqual(render().key,initial.key);
});

test("compact list has bounded columns and ten documents per page",()=>{
  assert.ok(source.includes("const [pageSize,setPageSize]=useState(10)"));
  assert.ok(source.includes("<ul"));
  assert.ok(source.includes("<li"));
  assert.ok(source.includes("minmax(0,2fr)"));
  assert.ok(source.includes("truncate"));
  assert.ok(!source.includes("<table"));
  assert.ok(!source.includes("overflow-x-auto"));
  assert.ok(!source.includes("min-w-[850px]"));
  assert.ok(source.includes("summarizeVisibleDocuments(summaryKey,kind,filterDocumentOrigin(filterStoredDocuments(state.rows),origin))"));
});


test("commercial statuses are translated without exposing technical codes",()=>{
  const label=exportsObject.documentStatusLabel;

  assert.equal(label("sent_to_customer"),"Enviado ao cliente");
  assert.equal(label("pending_review"),"Aguardando revis\u00e3o humana");
  assert.equal(label("completed"),"Conclu\u00eddo");
  assert.equal(label("customer_signed"),"Assinado pelo cliente");
  assert.equal(label("new_internal_status"),"Situa\u00e7\u00e3o n\u00e3o identificada");
  assert.equal(label("constructor"),"Situa\u00e7\u00e3o n\u00e3o identificada");

  assert.ok(source.includes("documentStatusLabel(document.status)"));
  assert.ok(!source.includes("|| document.status"));
});

test("contract rows have no redundant origin label",()=>{
  const label=exportsObject.documentOriginLabel;

  assert.equal(label({
    kind:"contract",
    origin:"manual_contract_marker"
  }),null);

  assert.equal(label({
    kind:"quote",
    origin:"human"
  }),"Criado pelo humano");

  assert.equal(label({
    kind:"quote",
    origin:"legacy"
  }),"Registro antigo");
});

test("origin filter is restricted to quotes",()=>{
  assert.ok(source.includes('{kind==="quote" ? ('));
  assert.ok(source.includes('origin={kind==="quote"?origin:"all"}'));
  assert.ok(source.includes('setOrigin("all")'));
  assert.ok(!source.includes('<option value="manual_contract_marker">'));
});


test("all canonical commercial statuses have friendly labels",()=>{
  const sources=[
    [
      "src/lib/server/sales-quotes/types.ts",
      "QuoteStatus"
    ],
    [
      "src/lib/server/sales-contracts/types.ts",
      "SalesContractStatus"
    ]
  ];

  const label=exportsObject.documentStatusLabel;
  const fallback=label("unknown_internal_status");

  let total=0;

  for(const [file,typeName] of sources){

    const ast=ts.createSourceFile(
      file,
      fs.readFileSync(file,"utf8"),
      ts.ScriptTarget.Latest,
      true
    );

    const declaration=ast.statements.find(node=>
      ts.isTypeAliasDeclaration(node) &&
      node.name.text===typeName
    );

    assert.ok(declaration,typeName);
    assert.ok(ts.isUnionTypeNode(declaration.type));

    for(const node of declaration.type.types){

      assert.ok(ts.isLiteralTypeNode(node));
      assert.ok(ts.isStringLiteral(node.literal));

      const status=node.literal.text;
      const translated=label(status);

      assert.notEqual(translated,status);
      assert.notEqual(translated,fallback);

      assert.ok(
        typeof translated==="string" &&
        translated.length>0
      );

      total++;
    }
  }

  assert.equal(total,17);

  assert.equal(
    label("partially_signed"),
    "Parcialmente assinado"
  );

  assert.equal(label("expired"),"Expirado");
});


const pdfId=n=>String(n).repeat(8)+"-1111-4111-8111-111111111111";

const pdfScope={
  organizationId:pdfId(1),
  storeId:pdfId(2),
  userId:pdfId(3)
};

function pdfDocument(kind="quote",overrides={}){
  return {
    kind,
    id:pdfId(4),
    currentVersionId:pdfId(5),
    currentVersion:{id:pdfId(5)},
    pdfState:"metadata_ready",
    ...overrides
  };
}

function pdfResponse(kind="quote",overrides={},status=200){
  return Response.json({
    ok:true,
    ...pdfScope,
    [kind+"Id"]:pdfId(4),
    [kind+"VersionId"]:pdfId(5),
    mimeType:"application/pdf",
    expiresIn:900,
    signedUrl:"https://storage.invalid/document.pdf",
    originalFilename:"document.pdf",
    ...overrides
  },{status});
}

test("only documents with exact PDF metadata can be opened",()=>{
  const available=exportsObject.canOpenDocumentPdf;

  assert.equal(available(pdfDocument()),true);
  assert.equal(available(pdfDocument("contract")),true);

  for(const document of [
    pdfDocument("quote",{pdfState:"no_version"}),
    pdfDocument("quote",{pdfState:"metadata_incomplete"}),
    pdfDocument("quote",{pdfState:"version_inconsistent"}),
    pdfDocument("quote",{currentVersionId:null}),
    pdfDocument("quote",{currentVersion:{id:pdfId(9)}}),
    pdfDocument("quote",{id:"invalid"})
  ]){
    assert.equal(available(document),false);
  }
});

for(const kind of ["quote","contract"]){

  test(kind+" PDF client requests the exact authorized scope",async()=>{
    const document=pdfDocument(kind);

    const link=await exportsObject.loadDocumentPdfLink(
      pdfScope,document,async(url,options)=>{
        const target=new URL(url,"https://zion.invalid");

        assert.equal(
          target.pathname,
          "/api/sales-"+kind+"s/"+document.id+"/signed-pdf-url"
        );

        assert.equal(
          target.searchParams.get("organizationId"),
          pdfScope.organizationId
        );

        assert.equal(target.searchParams.get("storeId"),pdfScope.storeId);
        assert.equal(target.searchParams.get("userId"),pdfScope.userId);

        assert.equal(
          target.searchParams.get(
            kind==="quote"
              ?"expectedQuoteVersionId"
              :"expectedContractVersionId"
          ),
          document.currentVersionId
        );

        assert.equal(options.cache,"no-store");
        assert.equal(options.method,"GET");
        assert.equal(options.credentials,"same-origin");

        return pdfResponse(kind);
      }
    );

    assert.equal(link.signedUrl,"https://storage.invalid/document.pdf");
    assert.equal(link.filename,"document.pdf");
  });
}

test("invalid scope or unavailable PDF cannot fetch",async()=>{
  let calls=0;
  const fetcher=async()=>{calls++;return pdfResponse();};

  await assert.rejects(
    exportsObject.loadDocumentPdfLink(
      {...pdfScope,userId:"invalid"},
      pdfDocument(),fetcher
    )
  );

  await assert.rejects(
    exportsObject.loadDocumentPdfLink(
      pdfScope,pdfDocument("quote",{pdfState:"no_version"}),fetcher
    )
  );

  assert.equal(calls,0);
});

test("foreign identity and invalid PDF responses are rejected",async()=>{
  for(const kind of ["quote","contract"]){

    for(const overrides of [
      {organizationId:pdfId(9)},
      {storeId:pdfId(9)},
      {userId:pdfId(9)},
      {[kind+"Id"]:pdfId(9)},
      {[kind+"VersionId"]:pdfId(9)},
      {mimeType:"text/html"},
      {expiresIn:undefined},
      {ok:false}
    ]){
      await assert.rejects(
        exportsObject.loadDocumentPdfLink(
          pdfScope,pdfDocument(kind),
          async()=>pdfResponse(kind,overrides)
        )
      );
    }
  }
});

test("unsafe URLs and stale versions are rejected",async()=>{
  for(const signedUrl of [
    "http://storage.invalid/document.pdf",
    "https://user:secret@storage.invalid/document.pdf",
    "javascript:alert(1)"
  ]){
    await assert.rejects(
      exportsObject.loadDocumentPdfLink(
        pdfScope,pdfDocument(),
        async()=>pdfResponse("quote",{signedUrl})
      )
    );
  }

  await assert.rejects(
    exportsObject.loadDocumentPdfLink(
      pdfScope,pdfDocument(),
      async()=>pdfResponse("quote",{ok:false},409)
    ),
    /DOCUMENT_PDF_STALE/
  );
});

test("aborted PDF requests cannot release a link",async()=>{
  const controller=new AbortController();

  await assert.rejects(
    exportsObject.loadDocumentPdfLink(
      pdfScope,pdfDocument(),
      async()=>{
        controller.abort();
        return pdfResponse();
      },
      controller.signal
    )
  );
});


test("native PDF navigation preserves exact scope and version",()=>{
  for(const kind of ["quote","contract"]){
    const doc=pdfDocument(kind);

    const url=new URL(
      exportsObject.documentPdfRequestUrl(pdfScope,doc,true),
      "https://zion.invalid"
    );

    assert.equal(url.searchParams.get("view"),"1");

    for(const key of ["organizationId","storeId","userId"]){
      assert.equal(url.searchParams.get(key),pdfScope[key]);
    }

    assert.equal(
      url.searchParams.get(
        kind==="quote"
          ?"expectedQuoteVersionId"
          :"expectedContractVersionId"
      ),
      doc.currentVersionId
    );
  }

  assert.ok(source.includes('target="_blank"'));
  assert.ok(source.includes('rel="noopener noreferrer"'));
  assert.ok(!source.includes('window.open("about:blank"'));
});


// Central de Documentos: generated-file archive only.
{
  const archiveTest=require("node:test");
  const archiveAssert=require("node:assert/strict");

  const archive=exportsObject.filterStoredDocuments;

  const id=n=>"10000000-0000-4000-8000-"+
    String(n).padStart(12,"0");

  const ready=(kind,n,status="approved")=>({
    kind,
    id:id(n),
    number:"Synthetic-"+n,
    title:"Synthetic document",
    customerName:null,
    totalCents:10000,
    status,
    createdAt:"2026-11-28T12:00:00Z",
    leadId:null,
    currentVersionId:id(n+100),
    origin:"human",
    humanEditEligible:true,
    pdfState:"metadata_ready",
    currentVersion:{
      id:id(n+100),
      versionNumber:1,
      sizeBytes:1024
    }
  });

  archiveTest(
    "archive keeps ready quotes and contracts regardless of commercial status",
    ()=>{

      const rows=[
        ready("quote",1,"draft"),
        ready("contract",2,"completed"),
        ready("quote",3,"sent")
      ];

      const result=archive(rows);

      archiveAssert.deepEqual(result,rows);
      archiveAssert.equal(result[0],rows[0]);

      // Unlinked quotes remain valid stored documents.
      archiveAssert.equal(result[0].leadId,null);
    }
  );

  archiveTest(
    "archive excludes records with no generated PDF",
    ()=>{

      const a=ready("quote",1);
      const b={
        ...ready("quote",2),
        pdfState:"no_version",
        currentVersionId:null,
        currentVersion:null
      };
      const c={
        ...ready("contract",3),
        pdfState:"no_version",
        currentVersionId:null,
        currentVersion:null
      };

      archiveAssert.deepEqual(
        archive([a,b,c]),[a]
      );

      // Filtering must not mutate original records.
      archiveAssert.equal(b.pdfState,"no_version");
      archiveAssert.equal(c.currentVersion,null);
    }
  );

  archiveTest(
    "archive excludes incomplete metadata and inconsistent version identity",
    ()=>{

      const a=ready("contract",1);

      const invalid=[
        {
          ...ready("quote",2),
          pdfState:"metadata_incomplete"
        },
        {
          ...ready("contract",3),
          pdfState:"version_inconsistent",
          currentVersion:null
        },
        {
          ...ready("quote",4),
          currentVersionId:id(999)
        },
        {
          ...ready("contract",5),
          currentVersion:null
        },
        {
          ...ready("quote",6),
          id:"invalid"
        },
        {
          ...ready("quote",7),
          kind:"external"
        }
      ];

      archiveAssert.deepEqual(
        archive([...invalid,a]),[a]
      );

      archiveAssert.deepEqual(archive(invalid),[]);
    }
  );

  archiveTest(
    "archive filtering precedes visible count and pagination",
    ()=>{

      const rows=Array.from(
        {length:24},
        (_,i)=>i%2===0
          ?ready("quote",i+1)
          :{
            ...ready("contract",i+1),
            pdfState:"no_version",
            currentVersionId:null,
            currentVersion:null
          }
      );

      const stored=archive(rows);

      archiveAssert.equal(stored.length,12);
      archiveAssert.equal(stored.slice(0,10).length,10);
      archiveAssert.equal(stored.slice(10,20).length,2);

      archiveAssert.equal(rows.length,24);

      const source=require("node:fs").readFileSync(
        require("node:path").join(
          __dirname,"DocumentsClient.tsx"
        ),
        "utf8"
      );

      archiveAssert.match(
        source,
        /const rows=filterDocumentOrigin\(\s*filterStoredDocuments\(state\.rows\),\s*origin\s*\);/
      );

      archiveAssert.ok(
        source.includes("rows={rows}")
      );

      archiveAssert.ok(
        source.includes('rows.length+" documento(s) encontrado(s)"')
      );
    }
  );
}


// Central de Documentos: scoped PDF download.
{
  const downloadTest=require("node:test");
  const check=require("node:assert/strict");

  const download=exportsObject.downloadDocumentPdf;

  const id=n=>"20000000-0000-4000-8000-"+
    String(n).padStart(12,"0");

  const scope={
    organizationId:id(1),
    storeId:id(2),
    userId:id(3)
  };

  const ready=kind=>({
    kind,
    id:id(4),
    currentVersionId:id(5),
    pdfState:"metadata_ready",
    currentVersion:{id:id(5)},
    leadId:null
  });

  function fixture(kind="quote",changes={}){

    const document=ready(kind);
    const controller=new AbortController();
    const calls=[];
    const saved=[];

    const signedUrl=
      "https://storage.example.test/private/file.pdf";

    const reply={
      ok:true,
      [kind+"Id"]:document.id,
      [kind+"VersionId"]:document.currentVersionId,
      ...scope,
      mimeType:"application/pdf",
      expiresIn:900,
      signedUrl,
      originalFilename:kind==="quote"
        ?"orcamento.pdf":"contrato.pdf",
      ...changes.reply
    };

    let checks=0;

    const options={
      signal:controller.signal,

      assertScope:async ()=>{
        checks++;
        calls.push({type:"scope",checks});

        if(changes.assertScope){
          return changes.assertScope(checks,controller);
        }

        return true;
      },

      fetcher:async (url,init)=>{

        calls.push({type:"fetch",url:String(url),init});

        if(String(url)===signedUrl){

          if(changes.binary){
            return changes.binary(controller);
          }

          return new Response("%PDF-1.7\nsynthetic",{
            status:200,
            headers:{
              "Content-Type":"application/pdf"
            }
          });
        }

        return Response.json(reply,{
          status:changes.linkStatus??200
        });
      },

      save:(blob,filename)=>{
        saved.push({blob,filename});
      }
    };

    return {
      document,controller,calls,saved,options,signedUrl
    };
  }

  downloadTest(
    "archive downloads exact quote PDF without regenerating it",
    async ()=>{
      const f=fixture("quote");

      await download(scope,f.document,f.options);

      check.equal(f.saved.length,1);
      check.equal(f.saved[0].filename,"orcamento.pdf");

      check.equal(
        await f.saved[0].blob.text(),
        "%PDF-1.7\nsynthetic"
      );

      const requests=f.calls.filter(
        call=>call.type==="fetch"
      );

      check.equal(requests.length,2);

      const url=new URL(
        requests[0].url,"https://zion.example.test"
      );

      check.ok(url.pathname.endsWith(
        "/sales-quotes/"+id(4)+"/signed-pdf-url"
      ));

      check.equal(
        url.searchParams.get("expectedQuoteVersionId"),
        id(5)
      );

      check.equal(
        url.searchParams.get("userId"),
        scope.userId
      );

      check.equal(requests[1].url,f.signedUrl);
      check.equal(requests[1].init.method,"GET");
      check.equal(requests[1].init.credentials,"omit");
      check.equal(requests[1].init.redirect,"error");
      check.equal(requests[1].init.referrerPolicy,"no-referrer");
      check.equal(requests[1].init.cache,"no-store");

      check.deepEqual(
        f.calls.map(call=>call.type),
        ["scope","fetch","fetch","scope"]
      );
    }
  );

  downloadTest(
    "archive downloads exact contract PDF with sanitized filename",
    async ()=>{
      const f=fixture("contract",{
        reply:{originalFilename:"contrato:teste.pdf"}
      });

      await download(scope,f.document,f.options);

      const first=f.calls.find(
        call=>call.type==="fetch"
      );

      const url=new URL(
        first.url,"https://zion.example.test"
      );

      check.ok(url.pathname.endsWith(
        "/sales-contracts/"+id(4)+"/signed-pdf-url"
      ));

      check.equal(
        url.searchParams.get("expectedContractVersionId"),
        id(5)
      );

      check.equal(
        f.saved[0].filename,
        "contrato_teste.pdf"
      );
    }
  );

  downloadTest(
    "archive rejects unavailable PDF and changed access before fetching",
    async ()=>{
      const f=fixture();

      await check.rejects(
        download(scope,{
          ...f.document,
          pdfState:"no_version"
        },f.options)
      );

      check.equal(f.calls.length,0);
      check.equal(f.saved.length,0);

      const denied=fixture("quote",{
        assertScope:()=>false
      });

      await check.rejects(
        download(scope,denied.document,denied.options),
        /DOCUMENT_PDF_ACCESS_CHANGED/
      );

      check.equal(
        denied.calls.filter(c=>c.type==="fetch").length,
        0
      );

      check.equal(denied.saved.length,0);
    }
  );

  downloadTest(
    "archive rejects stale version and foreign signed-link identity",
    async ()=>{
      for(const changes of [
        {linkStatus:409},
        {reply:{quoteVersionId:id(99)}},
        {reply:{storeId:id(99)}},
        {reply:{userId:id(99)}},
        {reply:{signedUrl:"http://unsafe.example.test/file.pdf"}}
      ]){

        const f=fixture("quote",changes);

        await check.rejects(
          download(scope,f.document,f.options)
        );

        check.equal(
          f.calls.filter(c=>c.type==="fetch").length,
          1
        );

        check.equal(f.saved.length,0);
      }
    }
  );

  downloadTest(
    "archive rejects failed, empty, non-PDF and invalid PDF content",
    async ()=>{
      const cases=[
        ()=>new Response("missing",{status:404}),

        ()=>new Response("",{
          headers:{"Content-Type":"application/pdf"}
        }),

        ()=>new Response("<html>error</html>",{
          headers:{"Content-Type":"text/html"}
        }),

        ()=>new Response("not-a-pdf",{
          headers:{"Content-Type":"application/pdf"}
        }),

        ()=>new Response("%PDF-partial",{
          status:206,
          headers:{"Content-Type":"application/pdf"}
        })
      ];

      for(const binary of cases){

        const f=fixture("quote",{binary});

        await check.rejects(
          download(scope,f.document,f.options)
        );

        check.equal(f.saved.length,0);
      }
    }
  );

  downloadTest(
    "archive never saves after abortion or scope change",
    async ()=>{
      const early=fixture();

      early.controller.abort();

      await check.rejects(
        download(scope,early.document,early.options)
      );

      check.equal(early.calls.length,0);
      check.equal(early.saved.length,0);

      const changed=fixture("quote",{
        assertScope:count=>count===1
      });

      await check.rejects(
        download(scope,changed.document,changed.options),
        /DOCUMENT_PDF_ACCESS_CHANGED/
      );

      check.equal(changed.saved.length,0);

      const aborted=fixture("contract",{
        binary:controller=>{
          controller.abort();

          return new Response("%PDF-test",{
            headers:{"Content-Type":"application/pdf"}
          });
        }
      });

      await check.rejects(
        download(scope,aborted.document,aborted.options)
      );

      check.equal(aborted.saved.length,0);
    }
  );

  downloadTest(
    "archive UI blocks duplicate downloads and revokes temporary object URL",
    ()=>{
      const source=require("node:fs").readFileSync(
        require("node:path").join(
          __dirname,"DocumentsClient.tsx"
        ),
        "utf8"
      );

      check.ok(source.includes(
        "if(!available || downloadOperation.current)"
      ));

      check.ok(source.includes(
        "downloadOperation.current=controller;"
      ));

      check.ok(source.includes(
        "downloadOperation.current?.abort()"
      ));

      check.ok(source.includes(
        "disabled={!available || downloading}"
      ));

      check.ok(source.includes(
        'onClick={()=>void handleDownload()}'
      ));

      check.ok(source.includes("anchor.download=filename"));
      check.ok(source.includes("anchor.click()"));
      check.ok(source.includes("anchor?.remove()"));
      check.ok(source.includes("URL.revokeObjectURL(objectUrl)"));
      check.ok(source.includes("Baixar PDF"));
      check.ok(source.includes("Abrir PDF"));

      check.ok(!/DocumentQuoteEditor|canEditDocumentQuote/.test(source));
    }
  );
}


test("numbered pagination is bounded, includes current and endpoints",()=>{
  const pages=exportsObject.documentPageNumbers;
  assert.deepEqual(pages(0,7),[0,1,2,3,4,5,6]);
  for(const count of [1,2,7,8,10,50,400])for(let page=0;page<count;page++){
    const result=pages(page,count);
    const numbers=result.filter(x=>typeof x==="number");
    assert.equal(numbers[0],0);
    assert.equal(numbers.at(-1),count-1);
    assert.ok(numbers.includes(page));
    assert.ok(result.length<=9);
    assert.equal(new Set(result).size,result.length);
    assert.ok(numbers.every((x,i)=>i===0||x>numbers[i-1]));
  }
});
test("tab totals use only supplied scoped results, never invent other categories",()=>{
  const count=exportsObject.summarizeVisibleDocuments;
  const quote={kind:"quote"},contract={kind:"contract"};
  assert.deepEqual(count("a","all",[quote,quote,contract]),{key:"a",all:3,quote:2,contract:1});
  assert.deepEqual(count("b","quote",[quote]),{key:"b",all:null,quote:1,contract:null});
  assert.deepEqual(count("c","contract",[]),{key:"c",all:null,quote:null,contract:0});
});

// The visual release must never invoke a not-yet-installed document writer.
test("three new share controls remain genuinely disabled in the visual-only release",()=>{
  for(const action of ["lead","responsible","phone"]){
    const m=source.match(new RegExp('<button[^>]*data-zion-document-action="'+action+'"[^>]*>','s'));
    assert.ok(m,action);
    assert.match(m[0],/\bdisabled\b/);
    assert.doesNotMatch(m[0],/onClick/);
  }
  assert.ok(!source.includes('import DocumentShareActions'));
});
