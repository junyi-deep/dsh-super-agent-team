import assert from 'node:assert/strict'
import { test } from 'node:test'
import { kernelName, modelChoices, groupedModels, providerOption } from '../src/client/kernels.ts'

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

test('Team kernel names preserve custom provider labels and identify native DSH models', () => {
  assert.equal(kernelName('account', 'Account'), 'DSH · Account')
  assert.equal(kernelName('acp-custom', 'Local'), 'Local')
  assert.equal(kernelName('acp-codex'), 'Codex')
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

test('Team account menus keep profile aliases and display the selected protocol once', () => {
  for (const [name, label] of [
    ['Codex · ACP · Work · ACP', 'Codex · ACP · Work'],
    ['Claude Code · 原生 · Work · ACP', 'Claude Code · 原生 · Work'],
    ['Codex · 原生 · ACP', 'Codex · 原生'],
    ['Example · ACP', 'Example · ACP'],
  ] as const) {
    const item = providerOption({ id: 'acp-profile', name })
    assert.equal(item.label, label)
    assert.equal(item.caption, label)
    assert.equal(item.id, 'acp-profile')
  }
})
