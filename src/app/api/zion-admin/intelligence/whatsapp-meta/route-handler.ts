import {
  readComparisonBody,
} from "../../../../../lib/zion-admin-comparison-request";

import {
  prepareWhatsAppMetaSnapshot,
  adaptWhatsAppMetaSnapshot,
} from "../../../../../lib/zion-admin-intelligence-whatsapp-meta-snapshot";

import {
  analyzeWhatsAppMetaSnapshot,
} from "../../../../../lib/zion-admin-intelligence-whatsapp-meta-analysis";

type PreparedSnapshot =
  ReturnType<typeof prepareWhatsAppMetaSnapshot>;

type SnapshotArgs = PreparedSnapshot["rpcArgs"];

export type WhatsAppMetaRouteDependencies =
  Readonly<{
    authorize: () => Promise<Response | null>;
    readSnapshot: (args: SnapshotArgs) => Promise<unknown>;
    now: () => Date;
  }>;

function json(
  body: unknown,
  status = 200,
): Response {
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
    throw new Error(
      "INVALID_WHATSAPP_META_REQUEST",
    );
  }

  const body = input as Record<string, unknown>;

  const expected = ["scope", "period"];

  if (
    Object.keys(body).length !== expected.length ||
    !expected.every(key =>
      Object.prototype.hasOwnProperty.call(body, key),
    )
  ) {
    throw new Error(
      "INVALID_WHATSAPP_META_REQUEST",
    );
  }

  return {
    scope: body.scope,
    period: body.period,
  };
}

/**
 * Trusted server dependencies only.
 *
 * Authorization precedes request body processing
 * and all privileged reads.
 *
 * The browser cannot provide the RPC identifier,
 * source inventory, organization, clock, metric IDs,
 * analytical evidence or service-role credentials.
 */
export function createWhatsAppMetaPostHandler(
  deps: WhatsAppMetaRouteDependencies,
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
          error:
            "INVALID_WHATSAPP_META_REQUEST",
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
        prepared =
          prepareWhatsAppMetaSnapshot(
            input.scope,
            input.period,
            clock,
          );
      } catch {
        return json({
          ok: false,
          error:
            "INVALID_WHATSAPP_META_REQUEST",
        }, 400);
      }

      // Exactly one privileged snapshot read.
      // All invalid or incomplete source results
      // fail closed before analytical processing.

      const raw = await deps.readSnapshot(
        prepared.rpcArgs,
      );

      const snapshot =
        adaptWhatsAppMetaSnapshot(
          prepared.scope,
          prepared.period,
          clock,
          raw,
        );

      const analysis =
        analyzeWhatsAppMetaSnapshot(snapshot);

      return json({
        ok: true,
        ...analysis,
      });
    } catch {
      // Never expose database errors, credentials,
      // raw snapshots, stack traces or internal
      // authorization information on failures.

      return json({
        ok: false,
        error:
          "WHATSAPP_META_DATA_UNAVAILABLE",
      }, 503);
    }
  };
}
