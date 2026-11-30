import {
  readComparisonBody,
} from "../../../../../lib/zion-admin-comparison-request";

import {
  prepareAiPerformanceSnapshot,
  adaptAiPerformanceSnapshot,
} from "../../../../../lib/zion-admin-intelligence-ai-performance-snapshot";

import {
  analyzeAiPerformance,
} from "../../../../../lib/zion-admin-intelligence-ai-performance-analysis";

type PreparedSnapshot =
  ReturnType<typeof prepareAiPerformanceSnapshot>;

type SnapshotArgs = PreparedSnapshot["rpcArgs"];

export type AiPerformanceRouteDependencies = Readonly<{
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
    throw new Error("INVALID_AI_PERFORMANCE_REQUEST");
  }

  const body = input as Record<string, unknown>;

  if (
    Object.keys(body).length !== 2 ||
    !Object.prototype.hasOwnProperty.call(body, "scope") ||
    !Object.prototype.hasOwnProperty.call(body, "period")
  ) {
    throw new Error("INVALID_AI_PERFORMANCE_REQUEST");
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
export function createAiPerformancePostHandler(
  deps: AiPerformanceRouteDependencies,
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
          error: "INVALID_AI_PERFORMANCE_REQUEST",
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
        prepared = prepareAiPerformanceSnapshot(
          input.scope,
          input.period,
          clock,
        );
      } catch {
        return json({
          ok: false,
          error: "INVALID_AI_PERFORMANCE_REQUEST",
        }, 400);
      }

      // A single privileged read, without retries.
      const raw = await deps.readSnapshot(
        prepared.rpcArgs,
      );

      const snapshot = adaptAiPerformanceSnapshot(
        prepared.scope,
        prepared.period,
        clock,
        raw,
      );

      const result = analyzeAiPerformance(snapshot);

      // Return the validated analytical projection,
      // never the raw privileged database response.
      return json({
        ok: true,
        ...result,
      });
    } catch {
      return json({
        ok: false,
        error: "AI_PERFORMANCE_DATA_UNAVAILABLE",
      }, 503);
    }
  };
}
