export function parseImmutableEvidenceUrl(raw: string): { url: URL; evidenceCommit: string };
export function fetchEvidence(rawUrl: string): Promise<{ body: Buffer; evidenceCommit: string }>;
export function create(output: string, dir?: string): Promise<void>;
export function validate(data: unknown, dir?: string): void;
export function validateArtifact(file: string, dir?: string): unknown;
export function validateRunAttestation(attestation: unknown, want: unknown, dir?: string): void;
export function validateAttestation(
  attestation: unknown,
  want: unknown,
  evidenceCommit: string,
  dir?: string,
): void;
