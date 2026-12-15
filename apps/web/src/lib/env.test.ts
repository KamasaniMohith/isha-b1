import { afterEach, describe, expect, it, vi } from "vitest";
import { getAppOrigin, getSupabaseEnvironment } from "./env";

afterEach(() => vi.unstubAllEnvs());

describe("deployment configuration", () => {
  it("accepts only publishable client keys and normalized service origins", () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co/");
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_fixture");
    expect(getSupabaseEnvironment()).toEqual({
      url: "https://example.supabase.co",
      key: "sb_publishable_fixture",
    });

    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_secret_fixture");
    expect(getSupabaseEnvironment()).toBeNull();
  });

  it("rejects credentials, callback paths, and remote plaintext HTTP", () => {
    for (const value of [
      "http://example.test", "https://user:password@example.test", "https://example.test/auth/callback",
    ]) {
      vi.stubEnv("ISHA_APP_URL", value);
      expect(getAppOrigin()).toBeNull();
    }
    vi.stubEnv("ISHA_APP_URL", "http://localhost:3000");
    expect(getAppOrigin()).toBe("http://localhost:3000");
  });
});
