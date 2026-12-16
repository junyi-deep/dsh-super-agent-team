import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Context } from '@deepseek-ai/cordis'
import type { AcpAgentSessionSnapshotView } from '@zaimokuza/dsh-acp-adapter/client'
import { chineseAcpControls, installAcpLocale } from '../src/client/acp-locale.tsx'

const snapshot: AcpAgentSessionSnapshotView = {
  sessionId: 'session',
  profileId: 'claude',
  freshness: 'live',
  editable: true,
  contextUsage: null,
  note: null,
  modes: [
    { id: 'default', name: 'Manual', description: 'Always ask before making changes' },
    { id: 'acceptEdits', name: 'Accept edits' },
    { id: 'plan', name: 'Plan' },
    { id: 'auto', name: 'Auto' },
    { id: 'bypassPermissions', name: 'Bypass permissions', description: 'Accepts all permissions' },
  ],
  currentModeId: 'default',
  pendingModeId: 'acceptEdits',
  configOptions: null,
}

test('legacy modes and select options use identical labels without rewriting ACP state', () => {
  const before = structuredClone(snapshot)
  const options = snapshot.modes!.map(({ id, ...entry }) => ({ ...entry, value: id }))
  const zh = chineseAcpControls({
    ...snapshot,
    configOptions: [{ id: 'mode', name: 'Mode', type: 'select', currentValue: 'default', options }],
  })
  const mode = zh.configOptions![0]
  assert.ok(mode?.type === 'select')
  assert.equal(mode.name, '模式')
  assert.equal(mode.currentValue, 'default')
  assert.equal(zh.pendingModeId, 'acceptEdits')
  assert.deepEqual(
    zh.modes?.map((m) => m.name),
    ['手动确认', '自动接受编辑', '规划', '自动判断', '跳过内核确认'],
  )
  assert.match(zh.modes?.at(-1)?.description ?? '', /内核工具.*DSH 工具仍按宿主策略审批/)
  assert.deepEqual(
    mode.options,
    zh.modes?.map(({ id, ...entry }) => ({ ...entry, value: id })),
  )
  assert.deepEqual(snapshot, before)
})

test('Ultracode shows next-turn choices without changing current values or unlocking a busy session', () => {
  for (const editable of [true, false]) {
    const translated = chineseAcpControls({
      ...snapshot,
      editable,
      configOptions: [
        {
          id: 'ultracode',
          name: editable ? 'Ultracode' : 'Ultracode · Next: On',
          description: 'Dynamic workflows on every task, at any effort level',
          type: 'select',
          currentValue: 'off',
          options: [
            { value: 'on', name: 'On' },
            { value: 'off', name: 'Off' },
          ],
        },
      ],
    })
    const option = translated.configOptions![0]
    assert.ok(option?.type === 'select')
    assert.equal(translated.editable, editable)
    assert.equal(option.name, editable ? '动态工作流' : '动态工作流 · 下轮开启')
    assert.match(option.description ?? '', /按需调用子代理/)
    assert.equal(option.currentValue, 'off')
    assert.deepEqual(option.options, [
      { value: 'on', name: '开启' },
      { value: 'off', name: '关闭' },
    ])
  }
})

test('grouped modes, booleans and collaboration options preserve provider values and custom labels', () => {
  const profile = { value: 'permission-profile:plan', name: 'Plan', description: 'Team profile' }
  const model = {
    id: 'model',
    name: 'Mode',
    type: 'select',
    currentValue: 'plan',
    options: [{ value: 'plan', name: 'Plan' }],
  } as const
  const result = chineseAcpControls({
    ...snapshot,
    profileId: 'codex',
    modes: null,
    configOptions: [
      {
        id: 'mode',
        type: 'select',
        name: 'Mode',
        currentValue: 'agent-full-access',
        options: [
          {
            group: 'sandbox-modes',
            name: 'Sandbox Modes',
            options: [
              {
                value: 'agent-full-access',
                name: 'Full access',
                description: 'Unrestricted access to the internet and any file on your computer',
              },
            ],
          },
          { group: 'permission-profiles', name: 'Permission Profiles', options: [profile] },
        ],
      },
      {
        id: 'fast-mode',
        type: 'boolean',
        name: 'Fast mode',
        currentValue: false,
        description: '1.5x speed, increased usage',
      },
      {
        id: 'collaboration_mode',
        type: 'select',
        name: 'Collaboration mode',
        currentValue: 'plan',
        options: [{ value: 'plan', name: 'Plan' }],
      },
      model,
    ],
  })
  const [mode, speed, collaboration, untouched] = result.configOptions!
  assert.equal(result.modes, null)
  assert.ok(mode?.type === 'select')
  assert.deepEqual(mode.options, [
    {
      group: 'sandbox-modes',
      name: '沙箱模式',
      options: [
        {
          value: 'agent-full-access',
          name: '完全访问',
          description: '可不受限制地联网并访问电脑上的任何文件',
        },
      ],
    },
    { group: 'permission-profiles', name: '权限配置', options: [profile] },
  ])
  assert.equal(speed?.currentValue, false)
  assert.equal(speed?.name, '快速模式')
  assert.equal(speed?.description, '速度提升至 1.5 倍，用量增加')
  assert.equal(collaboration?.name, '协作模式')
  assert.ok(collaboration?.type === 'select')
  assert.deepEqual(collaboration.options, [{ value: 'plan', name: '规划' }])
  assert.equal(untouched, model)
})

