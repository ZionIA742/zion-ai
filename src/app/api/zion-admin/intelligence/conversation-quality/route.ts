import { createClient } from "@supabase/supabase-js";

import {
  resolveZionAdminApiAccess,
} from "@/lib/server/zion-admin-api-access";

import {
  createZionAdminApiDeniedResponse,
} from "@/lib/server/zion-admin-api-response";

import {
  createConversationQualityPostHandler,
} from "./route-handler";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export const POST = createConversationQualityPostHandler({
  authorize: async () => {
    const access = await resolveZionAdminApiAccess({
      requiredCapability: "manage_accounts",
    });

    if (!access.ok) {
      return createZionAdminApiDeniedResponse(access);
    }

    return null;
  },

  now: () => new Date(),

  readSnapshot: async args => {
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const key = process.env.SUPABASE_SERVICE_ROLE_KEY;

    if (!url || !key) {
      throw new Error(
        "CONVERSATION_QUALITY_CONFIGURATION_UNAVAILABLE",
      );
    }

    const supabase = createClient(url, key, {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
      },
    });

    const result = await supabase
      .rpc(
        "read_zion_admin_conversation_quality_snapshot_by_system",
        { ...args },
      )
      .abortSignal(AbortSignal.timeout(20000));

    if (result.error || result.data == null) {
      throw new Error(
        "CONVERSATION_QUALITY_RPC_UNAVAILABLE",
      );
    }

    return result.data;
  },
});
