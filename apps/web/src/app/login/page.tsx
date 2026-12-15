import type { Metadata } from "next";
import { AuthPage } from "@/modules/auth/auth-page";

export const metadata: Metadata = { title: "Sign in" };

export default async function Login({ searchParams }: PageProps<"/login">) {
  const { notice } = await searchParams;
  return <AuthPage mode="login" notice={typeof notice === "string" ? notice : undefined} />;
}
