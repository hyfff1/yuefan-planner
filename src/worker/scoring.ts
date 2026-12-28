import type {
  BestTimeRange,
  DietaryBudgetSummary,
  OptionCategory,
  ParticipantPublic,
  RankedOption,
  VoteType,
} from '../shared/types.ts';
import { makeSlotKey } from '../shared/types.ts';

export interface RawOptionRow {
  id: string;
  category: OptionCategory;
  title: string;
  price_per_person: number | null;
  link_url: string;
  note: string;
  created_by_participant_id: string | null;
  created_at: string;
}

export interface RawVoteRow {
  option_id: string;
  participant_id: string;
  category: OptionCategory;
  vote_type: VoteType;
}

export interface RawAvailabilityRow {
  participant_id: string;
  slot_key: string;
}

export function rankOptions(
  options: RawOptionRow[],
  votes: RawVoteRow[],
  participantsById: Map<string, ParticipantPublic>,
  myParticipantId: string | null
): RankedOption[] {
  const votesByOption = new Map<string, RawVoteRow[]>();
  for (const v of votes) {
    const bucket = votesByOption.get(v.option_id);
    if (bucket) bucket.push(v);
    else votesByOption.set(v.option_id, [v]);
  }

  const ranked: RankedOption[] = options.map((opt) => {
    const optVotes = votesByOption.get(opt.id) ?? [];
    let likeCount = 0;
    let superCount = 0;
    let vetoCount = 0;
    const likers: string[] = [];
    const superLikers: string[] = [];
    let myVote: VoteType | null = null;

    for (const v of optVotes) {
      if (myParticipantId && v.participant_id === myParticipantId) {
        myVote = v.vote_type;
      }
      if (v.vote_type === 'like') {
        likeCount++;
        const name = participantsById.get(v.participant_id)?.name;
        if (name) likers.push(name);
      } else if (v.vote_type === 'super') {
        superCount++;
        const name = participantsById.get(v.participant_id)?.name;
        if (name) superLikers.push(name);
      } else if (v.vote_type === 'veto') {
        // CRITICAL SECURITY INVARIANT: Never store or return veto voter IDs or names.
        vetoCount++;
      }
    }

    const score = likeCount + superCount * 2;
    return {
      id: opt.id,
      category: opt.category,
      title: opt.title,
      pricePerPerson: opt.price_per_person,
      linkUrl: opt.link_url,
      note: opt.note,
      createdByParticipantId: opt.created_by_participant_id,
      createdByName: opt.created_by_participant_id
        ? (participantsById.get(opt.created_by_participant_id)?.name ?? null)
        : null,
      createdAt: opt.created_at,
      likeCount,
      superCount,
      vetoCount,
      score,
      likers,
      superLikers,
      myVote,
    };
  });

  ranked.sort((a, b) => {
    const aClean = a.vetoCount === 0 ? 1 : 0;
    const bClean = b.vetoCount === 0 ? 1 : 0;
    if (bClean !== aClean) return bClean - aClean;
    if (b.score !== a.score) return b.score - a.score;
    if (b.superCount !== a.superCount) return b.superCount - a.superCount;
    return a.createdAt.localeCompare(b.createdAt);
  });

  return ranked;
}

export function buildAvailabilityBySlot(rows: RawAvailabilityRow[]): Record<string, string[]> {
  const map: Record<string, string[]> = {};
  for (const r of rows) {
    if (!map[r.slot_key]) map[r.slot_key] = [];
    if (!map[r.slot_key].includes(r.participant_id)) {
      map[r.slot_key].push(r.participant_id);
    }
  }
  return map;
}

