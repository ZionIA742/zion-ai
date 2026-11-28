import { createClient } from "@supabase/supabase-js";

import {
  resolveZionAdminApiAccess,
} from "@/lib/server/zion-admin-api-access";

import {
  createZionAdminApiDeniedResponse,
} from "@/lib/server/zion-admin-api-response";

import {
  createIntelligencePostHandler,
} from "./route-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = createIntelligencePostHandler({
  authorize: async () => {
    const access = await resolveZionAdminApiAccess({
      requiredCapability: "manage_accounts",
    });

    return access.ok
      ? null
      : createZionAdminApiDeniedResponse(access);
  },

  now: () => new Date(),

  readSnapshot: async args => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!url || !key) {
      throw new Error(
        "INTELLIGENCE_CONFIGURATION_UNAVAILABLE",
      );
    }

    // Service client is created only after authorization
    // and successful validation of the request.
    const supabase = createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });

    const result = await supabase.rpc(
      "read_zion_admin_intelligence_snapshot_by_system",
      {
        ...args,
        p_metric_ids: [...args.p_metric_ids],
      },
    ).abortSignal(AbortSignal.timeout(20000));

    if (result.error || result.data === null) {
      throw new Error(
        "INTELLIGENCE_SNAPSHOT_UNAVAILABLE",
      );
    }

    return result.data;
  },
});
