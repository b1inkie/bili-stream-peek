import { launchManagedElectron, finishManagedCheck } from './managed-electron.mjs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
const require = createRequire(import.meta.url)
const output = resolve('_ai_work', `smoke-${Date.now()}`)
await mkdir(output, { recursive: true })
const env = { ...process.env, PEEK_USER_DATA: resolve(output, 'user-data') }
delete env.ELECTRON_RUN_AS_NODE
const executablePath = process.env.PEEK_TEST_EXE || require('electron')
if (process.env.PEEK_TEST_DEV && !process.env.PEEK_TEST_URL) throw new Error('开发验收需先通过 Portkeeper 启动 ai-test，并传 PEEK_TEST_URL；不自行选择端口')
if (process.env.PEEK_TEST_URL) {
  const url = new URL(process.env.PEEK_TEST_URL)
  if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port) throw new Error('PEEK_TEST_URL 必须是 Portkeeper 返回的回环 HTTP URL')
  env.ELECTRON_RENDERER_URL = url.origin
}
const app = await launchManagedElectron({ executablePath, args: process.env.PEEK_TEST_EXE ? [] : ['.'], env, timeout: 60000 })
app.on('console', message => console.log(message.text()))
const logs = []
try {
  const page = await app.firstWindow({ timeout: 30000 })
  page.on('console', message => logs.push(`${message.type()}: ${message.text()}`))
  page.on('pageerror', error => logs.push(`PAGEERROR: ${error.stack || error.message}`))
  await page.getByRole('main', { name: '直播画布', exact: true }).waitFor()
  assert.equal(await page.evaluate(() => typeof window.require), 'undefined')
  assert.equal(await page.locator('iframe,webview').count(), 0)
  const preferences = await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.getLastWebPreferences())
  assert.equal(preferences.sandbox, true)
  assert.equal(preferences.contextIsolation, true)
  assert.equal(preferences.nodeIntegration, false)
  await page.screenshot({ path: resolve(output, '01-empty.png') })
  const baselineMemory = await app.evaluate(({ app }) => app.getAppMetrics().map(process => ({ type: process.type, memory: process.memory })))
  assert.equal(await page.locator('.app-shell').evaluate(element => getComputedStyle(element).clipPath), 'inset(0px round 12px)')

  await page.locator('[data-settings-trigger]').click()
  const panel = page.getByRole('dialog', { name: '设置', exact: true })
  await panel.waitFor()
  await panel.getByRole('combobox', { name: '默认画质', exact: true }).click()
  const options = page.getByRole('option')
  await options.first().waitFor()
  const geometry = await options.evaluateAll(elements => elements.map(element => {
    const rect = element.getBoundingClientRect(), text = element.querySelector('[id]') || element.firstElementChild
    const textRect = text?.getBoundingClientRect()
    return { height: rect.height, centerDelta: textRect ? Math.abs(textRect.y + textRect.height / 2 - rect.y - rect.height / 2) : 0 }
  }))
  for (const item of geometry) { assert.equal(item.height, 34); assert.ok(item.centerDelta < 2) }
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('Enter')
  await page.screenshot({ path: resolve(output, '02-settings.png') })
  await panel.getByRole('combobox', { name: '默认画质', exact: true }).click()
  await page.getByRole('option', { name: '最低可用档', exact: true }).click()
  // 即使祖先出现宽泛 li 样式，组件不应被污染（选项本身不是 li）。
  await page.addStyleTag({ content: '.app-shell li { padding: 100px; line-height: 90px; }' })
  await panel.getByRole('combobox', { name: '默认画质', exact: true }).click()
  for (const height of await page.getByRole('option').evaluateAll(elements => elements.map(element => element.getBoundingClientRect().height))) assert.equal(height, 34)
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'hidden' })
  assert.equal(await page.locator('[data-settings-trigger]').evaluate(element => document.activeElement === element), true)
  await page.locator('[data-settings-trigger]').click()
  await panel.getByText('新窗口选流策略', { exact: true }).click()
  assert.equal(await panel.isVisible(), true, '面板内部点击不能关闭面板')
  await page.mouse.click(300, 250)
  await panel.waitFor({ state: 'hidden' })
  await page.locator('[data-settings-trigger]').click()
  await panel.getByRole('button', { name: '关闭面板' }).click()
  await panel.waitFor({ state: 'hidden' })

  await page.locator('[data-add-trigger]').click()
  const modal = page.getByRole('dialog', { name: '添加直播间', exact: true })
  await modal.getByRole('textbox').fill('not-a-room')
  await modal.getByRole('button', { name: '添加并播放' }).click()
  await modal.getByRole('alert').waitFor()
  await page.screenshot({ path: resolve(output, '03-validation.png') })
  await modal.getByRole('button', { name: '取消', exact: true }).click()

  const listResponse = await fetch('https://api.live.bilibili.com/xlive/web-interface/v1/index/getListV2?platform=web', { headers: { 'User-Agent': 'Mozilla/5.0', Referer: 'https://live.bilibili.com/' } })
  const listing = await listResponse.json()
  const ids = (listing.data?.recommend_room_list || []).slice(0, 2).map(room => String(room.roomid))
  assert.equal(ids.length, 2, '无法获取真实直播样例')
  const requests = []
  await app.context().route('**/*', route => { requests.push(route.request().url()); return route.continue() })
  let oneMemory
  for (const id of ids) {
    await page.locator('[data-add-trigger]').click()
    await modal.getByRole('textbox').fill(id)
    await modal.getByRole('button', { name: '添加并播放' }).click()
    await page.locator(`[data-room-id="${id}"]`).waitFor()
    if (id === ids[0]) {
      await page.waitForFunction(() => document.querySelector('video')?.videoWidth > 0 && document.querySelector('video')?.currentTime > 0, undefined, { timeout: 60000 })
      oneMemory = await app.evaluate(({ app }) => app.getAppMetrics().map(process => ({ type: process.type, memory: process.memory })))
    }
  }
  // 真正收到可解码的视频帧才算播放通过，不以 API 或 HTTP 200 代替。
  await page.waitForFunction(() => [...document.querySelectorAll('video')].filter(video => video.videoWidth > 0 && video.currentTime > 0).length === 2, undefined, { timeout: 60000 })
  const streams = await page.locator('video').evaluateAll(videos => videos.map(video => ({ width: video.videoWidth, height: video.videoHeight, time: video.currentTime, muted: video.muted })))
  for (const stream of streams) { assert.ok(stream.width > 0); assert.equal(stream.muted, true) }
  await page.locator('.video-placeholder').first().waitFor({ state: 'hidden' })
  await page.waitForTimeout(10000)
  await page.waitForFunction(() => [...document.querySelectorAll('video')].every(video => video.videoWidth > 0 && !video.paused))
  const liveMemory = await app.evaluate(({ app }) => app.getAppMetrics().map(process => ({ type: process.type, memory: process.memory })))
  await page.screenshot({ path: resolve(output, '04-two-live.png') })
  const mute = page.getByRole('button', { name: `开启声音 ${ids[0]}`, exact: true })
  await mute.hover()
  const volumePanel = page.getByRole('group', { name: `音量调节 ${ids[0]}`, exact: true })
  await volumePanel.waitFor()
  const slider = volumePanel.getByRole('slider')
  const rangeRect = await slider.boundingBox()
  assert.ok(rangeRect.height > rangeRect.width * 5, '音量滑条应为竖向')
  await page.keyboard.press('Escape')
  const tile = page.locator(`[data-room-id="${ids[0]}"]`)
  const before = await tile.boundingBox()
  const handle = await tile.locator('.tile-drag-handle').boundingBox()
  await page.mouse.move(handle.x + 110, handle.y + 15); await page.mouse.down(); await page.mouse.move(handle.x + 160, handle.y + 95, { steps: 12 }); await page.mouse.up()
  const after = await tile.boundingBox()
  assert.ok(Math.abs(after.y - before.y) > 30, '标题栏拖动未生效')
  await page.mouse.move(after.x + after.width - 2, after.y + after.height - 2)
  await page.mouse.down(); await page.mouse.move(after.x + after.width + 58, after.y + after.height + 43, { steps: 10 }); await page.mouse.up()
  const resized = await tile.boundingBox()
  assert.ok(resized.width > after.width + 30 && resized.height > after.height + 20, '边缘缩放未生效')
  await page.getByRole('button', { name: '自动排列', exact: true }).click()
  await page.getByRole('button', { name: '全部暂停', exact: true }).click()
  await page.getByText('已暂停 · 拉流已停止', { exact: true }).first().waitFor()
  await page.waitForTimeout(700)
  for (const src of await page.locator('video').evaluateAll(elements => elements.map(element => element.getAttribute('src')))) assert.equal(src, null)
  await page.screenshot({ path: resolve(output, '05-paused.png') })
  const workspace = JSON.parse(await readFile(resolve(env.PEEK_USER_DATA, 'workspace.json'), 'utf8'))
  assert.equal(workspace.rooms.length, 2)
  const loaded = await page.evaluate(() => window.peek.loadWorkspace())
  assert.equal(loaded.ok, true)
  assert.deepEqual(loaded.data, workspace)
  // 重新加载真实界面，从本机文件恢复房间及几何。
  await page.reload()
  await page.locator(`[data-room-id="${ids[1]}"]`).waitFor()
  assert.equal(await page.locator('[data-room-id]').count(), 2)
  await page.getByRole('button', { name: '全部播放', exact: true }).waitFor()
  await page.getByText('已暂停 · 拉流已停止', { exact: true }).first().waitFor()
  await page.getByRole('button', { name: `收起卡片 ${ids[1]}`, exact: true }).click()
  assert.equal(await page.locator(`[data-sidebar-room="${ids[1]}"]`).count(), 1)
  await page.locator(`[data-sidebar-room="${ids[1]}"] .room-list-focus`).click({ button: 'right' })
  await page.getByRole('menuitem', { name: '删除直播间', exact: true }).click()
  assert.equal(await page.locator(`[data-sidebar-room="${ids[1]}"]`).count(), 0)
  assert.equal(await page.locator('[data-room-id]').count(), 1)
  await page.locator('[data-add-trigger]').click()
  await modal.getByRole('textbox').fill(ids[0])
  await modal.getByRole('button', { name: '添加并播放' }).click()
  await modal.getByText('这个直播间已经在画布上了', { exact: true }).waitFor()
  await page.keyboard.press('Escape')
  assert.ok(!requests.some(url => /^https?:\/\/.*bilibili\.com\//.test(url)), 'renderer 不应请求 B 站网页或接口')
  assert.ok(!logs.some(line => line.startsWith('PAGEERROR:')), logs.join('\n'))
  await writeFile(resolve(output, 'result.json'), JSON.stringify({ ok: true, ids, streams, geometry, baselineMemory, oneMemory, liveMemory, preferences: { sandbox: preferences.sandbox, contextIsolation: preferences.contextIsolation, nodeIntegration: preferences.nodeIntegration }, requests, logs }, null, 2))
  console.log(`PASS: real Electron, 2 decoded live streams, UI/focus/geometry, pause/release, persistence. Artifacts: ${output}`)
} catch (error) {
  const page = await app.firstWindow().catch(() => null)
  await page?.screenshot({ path: resolve(output, 'failure.png') }).catch(() => {})
  await writeFile(resolve(output, 'failure.log'), `${error.stack}\n\n${logs.join('\n')}`)
  throw error
} finally { await app.close(); finishManagedCheck() }
