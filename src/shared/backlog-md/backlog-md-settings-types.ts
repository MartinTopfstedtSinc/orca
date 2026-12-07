/** Kept beside the Azure DevOps guard so the max-lines-limited settings module stays under its cap. */
export type BacklogMdVisibilityGuardSettings = {
  /** Why: one-shot guard to make Backlog.md visible for existing profiles once, without re-adding after a later opt-out. */
  visibleTaskProvidersDefaultedForBacklogMd: boolean
}
