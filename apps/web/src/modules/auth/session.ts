import { redirect } from "next/navigation";
import { cache } from "react";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export const requireSession = cache(async () => {
  const supabase = await createServerSupabaseClient();
  if (!supabase) redirect("/login?notice=configuration");

  const { data, error } = await supabase.auth.getUser();
  if (error || !data.user || data.user.is_anonymous) redirect("/login");

  return { supabase, user: data.user };
});
