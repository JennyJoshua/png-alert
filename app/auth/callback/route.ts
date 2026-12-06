import type { NextRequest } from "next/server";
import { sessionClient } from "@/lib/supabase";
import { redirectTo } from "@/lib/http";

/** Completes Supabase email confirmation and returns the user to the live login page. */
export async function GET(req: NextRequest) {
  const code = req.nextUrl.searchParams.get("code");
  if (!code) {
    return redirectTo(req, "/login", { error: "The confirmation link is missing or invalid. Please request a new one." });
  }

  const { error } = await (await sessionClient()).auth.exchangeCodeForSession(code);
  if (error) {
    return redirectTo(req, "/login", { error: "We could not confirm this email link. It may have expired; please request a new one." });
  }

  return redirectTo(req, "/login", { ok: "Your email has been confirmed. You can now log in." });
}
