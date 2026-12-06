import { spawnSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { root } from './runtime.mjs'
const cli = process.env.PORTKEEPER_CLI || 'D:/ai/service_port_conflict/src-tauri/target/debug/portkeeper-cli.exe'
const [action = 'start', service = 'preview'] = process.argv.slice(2)
if (!existsSync(cli)) throw new Error(`缺少 Portkeeper CLI：${cli}；未绕过管理器启动服务`)
if (!['preview', 'ai-test', 'ui-check'].includes(service)) throw new Error('仅支持 preview / ai-test / ui-check；它们分别绑定同名稳定逻辑实例')
function invoke(args) {
  const result = spawnSync(cli, args, { cwd: root, encoding: 'utf8', windowsHide: true })
  const text = (result.stdout || result.stderr || '').trim()
  let json
  try { json = JSON.parse(text) } catch { throw new Error(`Portkeeper 未返回有效 JSON：${text || result.error?.message}`) }
  if (result.status !== 0 || !json.ok) throw new Error(`${json.code || 'PORTKEEPER'}: ${json.error || text}`)
  return json.data
}
try {
  if (action === 'start') console.log(JSON.stringify({ ok: true, data: invoke(['start', 'bili-stream-peek', service, service]) }, null, 2))
  else if (action === 'stop' || action === 'restart') {
    const running = invoke(['list']).filter(instance => instance.projectId === 'bili-stream-peek' && instance.serviceId === service && instance.name === service && instance.status === 'processRunning')
    for (const instance of running) console.log(JSON.stringify({ stopped: instance.id, data: invoke(['stop', instance.id]) }))
    if (action === 'restart') console.log(JSON.stringify({ ok: true, data: invoke(['start', 'bili-stream-peek', service, service]) }, null, 2))
  } else if (action === 'status') console.log(JSON.stringify(invoke(['list']).filter(instance => instance.projectId === 'bili-stream-peek'), null, 2))
  else throw new Error('用法：node .dev-services/manage.mjs start|stop|restart|status [preview|ai-test|ui-check]')
} catch (error) { console.error(error.message); process.exitCode = 1 }
