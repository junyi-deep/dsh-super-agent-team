import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  scanHealth,
  connectionAction,
  diagnostics,
  type Health,
  type HealthAdapter,
  agentRows,
  kernelName,
  kernelChoices,
  routeFor,
  modelChoices,
  groupedModels,
  providerOption,
} from '../src/client/kernels.ts'

test('Claude sign-in diagnostics cover both CLI and API configuration', () => {
  assert.match(
    diagnostics({ id: 'claude', name: 'Claude Code', version: null, state: 'auth-required', probe: {} }).join(
      ' ',
    ),
    /claude auth login.*API.*登录后重试/,
  )
})

const groups = [
  { id: 'account', name: 'Account', models: [{ id: 'native', name: 'Native' }] },
  {
    id: 'acp-custom',
    name: 'Local',
    models: [
      { id: 'one', name: 'One', reasoning: { defaultEffort: 'high', efforts: [] } },
      { id: 'two', name: 'Two' },
    ],
  },
]

test('kernel selection respects opaque provider ids, saved models and provider effort', () => {
  assert.equal(kernelName('account', 'Account'), 'DSH · Account')
  assert.equal(kernelName('acp-custom', 'Local'), 'Local')
  assert.equal(kernelName('acp-codex'), 'Codex')
  assert.equal(routeFor(groups, 'missing'), undefined)
  assert.deepEqual(routeFor(groups, 'acp-custom', { provider: 'account', model: 'native' }), {
    provider: 'acp-custom',
    model: 'one',
    reasoningEffort: 'high',
  })
  assert.equal(routeFor(groups, 'acp-custom', { provider: 'acp-custom', model: 'two' })?.model, 'two')
})

test('kernel picker omits failed and empty ACP routes but keeps native errors and reconnected agents', () => {
  const missing = { id: 'acp-opencode', name: 'OpenCode', message: 'not found on PATH' }
  const offline = { id: 'acp-custom', name: 'Local', message: 'disconnected' }
  const failures = [missing, offline, { id: 'api', name: 'API', message: 'disconnected' }]
  const rows = kernelChoices(
    [groups[0]!, { id: 'acp-pi', name: 'Pi', models: [] }, { id: 'empty', name: 'Empty', models: [] }],
    failures,
  )
  assert.deepEqual(
    rows.map((row) => row.provider),
    ['account', 'empty', 'api'],
  )
  assert.deepEqual(kernelChoices([], [missing, offline]), [])
  assert.deepEqual(
    kernelChoices(groups, [missing]).map((row) => row.provider),
    ['account', 'acp-custom', 'acp-custom'],
  )
  assert.deepEqual(
    failures.map((f) => f.id),
    ['acp-opencode', 'acp-custom', 'api'],
  )
})

test('kernel menus localize known descriptions without rewriting ids or private provider labels', () => {
  const rows = modelChoices([
    {
      id: 'acp-claude',
      name: 'Claude Code',
      models: [
        { id: 'opus', name: 'kimi (opus)', description: 'Custom Opus model' },
        { id: 'profile', name: 'Workspace', description: 'Local routing policy' },
      ],
    },
    {
      id: 'acp-codex',
      name: 'Codex',
      models: [
        { id: 'native-id', name: 'Sol', description: 'Fast, go-to model for coding and everyday work.' },
      ],
    },
  ])
  assert.deepEqual(
    rows.map((r) => [r.model, r.detail]),
    [
      ['opus', '自定义 Opus 模型'],
      ['profile', 'Local routing policy'],
      ['native-id', '适合日常编程，响应快'],
    ],
  )
})

test('settings distinguish unavailable, unconfigured and unknown agents and prefer the handshake version', () => {
  const rows = agentRows(
    groups,
    [
      {
        id: 'custom',
        name: 'Local',
        state: 'auth-required',
        version: 'cli',
        probe: { agentInfo: { version: '1.2.3' } },
      },
      { id: 'pi', name: 'Pi', state: 'unavailable', version: null, probe: {} },
    ],
    true,
    '0.3.0-rc.1',
  )
  assert.equal(rows[0]?.version, '0.3.0-rc.1')
  assert.equal(rows.find((r) => r.id === 'acp-custom')?.version, '1.2.3')
  assert.equal(rows.find((r) => r.id === 'acp-custom')?.status, '需要登录')
  assert.equal(rows.find((r) => r.id === 'acp-pi')?.status, '不可用')
  assert.equal(rows.find((r) => r.id === 'acp-codex')?.status, '未配置')
  assert.equal(agentRows([], undefined, false, '—')[1]?.status, '适配器未连接')
  assert.equal(agentRows([], undefined, true, '—')[1]?.status, '状态未知')
})

