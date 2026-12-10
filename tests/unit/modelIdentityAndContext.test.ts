import { describe, it, expect, vi, beforeEach } from 'vitest';

const mockGroqCreate = vi.hoisted(() => vi.fn());
const mockDb = vi.hoisted(() => ({
  leads: [] as Array<Record<string, unknown>>,
  clients: [] as Array<Record<string, unknown>>,
  proposals: [] as Array<Record<string, unknown>>,
  invoices: [] as Array<Record<string, unknown>>,
  payments: [] as Array<Record<string, unknown>>,
  tasks: [] as Array<Record<string, unknown>>,
  approvals: [] as Array<Record<string, unknown>>,
  followUps: [] as Array<Record<string, unknown>>,
  documents: [] as Array<Record<string, unknown>>,
}));

function chain(getRows: () => Array<Record<string, unknown>>) {
  const rows = () => getRows();
  const c: Record<string, any> = {
    select: () => c,
    eq: () => c,
    neq: () => c,
    in: () => c,
    lte: () => c,
    gte: () => c,
    single: async () => ({
      data: { integration_id: 'groq', status: 'operational', metadata: { _enc: 'enc_key' }, is_primary: true, is_fallback: false },
      error: null,
    }),
    maybeSingle: async () => ({ data: null, error: null }),
    then: (resolve: (v: { data: Array<Record<string, unknown>>; error: null }) => void) =>
      resolve({ data: rows(), error: null }),
  };
  return c;
}

vi.mock('groq-sdk', () => ({
  default: class {
    chat = { completions: { create: (...args: any[]) => mockGroqCreate(...args) } };
  },
}));

vi.mock('../../src/lib/vault.js', () => ({
  decryptCredential: () => 'gsk_test_key_123456',
  validateVaultConfig: vi.fn(),
}));

vi.mock('../../src/lib/supabase.js', () => ({
  getSupabase: () => ({
    from: (table: string) => {
      if (table === 'integrations') return chain(() => [{ integration_id: 'groq', status: 'operational', is_primary: true, is_fallback: false }]);
      if (table === 'leads') return chain(() => mockDb.leads);
      if (table === 'clients') return chain(() => mockDb.clients);
      if (table === 'proposals') return chain(() => mockDb.proposals);
      if (table === 'invoices') return chain(() => mockDb.invoices);
      if (table === 'payments') return chain(() => mockDb.payments);
      if (table === 'tasks') return chain(() => mockDb.tasks);
      if (table === 'approval_queue') return chain(() => mockDb.approvals);
      if (table === 'follow_ups') return chain(() => mockDb.followUps);
      if (table === 'documents') return chain(() => mockDb.documents);
      return chain(() => []);
    },
  }),
}));

import { llmCall, getProviderModelConfig } from '../../src/intelligence/llmClient.js';
import { buildBusinessContext } from '../../src/intelligence/orchestrator.js';

describe('Task 1 & Task 2: Runtime Model Identity & Verified Business Data Accuracy', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockDb.leads = [];
    mockDb.clients = [];
    mockDb.proposals = [];
    mockDb.invoices = [];
    mockDb.payments = [];
    mockDb.tasks = [];
    mockDb.approvals = [];
    mockDb.followUps = [];
    mockDb.documents = [];
  });

  it('injects exact runtime provider and model ID into system prompt and updates on fallback', async () => {
    const groqCfg = await getProviderModelConfig('groq');
    mockGroqCreate
      .mockRejectedValueOnce(new Error('429 rate_limit_exceeded'))
      .mockResolvedValueOnce({
        model: groqCfg.fallback,
        choices: [{ message: { content: `Responding with groq/${groqCfg.fallback}` }, finish_reason: 'stop' }],
        usage: { total_tokens: 25 },
      });

    const res = await llmCall(
      [
        { role: 'system', content: 'You are THALOS.' },
        { role: 'user', content: 'Which model is responding?' },
      ],
      { provider: 'groq', capability: 'quality' }
    );

    expect(mockGroqCreate).toHaveBeenCalledTimes(2);
    const firstSys = mockGroqCreate.mock.calls[0][0].messages[0].content as string;
    const secondSys = mockGroqCreate.mock.calls[1][0].messages[0].content as string;
    expect(firstSys).toContain(`provider=groq, model=${groqCfg.quality}`);
    expect(secondSys).toContain(`provider=groq, model=${groqCfg.fallback}`);
    expect(res.provider).toBe('groq');
    expect(res.model).toBe(groqCfg.fallback);
  });

  it('reports exact lead, proposal, client, invoice, and revenue counts in buildBusinessContext', async () => {
    mockDb.leads = [
      ...Array.from({ length: 24 }, () => ({ stage: 'new', estimated_value: 0 })),
      { stage: 'proposal_sent', estimated_value: 30000 },
    ];
    mockDb.proposals = [{ status: 'sent', total: 30000 }];

    const ctx = await buildBusinessContext();
    expect(ctx).toContain('Leads: 25 total');
    expect(ctx).toContain('"new":24');
    expect(ctx).toContain('"proposal_sent":1');
    expect(ctx).toContain('Open pipeline est. value: ₹30,000');
    expect(ctx).toContain('Proposals: 1 total');
    expect(ctx).toContain('Active clients: 0 | Retainer MRR: ₹0 | One-time: ₹0');
    expect(ctx).toContain('Invoices: 0 total | Invoiced: ₹0 | Collected: ₹0 | Outstanding: ₹0');
  });
});
