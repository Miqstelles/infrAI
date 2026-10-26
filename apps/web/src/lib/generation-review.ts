export type ValidationIssue = {
  rule: string;
  path?: string;
  line?: number;
  field?: string;
};
export type RepairReview = {
  files: Array<{ path: string; content: string }>;
  contentHash: string;
  attempts: number;
  firstFailureAt: string;
  canContinue: boolean;
  diagnostics: ValidationIssue[];
};
