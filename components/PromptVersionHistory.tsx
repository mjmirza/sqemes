// SQEM-192 — prompt version history + rollback. Every content-changing save of a
// workspace prompt is snapshotted server-side (prompts_snapshot_version trigger); this
// panel lists those snapshots and lets an admin/editor restore one. Restoring is itself
// undoable — it goes through the same trigger, so the pre-restore state becomes a new
// version. Read-only for anyone who can see the template but isn't an admin/editor.
import { useRef, useState } from 'react';
import { History, RotateCcw, Loader2, X, ChevronRight, AlertTriangle } from 'lucide-react';
import Modal from './ui/Modal';
import Button from './ui/Button';
import { fetchPromptVersions, restorePromptVersion } from '../lib/api/promptVersions';
import type { Prompt, PromptVersion } from '../types';

function timeAgo(iso: string): string {
  const ms = Date.now() - new Date(iso).getTime();
  const min = Math.round(ms / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const day = Math.round(hr / 24);
  if (day < 30) return `${day}d ago`;
  return new Date(iso).toLocaleDateString();
}

export function PromptVersionHistory({
  promptId,
  canRestore,
  /** The editor has unsaved local changes. Restoring would silently overwrite them with
   *  server state — the DB trigger only ever snapshots what was actually saved, so an
   *  in-progress edit was never captured and would be lost with no way back. Blocked. */
  isDirty,
  onRestored,
}: {
  promptId: string;
  /** Mirrors can(user, workspace, 'prompts:edit') — the same bar restore_prompt_version enforces server-side. */
  canRestore: boolean;
  isDirty: boolean;
  onRestored: (restored: Prompt) => void;
}) {
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [versions, setVersions] = useState<PromptVersion[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);
  const [restoringId, setRestoringId] = useState<string | null>(null);
  // Bumped on every openPanel() call so a slow, now-superseded fetch (open, close,
  // reopen in quick succession) can never overwrite the CURRENT panel session's state.
  const requestIdRef = useRef(0);

  const openPanel = async () => {
    const requestId = ++requestIdRef.current;
    setOpen(true);
    setLoading(true);
    setError(null);
    setVersions([]);
    setConfirmingId(null);
    try {
      const fetched = await fetchPromptVersions(promptId);
      if (requestIdRef.current !== requestId) return; // a newer openPanel() call has since started
      setVersions(fetched);
    } catch {
      if (requestIdRef.current !== requestId) return;
      setError('Could not load version history. Try again.');
    } finally {
      if (requestIdRef.current === requestId) setLoading(false);
    }
  };

  const doRestore = async (v: PromptVersion) => {
    // Redundant with the disabled Restore button above (which already blocks entering
    // confirm mode while dirty), but re-checked here too: the outer Modal is a
    // full-viewport blocking overlay so the editor can't actually become dirty while
    // this panel is open, but this call is the one that overwrites the saved template,
    // so it never trusts a UI-level disabled state alone (SQEM-192 adversarial review).
    if (isDirty) return;
    const requestId = requestIdRef.current;
    setRestoringId(v.id);
    setError(null);
    try {
      const restored = await restorePromptVersion(promptId, v.id);
      if (requestIdRef.current !== requestId) return; // panel was reopened/closed mid-restore
      onRestored(restored);
      setOpen(false);
    } catch {
      if (requestIdRef.current !== requestId) return;
      setError('Restore failed. You may not have permission, or the version no longer exists.');
      setRestoringId(null);
      setConfirmingId(null);
      return;
    }
    setRestoringId(null);
    setConfirmingId(null);
  };

  return (
    <div>
      <button
        type="button"
        onClick={openPanel}
        className="w-full flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-600 text-sm font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 hover:border-slate-300 dark:hover:border-slate-500 transition-all"
      >
        <span className="flex items-center gap-2">
          <History className="w-4 h-4" />
          Version History
        </span>
        <ChevronRight className="w-4 h-4 text-slate-400" />
      </button>

      <Modal open={open} onClose={() => setOpen(false)} size="md" className="p-6 max-h-[80vh] flex flex-col">
        <div className="flex items-center justify-between mb-4 shrink-0">
          <h3 className="text-lg font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <History className="w-5 h-5" />
            Version History
          </h3>
          <button
            onClick={() => setOpen(false)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-600 dark:hover:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-700 transition-colors"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {canRestore && isDirty && (
          <p className="mb-3 shrink-0 flex items-start gap-2 text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg p-2.5">
            <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />
            <span>You have unsaved changes. Save or discard them before restoring a version, or they will be lost with no way to get them back.</span>
          </p>
        )}

        {error && (
          <p className="mb-3 text-sm text-red-600 dark:text-red-400 shrink-0">{error}</p>
        )}

        <div className="overflow-y-auto -mx-2 px-2">
          {loading && (
            <div className="flex items-center justify-center py-10 text-slate-400">
              <Loader2 className="w-5 h-5 animate-spin" />
            </div>
          )}

          {!loading && versions.length === 0 && !error && (
            <p className="py-10 text-center text-sm text-slate-400 dark:text-slate-500">
              No edits yet. A version is saved here every time this template&apos;s content changes.
            </p>
          )}

          {!loading && versions.map(v => (
            <div
              key={v.id}
              className="flex items-center justify-between gap-3 py-3 px-3 rounded-xl hover:bg-slate-50 dark:hover:bg-slate-700/50 border-b border-slate-100 dark:border-slate-700 last:border-0"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium text-slate-800 dark:text-slate-100 truncate">
                  {v.title || '(untitled)'}
                </p>
                <p className="text-xs text-slate-400 dark:text-slate-500">
                  Version {v.versionNumber} &middot; {timeAgo(v.createdAt)}
                </p>
              </div>

              {canRestore && (
                confirmingId === v.id ? (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      onClick={() => setConfirmingId(null)}
                      className="px-2.5 py-1.5 text-xs font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                    >
                      Cancel
                    </button>
                    <Button
                      variant="danger"
                      size="sm"
                      loading={restoringId === v.id}
                      disabled={isDirty}
                      onClick={() => doRestore(v)}
                    >
                      Replace current with this
                    </Button>
                  </div>
                ) : (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="shrink-0"
                    disabled={isDirty}
                    title={isDirty ? 'Save or discard your unsaved changes first' : undefined}
                    onClick={() => setConfirmingId(v.id)}
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    Restore
                  </Button>
                )
              )}
            </div>
          ))}
        </div>
      </Modal>
    </div>
  );
}
