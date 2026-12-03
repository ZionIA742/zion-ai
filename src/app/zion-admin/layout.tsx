import type { Metadata as ZionPwaMetadata } from "next";

export const metadata: ZionPwaMetadata = {
  title: "ZION ADM",
  manifest: "/zion-admin.webmanifest",
  appleWebApp: { capable: true, title: "ZION ADM" },
};

import type { ReactNode } from "react";

export default function ZionAdminIdentityLayout({ children }: { children: ReactNode }) {
  return children;
}
