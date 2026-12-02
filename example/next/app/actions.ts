"use server";

import { cookies, headers } from "next/headers";
import { redirect } from "next/navigation";

export async function submitBrowserAction(formData: FormData): Promise<void> {
  const [requestHeaders, cookieStore] = await Promise.all([headers(), cookies()]);
  const value = formData.get("value");
  if (typeof value !== "string" || value.length === 0) {
    redirect("/action/result?result=invalid");
  }
  if (value === "throw-expected") {
    throw new Error("controlled Server Action failure");
  }

  const upload = formData.get("upload");
  const uploadName = upload instanceof File && upload.size > 0 ? upload.name : "none";
  cookieStore.set("browser-action", value, { path: "/", httpOnly: true, sameSite: "lax" });
  const proxy = requestHeaders.get("x-proxy-action") === "seen-by-proxy" ? "seen" : "missing";
  redirect(
    `/action/result?result=${encodeURIComponent(value)}&proxy=${proxy}&upload=${encodeURIComponent(uploadName)}`,
  );
}
