// Run with: node scripts/check-board-layout.mjs /path/to/chrome-or-chrome-headless-shell
// Exercise the host's actual reserve math and panel probe without a DSH account.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { pathToFileURL } from 'node:url'

const chrome = process.argv[2]
if (!chrome) throw Error('Pass the path to a Chromium executable')
const sheet = (pkg, path) =>
  readFileSync(
    new URL(
      'src/client/' + path + '.module.css',
      import.meta.resolve('@deepseek-ai/dsh-client-ui-' + pkg + '/package.json'),
    ),
    'utf8',
  )
const team = readFileSync(new URL('../src/client/main.css', import.meta.url), 'utf8')
// Unwrap the relevant CSS Module globals and keep the panel's .body local.
const panel = sheet('session-panel', 'SessionPanel')
  .replaceAll(':global(:root)', ':root')
  .replace(/:global\(([^\n]+)\)(?= (?:\.dockProbe )?\{)/g, '$1')
  .replaceAll('.body', '.sectionBody')
const layout = sheet('conversation', 'skeleton/ConversationRoot')
const dir = mkdtempSync(join(tmpdir(), 'sat-board-layout-'))
try {
  const html = join(dir, 'layout.html')
  writeFileSync(
    html,
    `<!doctype html>
<style>${team}\n${layout}\n${panel}
.body{width:1143px;--dsh-conversation-column-width:1150px;--dsh-conversation-viewport-width:1143px}
.scrollBody{margin:0;scrollbar-gutter:auto}
.sat-transcript{container-type:inline-size;scrollbar-gutter:auto}
</style>
<div id="main" class="body" data-conversation-content data-conversation-variant="main">
 <div class="scrollBody">
  <div class="sat-split" id="board">
   <section class="sat-native" id="pane">
    <div data-conversation-content data-conversation-variant="embedded" data-session-panel-reserve class="embeddedBody">
     <div class="sat-transcript"><span class="dockProbe" data-session-panel-probe></span></div>
    </div>
   </section>
  </div>
 </div>
</div>
<script>
 const probe=document.querySelector('[data-session-panel-probe]')
 const widths=[board.offsetWidth,probe.offsetWidth]
 probe.style.setProperty('--dsh-chat-aside-gutter','380px')
 widths.push(probe.offsetWidth)
 probe.style.removeProperty('--dsh-chat-aside-gutter')
 pane.hidden=true
 widths.push(board.offsetWidth)
 board.replaceWith(probe)
 main.toggleAttribute('data-session-panel-reserve',true)
 widths.push(getComputedStyle(main).getPropertyValue('--dsh-chat-end-inset'))
 document.body.textContent=JSON.stringify(widths)
</script>`,
  )
  const result = execFileSync(
    chrome,
    [
      '--headless',
      '--window-size=1430,828',
      '--log-level=3',
      '--disable-background-networking',
      '--no-first-run',
      '--user-data-dir=' + dir,
      '--dump-dom',
      pathToFileURL(html).href,
    ],
    { encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'pipe'] },
  )
  const [expanded, probe, wideProbe, collapsed, nativeInset] = JSON.parse(result.match(/<body>(\[.*?\])/)[1])
  assert.equal(expanded, 1143, 'Expanded board must fill the main conversation')
  assert.equal(probe, 0, 'The embedded dock probe must not borrow room from the outer conversation')
  assert.equal(wideProbe, 1, 'A wide embedded transcript can dock in its own gutter')
  assert.equal(collapsed, 1143, 'A collapsed transcript must not reserve a gutter')
  assert.equal(nativeInset, '289px', 'Switching back to native chat must restore its dock space')
} finally {
  rmSync(dir, { recursive: true, force: true })
}
