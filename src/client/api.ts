import type {
  CreateEventPayload,
  CreateEventResponse,
  CurrencyCode,
  EventRoomResponse,
  FinalizedPlan,
  JoinEventResponse,
  OptionCategory,
  UpdateEventPayload,
  VoteType,
} from '../shared/types.ts';

export class ApiError extends Error {
  status: number;
  requiresPin?: boolean;
  constructor(message: string, status: number, requiresPin?: boolean) {
    super(message);
    this.status = status;
    this.requiresPin = requiresPin;
  }
}

const sessionKey = (eventId: string) => `yueyiju:session:${eventId}`;
const hostKey = (eventId: string) => `yueyiju:host:${eventId}`;
const hostPinKey = (eventId: string) => `yueyiju:hostpin:${eventId}`;

export function getStoredSessionToken(eventId: string): string | null {
  try { return localStorage.getItem(sessionKey(eventId)); } catch { return null; }
}
export function setStoredSessionToken(eventId: string, token: string): void {
  try { localStorage.setItem(sessionKey(eventId), token); } catch { /* ignore */ }
}
export function clearStoredSessionToken(eventId: string): void {
  try { localStorage.removeItem(sessionKey(eventId)); } catch { /* ignore */ }
}

export function getStoredHostToken(eventId: string): string | null {
  try { return localStorage.getItem(hostKey(eventId)); } catch { return null; }
}
export function setStoredHostToken(eventId: string, token: string): void {
  try { localStorage.setItem(hostKey(eventId), token); } catch { /* ignore */ }
}

export function getStoredHostPin(eventId: string): string | null {
  try { return localStorage.getItem(hostPinKey(eventId)); } catch { return null; }
}
export function setStoredHostPin(eventId: string, pin: string): void {
  try { localStorage.setItem(hostPinKey(eventId), pin); } catch { /* ignore */ }
}

function buildAuthHeaders(eventId?: string): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (eventId) {
    const st = getStoredSessionToken(eventId);
    const ht = getStoredHostToken(eventId);
    const hp = getStoredHostPin(eventId);
    if (st) headers['x-session-token'] = st;
    if (ht) headers['x-host-token'] = ht;
    if (hp) headers['x-host-pin'] = hp;
  }
  return headers;
}

async function requestJson<T>(url: string, init: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  const data = (await res.json().catch(() => ({}))) as { error?: string; requiresPin?: boolean };
  if (!res.ok) {
    throw new ApiError(data.error ?? `请求失败 (${res.status})`, res.status, data.requiresPin);
  }
  return data as T;
}

export async function createEvent(payload: CreateEventPayload): Promise<CreateEventResponse> {
  const res = await requestJson<CreateEventResponse>('/api/events', {
    method: 'POST',
    headers: buildAuthHeaders(),
    body: JSON.stringify(payload),
  });
  setStoredHostToken(res.id, res.hostToken);
  return res;
}

export async function fetchEventRoom(eventId: string): Promise<EventRoomResponse> {
  return requestJson<EventRoomResponse>(`/api/events/${encodeURIComponent(eventId)}`, {
    method: 'GET',
    headers: buildAuthHeaders(eventId),
  });
}

export async function verifyHostPin(eventId: string, pin: string): Promise<void> {
  await requestJson<{ ok: boolean }>(`/api/events/${encodeURIComponent(eventId)}/host-auth`, {
    method: 'POST',
    headers: buildAuthHeaders(eventId),
    body: JSON.stringify({ pin }),
  });
  setStoredHostPin(eventId, pin);
}

export async function joinEvent(eventId: string, name: string, pin?: string): Promise<JoinEventResponse> {
  const res = await requestJson<JoinEventResponse>(`/api/events/${encodeURIComponent(eventId)}/join`, {
    method: 'POST',
    headers: buildAuthHeaders(eventId),
    body: JSON.stringify({ name, pin: pin || undefined }),
  });
  setStoredSessionToken(eventId, res.sessionToken);
  return res;
}

export async function updateProfile(
  eventId: string,
  payload: { dietary?: string[]; maxBudget?: number | null; travelNote?: string }
): Promise<void> {
  await requestJson<{ ok: boolean }>(`/api/events/${encodeURIComponent(eventId)}/me/profile`, {
    method: 'PUT',
    headers: buildAuthHeaders(eventId),
    body: JSON.stringify(payload),
  });
}

export async function saveAvailability(eventId: string, slots: string[]): Promise<void> {
  await requestJson<{ ok: boolean }>(`/api/events/${encodeURIComponent(eventId)}/me/availability`, {
    method: 'PUT',
    headers: buildAuthHeaders(eventId),
    body: JSON.stringify({ slots }),
  });
}

export async function addOption(
  eventId: string,
  payload: {
    category: OptionCategory;
    title: string;
    pricePerPerson: number | null;
    linkUrl: string;
    note: string;
  }
): Promise<{ id: string }> {
  return requestJson<{ id: string }>(`/api/events/${encodeURIComponent(eventId)}/options`, {
    method: 'POST',
    headers: buildAuthHeaders(eventId),
    body: JSON.stringify(payload),
  });
}

