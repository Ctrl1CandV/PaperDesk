export interface TalkNoteEntry {
  text: string;
  updatedAt: string;
}

export type TalkNoteMap = Record<string, TalkNoteEntry>;

const STORAGE_PREFIX = 'paperdesk:talk-notes:';

function storageKey(guideId: string, revision: number): string {
  return `${STORAGE_PREFIX}${guideId}:r${revision}`;
}

export function readLocalTalkNotes(guideId: string, revision: number): TalkNoteMap {
  try {
    const raw = localStorage.getItem(storageKey(guideId, revision));
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return {};
    const result: TalkNoteMap = {};
    for (const [key, value] of Object.entries(parsed as Record<string, unknown>)) {
      if (!value || typeof value !== 'object') continue;
      const entry = value as { text?: unknown; updatedAt?: unknown };
      if (typeof entry.text === 'string' && entry.text.trim()) {
        result[key] = {
          text: entry.text,
          updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : new Date(0).toISOString(),
        };
      }
    }
    return result;
  } catch {
    return {};
  }
}

export function writeLocalTalkNotes(guideId: string, revision: number, notes: TalkNoteMap): void {
  try {
    const key = storageKey(guideId, revision);
    const cleaned: TalkNoteMap = {};
    for (const [sectionId, entry] of Object.entries(notes)) {
      if (entry.text.trim()) cleaned[sectionId] = entry;
    }
    if (Object.keys(cleaned).length === 0) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(cleaned));
  } catch {
    /* Ignore storage quota errors in restricted contexts. */
  }
}

export function mergeTalkNotes(local: TalkNoteMap, remote: TalkNoteMap): TalkNoteMap {
  const merged: TalkNoteMap = { ...remote };
  for (const [sectionId, localEntry] of Object.entries(local)) {
    const remoteEntry = merged[sectionId];
    if (!remoteEntry) {
      merged[sectionId] = localEntry;
      continue;
    }
    const localTime = Date.parse(localEntry.updatedAt) || 0;
    const remoteTime = Date.parse(remoteEntry.updatedAt) || 0;
    if (localTime > remoteTime) merged[sectionId] = localEntry;
  }
  return merged;
}

let cachedCsrfToken: string | null = null;

async function getWorkspaceToken(signal?: AbortSignal): Promise<string> {
  if (cachedCsrfToken) return cachedCsrfToken;
  const response = await fetch('/api/workspace/status', { cache: 'no-store', signal });
  if (!response.ok) throw new Error(`workspace status ${response.status}`);
  const data = await response.json() as { csrfToken?: unknown };
  if (typeof data.csrfToken !== 'string' || !data.csrfToken) throw new Error('missing workspace token');
  cachedCsrfToken = data.csrfToken;
  return cachedCsrfToken;
}

async function workspaceFetch(path: string, init: RequestInit = {}): Promise<Response> {
  let token = await getWorkspaceToken(init.signal ?? undefined);
  const send = (csrf: string) => fetch(path, {
    ...init,
    cache: 'no-store',
    headers: { ...(init.headers ?? {}), 'x-paperdesk-token': csrf },
  });
  let response = await send(token);
  if (response.status === 403) {
    cachedCsrfToken = null;
    token = await getWorkspaceToken(init.signal ?? undefined);
    response = await send(token);
  }
  return response;
}

export async function fetchWorkspaceTalkNotes(guideId: string, revision: number, signal?: AbortSignal): Promise<TalkNoteMap | null> {
  try {
    const params = new URLSearchParams({ guideId, revision: String(revision) });
    const response = await workspaceFetch(`/api/workspace/talk-notes?${params}`, { signal });
    if (!response.ok) return null;
    const payload = await response.json() as { notes?: unknown };
    if (!payload || typeof payload.notes !== 'object' || !payload.notes) return {};
    const out: TalkNoteMap = {};
    for (const [key, val] of Object.entries(payload.notes as Record<string, unknown>)) {
      if (!val || typeof val !== 'object') continue;
      const entry = val as { text?: unknown; updatedAt?: unknown };
      if (typeof entry.text === 'string' && entry.text.trim()) {
        out[key] = {
          text: entry.text,
          updatedAt: typeof entry.updatedAt === 'string' ? entry.updatedAt : new Date(0).toISOString(),
        };
      }
    }
    return out;
  } catch {
    return null;
  }
}

export async function saveWorkspaceTalkNote(input: {
  guideId: string;
  revision: number;
  sectionId: string;
  text: string;
  updatedAt: string;
}): Promise<boolean> {
  try {
    const response = await workspaceFetch('/api/workspace/talk-notes', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(input),
    });
    return response.ok;
  } catch {
    return false;
  }
}
