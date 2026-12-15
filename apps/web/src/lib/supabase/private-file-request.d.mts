export type PrivateFileDownloadError = {
  kind: "invalid-key" | "authentication-required" | "authorization-denied" | "not-found" | "request-failed";
  message: string;
};

export type PrivateFileDownloadResult =
  | { data: Blob; error: null }
  | { data: null; error: PrivateFileDownloadError };

export function isPrivateFileObjectKey(objectKey: string): boolean;

export function downloadPrivateFileRequest(
  objectKey: string,
  accessToken: string | null | undefined,
  environment: { url: string; key: string },
): Promise<PrivateFileDownloadResult>;
