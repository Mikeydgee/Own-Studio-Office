import { isIsoDate, safeText, sha256 } from './shared.ts';

export interface ConsultationPermission {
  recorded: boolean;
  revoked?: boolean;
  purpose?: string | null;
  retentionDays?: number | null;
  providerApproved?: boolean;
  participantsConsented?: boolean;
}

export interface ConsultationAudio {
  present?: boolean;
  sizeBytes?: number;
  durationMinutes?: number;
  fileSignature?: string | null;
  scanPassed?: boolean | null;
  providerApproved?: boolean;
  transcriptStatus?: 'ok' | 'failed' | 'pending' | null;
  transcriptionUncertain?: boolean;
  transcript?: string | null;
}

export interface SurveyEvidence {
  confirmed?: boolean;
  rooms?: Record<string, { dimensionsVerified?: boolean; dimensions?: string | null }>;
}

export interface SuggestedBriefTask {
  key: string;
  title: string;
  detail: string;
  kind: 'promised' | 'survey' | 'review' | 'info';
  citation: string;
}

export interface BriefGap {
  key: string;
  label: string;
  blocking: boolean;
  detail?: string;
}

export interface ConsultationDraft {
  rooms: Array<{
    name: string;
    use: string | null;
    preferences: string[];
    exclusions: string[];
    constraints: string[];
    citations: string[];
    dimensions: Array<{ value: string; status: 'unverified' | 'verified' | 'conflicting'; citation: string | null }>;
  }>;
  facts: {
    budget: string | null;
    dates: string[];
    constraints: string[];
    exclusions: string[];
    preferences: string[];
    promises: Array<{ action: string; citation: string; due?: string | null }>;
    dimensions: Array<{ room: string; value: string; status: 'unverified' | 'verified' | 'conflicting'; citation: string | null }>;
  };
  citations: Array<{ ref: string; text: string }>;
}

export interface ConsultationContext {
  notes?: string | null;
  permissionRef?: string | null;
  permission?: ConsultationPermission | null;
  audio?: ConsultationAudio | null;
  surveyEvidence?: SurveyEvidence | null;
  survey?: SurveyEvidence | null;
  existing?: {
    sourceHash?: string;
    consentRef?: string | null;
    version?: number;
    draft?: ConsultationDraft | null;
    recap?: string | null;
    suggestedTasks?: SuggestedBriefTask[];
    state?: string;
    gaps?: BriefGap[];
  } | null;
  now?: string | Date;
  reprocess?: boolean;
}

export interface ConsultationResult {
  ok: boolean;
  blocked: string[];
  audioBlockedReasons: string[];
  consultationId: string;
  sourceHash: string;
  consentRef: string | null;
  version: number;
  state: 'processing' | 'review' | 'failed' | 'approved' | 'cancelled';
  duplicate: boolean;
  notesOnly: boolean;
  draft: ConsultationDraft | null;
  recap: string | null;
  gaps: BriefGap[];
  suggestedTasks: SuggestedBriefTask[];
  newTasks: SuggestedBriefTask[];
  conflictingDimensions: Array<{ room: string; values: string[] }>;
  trustWarnings: string[];
  audioRetention: { deleteAfter: string; onTranscriptConfirmation: boolean; rawAudioPassedToTextModel: false } | null;
  sourceHashOut: string;
}

