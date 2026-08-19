const MAX_BODY_BYTES = 32 * 1024;
const encoder = new TextEncoder();

interface JsonRecord {
  [key: string]: unknown;
}

type ProviderId = "codex" | "supergrok";

type SnapshotSource = "codex-app-server" | "supergrok-manual";

interface WindowSnapshot {
  kind: "primary" | "secondary";
  usedPercent: number;
  remainingPercent: number;
  windowDurationMins: number | null;
  resetsAt: number | null;
}

interface LimitSnapshot {
  limitId: string | null;
  limitName: string | null;
  planType: string | null;
  rateLimitReachedType: string | null;
  spendControlReached: boolean | null;
  windows: WindowSnapshot[];
  credits: {
    hasCredits: boolean;
    unlimited: boolean;
    balance: string | null;
  } | null;
  individualLimit: {
    limit: string | null;
    used: string | null;
    remainingPercent: number | null;
    resetsAt: number | null;
  } | null;
}

interface StoredSnapshot {
  schemaVersion: 1;
  provider: ProviderId;
  source: SnapshotSource;
  collectedAt: string;
  storedAt: string;
  account: { planType: string | null };
  summary: { remainingPercent: number | null; reached: boolean };
  resetCredits: { availableCount: number | null };
  limits: LimitSnapshot[];
}

const SNAPSHOT_KEYS: Record<ProviderId, string> = {
  codex: "quota:codex:latest",
  supergrok: "quota:supergrok:latest",
};

export default {
  async fetch(request, env): Promise<Response> {
    try {
      const url = new URL(request.url);

      if (url.pathname === "/healthz") {
        if (request.method !== "GET") return methodNotAllowed(["GET"]);
        return json({ ok: true, service: "ai-quota-monitor", providers: ["codex", "supergrok"] });
      }

      if (url.pathname === "/api/ingest") {
        if (request.method !== "POST") return methodNotAllowed(["POST"]);
        if (!isAuthorized(request, env.INGEST_TOKEN)) return unauthorized();

        const contentLength = Number(request.headers.get("content-length") ?? 0);
        if (contentLength > MAX_BODY_BYTES) return errorJson(413, "payload_too_large");

        const body = await request.text();
        if (encoder.encode(body).byteLength > MAX_BODY_BYTES) {
          return errorJson(413, "payload_too_large");
        }

        let input: unknown;
        try {
          input = JSON.parse(body);
        } catch {
          return errorJson(400, "invalid_json");
        }

        const snapshot = sanitizeSnapshot(input);
        if (!snapshot) return errorJson(400, "invalid_snapshot");

        await env.QUOTA_KV.put(SNAPSHOT_KEYS[snapshot.provider], JSON.stringify(snapshot));
        return json(
          {
            ok: true,
            provider: snapshot.provider,
            collectedAt: snapshot.collectedAt,
            storedAt: snapshot.storedAt,
          },
          202,
        );
      }

      if (url.pathname === "/api/quota") {
        if (request.method !== "GET") return methodNotAllowed(["GET"]);
        if (!isAuthorized(request, env.READ_TOKEN)) return unauthorized();

        const providerParam = url.searchParams.get("provider");
        if (providerParam) {
          const provider = cleanProvider(providerParam);
          if (!provider) return errorJson(400, "invalid_provider");
          const snapshot = await readSnapshot(env, provider);
          if (!snapshot) return errorJson(404, "snapshot_not_found");
          return json(withAge(snapshot), 200, noStoreHeaders());
        }

        const providers = await Promise.all(
          (["codex", "supergrok"] as ProviderId[]).map(async (provider) => {
            const snapshot = await readSnapshot(env, provider);
            return snapshot ? withAge(snapshot) : null;
          }),
        );

        const available = providers.filter((value): value is StoredSnapshot & { ageSeconds: number | null } => value !== null);
        if (available.length === 0) return errorJson(404, "snapshot_not_found");

        return json(
          {
            schemaVersion: 1,
            providers: Object.fromEntries(available.map((snapshot) => [snapshot.provider, snapshot])),
          },
          200,
          noStoreHeaders(),
        );
      }

      return errorJson(404, "not_found");
    } catch (error) {
      console.error(
        JSON.stringify({
          level: "error",
          event: "request_failed",
          message: error instanceof Error ? error.message : String(error),
        }),
      );
      return errorJson(500, "internal_error");
    }
  },
} satisfies ExportedHandler<Env>;

