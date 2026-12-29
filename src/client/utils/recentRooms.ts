export interface RecentRoom {
  id: string;
  title: string;
  role: 'host' | 'guest';
  updatedAt: string;
}

const RECENT_KEY = 'yueyiju:recent_rooms';
const NICK_KEY = 'yueyiju:last_nickname';
const MAX_RECENT = 5;

export function getRecentRooms(): RecentRoom[] {
  try {
    const raw = localStorage.getItem(RECENT_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as RecentRoom[];
    return Array.isArray(parsed) ? parsed.slice(0, MAX_RECENT) : [];
  } catch {
    return [];
  }
}

export function saveRecentRoom(room: Omit<RecentRoom, 'updatedAt'>): void {
  try {
    const existing = getRecentRooms().filter((r) => r.id !== room.id);
    const next: RecentRoom[] = [
      { ...room, updatedAt: new Date().toISOString() },
      ...existing,
    ].slice(0, MAX_RECENT);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
}

export function removeRecentRoom(eventId: string): void {
  try {
    const next = getRecentRooms().filter((r) => r.id !== eventId);
    localStorage.setItem(RECENT_KEY, JSON.stringify(next));
  } catch {
    /* ignore */
  }
}

export function getLastNickname(): string {
  try {
    return localStorage.getItem(NICK_KEY) ?? '';
  } catch {
    return '';
  }
}

export function saveLastNickname(name: string): void {
  try {
    if (name.trim()) {
      localStorage.setItem(NICK_KEY, name.trim());
    }
  } catch {
    /* ignore */
  }
}
