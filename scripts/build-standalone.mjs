// Compile only the version-checked differences from the bundled ACP into
// ordinary ESM. A second adapter would own a second session registry. Instead
// use the active installation's classes, errors and persistence helpers.
import { createHash } from 'node:crypto'
import { copyFile, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const methods = [
  ['runtime/session/session-runtime', 'AcpSessionRuntime', 'prompt'],
  ['host/composition/profile-adapter', 'AcpProfileAdapter', 'executionStream'],
  ['host/composition/llm-stub', 'AcpStubAdapter', 'probeAndCache'],
  ['domain/subagent/external-delegation', 'ExternalDelegationNormalizer', 'acceptNotification'],
]

function method(text, key) {
  const matches = [...text.matchAll(new RegExp('^    (?:async )?' + key + '\\([\\s\\S]*?^    }', 'gm'))]
  assert.equal(matches.length, 1, 'Ambiguous ACP method ' + key)
  return matches[0][0].trimStart()
}

export async function buildStandalone(root, dest) {
  const out = []
  for (const [path, type, name] of methods) {
    const file = 'lib/' + path + '.js'
    const read = async (base) => (await readFile(join(base, file), 'utf8')).replaceAll('\r\n', '\n')
    const pristine = await read(root)
    const built = await read(dest)
    const digest = createHash('sha256').update(method(pristine, name)).digest('hex')
    let impl = method(built, name)
    // No need to install a hook on every runtime or wrap the transport.
    // Only a marked command uses the specialized prompt method.
    if (name === 'executionStream') {
      const marker = 'const promptResult = runtime.prompt('
      assert.equal(impl.split(marker).length, 2)
      impl = impl.replace(
        marker,
        'const promptResult = (satCommand ? commandPrompt : runtime.prompt).call(runtime,',
      )
    }
    // Relative imports must resolve in the standalone package, in particular
    // its AcpPromptNotDispatchedError is checked by identity during rollback.
    const imports = []
    let preamble = built.slice(0, built.indexOf('export class ' + type + ' '))
    assert(preamble.length && preamble.length < built.length - 1)
    if (name === 'prompt') {
      preamble =
        built.slice(0, built.indexOf('export class AcpRestoreUnsupportedError')) +
        '\nconst { AcpPromptNotDispatchedError } = original;\n' +
        built.match(/^function isAborted\([\s\S]*?^}/m)[0]
    }
    preamble = preamble
      .replace(/^import (.*) from ['"]([^'"]+)['"];$/gm, (_, binding, spec) => {
        assert(!binding.includes(' as '))
        const destructure = binding.startsWith('{') ? binding : '{ default: ' + binding + ' }'
        imports.push('const ' + destructure + ' = await load(' + JSON.stringify(spec) + ')')
        return ''
      })
      .replace(/^export /gm, '')
    assert(!/^import /m.test(preamble))
    out.push(`export const ${name} = {
      file: ${JSON.stringify(file)}, type: '${type}', hash: '${digest}',
      async bind(original, load, commandPrompt) {
        ${imports.join('\n')}
        ${preamble}
        return { ${impl} }.${name}
      }
    }`)
  }
  await writeFile(join(dest, 'standalone-methods.mjs'), out.join('\n') + '\n')
  await copyFile(new URL('./standalone-support.mjs', import.meta.url), join(dest, 'standalone.mjs'))
}
