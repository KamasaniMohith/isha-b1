"use server";

import { redirect } from "next/navigation";
import { getAppOrigin } from "@/lib/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { loginSchema, registerSchema } from "./validation";
import type { FormState } from "@/components/form-feedback";

export async function signIn(_previous: FormState, formData: FormData): Promise<FormState> {
  const email = String(formData.get("email") ?? "").trim();
  const credentials = loginSchema.safeParse({ email, password: formData.get("password") });
  if (!credentials.success) return { error: credentials.error.issues[0].message, value: email };

  const supabase = await createServerSupabaseClient();
  if (!supabase) return { error: "Authentication configuration is incomplete.", value: email };

  const { error } = await supabase.auth.signInWithPassword(credentials.data);
  if (error) return { error: "Unable to sign in. Check your credentials or confirm your email.", value: email };
  redirect("/workspaces");
}

export async function register(_previous: FormState, formData: FormData): Promise<FormState> {
  const email = String(formData.get("email") ?? "").trim();
  const credentials = registerSchema.safeParse({ email, password: formData.get("password") });
  if (!credentials.success) return { error: credentials.error.issues[0].message, value: email };

  const supabase = await createServerSupabaseClient();
  const origin = getAppOrigin();
  if (!supabase || !origin) return { error: "Registration configuration is incomplete.", value: email };

  const { data, error } = await supabase.auth.signUp({
    ...credentials.data,
    options: { emailRedirectTo: new URL("/auth/callback", origin).href },
  });
  if (error) {
    return { error: "Unable to register right now. Try again or sign in if you have an account.", value: email };
  }
  if (data.session) redirect("/workspaces");

  return { message: "Check your email for a confirmation link. Open it in this browser to finish registration.", value: email };
}

export async function signOut() {
  const supabase = await createServerSupabaseClient();
  if (supabase) {
    const { error } = await supabase.auth.signOut({ scope: "local" });
    if (error) redirect("/workspaces?notice=signout");
  }
  redirect("/login?notice=signed-out");
}
