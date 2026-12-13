// Export only the runtime files to an empty, separate directory. Git dependency
// consumers must be able to install without invoking a build on the host.
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
const root = fileURLToPath(new URL('..', import.meta.url))
if (!process.argv[2]) throw Error('Specify an empty output directory')
const dest = resolve(process.argv[2])
await mkdir(dest, { recursive: true })
if ((await readdir(dest)).length) throw Error('Output must be empty')
const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
for (const file of pkg.files) await cp(join(root, file), join(dest, file), { recursive: true })
for (const key of ['scripts', 'devDependencies', 'packageManager']) delete pkg[key]
await writeFile(join(dest, 'package.json'), JSON.stringify(pkg, null, 2) + '\n')
