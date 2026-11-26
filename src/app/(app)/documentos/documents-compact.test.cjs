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
  assert.ok(source.includes("const pageSize=10"));
  assert.ok(source.includes("<ul"));
  assert.ok(source.includes("<li"));
  assert.ok(source.includes("minmax(0,2fr)"));
  assert.ok(source.includes("truncate"));
  assert.ok(!source.includes("<table"));
  assert.ok(!source.includes("overflow-x-auto"));
  assert.ok(!source.includes("min-w-[850px]"));
  assert.ok(!source.includes("const counts="));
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
