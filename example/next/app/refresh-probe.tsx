"use client";

import { useRouter } from "next/navigation";

export function RefreshProbe() {
  const router = useRouter();
  return (
    <button type="button" onClick={() => router.refresh()}>
      Refresh this route
    </button>
  );
}
