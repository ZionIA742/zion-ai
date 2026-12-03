import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveAccountAccessMiddlewarePolicy as resolve } from "./account-access-middleware-policy";

const assets = [
  "/zion.webmanifest",
  "/zion-admin.webmanifest",
  "/branding/zion-official-mark.png",
  "/branding/zion-official-icon-192.png",
  "/branding/zion-official-apple-180.png"
];
const protectedPaths = [
  "/dashboard",
  "/crm",
  "/inbox",
  "/assistant",
  "/schedule",
  "/documentos",
  "/configuracoes",
  "/onboarding",
  "/zion-admin",
  "/zion-admin/intelligence",
  "/api/zion-admin/overview",
  "/api/unknown-private-route",
  "/branding/not-approved.png",
  "/zion.webmanifest/private",
  "/zion-admin.webmanifest/private",
  "/branding/zion-official-mark.png/private",
  "/branding/zion-official-icon-192.png.bak",
  "/branding/zion-official-apple-180.png.bak",
  "/zion-administer"
];
for (const state of ["anonymous", "authenticated", "unavailable"] as const) {
  test(`official installation assets are public: ${state}`, () => {
    for (const route of assets) assert.deepEqual(resolve(route, state), { action: "next", destination: null });
  });
}
for (const state of ["anonymous", "unavailable"] as const) {
  test(`other routes remain protected: ${state}`, () => {
    for (const route of protectedPaths) assert.equal(resolve(route, state).action, "redirect", route);
  });
}
test("store and admin launch routes retain distinct login redirects", () => {
  assert.equal(resolve("/dashboard", "anonymous").destination, "/login");
  assert.equal(resolve("/zion-admin", "anonymous").destination, "/zion-admin/login");
});
