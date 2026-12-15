import type { Metadata } from "next";
import { AuthPage } from "@/modules/auth/auth-page";

export const metadata: Metadata = { title: "Create your account" };

export default function Register() {
  return <AuthPage mode="register" />;
}
