import assert from 'node:assert/strict'
import { test } from 'node:test'
import { deskStorage } from '../src/client/desk-storage.ts'

function bucket() {
  const entries = new Map<string, string>()
  return {
    entries,
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      entries.set(key, value)
    },
    removeItem: (key: string) => {
      entries.delete(key)
    },
  }
}
test('private drafts, position and filters are isolated, tab-local and expire after twelve hours', () => {
  const tab = bucket()
  const disk = bucket()
  let now = 1
  const connect = (owner: string, store = tab) => deskStorage(owner, store, disk, () => now)
  const current = connect('a')
  const draft = ['draft', 'w1', 't1', 'm1', 'w2', 's1']
  const text = { text: 'draft content', draft: true }
  current.set(draft, text)
  current.set(['view'], { query: 'filter' })
  current.set(['scroll', 'w1'], { y: 12, x: 0 })
  assert.deepEqual(connect('a').get(draft), text)
  assert.equal(connect('b').get(draft), undefined)
  assert.equal(connect('a', bucket()).get(draft), undefined)
  assert.equal(current.get(['draft', 'w1', 't1', 'm1', 'w2', 's2']), undefined)
  assert.equal(disk.entries.size, 0)
  current.set(draft, undefined)
  assert.equal(connect('a').get(draft), undefined)
  now += 12 * 3600_000
  assert.equal(connect('a').get(['view']), undefined)
  assert.equal(current.get(['scroll', 'w1']), undefined)
  assert.equal(tab.entries.size, 0)
})
test('durable read markers advance monotonically per owner, workspace, team and demand', () => {
  const disk = bucket()
  const a = deskStorage('a', bucket(), disk)
  const b = deskStorage('b', bucket(), disk)
  assert(!a.markRead('w', 't', 'm', 0))
  assert(!a.markRead('w', 't', 'm', 1.2))
  assert(a.markRead('w', 't', 'm', 2))
  assert(!a.markRead('w', 't', 'm', 1))
  assert(!a.markRead('w', 't', 'm', 2))
  assert.equal(
    deskStorage('a', bucket(), disk, () => Date.now() + 20 * 3600_000).readVersion('w', 't', 'm'),
    2,
  )
  assert.equal(b.readVersion('w', 't', 'm'), 0)
  assert.equal(a.readVersion('w2', 't', 'm'), 0)
  assert.equal(a.readVersion('w', 't2', 'm'), 0)
  assert.equal(a.readVersion('w', 't', 'm2'), 0)
  const key = [...disk.entries.keys()][0]!
  assert(a.watches(key))
  assert(!b.watches(key))
  assert(a.watches(null))
  assert(a.markRead('w', 't', 'm', 3))
  assert.equal(a.readVersion('w', 't', 'm'), 3)
})
test('unavailable storage and legacy hosts without an owner key only keep values in this view', () => {
  const blocked = () => {
    throw Error('disabled')
  }
  const disabled = { getItem: blocked, setItem: blocked, removeItem: blocked }
  const available = bucket()
  for (const target of [
    deskStorage('owner', disabled, disabled),
    deskStorage(undefined, available, available),
  ]) {
    target.set(['draft'], 'text')
    assert.equal(target.get(['draft']), 'text')
    assert(target.markRead('w', 't', 'm', 1))
    assert.equal(target.readVersion('w', 't', 'm'), 1)
    target.set(['draft'], undefined)
    assert.equal(target.get(['draft']), undefined)
  }
  assert.equal(available.entries.size, 0)
})
