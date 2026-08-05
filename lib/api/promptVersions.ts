// SQEM-192 — prompt version history + rollback (client). Snapshots are created entirely
// server-side by the prompts_snapshot_version trigger; this module only reads them and
// calls the restore_prompt_version RPC. There is no client-side write path to
// prompt_versions on purpose — every row here is a byproduct of an update, never an
// independent client insert.
import { supabase } from '../supabase';
import { rowToPrompt, type PromptRow } from './prompts';
import type { Prompt, PromptVersion, Variable, AssistantBrandConfig } from '../../types';

type PromptVersionRow = {
  id: string;
  prompt_id: string;
  version_number: number;
  title: string;
  description: string;
  tag: string | null;
  variables: unknown;
  content: string;
  system_instruction: string | null;
  context_file_ids: string[];
  skill_ids: string[];
  model: string | null;
  brand_config: unknown;
  changed_by: string | null;
  created_at: string;
};

function rowToPromptVersion(row: PromptVersionRow): PromptVersion {
  return {
    id: row.id,
    promptId: row.prompt_id,
    versionNumber: row.version_number,
    title: row.title,
    description: row.description,
    tag: row.tag,
    variables: (row.variables || []) as Variable[],
    content: row.content,
    systemInstruction: row.system_instruction ?? undefined,
    contextFileIds: row.context_file_ids || [],
    skillIds: row.skill_ids || [],
    model: row.model ?? undefined,
    brandConfig: row.brand_config as AssistantBrandConfig | undefined,
    changedBy: row.changed_by,
    createdAt: row.created_at,
  };
}

const PROMPT_VERSION_SELECT =
  'id, prompt_id, version_number, title, description, tag, variables, content, system_instruction, context_file_ids, skill_ids, model, brand_config, changed_by, created_at';

/** Newest first. The prompt's CURRENT state is not included (see PromptVersion doc comment). */
export async function fetchPromptVersions(promptId: string): Promise<PromptVersion[]> {
  const { data, error } = await supabase
    .from('prompt_versions')
    .select(PROMPT_VERSION_SELECT)
    .eq('prompt_id', promptId)
    .order('version_number', { ascending: false });

  if (error) throw error;
  return (data || []).map(row => rowToPromptVersion(row as unknown as PromptVersionRow));
}

/**
 * Restores a prompt to a prior snapshot. Runs entirely server-side (SECURITY DEFINER,
 * admin/editor-gated, row-locked against a concurrent edit) — this call cannot silently
 * no-op or apply to the wrong workspace; a rejected restore always throws.
 *
 * Returns the full restored Prompt from the RPC's own response, so callers never need a
 * second fetchPromptDetail round trip whose failure could otherwise leave the editor
 * showing stale data after a restore the server already applied successfully.
 */
export async function restorePromptVersion(promptId: string, versionId: string): Promise<Prompt> {
  const { data, error } = await supabase
    .rpc('restore_prompt_version', { p_prompt_id: promptId, p_version_id: versionId });

  if (error) throw error;
  return rowToPrompt(data as unknown as PromptRow);
}
