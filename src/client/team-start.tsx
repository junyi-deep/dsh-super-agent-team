import { useState } from 'react'
import { autoApproves, engine, engines, names, type Engine, type Row, type Team } from '../shared/schema.ts'
import { Action } from './action.tsx'
import { AgentIcon } from './icons.tsx'
import { Choice } from './choice.tsx'
import { Glyph } from './glyph.tsx'
import { defaultTeamFill, teamDraft, type Formation } from './team-flow.ts'

type Props = {
  team?: Team
  start: (options: Formation) => boolean
}

export function FormationActions(props: Props) {
  const { team } = props
  return <FormationOptions key={team ? team.id + ':' + team.mode : 'new'} {...props} />
}

function FormationOptions({ team, start }: Props) {
  const [reuse, setReuse] = useState(false)
  const [override, setFill] = useState<boolean>()
  const fill = override ?? defaultTeamFill(team)
  const [history, filter] = useState<Engine>()
  function prepare(only: boolean) {
    if (start({ only, reuse, fill: override, history })) {
      setReuse(false)
      setFill(undefined)
      filter(undefined)
    }
  }
  const confirm = team && !autoApproves(team)
  const execute = confirm ? '编队并规划' : team ? '派发任务' : '编队并执行'
  return (
    <div className="sat-formation">
      <div className="sat-intents">
        <Action
          title={'在原生输入框补充目标，发送后' + (confirm ? '先确认计划' : '自动拆分和派发')}
          onClick={() => prepare(false)}
        >
          <Glyph name="play" />
          <span>
            <strong>{execute}</strong>
            <small>{confirm ? '确认计划后再派发' : '按目标拆分并分工'}</small>
          </span>
          <Glyph name="arrow" />
        </Action>
        <Action title="在原生输入框描述角色，发送后仅组建团队，不派发任务" onClick={() => prepare(true)}>
          <Glyph name="成员" />
          <span>
            <strong>{team ? '只调整编队' : '只编队'}</strong>
            <small>补充成员，暂不派发</small>
          </span>
          <Glyph name="arrow" />
        </Action>
      </div>
      <div className="sat-intent-options" role="group" aria-label="本次编队选项">
        <Action
          title="允许在本工作区内匹配、引用 DSH 历史会话，保留其对话上下文"
          aria-pressed={reuse}
          onClick={() => setReuse(!reuse)}
        >
          <Glyph key={String(reuse)} name={reuse ? 'check' : 'history'} solid={reuse} />
          复用历史会话
        </Action>
        <Action
          title={
            fill
              ? '优先复用团队成员，缺少指定角色时新建会话。点击关闭本次自动补齐'
              : '本次不自动新建会话，点击允许自动补齐缺失成员'
          }
          aria-pressed={fill}
          onClick={() => setFill(fill ? false : defaultTeamFill(team) ? undefined : true)}
        >
          <Glyph key={String(fill)} name={fill ? 'check' : 'plus'} solid={fill} />
          缺员自动补齐
        </Action>
      </div>
      {reuse && (
        <div className="sat-history-scope">
          <small>当前工作区</small>
          <Choice
            label="复用会话内核"
            title={fill ? '筛选历史会话，优先使用此内核补缺' : '仅匹配此内核的 DSH 历史会话'}
            value={history ?? ''}
            onChange={(id) => filter(engines.find((e) => e === id))}
            items={[
              { id: '', label: '全部内核' },
              ...engines.map((id) => ({ id, label: names[id], provider: id })),
            ]}
          />
        </div>
      )}
    </div>
  )
}

export function TeamStart({
  team,
  start,
  self,
  row,
  manage,
  manual,
  redirect,
  waiting,
  propose,
}: Props & {
  self: Row
  row: (sid: string) => Row | undefined
  manage: () => void
  manual: () => void
  redirect?: { label: string; action: () => void }
  waiting?: boolean
  propose?: () => void
}) {
  const owner = team ? row(team.leader) : self
  const latest = team?.messages.at(-1)
  const receipt = latest?.from === 'system' && latest.to === 'user' ? latest.text : ''
  const members = team?.members.filter((m) => m.sid !== team.leader) ?? []
  return (
    <section className="sat-zero sat-start">
      <h3>{waiting ? '主代理正在规划' : team ? '下一步，让团队做什么？' : '从当前会话发起编队'}</h3>
      <div className="sat-roster">
        {owner && (
          <span title={owner.title}>
            <AgentIcon agent={owner.engine ?? engine(owner.provider)} />
            <strong>{names[owner.engine ?? engine(owner.provider)]}</strong> 主控
          </span>
        )}
        {team && (
          <Action className="link" title="查看成员、搜索历史会话或添加成员" onClick={manage}>
            {members.slice(0, 3).map((m) => (
              <AgentIcon
                key={m.sid}
                agent={row(m.sid)?.engine ?? engine(row(m.sid)?.provider ?? m.provider)}
              />
            ))}
            {members.length > 3 && '+' + (members.length - 3)}
            {members.length ? '查看成员' : '添加成员'}
            <Glyph name={members.length ? 'arrow' : 'plus'} />
          </Action>
        )}
      </div>
      {receipt && <p role="status">{receipt}</p>}
      {waiting ? (
        <small role="status">
          <Glyph name="running" /> 正在核对成员和分工，完成后自动更新
        </small>
      ) : redirect ? (
        <Action className="main" title={redirect.label} onClick={redirect.action}>
          <Glyph name="arrow" />
          {redirect.label}
        </Action>
      ) : (
        <>
          <FormationActions team={team} start={start} />
          <small>在下方对话中补充要求，发送后生效</small>
        </>
      )}
      {!team && !waiting && (
        <Action className="link" title="手动设置团队、权限和主代理" onClick={manual}>
          <Glyph name="设置" /> 手动建队
        </Action>
      )}
      {propose && !waiting && (
        <Action className="link" title={'按团队目标规划 · ' + team?.goal} onClick={propose}>
          <Glyph name="plan" /> 按团队目标规划
        </Action>
      )}
    </section>
  )
}

// A blank DSH session has no view selector. Prepare the same native draft
// as the board, only when explicitly opened from the hero or overview.
export function BlankLaunch({ start, close }: { start: (text: string) => boolean; close: () => void }) {
  const [blocked, setBlocked] = useState(false)
  return (
    <div
      className="sat sat-map sat-launch"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.defaultPrevented) close()
      }}
    >
      <FormationActions
        start={(options) => {
          if (!start(teamDraft(undefined, options))) {
            setBlocked(true)
            return false
          }
          close()
          return true
        }}
      />
      {blocked && <small role="status">已保留现有草稿，请先发送或清空后再选择。</small>}
    </div>
  )
}