export function computeBestTimeRanges(
  dates: string[],
  startHour: number,
  endHour: number,
  availabilityBySlot: Record<string, string[]>,
  participantsById: Map<string, ParticipantPublic>,
  totalParticipants: number
): BestTimeRange[] {
  const candidates: BestTimeRange[] = [];

  for (const date of dates) {
    // 1. Maximal contiguous runs where participant set is identical
    let runStart: number | null = null;
    let runKey = '';
    let runIds: string[] = [];

    const flush = (endHr: number) => {
      if (runStart !== null && runIds.length > 0) {
        candidates.push({
          date,
          startHour: runStart,
          endHour: endHr,
          count: runIds.length,
          totalParticipants,
          participantIds: runIds,
          participantNames: runIds
            .map((id) => participantsById.get(id)?.name)
            .filter((n): n is string => Boolean(n)),
        });
      }
      runStart = null;
      runKey = '';
      runIds = [];
    };

    for (let h = startHour; h < endHour; h++) {
      const slotKey = makeSlotKey(date, h);
      const ids = [...(availabilityBySlot[slotKey] ?? [])].sort();
      if (ids.length === 0) {
        flush(h);
        continue;
      }
      const sig = ids.join('|');
      if (runStart === null) {
        runStart = h;
        runKey = sig;
        runIds = ids;
      } else if (sig !== runKey) {
        flush(h);
        runStart = h;
        runKey = sig;
        runIds = ids;
      }
    }
    flush(endHour);

    // 2. Practical 2+ hour mealtime windows (intersection of attendees across consecutive hours)
    for (let s = startHour; s < endHour; s++) {
      const startIds = availabilityBySlot[makeSlotKey(date, s)] ?? [];
      if (startIds.length < 2) continue;
      let shared = new Set(startIds);
      for (let e = s + 1; e < endHour; e++) {
        const curIds = new Set(availabilityBySlot[makeSlotKey(date, e)] ?? []);
        shared = new Set([...shared].filter((id) => curIds.has(id)));
        if (shared.size < 2) break;
        const duration = e + 1 - s;
        if (duration >= 2 && duration <= 4) {
          const ids = Array.from(shared).sort();
          candidates.push({
            date,
            startHour: s,
            endHour: e + 1,
            count: ids.length,
            totalParticipants,
            participantIds: ids,
            participantNames: ids
              .map((id) => participantsById.get(id)?.name)
              .filter((n): n is string => Boolean(n)),
          });
        }
      }
    }
  }

  // Score prioritizes practical 2+ hour hangout windows over fragmented 1-hour spikes
  const practicalScore = (r: BestTimeRange) => {
    const dur = r.endHour - r.startHour;
    return r.count * 10 + (dur >= 2 && r.count >= 2 ? 12 : 0) + Math.min(dur, 4);
  };

  candidates.sort((a, b) => {
    const diff = practicalScore(b) - practicalScore(a);
    if (diff !== 0) return diff;
    if (b.count !== a.count) return b.count - a.count;
    const lenDiff = b.endHour - b.startHour - (a.endHour - a.startHour);
    if (lenDiff !== 0) return lenDiff;
    if (a.date !== b.date) return a.date.localeCompare(b.date);
    return a.startHour - b.startHour;
  });

  // Deduplicate exact matches and heavily overlapping sub-windows with same/fewer people
  const picked: BestTimeRange[] = [];
  for (const cand of candidates) {
    const redundant = picked.some((p) => {
      if (p.date !== cand.date) return false;
      const overlap = Math.min(p.endHour, cand.endHour) - Math.max(p.startHour, cand.startHour);
      const contained = cand.startHour >= p.startHour && cand.endHour <= p.endHour;
      if (contained && cand.count <= p.count) return true;
      if (overlap >= 1 && p.participantIds.join('|') === cand.participantIds.join('|')) return true;
      return false;
    });
    if (!redundant) {
      picked.push(cand);
    }
    if (picked.length >= 3) break;
  }

  return picked;
}

export function summarizeDietaryAndBudget(participants: ParticipantPublic[]): DietaryBudgetSummary {
  const counts = new Map<string, number>();
  let minBudget: number | null = null;
  let budgetCount = 0;

  for (const p of participants) {
    for (const tag of p.dietary) {
      const clean = tag.trim();
      if (!clean) continue;
      counts.set(clean, (counts.get(clean) ?? 0) + 1);
    }
    if (p.maxBudget !== null && Number.isFinite(p.maxBudget) && p.maxBudget >= 0) {
      budgetCount++;
      if (minBudget === null || p.maxBudget < minBudget) {
        minBudget = p.maxBudget;
      }
    }
  }

  const tags = Array.from(counts.entries())
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'zh-CN'));

  return { tags, minBudget, budgetCount };
}

export interface BlindMaskInput {
  blindMode: boolean;
  isHost: boolean;
  me: ParticipantPublic | null;
  myAvailability: string[];
  availabilityBySlot: Record<string, string[]>;
  bestTimeRanges: BestTimeRange[];
  foodOptions: RankedOption[];
  activityOptions: RankedOption[];
}

export interface BlindMaskOutput {
  blindLocked: boolean;
  availabilityBySlot: Record<string, string[]>;
  bestTimeRanges: BestTimeRange[];
  foodOptions: RankedOption[];
  activityOptions: RankedOption[];
}

export function applyBlindMask(input: BlindMaskInput): BlindMaskOutput {
  const blindLocked = input.blindMode && !input.isHost && (!input.me || !input.me.hasSubmitted);
  if (!blindLocked) {
    return {
      blindLocked: false,
      availabilityBySlot: input.availabilityBySlot,
      bestTimeRanges: input.bestTimeRanges,
      foodOptions: input.foodOptions,
      activityOptions: input.activityOptions,
    };
  }

  const maskedAvailability: Record<string, string[]> = {};
  if (input.me) {
    for (const slot of input.myAvailability) {
      maskedAvailability[slot] = [input.me.id];
    }
  }

  const maskOption = (opt: RankedOption): RankedOption => ({
    ...opt,
    likeCount: opt.myVote === 'like' ? 1 : 0,
    superCount: opt.myVote === 'super' ? 1 : 0,
    vetoCount: opt.myVote === 'veto' ? 1 : 0,
    score: opt.myVote === 'super' ? 2 : opt.myVote === 'like' ? 1 : 0,
    likers: [],
    superLikers: [],
  });

  // CRITICAL PRIVACY FIX: Restore original creation order so array position
  // NEVER leaks real rankings or vetoed items during blind mode.
  const restoreOrder = (list: RankedOption[]) =>
    list
      .map(maskOption)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

  return {
    blindLocked: true,
    availabilityBySlot: maskedAvailability,
    bestTimeRanges: [],
    foodOptions: restoreOrder(input.foodOptions),
    activityOptions: restoreOrder(input.activityOptions),
  };
}