test('model menu preserves exact provider/model pairs, provider badges and reasoning levels', () => {
  const rows = modelChoices([
    ...groups,
    {
      id: 'acp-pi',
      name: 'Pi',
      models: [
        {
          id: 'kimi/k2',
          name: 'K2',
          description: 'vision',
          badge: { tone: 'success', text: 'new' },
          reasoning: { efforts: [{ id: 'hi', name: 'High' }] },
        },
      ],
    },
  ])
  assert.deepEqual(
    rows.map((r) => r.model),
    ['native', 'one', 'two', 'kimi/k2'],
  )
  assert.equal(rows[3]?.provider, 'acp-pi')
  assert.equal(rows[3]?.caption, 'K2')
  assert.equal(rows[3]?.detail, 'kimi · new · 推理 · High · vision')
  assert.equal(rows[0]?.detail, 'Account · 未声明额外能力')
  assert.equal(providerOption({ id: 'acp-pi', name: 'Pi' }).caption, '')
})

test('re-scan never launches a process and prevents a retry after CLI removal', async () => {
  const row: Health = {
    id: 'codex',
    name: 'Codex',
    state: 'ready',
    executable: true,
    version: 'node',
    probe: { agentInfo: { version: 'old' } },
  }
  const acp: HealthAdapter = {
    async health(request) {
      assert.deepEqual(request, { recheck: false })
      return { ok: true, value: { providers: [row] } }
    },
  }
  for (const target of [undefined, 'codex']) {
    const { agents } = await scanHealth(
      acp,
      async () => [{ id: 'codex', cli: 'codex', found: false }],
      target,
    )
    const missing = agentRows([], agents, true, '—').find((a) => a.id === 'acp-codex')
    assert.equal(missing?.status, '未找到 codex')
    assert.equal(missing?.action, undefined)
    assert.equal(missing?.version, '—')
  }
})

test('only the selected agent gets a fresh handshake and other rows survive', async () => {
  const codex: Health = {
    id: 'work',
    name: 'Work',
    state: 'unavailable',
    executable: true,
    version: 'node',
    probe: {},
  }
  const pi: Health = { ...codex, id: 'pi', name: 'Pi', state: 'ready' }
  const calls: unknown[] = []
  const acp: HealthAdapter = {
    async health(request) {
      calls.push(request)
      return {
        ok: true,
        value: {
          providers: request.recheck
            ? [{ ...codex, state: 'ready', probe: { agentInfo: { version: '2' } } }]
            : [pi, codex],
        },
      }
    },
  }
  const scan = async () => [{ id: 'work', cli: 'codex', found: true }]
  const before = await scanHealth(acp, scan)
  assert.equal(connectionAction(before.agents[1]!), '尝试重连')
  assert.equal(agentRows([], before.agents, true, '—').find((r) => r.id === 'acp-work')?.version, '—')
  const after = await scanHealth(acp, scan, 'work')
  assert.deepEqual(calls, [{ recheck: false }, { recheck: false }, { recheck: true, agentId: 'work' }])
  assert.deepEqual(
    after.agents.map((a) => a.id),
    ['pi', 'work'],
  )
  assert.equal(after.connected, true)
  assert.equal(after.agents[1]?.probe.agentInfo?.version, '2')
})

test('retry decisions respect login, compatibility, in-flight checks and failures', async () => {
  const agent: Health = {
    id: 'a',
    name: 'A',
    state: 'saved-unverified',
    executable: true,
    version: null,
    probe: {},
  }
  assert.equal(connectionAction(agent), '尝试连接')
  assert.equal(connectionAction({ ...agent, state: 'auth-required' }), '登录后重试')
  for (const blocked of [
    { checking: true },
    { executable: false },
    { unavailableReason: 'agent-retired' },
    { state: 'incompatible' },
  ] as const)
    assert.equal(connectionAction({ ...agent, ...blocked }), undefined)
  const result = await scanHealth(
    {
      async health(request) {
        if (request.recheck) throw new Error('Disconnected')
        return { ok: true, value: { providers: [agent] } }
      },
    },
    async () => [],
    'a',
  )
  assert.equal(result.agents[0]?.state, 'saved-unverified')
  assert.match(result.note!, /无法完成/)
})

