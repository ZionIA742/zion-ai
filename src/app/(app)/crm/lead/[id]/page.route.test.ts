import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import * as ts from "typescript";

const pagePath = join(process.cwd(), "src/app/(app)/crm/lead/[id]/page.tsx");
const source = readFileSync(pagePath, "utf8");

assert.equal(
  source.includes("buildStoreAddressText(storeGeneralAddress)"),
  true,
  "lead detail must derive route origin from canonical store general address"
);
assert.equal(
  source.includes("destination: selectedRouteDestinationAddress"),
  true,
  "lead detail route button must use selected context destination"
);
assert.equal(
  source.includes("selectedRouteDisabledReason"),
  true,
  "lead detail route button must explain missing origin or destination"
);
assert.equal(
  source.includes("setStoreGeneralAddress(result.storeGeneralAddress ?? null)"),
  true,
  "lead detail must hydrate canonical store address from API response"
);
assert.equal(
  /openGoogleMapsRoute\s*\(\s*storeRouteOriginAddress\s*,\s*selectedRouteDestinationAddress\s*\)/.test(
    source
  ),
  true,
  "lead detail route button must open complete origin/destination directions"
);
assert.equal(
  source.includes("openGoogleMapsRoute(appointment.address_text)"),
  false,
  "appointment route buttons must not open destination-only directions"
);
assert.equal(
  source.includes("Foto/Vídeo"),
  true,
  "manual composer must expose the photo/video option"
);
assert.equal(
  source.includes("Documento"),
  true,
  "manual composer must expose the document option"
);
assert.equal(
  />\s*Áudio\s*<\/button>/.test(source),
  true,
  "manual composer must expose the audio option"
);
assert.equal(
  source.includes("Produto do catálogo"),
  true,
  "manual composer must expose the catalog placeholder"
);
assert.equal(
  source.includes("const MANUAL_DOCUMENT_ACCEPT") &&
    source.includes("application/vnd.openxmlformats-officedocument.presentationml.presentation"),
  true,
  "manual document input must use the backend-supported MIME allowlist"
);
assert.equal(
  source.includes("accept={MANUAL_MEDIA_ACCEPT}") &&
    source.includes("accept={MANUAL_AUDIO_ACCEPT}"),
  true,
  "manual media and audio inputs must use dedicated accept values"
);
{
  const ast = ts.createSourceFile(
    pagePath, source, ts.ScriptTarget.Latest,
    true, ts.ScriptKind.TSX
  );

  assert.equal(ast.parseDiagnostics.length, 0);

  const nodes: ts.Node[] = [];

  function visit(node: ts.Node) {
    nodes.push(node);
    ts.forEachChild(node, visit);
  }

  visit(ast);

  function compact(node: ts.Node) {
    return node.getText(ast).replace(/\s+/g, "");
  }

  function calls(name: string) {
    return nodes.filter(
      (node): node is ts.CallExpression =>
        ts.isCallExpression(node) &&
        node.expression.getText(ast) === name
    );
  }

  function orTerms(node: ts.Node): string[] {
    if (ts.isParenthesizedExpression(node)) {
      return orTerms(node.expression);
    }

    if (
      ts.isBinaryExpression(node) &&
      node.operatorToken.kind === ts.SyntaxKind.BarBarToken
    ) {
      return [
        ...orTerms(node.left),
        ...orTerms(node.right)
      ];
    }

    return [compact(node)];
  }

  const dispatches = calls("sendCatalogProduct");

  assert.equal(
    dispatches.length, 1,
    "Catalog delivery must have one explicit dispatch site"
  );

  const dispatch = dispatches[0];

  assert.equal(
    compact(dispatch.arguments[0]),
    "selectedCatalogProduct"
  );

  let branch: ts.Node | undefined = dispatch.parent;

  while (
    branch &&
    !(
      ts.isIfStatement(branch) &&
      compact(branch.expression) === "selectedCatalogProduct"
    )
  ) {
    branch = branch.parent;
  }

  assert.ok(branch && ts.isIfStatement(branch));
  assert.ok(ts.isBlock(branch.thenStatement));

  assert.ok(
    dispatch.getStart(ast) >= branch.thenStatement.getStart(ast) &&
    dispatch.end <= branch.thenStatement.end,
    "Catalog dispatch must require a selected product"
  );

  const guards = branch.thenStatement.statements.filter(
    (statement): statement is ts.IfStatement =>
      ts.isIfStatement(statement) &&
      statement.end <= dispatch.getStart(ast)
  );

  const confirmation = guards.find(guard => {
    const terms = orTerms(guard.expression);

    return terms.includes("catalogConfirmed!==true") &&
      terms.includes("!catalogSelectionCurrent");
  });

  assert.ok(
    confirmation,
    "Catalog delivery requires confirmation and current scope"
  );

  const body = confirmation.thenStatement;

  assert.ok(
    ts.isReturnStatement(body) ||
    (
      ts.isBlock(body) &&
      body.statements.some(
        statement => ts.isReturnStatement(statement)
      )
    ),
    "Invalid confirmation or scope must prevent dispatch"
  );

  let sender: ts.Node | undefined = dispatch.parent;

  while (
    sender &&
    !ts.isFunctionDeclaration(sender) &&
    !ts.isArrowFunction(sender) &&
    !ts.isFunctionExpression(sender)
  ) {
    sender = sender.parent;
  }

  assert.ok(sender);

  const senderName =
    ts.isFunctionDeclaration(sender)
      ? sender.name?.text
      : sender.parent &&
        ts.isVariableDeclaration(sender.parent) &&
        ts.isIdentifier(sender.parent.name)
          ? sender.parent.name.text
          : undefined;

  assert.ok(senderName);

  const explicitClick = nodes.some(node => {
    if (
      !ts.isJsxAttribute(node) ||
      node.name.getText(ast) !== "onClick"
    ) {
      return false;
    }

    let confirmed = false;

    function inspect(child: ts.Node) {
      if (
        ts.isCallExpression(child) &&
        child.expression.getText(ast) === senderName &&
        child.arguments.some(
          argument => argument.kind === ts.SyntaxKind.TrueKeyword
        )
      ) {
        confirmed = true;
      }

      ts.forEachChild(child, inspect);
    }

    ts.forEachChild(node, inspect);
    return confirmed;
  });

  assert.ok(
    explicitClick,
    "Catalog delivery requires explicit human confirmation"
  );

  const selectors = nodes.filter(node =>
    (
      ts.isFunctionDeclaration(node) &&
      node.name?.text === "selectCatalogProduct"
    ) ||
    (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === "selectCatalogProduct"
    )
  );

  assert.equal(selectors.length, 1);

  function containsDispatch(node: ts.Node): boolean {
    if (
      ts.isCallExpression(node) &&
      (
        node.expression.getText(ast) === "sendCatalogProduct" ||
        node.expression.getText(ast) === senderName
      )
    ) {
      return true;
    }

    return ts.forEachChild(
      node,
      child => containsDispatch(child) || undefined
    ) === true;
  }

  assert.equal(
    containsDispatch(selectors[0]),
    false,
    "Selecting a product must not send it automatically"
  );
}
assert.equal(
  source.includes("result?.customerMessageSaved === true") &&
    source.includes("result.aiErrorCode") &&
    source.includes("nao reenvie automaticamente"),
  true,
  "partial simulation failure must preserve the saved-message diagnostic without retrying",
);
assert.equal(
  /customerMessageSaved === true[\s\S]*?fetchLeadConversationAndMessages\(\{ silent: true \}\)/.test(
    source,
  ),
  true,
  "partial simulation failure must refresh the conversation history",
);
assert.equal(
  source.includes("async function fetchAcceptedQuoteSummary()") &&
    source.includes("void fetchAcceptedQuoteSummary();") &&
    /void fetchAcceptedQuoteSummary\(\);[\s\S]*?\}, \[documentScopeKey\]\);/.test(source),
  true,
  "accepted quote verification must be started when the document scope is ready",
);
assert.equal(
  source.includes('status: "none"') &&
    source.includes("Nenhum orçamento aceito registrado para este lead.") &&
    source.includes('status: "error"') &&
    source.includes('acceptance?.acceptance_state !== "accepted"'),
  true,
  "accepted quote summary must distinguish no canonical acceptance from verification errors",
);
assert.equal(
  source.includes("current_quote_version_id") &&
    source.includes("current_version_id !== acceptedQuoteVersionId") &&
    source.includes("detailResult.current_version?.id !== acceptedQuoteVersionId"),
  true,
  "accepted quote summary must use the exact canonical accepted quote version",
);
assert.equal(
  source.includes("kind === \"media\" && (mimeType.startsWith(\"image/\") || mimeType.startsWith(\"video/\"))"),
  true,
  "manual media preview must create a local preview for image and video"
);

console.log("ok - lead detail route UI contract");
