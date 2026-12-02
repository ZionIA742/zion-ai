import { strict as assert } from "node:assert";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const assistant = readFileSync(join(root, "src/app/(app)/assistant/page.tsx"), "utf8");
const notifications = readFileSync(
  join(root, "src/components/assistant/ResponsibleExternalNotificationsPanel.tsx"),
  "utf8",
);

assert.equal(assistant.includes("renderAssistantReportContent"), true);
assert.equal(assistant.includes("dangerouslySetInnerHTML"), false);
assert.equal(
  assistant.includes("linear-gradient(90deg,_#061632_0%,_#0B315D_50%,_#174C85_100%)"),
  true,
);
assert.equal(notifications.includes("expandedNotificationIds"), true);
assert.equal(notifications.includes("aria-expanded={isExpanded}"), true);
assert.equal(notifications.includes("setExpandedNotificationIds({})"), true);
assert.equal(notifications.includes("visibleIds.has(notificationId)"), true);
assert.equal(
  notifications.includes("/responsible-external-notifications/send"),
  true,
);

console.log("assistant-premium-visual: contract checks passed");