test('OpenCode and Pi controls leave unrecognized modes untouched', () => {
  const custom = { id: 'build', name: 'Team build', description: 'User-defined mode' }
  const result = chineseAcpControls({
    ...snapshot,
    modes: [
      { id: 'build', name: 'build' },
      { id: 'plan', name: 'plan' },
      { id: 'high', name: 'Thinking: high' },
      custom,
    ],
  })
  assert.deepEqual(
    result.modes?.map((m) => m.name),
    ['执行', '规划', '推理强度 · 高', 'Team build'],
  )
  assert.equal(result.modes?.at(-1), custom)
})

test('older speed selects retain wire values and explain unavailable settings', () => {
  const [speed] = chineseAcpControls({
    ...snapshot,
    configOptions: [
      {
        id: 'fast',
        name: 'Fast mode',
        description: 'Faster responses on supported models — not available for the selected model',
        type: 'select',
        currentValue: 'off',
        options: [
          { value: 'off', name: 'Off' },
          { value: 'on', name: 'On' },
        ],
      },
    ],
  }).configOptions!
  assert.ok(speed?.type === 'select')
  assert.equal(speed.description, '在支持的模型上加快响应 — 所选模型不支持')
  assert.equal(speed.currentValue, 'off')
  assert.deepEqual(speed.options, [
    { value: 'off', name: '关闭' },
    { value: 'on', name: '开启' },
  ])
})

// Exercise the shipped DSH slot ledger. Its browser entry needs the module loader.
const { SlotCore } = (await import(
  import.meta.resolve('@deepseek-ai/dsh-client-ui-slots/src/client/index.ts')
)) as typeof import('@deepseek-ai/dsh-client-ui-slots/client')
const slot = 'conversation.input.left'
const id = 'dsh-acp-agent-control'

test('adapter load, language changes, reconnects and disposal retain one native control and its RPC writes', async () => {
  let active = 'zh'
  let change: (() => void) | undefined
  let cleanup!: () => void
  const slots = Object.assign(new SlotCore(), {
    inject(_name: string, setup: () => () => void) {
      cleanup = setup()
    },
  })
  slots.register(
    { name: 'root', children: { [slot]: { kind: 'list', scope: 'session' } } },
    ({ renderSlot }) => renderSlot(slot),
  )
  const ctx = {
    slots,
    inject(_keys: string[], effect: (scope: unknown) => void) {
      effect(ctx)
    },
    locale: {
      getLocale: () => ({ active }),
      subscribe(fn: () => void) {
        change = fn
        return () => {
          change = undefined
        }
      },
    },
  } as unknown as Context
  const target = { sessionId: 'session', provider: 'acp-claude' }
  const signal = new AbortController().signal
  let disposed = false
  const remote = {
    agentSessionFollow(request: typeof target, abort: AbortSignal) {
      assert.equal(request, target)
      assert.equal(abort, signal)
      return {
        dispose() {
          disposed = true
        },
        async *[Symbol.asyncIterator]() {
          yield { type: 'opened', snapshot }
          yield { type: 'changed', snapshot: null }
          yield { type: 'changed', snapshot }
        },
      }
    },
    setAgentSessionOption(write: object) {
      return write
    },
  }
  const hooks = {}
  const Native = () => null
  const mount = () =>
    slots.register(
      { name: slot, id, order: 80, locale: 'acpActivity', inject: (sid) => ({ sid, hooks, remote }) },
      Native,
    )
  const winner = () => slots.entriesOfSlot(slot)[0]!
  installAcpLocale(ctx)
  const unmount = mount()
  await Promise.resolve()
  assert.equal(slots.entriesOfSlot(slot).length, 1)
  assert.equal(winner().component, Native)
  assert.equal(winner().options.order, 80)
  const inject = winner().inject as (sessionId: string) => {
    remote: typeof remote
    hooks: object
    sid: string
  }
  const props = inject('session')
  assert.equal(props.sid, 'session')
  assert.equal(props.hooks, hooks)
  const handle = props.remote.agentSessionFollow(target, signal)
  const names = []
  for await (const frame of handle) names.push(frame.snapshot?.modes?.[0]?.name)
  assert.deepEqual(names, ['手动确认', undefined, '手动确认'])
  handle.dispose()
  assert.ok(disposed)
  const write = { id: 'mode', value: 'acceptEdits' }
  assert.equal(props.remote.setAgentSessionOption(write), write)
  assert.equal(props.remote.setAgentSessionOption, remote.setAgentSessionOption)
  active = 'en'
  change!()
  assert.equal(slots.entries(slot).length, 1)
  assert.equal(winner().options.priority, undefined)
  active = 'zh-CN'
  change!()
  assert.equal(winner().options.priority, -1)
  unmount()
  await Promise.resolve()
  assert.equal(slots.entries(slot).length, 0)
  cleanup()
  assert.equal(change, undefined)
  mount()
  installAcpLocale(ctx)
  assert.equal(winner().options.priority, -1)
  const other = slots.register({ name: slot, id, priority: -2 }, () => null)
  await Promise.resolve()
  assert.equal(winner().options.priority, -2)
  assert.equal(slots.entries(slot).length, 2)
  other()
  await Promise.resolve()
  assert.equal(winner().options.priority, -1)
  cleanup()
  assert.equal(slots.entries(slot).length, 1)
})