async function readSnapshot(env: Env, provider: ProviderId): Promise<StoredSnapshot | null> {
  const current = await env.QUOTA_KV.get<StoredSnapshot>(SNAPSHOT_KEYS[provider], "json");
  if (current) return current;

  // Backward compatibility for installations created before multi-provider storage.
  if (provider === "codex") {
    const legacy = await env.QUOTA_KV.get<StoredSnapshot>("codex:quota:latest", "json");
    if (legacy) return { ...legacy, provider: "codex" };
  }

  return null;
}

function withAge(snapshot: StoredSnapshot): StoredSnapshot & { ageSeconds: number | null } {
  const collectedAtMs = Date.parse(snapshot.collectedAt);
  const ageSeconds = Number.isFinite(collectedAtMs)
    ? Math.max(0, Math.floor((Date.now() - collectedAtMs) / 1_000))
    : null;
  return { ...snapshot, ageSeconds };
}

function noStoreHeaders(): Record<string, string> {
  return { "cache-control": "private, no-store, max-age=0" };
}

function isAuthorized(request: Request, secret: string): boolean {
  const actual = request.headers.get("authorization") ?? "";
  return timingSafeEqual(actual, `Bearer ${secret}`);
}

function timingSafeEqual(a: string, b: string): boolean {
  const aBytes = encoder.encode(a);
  const bBytes = encoder.encode(b);
  const length = Math.max(aBytes.byteLength, bBytes.byteLength);
  let difference = aBytes.byteLength ^ bBytes.byteLength;

  for (let index = 0; index < length; index += 1) {
    difference |= (aBytes[index] ?? 0) ^ (bBytes[index] ?? 0);
  }

  return difference === 0;
}

function sanitizeSnapshot(input: unknown): StoredSnapshot | null {
  if (!isRecord(input) || input.schemaVersion !== 1) return null;

  const source = cleanSource(input.source);
  if (!source) return null;

  const provider = cleanProvider(input.provider) ?? providerForSource(source);
  if (!provider) return null;

  if (source === "codex-app-server" && provider !== "codex") return null;
  if (source === "supergrok-manual" && provider !== "supergrok") return null;

  const collectedAt = cleanIsoDate(input.collectedAt);
  if (!collectedAt) return null;

  const timestamp = Date.parse(collectedAt);
  if (timestamp > Date.now() + 5 * 60 * 1_000) return null;

  const rawLimits = Array.isArray(input.limits) ? input.limits.slice(0, 20) : null;
  if (!rawLimits || rawLimits.length === 0) return null;

  const limits = rawLimits.map(sanitizeLimit).filter((value): value is LimitSnapshot => value !== null);
  if (limits.length === 0) return null;

  const account = isRecord(input.account) ? input.account : {};
  const resetCredits = isRecord(input.resetCredits) ? input.resetCredits : {};

  const remainingCandidates = limits.flatMap((limit) => [
    ...limit.windows.map((window) => window.remainingPercent),
    ...(limit.individualLimit?.remainingPercent !== null &&
    limit.individualLimit?.remainingPercent !== undefined
      ? [limit.individualLimit.remainingPercent]
      : []),
  ]);
  const planType =
    cleanString(account.planType, 40) ?? limits.find((limit) => limit.planType)?.planType ?? null;

  return {
    schemaVersion: 1,
    provider,
    source,
    collectedAt,
    storedAt: new Date().toISOString(),
    account: { planType },
    summary: {
      remainingPercent:
        remainingCandidates.length > 0 ? Math.min(...remainingCandidates) : null,
      reached: limits.some(
        (limit) => Boolean(limit.rateLimitReachedType) || limit.spendControlReached === true,
      ),
    },
    resetCredits: {
      availableCount: cleanInteger(resetCredits.availableCount, 0, 10_000),
    },
    limits,
  };
}

