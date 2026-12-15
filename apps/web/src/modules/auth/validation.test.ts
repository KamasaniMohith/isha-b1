import { describe, expect, it } from "vitest";
import { loginSchema, registerSchema } from "./validation";

describe("auth input", () => {
  it("accepts a previously configured password at sign-in", () => {
    expect(loginSchema.safeParse({ email: "user@example.test", password: "prior" }).success).toBe(true);
    expect(loginSchema.safeParse({ email: "user@example.test", password: "" }).success).toBe(false);
  });

  it("requires a valid email and twelve characters for a new account", () => {
    expect(registerSchema.safeParse({ email: "user@example.test", password: "123456789012" }).success).toBe(true);
    expect(registerSchema.safeParse({ email: "user@example.test", password: "12345678901" }).success).toBe(false);
    expect(registerSchema.safeParse({ email: "not-an-email", password: "123456789012" }).success).toBe(false);
  });
});