const roomPattern = /\b(kitchen|living room|lounge|dining room|bedroom|master bedroom|bathroom|hallway|office|study|loft|nursery|utility room|garage|garden|open plan)\b/gi;
const exclusionPattern = /\b(no|not|exclude|excluded|exclusion|don't want|do not want|doesn't want|does not want|avoid|remove|without)\b/i;
const constraintPattern = /\b(must|cannot|can't|need to|needed|planning|listed|lease|landlord|building control|deadline|by the end|within|no later than|fixed)\b/i;
const preferencePattern = /\b(would like|want|prefer|love|like|hope|wish|dream|ideally|favourite|favorite)\b/i;
const promisePattern = /\b((?:i|we|studio|designer|team)\s+(?:will|shall|am going to|are going to|promise to|promised to)|promised|action item|to do|follow up)\b/i;
const datePattern = /\b(20\d{2}-\d{2}-\d{2}|\d{1,2}\s+(?:January|February|March|April|May|June|July|August|September|October|November|December)(?:\s+20\d{2})?|(?:January|February|March|April|May|June|July|August|September|October|November|December)\s+20\d{2}|next (?:week|month|spring|summer|autumn|winter|year))\b/i;
const dimensionPairPattern = /\b(\d+(?:\.\d+)?)\s?(m|mm|cm)\s?[x×]\s?(\d+(?:\.\d+)?)\s?(m|mm|cm)\b/i;
const ceilingPattern = /\b(?:ceiling height|ceiling|height)\s*(?:is|of|:|-)?\s*(\d+(?:\.\d+)?)\s?(m|mm|cm)\b/i;
const budgetPattern = /(?:£\s?[\d,]+(?:\.\d{1,2})?(?:\s?[kKmM])?)/;

function splitParagraphs(notes: string): string[] {
  const trimmed = notes.trim();
  if (!trimmed) return [];
  const blankSplit = trimmed.split(/\n\s*\n+/).map((part) => part.trim()).filter(Boolean);
  if (blankSplit.length > 1) return blankSplit;
  const lineSplit = trimmed.split(/\n+/).map((part) => part.trim()).filter(Boolean);
  return lineSplit.length > 1 ? lineSplit : [trimmed];
}

function splitSentences(paragraph: string): string[] {
  return paragraph.split(/(?<=[.!?])\s+|\n+/).map((part) => part.trim()).filter(Boolean);
}

function roomKeyFromMatch(value: string): string {
  const lower = value.toLowerCase();
  if (lower === 'lounge') return 'Living room';
  if (lower === 'master bedroom') return 'Master bedroom';
  if (lower === 'open plan') return 'Open plan';
  return lower.replace(/\b\w/g, (char) => char.toUpperCase());
}

function normaliseRoomName(value: string): string {
  const lower = value.trim().toLowerCase();
  const known: Record<string, string> = {
    kitchen: 'Kitchen', 'living room': 'Living room', lounge: 'Living room', 'dining room': 'Dining room',
    bedroom: 'Bedroom', 'master bedroom': 'Master bedroom', bathroom: 'Bathroom', hallway: 'Hallway',
    office: 'Office', study: 'Study', loft: 'Loft', nursery: 'Nursery', 'utility room': 'Utility room',
    garage: 'Garage', garden: 'Garden', 'open plan': 'Open plan'
  };
  return known[lower] ?? lower.replace(/\b\w/g, (char) => char.toUpperCase());
}

function extractAudioReasons(context: ConsultationContext, consentRef: string | null): string[] {
  const audio = context.audio;
  if (!audio) return [];
  const present = audio.present === true || audio.transcriptStatus === 'ok' || audio.transcriptStatus === 'failed'
    || audio.transcriptStatus === 'pending' || audio.sizeBytes !== undefined || audio.durationMinutes !== undefined
    || Boolean(audio.transcript);
  if (!present) return [];
  const reasons: string[] = [];
  const permission = context.permission;
  if (!consentRef || !safeText(consentRef, 160)) reasons.push('consent_ref_missing');
  if (!permission?.recorded) reasons.push('audio_permission_missing');
  if (permission?.revoked) reasons.push('audio_permission_revoked');
  if (!safeText(permission?.purpose, 200)) reasons.push('audio_purpose_missing');
  if (!Number.isInteger(permission?.retentionDays) || (permission!.retentionDays ?? 0) < 1 || (permission!.retentionDays ?? 0) > 3650) reasons.push('audio_retention_invalid');
  if (permission?.participantsConsented !== true) reasons.push('participant_permission_missing');
  if (permission?.providerApproved !== true || audio.providerApproved === false) reasons.push('audio_provider_not_approved');
  if (typeof audio.durationMinutes === 'number' && audio.durationMinutes > 60) reasons.push('audio_too_long');
  if (typeof audio.sizeBytes === 'number' && audio.sizeBytes > 100 * 1024 * 1024) reasons.push('audio_too_large');
  if (audio.scanPassed === false) reasons.push('audio_scan_failed');
  if (audio.transcriptStatus === 'failed') reasons.push('transcript_failed');
  if (audio.transcriptStatus === 'pending') reasons.push('transcript_pending');
  return [...new Set(reasons)];
}

/**
 * extractBrief(consultationId, sourceHash, consentRef)
 * Turns approved notes (or permitted audio transcript) into a reviewable draft.
 * Unknown or conflicted dimensions never become confirmed survey values.
 */
export function extractBrief(
  consultationId: string,
  sourceHash: string,
  consentRef: string | null | undefined,
  context: ConsultationContext = {}
): ConsultationResult {
  const cleanId = safeText(consultationId, 120) ?? '';
  const cleanHash = safeText(sourceHash, 200) ?? '';
  const cleanConsent = safeText(consentRef, 160) ?? null;
  const nowDate = context.now === undefined ? new Date() : new Date(context.now);
  const nowMs = Number.isFinite(nowDate.getTime()) ? nowDate.getTime() : 0;
  const audioRetention = { deleteAfter: new Date(nowMs + 7 * 86_400_000).toISOString(), onTranscriptConfirmation: true as const, rawAudioPassedToTextModel: false as const };
  const empty: ConsultationResult = {
    ok: false, blocked: [], audioBlockedReasons: [], consultationId: cleanId, sourceHash: cleanHash,
    consentRef: cleanConsent, version: 0, state: 'failed', duplicate: false, notesOnly: false,
    draft: null, recap: null, gaps: [], suggestedTasks: [], newTasks: [], conflictingDimensions: [],
    trustWarnings: [], audioRetention: null, sourceHashOut: cleanHash
  };
  if (!cleanId) return { ...empty, blocked: ['consultation_invalid'] };
  if (!cleanHash) return { ...empty, blocked: ['source_hash_invalid'] };

  const existing = context.existing ?? null;
  if (existing && existing.sourceHash === cleanHash && (existing.consentRef ?? null) === cleanConsent && !context.reprocess) {
    return {
      ...empty,
      ok: true,
      version: existing.version ?? 1,
      state: (existing.state as ConsultationResult['state']) ?? 'review',
      duplicate: true,
      notesOnly: !context.audio?.present,
      draft: existing.draft ?? null,
      recap: existing.recap ?? null,
      gaps: existing.gaps ?? [],
      suggestedTasks: existing.suggestedTasks ?? [],
      newTasks: [],
      audioRetention: null
    };
  }

  const audioBlockedReasons = extractAudioReasons(context, cleanConsent);
  const audioUsable = Boolean(context.audio && audioBlockedReasons.length === 0 && context.audio.transcriptStatus === 'ok' && context.audio.transcript);
  const notes = safeText(context.notes, 60_000) ?? (audioUsable ? safeText(context.audio?.transcript, 60_000) : null);
  if (context.audio && audioBlockedReasons.includes('transcript_failed') && !notes) {
    return { ...empty, state: 'failed', blocked: ['transcript_failed'], audioBlockedReasons, audioRetention };
  }
  if (context.audio && audioBlockedReasons.includes('transcript_pending') && !notes) {
    return { ...empty, state: 'processing', blocked: ['transcript_pending'], audioBlockedReasons, audioRetention };
  }
  if (!notes) {
    return { ...empty, state: 'failed', blocked: [...new Set([...(context.audio?.present ? (audioBlockedReasons.length ? audioBlockedReasons : ['audio_unavailable']) : []), 'no_source'])], audioBlockedReasons, audioRetention };
  }

  const paragraphs = splitParagraphs(notes);
  if (!paragraphs.length) return { ...empty, blocked: ['no_source'], audioBlockedReasons, audioRetention };
  const citations = paragraphs.map((text, index) => ({ ref: `p${index + 1}`, text: text.slice(0, 2000) }));
  const rooms = new Map<string, { name: string; use: string | null; preferences: string[]; exclusions: string[]; constraints: string[]; citations: string[]; dimensions: Array<{ value: string; status: 'unverified' | 'verified' | 'conflicting'; citation: string | null }> }>();
  const allPreferences: string[] = [];
  const allExclusions: string[] = [];
  const allConstraints: string[] = [];
  const dates: string[] = [];
  const promises: Array<{ action: string; citation: string; due?: string | null }> = [];
  const dimensionFacts: Array<{ room: string; value: string; status: 'unverified' | 'verified' | 'conflicting'; citation: string | null }> = [];
  let budget: string | null = null;
  const trustWarnings: string[] = [];
  if (context.audio?.transcriptionUncertain) trustWarnings.push('Transcription is marked uncertain. Check names and measurements before approving.');
  if (audioBlockedReasons.length) trustWarnings.push('Audio was not processed. The notes-only capture is shown.');

  const ensureRoom = (name: string, citation: string) => {
    const normalized = normaliseRoomName(name);
    if (!rooms.has(normalized)) rooms.set(normalized, { name: normalized, use: null, preferences: [], exclusions: [], constraints: [], citations: [], dimensions: [] });
    const room = rooms.get(normalized)!;
    if (!room.citations.includes(citation)) room.citations.push(citation);
    return room;
  };

  paragraphs.forEach((paragraph, index) => {
    const citation = `p${index + 1}`;
    const sentences = splitSentences(paragraph);
    for (const sentence of sentences) {
      const roomMatches = [...sentence.matchAll(roomPattern)].map((match) => roomKeyFromMatch(match[1]));
      const affectedRooms = roomMatches.length ? [...new Set(roomMatches)].map((name) => ensureRoom(name, citation)) : [];
      if (!affectedRooms.length) {
        // Create a General room only when the sentence has a room-agnostic fact.
        const fallback = exclusionPattern.test(sentence) || constraintPattern.test(sentence) || preferencePattern.test(sentence)
          || promisePattern.test(sentence) || dimensionPairPattern.test(sentence) || ceilingPattern.test(sentence) || budgetPattern.test(sentence);
        if (fallback) affectedRooms.push(ensureRoom('General', citation));
      }
      const dateMatch = datePattern.exec(sentence);
      const due = dateMatch && isIsoDate(dateMatch[1]) ? dateMatch[1] : dateMatch?.[1] ?? null;
      if (due && !dates.includes(due)) dates.push(due);
      const budgetMatch = budgetPattern.exec(sentence);
      if (budgetMatch && !budget) budget = budgetMatch[0];

      const addForRooms = (field: 'preferences' | 'exclusions' | 'constraints', value: string) => {
        for (const room of affectedRooms) if (!room[field].includes(value)) room[field].push(value);
      };
      if (exclusionPattern.test(sentence)) {
        if (!allExclusions.includes(sentence)) allExclusions.push(sentence);
        addForRooms('exclusions', sentence);
      }
      if (constraintPattern.test(sentence)) {
        if (!allConstraints.includes(sentence)) allConstraints.push(sentence);
        addForRooms('constraints', sentence);
      } else if (preferencePattern.test(sentence)) {
        if (!allPreferences.includes(sentence)) allPreferences.push(sentence);
        addForRooms('preferences', sentence);
      }
      if (promisePattern.test(sentence)) {
        if (!promises.some((promise) => promise.action === sentence)) promises.push({ action: sentence, citation, due });
      }
      const pair = dimensionPairPattern.exec(sentence);
      const ceiling = ceilingPattern.exec(sentence);
      const dimensionValue = pair ? `${pair[1]}${pair[2]} x ${pair[3]}${pair[4]}` : ceiling ? `${ceiling[1]}${ceiling[2]} ceiling` : null;
      if (dimensionValue) {
        for (const room of affectedRooms) {
          const existingDim = room.dimensions.find((item) => item.value === dimensionValue);
          if (!existingDim) room.dimensions.push({ value: dimensionValue, status: 'unverified', citation });
          dimensionFacts.push({ room: room.name, value: dimensionValue, status: 'unverified', citation });
        }
      }
    }
    if (/\b(?:uncertain|unsure|might be|approx(?:imately)?|roughly)\b/i.test(paragraph) && dimensionPairPattern.test(paragraph)) {
      trustWarnings.push(`Paragraph ${citation} has uncertain measurements. Confirm them on site.`);
    }
  });

  const conflictingDimensions: Array<{ room: string; values: string[] }> = [];
  for (const room of rooms.values()) {
    const values = [...new Set(room.dimensions.map((item) => item.value))];
    if (values.length > 1) {
      conflictingDimensions.push({ room: room.name, values });
      for (const dimension of room.dimensions) dimension.status = 'conflicting';
      for (const fact of dimensionFacts) if (fact.room === room.name) fact.status = 'conflicting';
    }
  }

  const survey = context.surveyEvidence ?? context.survey ?? null;
  const gaps: BriefGap[] = [];
  for (const room of rooms.values()) {
    const surveyRoom = survey?.rooms?.[room.name.toLowerCase()];
    const verified = survey?.confirmed === true && surveyRoom?.dimensionsVerified === true;
    if (verified) {
      const value = safeText(surveyRoom?.dimensions, 200);
      if (value) {
        room.dimensions.push({ value, status: 'verified', citation: 'survey' });
        dimensionFacts.push({ room: room.name, value, status: 'verified', citation: 'survey' });
      }
      for (const dimension of room.dimensions) if (dimension.status === 'unverified') dimension.status = 'verified';
      for (const fact of dimensionFacts) if (fact.room === room.name && fact.status === 'unverified') fact.status = 'verified';
    } else if (!room.dimensions.some((dimension) => dimension.status === 'verified')) {
      gaps.push({ key: `survey_required:${room.name}`, label: `Site survey required for ${room.name}`, blocking: true, detail: 'No verified survey dimensions are attached.' });
    }
  }
  for (const conflict of conflictingDimensions) {
    gaps.push({ key: `conflicting_dimensions:${conflict.room}`, label: `Conflicting measurements for ${conflict.room}`, blocking: true, detail: conflict.values.join(' vs ') });
  }
  if (rooms.size === 0) {
    gaps.push({ key: 'survey_required:general', label: 'Site survey required', blocking: true, detail: 'No room or verified dimensions were extracted.' });
  }

  const suggestedTasks: SuggestedBriefTask[] = [];
  const addTask = (title: string, detail: string, kind: SuggestedBriefTask['kind'], citation: string) => {
    const cleanTitle = title.slice(0, 160);
    if (suggestedTasks.some((task) => task.title.toLowerCase() === cleanTitle.toLowerCase())) return;
    suggestedTasks.push({ key: `brief:${sha256({ cleanHash, title: cleanTitle, citation }).slice(0, 20)}`, title: cleanTitle, detail: detail.slice(0, 600), kind, citation });
  };
  promises.forEach((promise) => addTask(promise.action.replace(/^(?:i|we|studio|designer|team)\s+(?:will|shall)\s*/i, '').slice(0, 140), `Promised in meeting notes (${promise.citation})${promise.due ? `, due ${promise.due}` : ''}.`, 'promised', promise.citation));
  for (const gap of gaps) {
    if (gap.key.startsWith('survey_required:')) addTask(`Confirm survey measurements for ${gap.key.split(':')[1]}`, gap.detail ?? 'Missing survey evidence blocks release.', 'survey', 'survey');
    if (gap.key.startsWith('conflicting_dimensions:')) addTask(`Resolve conflicting dimensions for ${gap.key.split(':')[1]}`, gap.detail ?? 'Conflicting measurements need a site check.', 'review', 'notes');
  }
  if (!budget) addTask('Confirm the budget range', 'No budget was stated in the notes. Ask before issuing a fee.', 'info', 'notes');

  const draft: ConsultationDraft = {
    rooms: [...rooms.values()],
    facts: { budget, dates, constraints: allConstraints, exclusions: allExclusions, preferences: allPreferences, promises, dimensions: dimensionFacts },
    citations
  };
  const recapLines = [
    `Meeting recap (${citations.length} source paragraph${citations.length === 1 ? '' : 's'})`,
    ...draft.rooms.filter((room) => room.name !== 'General').map((room) => `- ${room.name}: ${[...room.preferences, ...room.exclusions, ...room.constraints].slice(0, 2).join(' ') || 'Use and scope captured, measurements to confirm.'} [${room.citations.join(', ')}]`),
    ...(budget ? [`- Budget noted: ${budget}`] : []),
    ...promises.map((promise) => `- Promised: ${promise.action} [${promise.citation}]`),
    ...gaps.map((gap) => `- Open item: ${gap.label}`)
  ];
  const recap = recapLines.join('\n').slice(0, 4000);
  const sourceHashOut = sha256({ cleanHash, cleanConsent, notes, audioUsable });
  const nextVersion = existing?.version ? existing.version + 1 : 1;
  const changedFromExisting = Boolean(existing && existing.draft && sha256(existing.draft) !== sha256(draft));
  const newTasks = changedFromExisting ? suggestedTasks : suggestedTasks;
  return {
    ok: true,
    blocked: [],
    audioBlockedReasons,
    consultationId: cleanId,
    sourceHash: cleanHash,
    consentRef: cleanConsent,
    version: nextVersion,
    state: 'review',
    duplicate: false,
    notesOnly: !audioUsable,
    draft,
    recap,
    gaps,
    suggestedTasks,
    newTasks,
    conflictingDimensions,
    trustWarnings: [...new Set(trustWarnings)],
    audioRetention: context.audio?.present ? audioRetention : null,
    sourceHashOut
  };
}

export function briefBlockingGaps(gaps: BriefGap[]): BriefGap[] {
  return gaps.filter((gap) => gap.blocking);
}

export function briefReleaseReady(result: ConsultationResult, approvedBy?: string | null): boolean {
  return result.ok && Boolean(approvedBy) && !result.gaps.some((gap) => gap.blocking);
}
