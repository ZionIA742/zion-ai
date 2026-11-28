import {
  readComparisonBody,
} from "../../../../lib/zion-admin-comparison-request";

import {
  prepareIntelligenceSnapshot,
  adaptIntelligenceSnapshot,
} from "../../../../lib/zion-admin-intelligence-snapshot";

type PreparedSnapshot =
  ReturnType<typeof prepareIntelligenceSnapshot>;

type SnapshotArgs = PreparedSnapshot["rpcArgs"];

export type IntelligenceRouteDependencies = Readonly<{
  authorize: () => Promise<Response | null>;
  readSnapshot: (args: SnapshotArgs) => Promise<unknown>;
  now: () => Date;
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
    throw new Error("INVALID_INTELLIGENCE_REQUEST");
  }

  const body = input as Record<string, unknown>;

  const expected = ["scope", "period", "metricIds"];

  if (
    Object.keys(body).length !== expected.length ||
    !expected.every(key =>
      Object.prototype.hasOwnProperty.call(body, key),
    )
  ) {
    throw new Error("INVALID_INTELLIGENCE_REQUEST");
  }

  return {
    scope: body.scope,
    period: body.period,
    metricIds: body.metricIds,
  };
}

/**
 * Trusted server dependencies only.
 *
 * Authorization must complete before body processing,
 * service-role client creation or privileged reads.
 *
 * The browser cannot supply a clock, organization,
 * inventory, raw database result or RPC identifier.
 */
export function createIntelligencePostHandler(
  deps: IntelligenceRouteDependencies,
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
          error: "INVALID_INTELLIGENCE_REQUEST",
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
        prepared = prepareIntelligenceSnapshot(
          input.scope,
          input.period,
          input.metricIds,
          clock,
        );
      } catch {
        return json({
          ok: false,
          error: "INVALID_INTELLIGENCE_REQUEST",
        }, 400);
      }

      // Exactly one privileged snapshot read per request.
      // Any incomplete or malformed response fails closed.
      const raw = await deps.readSnapshot(
        prepared.rpcArgs,
      );

      const result = adaptIntelligenceSnapshot(
        prepared.scope,
        prepared.period,
        prepared.metricIds,
        clock,
        raw,
      );

      return json({
        ok: true,
        ...result,
      });
    } catch {
      // Never expose SQL errors, credentials, stack traces
      // or privileged database responses on failures.
      return json({
        ok: false,
        error: "INTELLIGENCE_DATA_UNAVAILABLE",
      }, 503);
    }
  };
}