function sanitizeLimit(input: unknown): LimitSnapshot | null {
  if (!isRecord(input)) return null;
  const rawWindows = Array.isArray(input.windows) ? input.windows.slice(0, 4) : [];
  const windows = rawWindows
    .map(sanitizeWindow)
    .filter((value): value is WindowSnapshot => value !== null);

  const credits = isRecord(input.credits)
    ? {
        hasCredits: input.credits.hasCredits === true,
        unlimited: input.credits.unlimited === true,
        balance: cleanString(input.credits.balance, 64),
      }
    : null;

  const individual = isRecord(input.individualLimit)
    ? {
        limit: cleanString(input.individualLimit.limit, 64),
        used: cleanString(input.individualLimit.used, 64),
        remainingPercent: cleanPercent(input.individualLimit.remainingPercent),
        resetsAt: cleanInteger(input.individualLimit.resetsAt, 0, 4_102_444_800),
      }
    : null;

  if (windows.length === 0 && !credits && !individual) return null;

  return {
    limitId: cleanString(input.limitId, 100),
    limitName: cleanString(input.limitName, 120),
    planType: cleanString(input.planType, 40),
    rateLimitReachedType: cleanString(input.rateLimitReachedType, 80),
    spendControlReached:
      typeof input.spendControlReached === "boolean" ? input.spendControlReached : null,
    windows,
    credits,
    individualLimit: individual,
  };
}

function sanitizeWindow(input: unknown): WindowSnapshot | null {
  if (!isRecord(input)) return null;
  if (input.kind !== "primary" && input.kind !== "secondary") return null;

  const usedPercent = cleanPercent(input.usedPercent);
  if (usedPercent === null) return null;

  return {
    kind: input.kind,
    usedPercent,
    remainingPercent: 100 - usedPercent,
    windowDurationMins: cleanInteger(input.windowDurationMins, 1, 525_600),
    resetsAt: cleanInteger(input.resetsAt, 0, 4_102_444_800),
  };
}

function providerForSource(source: SnapshotSource): ProviderId | null {
  if (source === "codex-app-server") return "codex";
  if (source === "supergrok-manual") return "supergrok";
  return null;
}

function cleanProvider(value: unknown): ProviderId | null {
  if (value === "codex" || value === "supergrok") return value;
  return null;
}

function cleanSource(value: unknown): SnapshotSource | null {
  if (value === "codex-app-server" || value === "supergrok-manual") return value;
  return null;
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function cleanIsoDate(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) ? new Date(timestamp).toISOString() : null;
}

function cleanString(value: unknown, maxLength: number): string | null {
  if (typeof value !== "string") return null;
  const normalized = value.trim();
  return normalized ? normalized.slice(0, maxLength) : null;
}

function cleanPercent(value: unknown): number | null {
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  return Math.max(0, Math.min(100, Math.round(number)));
}

function cleanInteger(value: unknown, min: number, max: number): number | null {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  if (!Number.isFinite(number)) return null;
  const integer = Math.trunc(number);
  return integer >= min && integer <= max ? integer : null;
}

function unauthorized(): Response {
  return json(
    { ok: false, error: "unauthorized" },
    401,
    { "www-authenticate": 'Bearer realm="ai-quota-monitor"' },
  );
}

function methodNotAllowed(allowed: string[]): Response {
  return json(
    { ok: false, error: "method_not_allowed" },
    405,
    { allow: allowed.join(", ") },
  );
}

function errorJson(status: number, error: string): Response {
  return json({ ok: false, error }, status);
}

function json(
  body: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json; charset=utf-8",
      "x-content-type-options": "nosniff",
      "referrer-policy": "no-referrer",
      ...extraHeaders,
    },
  });
}
