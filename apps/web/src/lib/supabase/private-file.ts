import { getSupabaseEnvironment } from "../env";
import {
  downloadPrivateFileRequest,
  isPrivateFileObjectKey,
  type PrivateFileDownloadError,
  type PrivateFileDownloadResult,
} from "./private-file-request.mjs";

type AuthenticatedSessionClient = {
  auth: {
    getSession(): Promise<{
      data: {
        session: {
          access_token: string;
          user: { is_anonymous?: boolean };
        } | null;
      };
      error: unknown | null;
    }>;
  };
};

export type { PrivateFileDownloadError, PrivateFileDownloadResult };

export async function downloadPrivateWorkspaceFile(
  supabase: AuthenticatedSessionClient,
  objectKey: string,
): Promise<PrivateFileDownloadResult> {
  if (!isPrivateFileObjectKey(objectKey)) {
    return { data: null, error: { kind: "invalid-key", message: "The file reference is invalid." } };
  }

  const environment = getSupabaseEnvironment();
  if (!environment) {
    return { data: null, error: { kind: "request-failed", message: "File access is unavailable." } };
  }

  const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
  const session = sessionData.session;
  if (sessionError || !session?.access_token || session.user.is_anonymous) {
    return { data: null, error: { kind: "authentication-required", message: "Sign in to access this file." } };
  }

  return downloadPrivateFileRequest(objectKey, session.access_token, environment);
}
