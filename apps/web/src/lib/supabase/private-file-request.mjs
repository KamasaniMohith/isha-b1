const objectKeyPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isPrivateFileObjectKey(objectKey) {
  return objectKeyPattern.test(objectKey);
}

export async function downloadPrivateFileRequest(objectKey, accessToken, environment) {
  if (!isPrivateFileObjectKey(objectKey)) {
    return { data: null, error: { kind: "invalid-key", message: "The file reference is invalid." } };
  }
  if (!accessToken) {
    return { data: null, error: { kind: "authentication-required", message: "Sign in to access this file." } };
  }
  if (!environment?.key.startsWith("sb_publishable_")) {
    return { data: null, error: { kind: "request-failed", message: "File access is unavailable." } };
  }

  const key = objectKey.split("/").map(encodeURIComponent).join("/");
  const url = new URL(`/storage/v1/object/authenticated/workspace-private/${key}`, environment.url);
  url.searchParams.set("cacheNonce", globalThis.crypto.randomUUID());

  const response = await fetch(url, {
    headers: {
      apikey: environment.key,
      authorization: `Bearer ${accessToken}`,
      "cache-control": "no-cache",
      pragma: "no-cache",
    },
    cache: "no-store",
  });

  if (!response.ok) {
    if ([400, 401, 403].includes(response.status)) {
      return { data: null, error: { kind: "authorization-denied", message: "You do not have access to this file." } };
    }
    if (response.status === 404) {
      return { data: null, error: { kind: "not-found", message: "The file is unavailable." } };
    }
    return { data: null, error: { kind: "request-failed", message: "Unable to download the file. Try again." } };
  }

  return { data: await response.blob(), error: null };
}
