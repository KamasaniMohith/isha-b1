import { NextResponse } from "next/server";
import type { NextRequest } from "next/server";
import { getAppOrigin } from "@/lib/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const origin = getAppOrigin();
  if (!origin) {
    return new NextResponse("Authentication callback configuration is incomplete.", {
      status: 503,
      headers: { "Cache-Control": "no-store" },
    });
  }

  const code = request.nextUrl.searchParams.get("code");
  const supabase = await createServerSupabaseClient();
  let destination = "/login?notice=confirmation";
  if (code && code.length <= 512 && supabase) {
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) destination = "/workspaces";
  }
  return NextResponse.redirect(new URL(destination, origin), {
    status: 303,
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}
