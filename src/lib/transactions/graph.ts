// ============================================================
// Microsoft Graph client — Mail.Read only (read-only mailbox
// access). Plain fetch; every URL is either built from the
// MS_GRAPH_URL constant or validated against graph.microsoft.com
// before following (pagination / delta links must never redirect
// the engine to a foreign host — SSRF guard, spec §84).
// ============================================================

import { MS_GRAPH_URL } from "./config";

const GRAPH_HOST = "graph.microsoft.com";

export class GraphError extends Error {
  readonly status: number;
  readonly retryAfterSeconds: number | null;
  /** true = retrying may help (429, 5xx, transient); false = fix config. */
  readonly transient: boolean;

  constructor(message: string, status: number, retryAfterSeconds: number | null = null) {
    super(message);
    this.name = "GraphError";
    this.status = status;
    this.retryAfterSeconds = retryAfterSeconds;
    this.transient = status === 429 || status >= 500 || status === 408;
  }
}

async function graphFetch(
  accessToken: string,
  url: string,
  init?: RequestInit,
): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        Authorization: `Bearer ${accessToken}`,
        ...(init?.headers ?? {}),
      },
      cache: "no-store",
    });
  } catch {
    throw new GraphError("No se pudo contactar a Microsoft Graph", 0, 5);
  }
  if (!res.ok) {
    const retryAfter = Number(res.headers.get("Retry-After")) || null;
    let detail = `HTTP ${res.status}`;
    try {
      const body = (await res.json()) as { error?: { message?: string; code?: string } };
      if (body?.error?.message) detail = body.error.message;
    } catch {
      // non-JSON error body — keep the status line
    }
    throw new GraphError(detail, res.status, retryAfter);
  }
  return res;
}

/** Only follow pagination/delta URLs Microsoft itself returned, and
 *  only when they point at the official Graph host. */
function assertGraphUrl(url: string): void {
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" || parsed.host !== GRAPH_HOST) {
    throw new GraphError("URL de paginación fuera de Microsoft Graph — sync abortada", 0);
  }
}

// ------------------------------------------------------------
// Mail folders
// ------------------------------------------------------------

export interface GraphFolder {
  id: string;
  displayName: string;
  childCount: number;
  parentPath: string;
}

interface GraphFolderRaw {
  id: string;
  displayName: string;
  childFolderCount?: number;
}

async function listFolderLevel(
  accessToken: string,
  url: string,
  parentPath: string,
  out: GraphFolder[],
  budget: { remaining: number },
): Promise<void> {
  let next: string | null = url;
  while (next) {
    assertGraphUrl(next);
    const res = await graphFetch(accessToken, next);
    const data = (await res.json()) as { value: GraphFolderRaw[]; "@odata.nextLink"?: string };
    for (const f of data.value ?? []) {
      out.push({
        id: f.id,
        displayName: f.displayName,
        childCount: f.childFolderCount ?? 0,
        parentPath,
      });
    }
    next = data["@odata.nextLink"] ?? null;
  }

  // One nested level (e.g. Bancolombia inside "Bancos") — enough for
  // real mailboxes without crawling the whole tree.
  if (parentPath === "" && budget.remaining > 0) {
    for (const folder of out.filter((f) => f.childCount > 0 && f.parentPath === "")) {
      if (budget.remaining <= 0) break;
      budget.remaining -= 1;
      await listFolderLevel(
        accessToken,
        `${MS_GRAPH_URL}/me/mailFolders/${encodeURIComponent(folder.id)}/childFolders?$top=99`,
        folder.displayName,
        out,
        budget,
      );
    }
  }
}

export async function listMailFolders(accessToken: string): Promise<GraphFolder[]> {
  const out: GraphFolder[] = [];
  await listFolderLevel(
    accessToken,
    `${MS_GRAPH_URL}/me/mailFolders?$top=99`,
    "",
    out,
    { remaining: 20 },
  );
  return out;
}

// ------------------------------------------------------------
// Delta sync — /me/mailFolders/{id}/messages/delta
// ------------------------------------------------------------

export interface DeltaMessageMeta {
  id: string;
  internetMessageId: string;
  subject: string | null;
  fromEmail: string | null;
  fromName: string | null;
  toRecipients: string[];
  receivedDateTime: string | null;
  /** "removed" when the message was deleted in the mailbox — the
   *  registered transaction is NEVER deleted because of this (§48). */
  removed: boolean;
}

interface DeltaRaw {
  id: string;
  internetMessageId?: string;
  subject?: string;
  receivedDateTime?: string;
  from?: { emailAddress?: { address?: string; name?: string } };
  toRecipients?: Array<{ emailAddress?: { address?: string } }>;
  "@removed"?: unknown;
}

export interface DeltaPage {
  messages: DeltaMessageMeta[];
  nextLink: string | null;
  deltaLink: string | null;
}

function mapDelta(raw: DeltaRaw): DeltaMessageMeta {
  return {
    id: raw.id,
    internetMessageId: raw.internetMessageId ?? "",
    subject: raw.subject ?? null,
    fromEmail: raw.from?.emailAddress?.address?.toLowerCase() ?? null,
    fromName: raw.from?.emailAddress?.name ?? null,
    toRecipients: (raw.toRecipients ?? [])
      .map((r) => r.emailAddress?.address?.toLowerCase() ?? "")
      .filter(Boolean),
    receivedDateTime: raw.receivedDateTime ?? null,
    removed: Boolean(raw["@removed"]),
  };
}

/** First delta call for a folder (initial full enumeration). */
export async function startDeltaSync(
  accessToken: string,
  folderId: string,
): Promise<DeltaPage> {
  const url = new URL(`${MS_GRAPH_URL}/me/mailFolders/${encodeURIComponent(folderId)}/messages/delta`);
  url.searchParams.set("$select", "subject,from,receivedDateTime,internetMessageId,toRecipients");
  url.searchParams.set("$top", "50");
  const res = await graphFetch(accessToken, url.toString(), {
    headers: { Prefer: 'IdType="ImmutableId"' },
  });
  const data = (await res.json()) as {
    value: DeltaRaw[];
    "@odata.nextLink"?: string;
    "@odata.deltaLink"?: string;
  };
  return {
    messages: (data.value ?? []).map(mapDelta),
    nextLink: data["@odata.nextLink"] ?? null,
    deltaLink: data["@odata.deltaLink"] ?? null,
  };
}

export async function continueDelta(
  accessToken: string,
  url: string,
): Promise<DeltaPage> {
  assertGraphUrl(url);
  const res = await graphFetch(accessToken, url, {
    headers: { Prefer: 'IdType="ImmutableId"' },
  });
  const data = (await res.json()) as {
    value: DeltaRaw[];
    "@odata.nextLink"?: string;
    "@odata.deltaLink"?: string;
  };
  return {
    messages: (data.value ?? []).map(mapDelta),
    nextLink: data["@odata.nextLink"] ?? null,
    deltaLink: data["@odata.deltaLink"] ?? null,
  };
}

export interface GraphMessageBody {
  content: string;
  contentType: string;
}

/** Fetch the body ONLY for candidates that passed the metadata
 *  gates (spec §49 — minimize data pulled). */
export async function getMessageBody(
  accessToken: string,
  messageId: string,
): Promise<GraphMessageBody> {
  const url = `${MS_GRAPH_URL}/me/messages/${encodeURIComponent(messageId)}?$select=body`;
  const res = await graphFetch(accessToken, url);
  const data = (await res.json()) as { body?: { content?: string; contentType?: string } };
  return {
    content: data.body?.content ?? "",
    contentType: data.body?.contentType ?? "text",
  };
}