test('explicit batch scan retries detected agents with two workers, retains failures and skips unusable rows', async () => {
  const base: Health = {
    id: 'pi',
    name: 'Pi',
    version: null,
    executable: true,
    state: 'saved-unverified',
    probe: {},
  }
  const providers: Health[] = [
    base,
    { ...base, id: 'codex', state: 'unavailable' },
    { ...base, id: 'opencode', command: 'opencode' },
    { ...base, id: 'auth', state: 'auth-required' },
    { ...base, id: 'missing' },
    { ...base, id: 'busy', checking: true },
    { ...base, id: 'retired', unavailableReason: 'agent-retired' },
    { ...base, id: 'custom', command: 'third-party' },
    { ...base, id: 'bad', state: 'incompatible' },
  ]
  const calls: string[] = []
  let running = 0,
    peak = 0
  const result = await scanHealth(
    {
      async health(request) {
        if (!request.recheck) return { ok: true, value: { providers } }
        calls.push(request.agentId)
        peak = Math.max(++running, peak)
        await new Promise((resolve) => setTimeout(resolve, 5))
        running--
        if (request.agentId === 'codex') throw Error('disconnect')
        return { ok: true, value: { providers: [{ ...base, id: request.agentId, state: 'ready' }] } }
      },
    },
    async () =>
      providers.filter((a) => a.id !== 'custom').map(({ id }) => ({ id, cli: id, found: id !== 'missing' })),
    true,
  )
  assert.deepEqual(calls, ['pi', 'codex', 'opencode', 'auth'])
  assert.equal(peak, 2)
  assert.equal(result.agents.length, providers.length)
  assert.equal(result.agents[1]?.state, 'unavailable')
  assert.equal(result.agents[2]?.state, 'ready')
  assert.match(result.note!, /3 个可用/)
})

test('a detached adapter cannot launch queued checks', async () => {
  const row: Health = {
    id: 'pi',
    name: 'Pi',
    state: 'saved-unverified',
    executable: true,
    command: 'pi-acp',
    probe: {},
    version: null,
  }
  let calls = 0
  await scanHealth(
    {
      async health() {
        calls++
        return { ok: true, value: { providers: [row] } }
      },
    },
    async () => [],
    true,
    undefined,
    () => false,
  )
  assert.equal(calls, 1)
})

test('Agent groups open independently and search reveals matches without selecting a model', () => {
  const choices = modelChoices([
    ...groups,
    { id: 'other', name: 'Other', models: [{ id: 'one', name: 'One' }] },
  ])
  const selected = choices[1]!.id
  const closed = groupedModels(choices, selected, '', new Set())
  assert.deepEqual(
    closed.map((g) => [g.label, g.expanded, g.count]),
    [
      ['DSH', false, 2],
      ['Local', false, 2],
    ],
  )
  assert.equal(closed[1]?.current, choices[1]?.caption)
  const opened = groupedModels(choices, selected, '', new Set([closed[1]!.id]))
  assert.deepEqual(
    opened.map((g) => g.expanded),
    [false, true],
  )
  const matches = groupedModels(choices, selected, 'one', new Set())
  assert.ok(matches.every((g) => g.expanded))
  assert.deepEqual(
    matches.flatMap((g) => g.children.map((c) => JSON.parse(c.id))),
    [
      ['other', 'one'],
      ['acp-custom', 'one'],
    ],
  )
  assert.deepEqual(groupedModels(choices, selected, 'zzz', new Set()), [])
})

test('long provider prefixes leave the distinct model names visible', () => {
  const rows = modelChoices([
    {
      id: 'acp-opencode',
      name: 'OpenCode',
      models: [
        { id: 'srv/code', name: 'Long Service/Code' },
        { id: 'srv/fast', name: 'Long Service/Code Fast' },
      ],
    },
  ])
  assert.deepEqual(
    rows.map((r) => r.caption),
    ['Code', 'Code Fast'],
  )
  assert.ok(rows.every((r) => r.detail.startsWith('Long Service · ')))
})
