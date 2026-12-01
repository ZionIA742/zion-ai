import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as ts from "typescript";

const pagePath = join(process.cwd(), "src/app/(app)/crm/lead/[id]/page.tsx");
const source = readFileSync(pagePath, "utf8");

assert.equal(source.includes("function openContractPanel()"), true);
assert.equal(source.includes('setActiveGeneratedPdfTab("contracts")'), true);
assert.equal(source.includes('setActiveDetailsTab("pdfs")'), true);
function findCanonicalContractMenu(): string {
  const ast = ts.createSourceFile(
    pagePath, source, ts.ScriptTarget.Latest,
    true, ts.ScriptKind.TSX
  );

  assert.equal(ast.parseDiagnostics.length, 0);

  const matches: ts.JsxElement[] = [];

  function visit(node: ts.Node) {
    if (
      ts.isJsxElement(node) &&
      node.openingElement.tagName.getText(ast) === "button"
    ) {
      const click =
        node.openingElement.attributes.properties.find(
          (attribute): attribute is ts.JsxAttribute =>
            ts.isJsxAttribute(attribute) &&
            attribute.name.getText(ast) === "onClick"
        );

      if (
        click?.initializer &&
        ts.isJsxExpression(click.initializer) &&
        click.initializer.expression?.getText(ast) ===
          "openContractPanel"
      ) {
        matches.push(node);
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(ast);

  assert.equal(
    matches.length, 1,
    "Expected one canonical contract action button"
  );

  const button = matches[0];

  const visibleLabel = button.children
    .filter(
      (child): child is ts.JsxText => ts.isJsxText(child)
    )
    .map(child => child.text)
    .join(" ")
    .replace(/\s+/g, " ")
    .trim();

  assert.equal(
    visibleLabel,
    "Enviar contrato",
    "Contract action label must remain unchanged"
  );

  const disabled =
    button.openingElement.attributes.properties.find(
      (attribute): attribute is ts.JsxAttribute =>
        ts.isJsxAttribute(attribute) &&
        attribute.name.getText(ast) === "disabled"
    );

  assert.ok(
    disabled?.initializer &&
    ts.isJsxExpression(disabled.initializer)
  );

  assert.equal(
    disabled.initializer.expression
      ?.getText(ast)
      .replace(/\s+/g, ""),
    "working||refreshing||simulatingCustomer",
    "Operational guards must remain unchanged"
  );

  return button.getText(ast);
}

const canonicalContractMenu = findCanonicalContractMenu();

assert.ok(canonicalContractMenu.length > 0);
assert.equal(source.includes('Dados do cliente'), true);
assert.equal(source.includes("function CompactInfoList("), true);
assert.equal(source.includes('label: "Nome", value: lead.name?.trim() || "Nao informado"'), true);
assert.equal(source.includes('label: "CPF", value: "Nao informado"'), true);
assert.equal(source.includes('label: "Telefone", value: lead.phone?.trim() || "Nao informado"'), true);
assert.equal(source.includes("selectedRouteDestinationAddress || \"Nao informado\""), true);
assert.equal(source.includes("/api/sales-contracts/template-source?"), true);
assert.equal(source.includes("Modelo original da loja"), false);
assert.equal(source.includes("Abrir arquivo original"), false);
assert.equal(source.includes("contractTemplateSource.originalFilename"), true);
assert.equal(source.includes("contractTemplateSource.mimeType"), true);
assert.equal(source.includes("chooseContractPreviewTarget"), true);
assert.equal(source.includes("Carregando documento..."), true);
assert.equal(source.includes("Abrir arquivo com URL temporaria"), true);
assert.equal(source.includes("Confirma o envio deste contrato ao cliente?"), true);

assert.equal(source.includes("contractPreview"), true);
assert.equal(source.includes("Visualizacao segura do documento especifico deste comprador."), true);
const previewAst = ts.createSourceFile(
  pagePath, source, ts.ScriptTarget.Latest,
  true, ts.ScriptKind.TSX,
);

let openPdfFunction: ts.FunctionDeclaration | undefined;

function locateOpenPdf(node: ts.Node) {
  if (
    ts.isFunctionDeclaration(node) &&
    node.name?.text === "openGeneratedContractPdf"
  ) {
    openPdfFunction = node;
  }
  ts.forEachChild(node, locateOpenPdf);
}

locateOpenPdf(previewAst);
assert.equal(previewAst.parseDiagnostics.length, 0);
assert.ok(openPdfFunction?.body);

const assignments = new Map<string, ts.Expression[]>();

function recordAssignment(name: string, value: ts.Expression) {
  const values = assignments.get(name) || [];
  values.push(value);
  assignments.set(name, values);
}

function collectAssignments(node: ts.Node) {
  if (
    ts.isVariableDeclaration(node) &&
    ts.isIdentifier(node.name) &&
    node.initializer
  ) {
    recordAssignment(node.name.text, node.initializer);
  }

  if (
    ts.isBinaryExpression(node) &&
    node.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
    ts.isIdentifier(node.left)
  ) {
    recordAssignment(node.left.text, node.right);
  }

  ts.forEachChild(node, collectAssignments);
}

collectAssignments(openPdfFunction);

function referencesResultUrl(
  node: ts.Node,
  seen = new Set<string>(),
): boolean {
  if (node.getText(previewAst) === "result.signedUrl") {
    return true;
  }

  if (ts.isIdentifier(node) && !seen.has(node.text)) {
    const next = new Set(seen);
    next.add(node.text);

    if (
      (assignments.get(node.text) || []).some(
        value => referencesResultUrl(value, next),
      )
    ) {
      return true;
    }
  }

  let found = false;

  ts.forEachChild(node, child => {
    if (referencesResultUrl(child, seen)) {
      found = true;
    }
  });

  return found;
}

assert.ok(
  (assignments.get("signedUrl") || []).some(value =>
    ts.isNewExpression(value) &&
    value.expression.getText(previewAst) === "URL" &&
    Boolean(value.arguments?.some(arg =>
      referencesResultUrl(arg),
    )),
  ),
  "Signed URL must originate from the contract response",
);

function propertiesOf(node: ts.ObjectLiteralExpression) {
  const values = new Map<string, ts.Expression>();

  for (const prop of node.properties) {
    if (ts.isPropertyAssignment(prop)) {
      values.set(prop.name.getText(previewAst), prop.initializer);
    }
  }

  return values;
}

let exactContractPreview = false;

function inspectPreview(node: ts.Node) {
  if (
    ts.isCallExpression(node) &&
    node.expression.getText(previewAst) === "setContractPreview" &&
    node.arguments.length === 1 &&
    ts.isObjectLiteralExpression(node.arguments[0])
  ) {
    const props = propertiesOf(node.arguments[0]);
    const identity = props.get("identity");

    if (
      props.get("kind")?.getText(previewAst) === '"contract"' &&
      props.get("contractId")?.getText(previewAst) === "safeContractId" &&
      props.get("signedUrl")?.getText(previewAst) === "signedUrl.toString()" &&
      identity &&
      ts.isObjectLiteralExpression(identity)
    ) {
      const fields = propertiesOf(identity);

      exactContractPreview =
        fields.get("contractVersionId")?.getText(previewAst) ===
          "result.contractVersionId" &&
        fields.get("pdfSha256")?.getText(previewAst) ===
          "result.pdfSha256 || null" &&
        fields.get("isTextDraftVersion")?.getText(previewAst) ===
          "result.isTextDraftVersion === true" &&
        fields.get("textProvenance")?.getText(previewAst) ===
          "result.textProvenance || null";
    }
  }

  ts.forEachChild(node, inspectPreview);
}

inspectPreview(openPdfFunction);
assert.equal(exactContractPreview, true);
assert.equal(source.includes('sendGeneratedContractToCustomer(contract.id, contract.status)'), true);
assert.equal(source.includes('normalizedStatus === "approved"'), true);
assert.equal(source.includes('activeDetailsTab === "pdfs" ? "!max-h-dvh h-dvh max-w-[1480px] !rounded-none sm:!max-h-[90dvh] sm:h-[90dvh] sm:!rounded-2xl"'), true);
assert.equal(source.includes("lg:grid-cols-[minmax(0,1fr)_minmax(320px,360px)]"), true);
assert.equal(source.includes("lg:col-start-2 lg:row-start-1"), true);
assert.equal(source.includes("lg:col-start-1 lg:row-start-1"), true);

const contractAction = source.slice(
  source.indexOf("function openContractPanel()"),
  source.indexOf("function closePaymentModal()"),
);
assert.equal(contractAction.includes("fetch("), false);
assert.equal(contractAction.includes("/api/"), false);

const contractMenu = canonicalContractMenu;
assert.ok(contractMenu.length > 0);
assert.equal(contractAction.includes("selectedOpportunity"), false);
assert.equal(contractMenu.includes("selectedOpportunity"), false);

console.log("contract panel: focused tests passed");
