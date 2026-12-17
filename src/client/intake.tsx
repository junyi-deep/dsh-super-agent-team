import { useState, type FormEvent } from 'react'
import type { State, Result } from '../shared/schema.ts'
import type { IntakeAction, IntakeDelivery, IntakeTicket } from '../shared/intake.ts'
import { Action, Disclosure } from './action.tsx'
import { Choice } from './choice.tsx'
import { IconAction } from './glyph.tsx'
import { Confirm, stamp } from './workflow-common.tsx'

const states = {
  failed: '发送失败',
  unknown: '待核对',
  blocked: '目标失效',
  pending: '排队中',
  sending: '投递中',
  sent: '已送达',
}
const fields = [
  ['channel', '渠道'],
  ['tenant', '租户 ID'],
  ['account', '接入账号 ID'],
  ['conversation', '会话 ID'],
  ['sender', '授权发送人 ID'],
  ['thread', '话题 ID（可选）'],
] as const

type Props = {
  tid?: string
  mid?: string
  data: State
  send: (action: IntakeAction) => Promise<Result>
}

export function IntakeSettings({ data, send, tid, mid }: Props) {
  const [busy, setBusy] = useState(false)
  const [creating, create] = useState(false)
  const [secret, show] = useState('')
  const [reveal, unmask] = useState(false)
  const [note, report] = useState('')
  const routes = data.intake?.routes.filter((r) => !r.revoked) ?? []
  const active = new Set(routes.map((r) => r.id))
  const tickets =
    data.intake?.tickets.filter((t) => t.mission === mid && active.has(t.routeId)) ?? []
  const history =
    data.intake?.outbox
      .filter((d) => (!mid || d.mission === mid) && active.has(d.routeId))
      .reverse() ?? []
  const errors = history.filter((d) => ['failed', 'unknown', 'blocked'].includes(d.state))
  const [count, limit] = useState(12)
  async function run(a: IntakeAction) {
    if (busy) return false
    setBusy(true)
    report('')
    try {
      const result = await send(a)
      report(result.note)
      if (result.ok && a.action === 'revoke') show('')
      if (result.ok && a.action === 'connect') {
        unmask(false)
        show(result.id ?? '')
        create(false)
      }
      return result.ok
    } catch (error) {
      report(
        error instanceof Error
          ? error.message
          : '操作未确认，请刷新核对。密钥丢失时请撤销授权再重新创建。',
      )
      return false
    } finally {
      setBusy(false)
    }
  }
  function connect(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    const inputs = new FormData(e.currentTarget)
    const value = (name: string) => String(inputs.get(name) ?? '').trim()
    if (!value('botId')) return report('请选择当前可用的主控')
    if (fields.some(([name]) => name !== 'thread' && !value(name)))
      return report('请填写完整来源，只有话题可以留空')
    void run({
      action: 'connect',
      botId: value('botId'),
      kind: value('kind') === 'dm' ? 'dm' : 'group',
      channel: value('channel'),
      tenant: value('tenant'),
      account: value('account'),
      conversation: value('conversation'),
      sender: value('sender'),
      thread: value('thread') || undefined,
    })
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(secret)
      report('已复制，请在接入插件中保存密钥')
    } catch {
      unmask(true)
      report('复制失败，请点击密钥框后手动复制')
    }
  }
  function delivery(d: IntakeDelivery) {
    return (
      <div className="sat-item" key={d.id}>
        <div className="sat-grow">
          {d.text}
          <small>
            {stamp(d.at)} · {states[d.state]}
          </small>
        </div>
        {d.state === 'failed' && (
          <Action
            disabled={busy}
            title="沿用原投递编号重发，不重新执行需求"
            onClick={() => void run({ action: 'retry', id: d.id })}
          >
            重发
          </Action>
        )}
        {d.state === 'unknown' && (
          <details>
            <Disclosure title="先查看原话题，核对该回执是否送达">核对投递</Disclosure>
            <div className="sat-line">
              <Action
                disabled={busy}
                onClick={() => void run({ action: 'resolve', id: d.id, sent: true })}
              >
                已送达
              </Action>
              <Action
                disabled={busy}
                onClick={() => void run({ action: 'resolve', id: d.id, sent: false })}
              >
                确认未送达
              </Action>
            </div>
          </details>
        )}
      </div>
    )
  }
  function summary(t: IntakeTicket) {
    const r = routes.find((r) => r.id === t.routeId)!
    return (
      <details key={t.id}>
        <Disclosure title="仅发送填写的摘要到原话题">{t.code} · 分享验收摘要</Disclosure>
        <form
          className="sat-desk-form"
          onSubmit={async (e) => {
            e.preventDefault()
            const form = e.currentTarget
            if (
              await run({
                action: 'share',
                id: t.id,
                text: String(new FormData(form).get('text') ?? ''),
              })
            )
              form.reset()
          }}
        >
          <small>
            {[r.channel, r.tenant, r.account, r.conversation, t.thread ?? '主会话', r.sender].join(
              ' / ',
            )}
          </small>
          <textarea
            name="text"
            maxLength={1200}
            required
            aria-label="允许外发的摘要"
            placeholder="仅填写可以发送到原话题的内容"
          />
          <Action disabled={busy} type="submit">
            发送到原话题
          </Action>
        </form>
      </details>
    )
  }
  return (
    <details open style={{ overflowWrap: 'anywhere' }}>
      <Disclosure title="授权其他 DSH 插件提交需求并查看投递异常">
        {mid ? '原话题回复' : '外部消息接入 · ' + routes.length + ' 个授权'}
        {errors.length ? ' · ' + errors.length + ' 条异常' : ''}
      </Disclosure>
      {note && <p role="status">{note}</p>}
      {secret && (
        <div className="sat-line">
          <input
            className="sat-grow"
            aria-label="仅显示一次的接入密钥"
            readOnly
            type={reveal ? 'text' : 'password'}
            autoComplete="off"
            value={secret}
            onFocus={(e) => e.target.select()}
          />
          <IconAction
            name="preview"
            label={reveal ? '隐藏密钥' : '查看密钥'}
            aria-pressed={reveal}
            onClick={() => unmask(!reveal)}
          />
          <Action type="button" onClick={() => void copy()}>
            复制密钥
          </Action>
          <IconAction
            name="close"
            label="已保存，隐藏密钥"
            onClick={() => {
              show('')
              report('')
            }}
          />
        </div>
      )}
      {errors.length > 0 && (
        <details open>
          <Disclosure title="重新发送失败回执或核对未知结果">回复异常 · {errors.length}</Disclosure>
          {errors.map(delivery)}
        </details>
      )}
      {!mid && (
        <>
          {routes.map((r) => (
            <div key={r.id} className="sat-item">
              <div className="sat-grow">
                {data.teams.find((t) => t.id === r.botId)?.name ?? '主控不可用'} · {r.channel} ·{' '}
                {r.paused ? '暂停接单' : r.kind === 'group' ? '群聊' : '私聊'}
                <small>
                  {[r.tenant, r.account, r.conversation, r.thread ?? '全部话题', r.sender].join(
                    ' / ',
                  )}
                </small>
              </div>
              <IconAction
                disabled={busy}
                label={r.paused ? '恢复接单' : '暂停新需求，保留在途回执'}
                name={r.paused ? 'play' : 'pause'}
                onClick={() => void run({ action: 'pause', id: r.id, paused: !r.paused })}
              />
              <Confirm
                label="撤销授权并停止后续投递"
                action={() => run({ action: 'revoke', id: r.id })}
              />
            </div>
          ))}
          <div className="sat-line">
            <small className="sat-grow">
              {data.teams.length
                ? '由接入插件监听，外部需求需在 DSH 确认。'
                : '请先创建团队，再授权接入插件。'}
            </small>
            <Action
              disabled={busy || !!secret || !data.teams.length}
              aria-expanded={creating}
              onClick={() => create(!creating)}
            >
              {creating ? '收起' : '新增授权'}
            </Action>
          </div>
          {creating && (
            <form className="sat-desk-form" onSubmit={connect}>
              <div className="sat-grid">
                <label>
                  主控
                  <Choice
                    label="选择主控"
                    name="botId"
                    defaultValue={tid}
                    placeholder="选择主控"
                    items={data.teams.map((t) => ({
                      id: t.id,
                      botAvatar: t.bot?.avatar ?? '',
                      label: t.name + (t.bot ? ' · @' + t.bot.handle : ''),
                    }))}
                  />
                </label>
                <label>
                  来源
                  <Choice
                    label="选择来源"
                    name="kind"
                    items={[
                      { id: 'group', label: '群聊' },
                      { id: 'dm', label: '私聊' },
                    ]}
                  />
                </label>
              </div>
              <div className="sat-grid">
                {fields.map(([name, label]) => (
                  <label key={name}>
                    {label}
                    <input
                      required={name !== 'thread'}
                      maxLength={256}
                      name={name}
                      autoComplete="off"
                    />
                  </label>
                ))}
              </div>
              <div className="sat-line">
                <small className="sat-grow">
                  使用接入插件提供的固定 ID。话题留空适用全部话题。同一来源绑定多个主控时需点名。
                </small>
                <Action className="main" type="submit" disabled={busy}>
                  授权并生成密钥
                </Action>
              </div>
            </form>
          )}
        </>
      )}
      {mid && !tickets.length && <small>原授权已撤销，已停止投递。</small>}
      {mid && tickets.filter((t) => t.status === '已完成').map(summary)}
      {history.length > 0 && (
        <details open={!!mid}>
          <Disclosure title="查看原话题的投递状态">回执记录 · {history.length}</Disclosure>
          {history.slice(0, count).map(delivery)}
          {count < history.length && <Action onClick={() => limit(count + 12)}>加载更多</Action>}
        </details>
      )}
    </details>
  )
}
