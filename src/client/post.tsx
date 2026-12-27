import { Action } from './action.tsx'
import type { Row, Task, Team } from '../shared/schema.ts'
import { engine } from '../shared/schema.ts'
import { AgentIcon } from './icons.tsx'
import { Glyph } from './glyph.tsx'
type People = { row: (id: string) => Row | undefined; who: (id: string) => string }
export function shortTime(at: number) {
  return new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
}
export function Identity({ id, row, who, open }: People & { id: string; open?: (id: string) => void }) {
  const r = row(id)
  const name = id ? who(id) : '待分配'
  const label = (
    <>
      {r ? (
        <AgentIcon agent={r.engine ?? engine(r.provider)} />
      ) : (
        <Glyph name={id === 'user' ? 'user' : id === 'system' ? '设置' : '成员'} />
      )}
      <span>{name}</span>
    </>
  )
  return open && r ? (
    <Action className="sat-identity" title={'查看成员 · ' + name} onClick={() => open(id)}>
      {label}
    </Action>
  ) : (
    <span className="sat-identity" title={name}>
      {label}
    </span>
  )
}

// Render small inline highlights as text nodes. Preserve arbitrary code,
// filenames, and angle brackets without HTML parsing or generated links.
function inline(text: string) {
  return text
    .split(/(`[^`\n]+`|\*\*[^*\n]+\*\*)/g)
    .map((part, i) =>
      i % 2 === 0 ? (
        part
      ) : part.startsWith('`') ? (
        <code key={i}>{part.slice(1, -1)}</code>
      ) : (
        <strong key={i}>{part.slice(2, -2)}</strong>
      ),
    )
}
function Body({ text }: { text: string }) {
  const lines = text.trim().split(/\r?\n/)
  let list: string[] = []
  const blocks: React.ReactNode[] = []
  function flush() {
    if (!list.length) return
    blocks.push(
      <ul key={blocks.length}>
        {list.map((item, i) => (
          <li key={i}>{inline(item)}</li>
        ))}
      </ul>,
    )
    list = []
  }
  for (const line of lines) {
    const item = line.match(/^\s*[-*] (.+)$/)
    if (item) {
      list.push(item[1]!)
      continue
    }
    flush()
    if (line.trim()) blocks.push(<p key={blocks.length}>{inline(line)}</p>)
  }
  flush()
  return <div className="sat-copy">{blocks}</div>
}
export function Post({
  m,
  task,
  open,
  inspect,
  ...people
}: People & {
  m: Team['messages'][number]
  task?: Task
  open: (id: string) => void
  inspect: (id: string) => void
}) {
  const time = (
    <time title={new Date(m.at).toLocaleString()} dateTime={new Date(m.at).toISOString()}>
      {shortTime(m.at)}
    </time>
  )
  const tag = task && (
    <Action className="sat-tag" title={'查看任务 · ' + task.title} onClick={() => inspect(task.id)}>
      <Glyph name="任务" />
      <span>{task.title}</span>
    </Action>
  )
  if (task && m.from === 'system' && m.text.startsWith(task.title + ' · ')) {
    const note = m.text.slice(task.title.length + 3)
    const r = people.row(task.sid)
    return (
      <div className="sat-event">
        <span title={'调度器 · ' + people.who(task.sid)}>
          {r ? <AgentIcon agent={r.engine ?? engine(r.provider)} /> : <Glyph name="设置" />}
        </span>
        {tag}
        <span className="sat-note">{note}</span>
        {time}
      </div>
    )
  }
  return (
    <article className="sat-post">
      <div className="sat-byline">
        <Identity {...people} id={m.from} open={open} />
        {m.to && (
          <>
            <Glyph name="arrow" />
            <Identity {...people} id={m.to} open={open} />
          </>
        )}
        {time}
      </div>
      {tag}
      <Body text={m.text} />
    </article>
  )
}
