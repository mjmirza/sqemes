import { describe, it, expect, vi } from 'vitest';

// SQEM-192 — prompt version history + rollback. rowToPromptVersion is tested as a pure
// transform; fetchPromptVersions and restorePromptVersion are tested against a mocked
// Supabase client, matching the convention in prompts.test.ts.
const selectMock = vi.fn();
const eqMock = vi.fn();
const orderMock = vi.fn();
const rpcMock = vi.fn();

vi.mock('../../lib/supabase', () => ({
  supabase: {
    from: vi.fn(() => ({ select: selectMock })),
    rpc: (...args: unknown[]) => rpcMock(...args),
  },
}));

const { fetchPromptVersions, restorePromptVersion } = await import('../../lib/api/promptVersions');

function mockSelectChain(result: { data: unknown; error: unknown }) {
  orderMock.mockReturnValue(Promise.resolve(result));
  eqMock.mockReturnValue({ order: orderMock });
  selectMock.mockReturnValue({ eq: eqMock });
}

describe('fetchPromptVersions', () => {
  it('maps DB rows to PromptVersion, newest first (as returned by the query)', async () => {
    mockSelectChain({
      data: [
        {
          id: 'v2', prompt_id: 'p1', version_number: 2, title: 'v2 title', description: 'd',
          tag: null, variables: [{ id: 'x', name: 'x', label: 'X', type: 'text' }], content: 'c2',
          system_instruction: null, context_file_ids: [], skill_ids: [], model: null,
          brand_config: null, changed_by: 'user-1', created_at: '2026-01-02T00:00:00Z',
        },
        {
          id: 'v1', prompt_id: 'p1', version_number: 1, title: 'v1 title', description: 'd',
          tag: 'ai', variables: null, content: 'c1', system_instruction: null,
          context_file_ids: null, skill_ids: null, model: null, brand_config: null,
          changed_by: null, created_at: '2026-01-01T00:00:00Z',
        },
      ],
      error: null,
    });

    const versions = await fetchPromptVersions('p1');

    expect(versions).toHaveLength(2);
    expect(versions[0]).toMatchObject({ id: 'v2', versionNumber: 2, title: 'v2 title', content: 'c2', changedBy: 'user-1' });
    expect(versions[1]).toMatchObject({ id: 'v1', versionNumber: 1, title: 'v1 title', tag: 'ai', changedBy: null });
    // null-safe defaults for a version whose array columns came back null
    expect(versions[1].variables).toEqual([]);
    expect(versions[1].contextFileIds).toEqual([]);
    expect(versions[1].skillIds).toEqual([]);

    expect(eqMock).toHaveBeenCalledWith('prompt_id', 'p1');
    expect(orderMock).toHaveBeenCalledWith('version_number', { ascending: false });
  });

  it('returns an empty array for a prompt with no edit history yet', async () => {
    mockSelectChain({ data: [], error: null });
    expect(await fetchPromptVersions('fresh-prompt')).toEqual([]);
  });

  it('throws the Supabase error rather than swallowing it', async () => {
    mockSelectChain({ data: null, error: new Error('rls denied') });
    await expect(fetchPromptVersions('p1')).rejects.toThrow('rls denied');
  });
});

describe('restorePromptVersion', () => {
  it('calls the RPC and maps its full-row response into a Prompt (no second fetch needed)', async () => {
    rpcMock.mockResolvedValue({
      data: {
        id: 'p1', workspace_id: 'ws1', kind: 'prompt', title: 'restored', description: 'd',
        tag: null, variables: [], content: 'restored content', system_instruction: null,
        context_file_ids: [], skill_ids: [], model: null, created_by: 'user-1',
        usage_count: 3, is_favorite: false, source_template_id: null, published: false,
        brand_config: null, created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-03T00:00:00Z',
      },
      error: null,
    });

    const result = await restorePromptVersion('p1', 'v1');

    expect(rpcMock).toHaveBeenCalledWith('restore_prompt_version', { p_prompt_id: 'p1', p_version_id: 'v1' });
    // usageCount and updatedAt are the RPC's own current values, not the restored
    // snapshot's — confirming the mapping reads the real row, not a passthrough.
    expect(result).toMatchObject({
      id: 'p1', workspaceId: 'ws1', title: 'restored', content: 'restored content',
      usageCount: 3, updatedAt: '2026-01-03T00:00:00Z',
    });
  });

  it('throws when the RPC rejects (e.g. insufficient permissions, or a cross-tenant attempt)', async () => {
    rpcMock.mockResolvedValue({ data: null, error: new Error('insufficient permissions to restore this prompt') });
    await expect(restorePromptVersion('p1', 'v1')).rejects.toThrow('insufficient permissions');
  });
});
