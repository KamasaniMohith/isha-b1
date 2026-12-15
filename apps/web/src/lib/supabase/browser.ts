"use client";

import { createBrowserClient } from "@supabase/ssr";
import { getSupabaseEnvironment } from "../env";
import type { Database } from "./database";

export function createBrowserSupabaseClient() {
  const environment = getSupabaseEnvironment();
  if (!environment) throw new Error("Supabase browser configuration is missing or invalid.");
  return createBrowserClient<Database>(environment.url, environment.key);
}
