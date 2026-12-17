import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { avatarText, faceFor, faces, faceValue, shuffleFace } from '../src/client/bot-identity.ts'
import { botProfile } from '../src/shared/desk.ts'

test('stable fallback avatars use team identity and include every shell', () => {
  const ids = Array.from({ length: 512 }, (_, i) => 'team-' + i)
  const assigned = ids.map((id) => faceFor(id))
  assert.equal(new Set(assigned).size, faces.length)
  assert.deepEqual(
    ids.map((id) => faceFor(id, '')),
    assigned,
  )
  assert.equal(faceFor('team-42'), faceFor('team-42', ' '))
})

test('each shuffle changes the preview and preset IDs round-trip through the profile schema', () => {
  for (const face of faces) {
    const value = faceValue(face)
    const profile = botProfile.parse({ handle: 'desk', bio: '', avatar: value, accepting: true })
    assert.equal(faceFor('a', profile.avatar), face)
    assert.equal(faceFor('b', profile.avatar), face)
    assert.notEqual(faceValue(shuffleFace(face)), value)
  }
})

test('hand-entered avatars remain text, with emoji clusters intact at compact sizes', () => {
  assert.equal(faceFor('ab', 'Kai'), undefined)
  assert.equal(faceFor('ab', 'sat/avatar:unrecognized'), undefined)
  assert.equal(avatarText(' UX '), 'UX')
  assert.equal(avatarText('设计'), '设')
  assert.equal(avatarText('👩🏽‍💻'), '👩🏽‍💻')
})
