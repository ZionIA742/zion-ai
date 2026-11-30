import {
  readComparisonBody,
} from "../../../../../lib/zion-admin-comparison-request";

import {
  prepareConversationQualitySnapshot,
  adaptConversationQualitySnapshot,
} from "../../../../../lib/zion-admin-intelligence-conversation-quality-snapshot";

import {
  analyzeConversationQuality,
} from "../../../../../lib/zion-admin-intelligence-conversation-quality-analysis";

type PreparedSnapshot =
  ReturnType<typeof prepareConversationQualitySnapshot>;

type SnapshotArgs = PreparedSnapshot["rpcArgs"];

export type ConversationQualityRouteDependencies = Readonly<{
  authorize: () => Promise<Response | null>;
  now: () => Date;
  readSnapshot: (args: SnapshotArgs) => Promise<unknown>;
}>;

function json(body: unknown, status = 200): Response {
  return Response.json(body, {
    status,
    headers: {
      "Cache-Control": "private, no-store, max-age=0",
    },
  });
}

function parseBody(input: unknown) {
  if (
    typeof input !== "object" ||
    input === null ||
    Array.isArray(input)
  ) {
    throw new Error("INVALID_CONVERSATION_QUALITY_REQUEST");
  }

  const body = input as Record<string, unknown>;

  if (
    Object.keys(body).length !== 2 ||
    !Object.prototype.hasOwnProperty.call(body, "scope") ||
    !Object.prototype.hasOwnProperty.call(body, "period")
  ) {
    throw new Error("INVALID_CONVERSATION_QUALITY_REQUEST");
  }

  return {
    scope: body.scope,
    period: body.period,
  };
}

/**
 * Authorization must succeed before request parsing,
 * privileged client construction or snapshot reads.
 *
 * The browser cannot supply metric IDs, a clock,
 * an organization, inventory or an RPC identifier.
 */
export function createConversationQualityPostHandler(
  deps: ConversationQualityRouteDependencies,
) {
  return async function POST(
    request: Request,
  ): Promise<Response> {
    try {
      const denial = await deps.authorize();

      if (denial !== null) {
        if (!(denial instanceof Response)) {
          throw new Error(
            "INVALID_AUTHORIZATION_RESULT",
          );
        }

        return denial;
      }

      let input: ReturnType<typeof parseBody>;

      try {
        input = parseBody(
          await readComparisonBody(request),
        );
      } catch {
        return json({
          ok: false,
          error: "INVALID_CONVERSATION_QUALITY_REQUEST",
        }, 400);
      }

      const now = deps.now();

      if (
        !(now instanceof Date) ||
        !Number.isFinite(now.getTime())
      ) {
        throw new Error("INVALID_SERVER_CLOCK");
      }

      const clock = new Date(now.getTime());

      let prepared: PreparedSnapshot;

      try {
        prepared = prepareConversationQualitySnapshot(
          input.scope,
          input.period,
          clock,
        );
      } catch {
        return json({
          ok: false,
          error: "INVALID_CONVERSATION_QUALITY_REQUEST",
        }, 400);
      }

      // A single privileged read, without retries.
      const raw = await deps.readSnapshot(
        prepared.rpcArgs,
      );

      const snapshot = adaptConversationQualitySnapshot(
        prepared.scope,
        prepared.period,
        clock,
        raw,
      );

      const result = analyzeConversationQuality(snapshot);

      // Return the validated analytical projection,
      // never the raw privileged database response.
      return json({
        ok: true,
        ...result,
      });
    } catch {
      return json({
        ok: false,
        error: "CONVERSATION_QUALITY_DATA_UNAVAILABLE",
      }, 503);
    }
  };
}
