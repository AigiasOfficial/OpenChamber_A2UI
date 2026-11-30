import type { Session } from '@/lib/opencode/model';
import { getSessionMetadata, type SessionMetadataRecord } from '@/lib/sessionReviewMetadata';

/**
 * A Cognitive Map side session is a hidden fork of a main chat. The fork carries
 * `openchamber.kind = 'cogmap'` plus the main chat's id; the main chat carries
 * `openchamber.cogmapSessionID` pointing at its current fork.
 */
type CogMapMetadata = {
  kind?: string;
  originalSessionID?: string;
  cogmapSessionID?: string;
};

const getOpenChamberMetadata = (metadata: SessionMetadataRecord): CogMapMetadata => {
  const value = metadata.openchamber;
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  // SAFETY: session metadata is persisted, externally writable data; every reader
  // below re-validates the single field it consumes in `nonEmpty`.
  return value as CogMapMetadata;
};

const nonEmpty = (value: string | undefined): string | null =>
  typeof value === 'string' && value.trim().length > 0 ? value : null;

export const isCogMapSession = (session: Session | null | undefined): boolean =>
  getOpenChamberMetadata(getSessionMetadata(session)).kind === 'cogmap'
  && Boolean(getCogMapOriginalSessionID(session));

export const getCogMapOriginalSessionID = (session: Session | null | undefined): string | null => {
  const openchamber = getOpenChamberMetadata(getSessionMetadata(session));
  return openchamber.kind === 'cogmap' ? nonEmpty(openchamber.originalSessionID) : null;
};

export const getCogMapSessionID = (session: Session | null | undefined): string | null =>
  nonEmpty(getOpenChamberMetadata(getSessionMetadata(session)).cogmapSessionID);

export const withCogMapSessionMarker = (
  metadata: SessionMetadataRecord,
  originalSessionID: string,
): SessionMetadataRecord => ({
  ...metadata,
  openchamber: { kind: 'cogmap', originalSessionID },
});

export const withCogMapSessionLink = (
  metadata: SessionMetadataRecord,
  cogmapSessionID: string,
): SessionMetadataRecord => ({
  ...metadata,
  openchamber: { ...getOpenChamberMetadata(metadata), cogmapSessionID },
});

export const withoutCogMapSessionLink = (
  metadata: SessionMetadataRecord,
  cogmapSessionID: string,
): SessionMetadataRecord => {
  const openchamber = getOpenChamberMetadata(metadata);
  if (openchamber.cogmapSessionID !== cogmapSessionID) return metadata;
  const rest: CogMapMetadata = { ...openchamber };
  delete rest.cogmapSessionID;
  return { ...metadata, openchamber: rest };
};
