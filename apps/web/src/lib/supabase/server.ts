import { createServerClient } from "@supabase/ssr";
import { cookies } from "next/headers";
import { getSupabaseEnvironment } from "../env";
import type { Database } from "./database";

export async function createServerSupabaseClient() {
  const environment = getSupabaseEnvironment();
  if (!environment) return null;

  const cookieStore = await cookies();
  return createServerClient<Database>(environment.url, environment.key, {
    cookies: {
      getAll: () => cookieStore.getAll(),
      setAll(values) {
        for (const { name, value, options } of values) {
          try {
            cookieStore.set(name, value, options);
          } catch {
            // Proxy refreshes sessions for render-only Server Components.
          }
        }
      },
    },
  });
}
