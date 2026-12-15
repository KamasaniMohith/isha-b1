import { z } from "zod";

const serviceOrigin = z.url().refine((value) => {
  const url = new URL(value);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  return (url.protocol === "https:" || (local && url.protocol === "http:"))
    && !url.username && !url.password && url.pathname === "/" && !url.search && !url.hash;
}).transform((value) => new URL(value).origin);

const publicEnvironment = z.object({
  url: serviceOrigin,
  key: z.string().regex(/^sb_publishable_[A-Za-z0-9_-]+$/),
});

export function getSupabaseEnvironment() {
  const result = publicEnvironment.safeParse({
    url: process.env.NEXT_PUBLIC_SUPABASE_URL,
    key: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY,
  });
  return result.success ? result.data : null;
}

export function getAppOrigin() {
  const result = serviceOrigin.safeParse(process.env.ISHA_APP_URL);
  return result.success ? result.data : null;
}