export async function deleteOption(eventId: string, optionId: string): Promise<void> {
  await requestJson<{ ok: boolean }>(
    `/api/events/${encodeURIComponent(eventId)}/options/${encodeURIComponent(optionId)}`,
    {
      method: 'DELETE',
      headers: buildAuthHeaders(eventId),
    }
  );
}

export async function bulkLikeCategory(
  eventId: string,
  category: OptionCategory,
  enable: boolean
): Promise<void> {
  await requestJson<{ ok: boolean }>(
    `/api/events/${encodeURIComponent(eventId)}/votes/bulk-like`,
    {
      method: 'POST',
      headers: buildAuthHeaders(eventId),
      body: JSON.stringify({ category, enable }),
    }
  );
}

export async function castVote(eventId: string, optionId: string, voteType: VoteType): Promise<void> {
  await requestJson<{ ok: boolean }>(`/api/events/${encodeURIComponent(eventId)}/votes`, {
    method: 'POST',
    headers: buildAuthHeaders(eventId),
    body: JSON.stringify({ optionId, voteType }),
  });
}

export async function addComment(eventId: string, content: string): Promise<{ id: string }> {
  return requestJson<{ id: string }>(`/api/events/${encodeURIComponent(eventId)}/comments`, {
    method: 'POST',
    headers: buildAuthHeaders(eventId),
    body: JSON.stringify({ content }),
  });
}

export async function deleteComment(eventId: string, commentId: string): Promise<void> {
  await requestJson<{ ok: boolean }>(
    `/api/events/${encodeURIComponent(eventId)}/comments/${encodeURIComponent(commentId)}`,
    {
      method: 'DELETE',
      headers: buildAuthHeaders(eventId),
    }
  );
}

export async function finalizeEvent(
  eventId: string,
  plan: Omit<FinalizedPlan, 'finalizedAt'>
): Promise<{ ok: boolean; finalized: FinalizedPlan }> {
  return requestJson<{ ok: boolean; finalized: FinalizedPlan }>(
    `/api/events/${encodeURIComponent(eventId)}/finalize`,
    {
      method: 'POST',
      headers: buildAuthHeaders(eventId),
      body: JSON.stringify(plan),
    }
  );
}

export async function reopenEvent(eventId: string): Promise<void> {
  await requestJson<{ ok: boolean }>(`/api/events/${encodeURIComponent(eventId)}/reopen`, {
    method: 'POST',
    headers: buildAuthHeaders(eventId),
  });
}

export async function updateEvent(eventId: string, payload: UpdateEventPayload): Promise<void> {
  await requestJson<{ ok: boolean }>(`/api/events/${encodeURIComponent(eventId)}`, {
    method: 'PATCH',
    headers: buildAuthHeaders(eventId),
    body: JSON.stringify(payload),
  });
}

export async function deleteParticipant(eventId: string, participantId: string): Promise<void> {
  await requestJson<{ ok: boolean }>(
    `/api/events/${encodeURIComponent(eventId)}/participants/${encodeURIComponent(participantId)}`,
    {
      method: 'DELETE',
      headers: buildAuthHeaders(eventId),
    }
  );
}

export async function renameMe(eventId: string, name: string): Promise<{ name: string }> {
  return requestJson<{ ok: boolean; name: string }>(
    `/api/events/${encodeURIComponent(eventId)}/me/name`,
    {
      method: 'PATCH',
      headers: buildAuthHeaders(eventId),
      body: JSON.stringify({ name }),
    }
  );
}

export async function addExpense(
  eventId: string,
  payload: {
    title: string;
    amountCents: number;
    currency?: CurrencyCode;
    paidByParticipantId: string;
    splitParticipantIds: string[];
  }
): Promise<{ id: string }> {
  return requestJson<{ id: string }>(`/api/events/${encodeURIComponent(eventId)}/expenses`, {
    method: 'POST',
    headers: buildAuthHeaders(eventId),
    body: JSON.stringify(payload),
  });
}

export async function deleteExpense(eventId: string, expenseId: string): Promise<void> {
  await requestJson<{ ok: boolean }>(
    `/api/events/${encodeURIComponent(eventId)}/expenses/${encodeURIComponent(expenseId)}`,
    {
      method: 'DELETE',
      headers: buildAuthHeaders(eventId),
    }
  );
}

export async function toggleExpenseSettlement(
  eventId: string,
  transferKey: string,
  settled: boolean
): Promise<void> {
  await requestJson<{ ok: boolean }>(
    `/api/events/${encodeURIComponent(eventId)}/expenses/settlement`,
    {
      method: 'POST',
      headers: buildAuthHeaders(eventId),
      body: JSON.stringify({ transferKey, settled }),
    }
  );
}

export async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback for WeChat WebView / older browsers
  }
  try {
    const textarea = document.createElement('textarea');
    textarea.value = text;
    textarea.setAttribute('readonly', '');
    textarea.style.position = 'fixed';
    textarea.style.opacity = '0';
    document.body.appendChild(textarea);
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    const ok = document.execCommand('copy');
    document.body.removeChild(textarea);
    return ok;
  } catch {
    return false;
  }
}
