import { afterEach, describe, expect, it, vi } from "vitest";
import { downloadPrivateWorkspaceFile } from "./private-file";

const objectKey = "11111111-1111-4111-8111-111111111111/22222222-2222-4222-8222-222222222222/33333333-3333-4333-8333-333333333333";

function createClient(session: { access_token: string; user: { is_anonymous?: boolean } } | null) {
  const getSession = vi.fn().mockResolvedValue({ data: { session }, error: null });
  return {
    client: { auth: { getSession } } satisfies Parameters<typeof downloadPrivateWorkspaceFile>[0],
    getSession,
  };
}

function configurePublicEnvironment() {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://example.supabase.co");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "sb_publishable_test");
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("private workspace file downloads", () => {
  it("makes a fresh no-store authenticated HTTP request with a unique cache nonce", async () => {
    configurePublicEnvironment();
    const blob = new Blob(["private file"]);
    const fetchMock = vi.fn().mockImplementation(async () => new Response(await blob.arrayBuffer(), { status: 200 }));
    vi.stubGlobal("fetch", fetchMock);
    const { client } = createClient({
      access_token: "current-user-access-token",
      user: { is_anonymous: false },
    });

    const first = await downloadPrivateWorkspaceFile(client, objectKey);
    const second = await downloadPrivateWorkspaceFile(client, objectKey);

    expect(first).toEqual({ data: blob, error: null });
    expect(second).toEqual({ data: blob, error: null });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    const [firstRequestUrl, firstOptions] = fetchMock.mock.calls[0];
    const [secondRequestUrl, secondOptions] = fetchMock.mock.calls[1];
    const firstUrl = String(firstRequestUrl);
    const secondUrl = String(secondRequestUrl);
    expect(firstUrl).toContain(`/storage/v1/object/authenticated/workspace-private/${objectKey}`);
    expect(new URL(firstUrl).searchParams.get("cacheNonce")).toBeTruthy();
    expect(new URL(firstUrl).searchParams.get("cacheNonce"))
      .not.toBe(new URL(secondUrl).searchParams.get("cacheNonce"));
    expect(firstOptions).toMatchObject({
      cache: "no-store",
      headers: {
        apikey: "sb_publishable_test",
        authorization: "Bearer current-user-access-token",
        "cache-control": "no-cache",
        pragma: "no-cache",
      },
    });
    expect(secondOptions.cache).toBe("no-store");
  });

  it("returns a safe authorization error without returning denied response contents", async () => {
    configurePublicEnvironment();
    const fetchMock = vi.fn().mockResolvedValue(new Response("private response body", { status: 400 }));
    vi.stubGlobal("fetch", fetchMock);
    const { client } = createClient({
      access_token: "current-user-access-token",
      user: { is_anonymous: false },
    });

    await expect(downloadPrivateWorkspaceFile(client, objectKey)).resolves.toEqual({
      data: null,
      error: { kind: "authorization-denied", message: "You do not have access to this file." },
    });
  });

  it("does not make a request without a user session or for an invalid object key", async () => {
    configurePublicEnvironment();
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const { client, getSession } = createClient(null);

    await expect(downloadPrivateWorkspaceFile(client, objectKey)).resolves.toMatchObject({
      error: { kind: "authentication-required" },
    });
    await expect(downloadPrivateWorkspaceFile(client, "not-a-registered-object")).resolves.toMatchObject({
      error: { kind: "invalid-key" },
    });
    expect(getSession).toHaveBeenCalledTimes(1);
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
