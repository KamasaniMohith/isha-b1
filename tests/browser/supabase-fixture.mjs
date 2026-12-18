import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { agencyFixture } from "./agency-fixture.mjs";

const port = 3211;
const email = "owner@example.test";
const user = {
  id: "d09959c0-42fd-4a94-bde3-9de94b3e530d",
  email,
  aud: "authenticated",
  role: "authenticated",
  app_metadata: {},
  user_metadata: {},
  created_at: "2026-12-15T00:00:00Z",
};
const viewer = { ...user, id: "98fef90b-9dec-458f-bd63-4e3714f053c1", email: "viewer@example.test" };
const agencies = [
  { id: "11111111-1111-4111-8111-111111111111", name: "Bloom Media", timezone: "UTC" },
  { id: "22222222-2222-4222-8222-222222222222", name: "Cedar Studio", timezone: "UTC" },
];
const membership = (agencyId, account) => ({
  agency_id: agencyId,
  user_id: account.id,
  role: account === viewer ? "viewer" : "owner",
  finance_access: account !== viewer,
  revoked_at: null,
});
const issuedAt = Math.floor(Date.now() / 1000);
const encode = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
function tokenFor(account) {
  const unsigned = [
    encode({ alg: "HS256", typ: "JWT" }),
    encode({
      iss: `http://127.0.0.1:${port}/auth/v1`,
      iat: issuedAt,
      exp: issuedAt + 3600,
      aud: "authenticated",
      role: "authenticated",
      sub: account.id,
    }),
  ].join(".");
  const signature = createHmac("sha256", "local-browser-fixture-only").update(unsigned).digest("base64url");
  return `${unsigned}.${signature}`;
}

const accounts = [user, viewer].map((account) => ({ account, token: tokenFor(account) }));

async function body(request) {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

const server = createServer(async (request, response) => {
  const url = new URL(request.url ?? "/", `http://127.0.0.1:${port}`);
  const send = (status, data) => {
    response.statusCode = status;
    if (status === 204) return response.end();
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(data));
  };

  try {
    if (url.pathname === "/health") return send(200, { ok: true });
    if (url.pathname === "/auth/v1/token") {
      const data = await body(request);
      const callback = url.searchParams.get("grant_type") === "pkce" && data.auth_code === "browser-fixture-code";
      const authenticated = callback ? accounts[0] :
        accounts.find(({ account }) => account.email === data.email && data.password === "fixture-local-access");
      if (authenticated) {
        return send(200, { access_token: authenticated.token, refresh_token: "fixture-refresh", expires_in: 3600,
          token_type: "bearer", user: authenticated.account });
      }
      return send(400, { code: "invalid_credentials", message: "Invalid credentials" });
    }

    if (url.pathname === "/auth/v1/signup") {
      const data = await body(request);
      return send(200, { ...user, email: data.email });
    }

    const authenticated = accounts.find(({ token }) => request.headers.authorization === `Bearer ${token}`);
    if (!authenticated) return send(401, { code: "bad_jwt", message: "Session required" });
    const { account } = authenticated;
    const visibleAgencies = account === viewer ? agencies.slice(0, 1) : agencies;

    if (url.pathname === "/auth/v1/user") return send(200, account);
    if (url.pathname === "/auth/v1/logout") return send(204);
    if (url.pathname === "/rest/v1/agencies") {
      const id = url.searchParams.get("id")?.replace(/^eq\./, "");
      return send(200, id ? visibleAgencies.filter((agency) => agency.id === id) : visibleAgencies);
    }
    if (url.pathname === "/rest/v1/memberships") {
      const agencyId = url.searchParams.get("agency_id")?.replace(/^eq\./, "");
      return send(200, visibleAgencies.filter((agency) => agency.id === agencyId).map((agency) => membership(agency.id, account)));
    }
    if (url.pathname === "/rest/v1/rpc/create_workspace") {
      const { p_name } = await body(request);
      const id = "33333333-3333-4333-8333-333333333333";
      if (!agencies.some((agency) => agency.id === id)) agencies.push({ id, name: p_name, timezone: "UTC" });
      return send(200, id);
    }
    if (await agencyFixture({ request, url, account, viewer, visibleAgencies, body, send, response })) return;
    return send(404, { message: "Fixture endpoint is unavailable" });
  } catch {
    return send(400, { message: "Invalid fixture request" });
  }
});
server.listen(port, "127.0.0.1");
