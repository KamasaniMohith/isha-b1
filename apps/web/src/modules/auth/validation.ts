import { z } from "zod";

const loginFields = {
  email: z.email("Enter a valid email address.").trim().max(254),
  password: z.string().min(1, "Enter your password.").max(256),
};

export const loginSchema = z.object(loginFields);
export const registerSchema = z.object({
  ...loginFields,
  password: z.string().min(12, "Use at least 12 characters.").max(256),
});
