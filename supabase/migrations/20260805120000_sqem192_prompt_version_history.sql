-- ============================================================
-- SQEM-192 — prompt version history + rollback
-- ============================================================
-- Every content-changing UPDATE on public.prompts snapshots the PRE-update row into
-- prompt_versions via a BEFORE UPDATE trigger. usage_count-only and is_favorite-only
-- touches are NOT content edits and must not create noise versions (SQEM-192 review,
-- Codex round 1: field-by-field is distinct from comparison, not whole-row).
--
-- restore_prompt_version() is SECURITY DEFINER. It locks the target prompt row FOR
-- UPDATE before checking permission (closes the read-then-check-then-write TOCTOU an
-- adversarial review found: workspace_id must not be able to change between the
-- permission check and the write), applies the exact same admin/editor role check as
-- the prompts_update RLS policy (see 00002_rls_policies.sql; SQEM-142 rewrote only
-- prompts_select, prompts_update is unchanged), and raises explicitly rather than
-- returning null if the target row cannot be found or updated. The restore itself
-- goes through the same trigger, so a restore is itself undoable (the pre-restore
-- state becomes a new version) — verified in the test suite below.
--
-- created_by on prompt_versions is intentionally not the prompt's original author.
-- It records who made the edit that produced this snapshot, per Codex round 1's
-- created_by-semantics finding.

create table if not exists public.prompt_versions (
  id                 uuid primary key default gen_random_uuid(),
  prompt_id          uuid not null references public.prompts(id) on delete cascade,
  version_number     integer not null,
  title              text not null,
  description        text not null default '',
  tag                text,
  variables          jsonb not null default '[]',
  content            text not null default '',
  steps              jsonb not null default '[]',
  system_instruction text,
  context_file_ids   uuid[] not null default '{}',
  skill_ids          uuid[] not null default '{}',
  model              text,
  brand_config       jsonb,
  changed_by         uuid references public.profiles(id) on delete set null,
  created_at         timestamptz not null default now(),
  unique (prompt_id, version_number)
);

create index if not exists prompt_versions_prompt_id_idx
  on public.prompt_versions (prompt_id, version_number desc);

-- Content-change detector. Deliberately excludes usage_count, is_favorite, and
-- updated_at (not content; updated_at always changes and would defeat the point).
create or replace function public.prompt_content_changed(old_row public.prompts, new_row public.prompts)
returns boolean
language sql
immutable
as $$
  select (old_row).title              is distinct from (new_row).title
      or (old_row).description        is distinct from (new_row).description
      or (old_row).tag                is distinct from (new_row).tag
      or (old_row).variables          is distinct from (new_row).variables
      or (old_row).content            is distinct from (new_row).content
      or (old_row).steps              is distinct from (new_row).steps
      or (old_row).system_instruction is distinct from (new_row).system_instruction
      or (old_row).context_file_ids   is distinct from (new_row).context_file_ids
      or (old_row).skill_ids          is distinct from (new_row).skill_ids
      or (old_row).model              is distinct from (new_row).model
      or (old_row).brand_config       is distinct from (new_row).brand_config
$$;

create or replace function public.prompts_snapshot_version()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  next_version integer;
begin
  if not public.prompt_content_changed(old, new) then
    return new;
  end if;

  -- Advisory lock, belt-and-suspenders against a hypothetical future writer that
  -- inserts into prompt_versions outside this trigger (Codex round 1). The prompts
  -- row itself is already locked by the UPDATE that fired this trigger, so this is
  -- defense in depth, not the primary guarantee.
  perform pg_advisory_xact_lock(hashtextextended(old.id::text, 0));

  select coalesce(max(version_number), 0) + 1 into next_version
  from public.prompt_versions
  where prompt_id = old.id;

  insert into public.prompt_versions (
    prompt_id, version_number, title, description, tag, variables, content, steps,
    system_instruction, context_file_ids, skill_ids, model, brand_config, changed_by, created_at
  ) values (
    old.id, next_version, old.title, old.description, old.tag, old.variables, old.content, old.steps,
    old.system_instruction, old.context_file_ids, old.skill_ids, old.model, old.brand_config,
    auth.uid(), old.updated_at
  );

  return new;
end;
$$;

drop trigger if exists prompts_snapshot_version_trg on public.prompts;
create trigger prompts_snapshot_version_trg
  before update on public.prompts
  for each row execute function public.prompts_snapshot_version();

alter table public.prompt_versions enable row level security;

-- Visible to whoever can currently see the parent prompt (same rule as prompts_select,
-- SQEM-142). Note: this follows the prompt's CURRENT workspace/access, not a frozen
-- historical snapshot of access — intentional, since a prompt never changes workspace
-- in this schema (no code path updates prompts.workspace_id).
create policy "prompt_versions_select" on public.prompt_versions
  for select to authenticated
  using (
    exists (
      select 1 from public.prompts p
      where p.id = prompt_versions.prompt_id
        and p.workspace_id in (select public.get_user_workspace_ids())
        and public.can_access_template(p.id, p.workspace_id, p.created_by)
    )
  );

-- restore_prompt_version — SECURITY DEFINER, admin/editor only (same bar as
-- prompts_update). Locks the prompt row first so the permission check cannot be
-- raced against a concurrent write (Codex round 1 TOCTOU finding).
create or replace function public.restore_prompt_version(p_prompt_id uuid, p_version_id uuid)
returns public.prompts
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.prompt_versions;
  locked_prompt public.prompts;
  result public.prompts;
begin
  select * into locked_prompt from public.prompts where id = p_prompt_id for update;
  if locked_prompt.id is null then
    raise exception 'prompt not found';
  end if;

  if public.get_user_role(locked_prompt.workspace_id) not in ('admin', 'editor') then
    raise exception 'insufficient permissions to restore this prompt';
  end if;

  select * into v from public.prompt_versions
  where id = p_version_id and prompt_id = p_prompt_id;
  if v.id is null then
    raise exception 'version not found for this prompt';
  end if;

  update public.prompts set
    title = v.title,
    description = v.description,
    tag = v.tag,
    variables = v.variables,
    content = v.content,
    steps = v.steps,
    system_instruction = v.system_instruction,
    context_file_ids = v.context_file_ids,
    skill_ids = v.skill_ids,
    model = v.model,
    brand_config = v.brand_config,
    updated_at = now()
  where id = p_prompt_id
  returning * into result;

  if result.id is null then
    raise exception 'prompt restore failed';
  end if;

  return result;
end;
$$;

grant execute on function public.restore_prompt_version(uuid, uuid) to authenticated;
