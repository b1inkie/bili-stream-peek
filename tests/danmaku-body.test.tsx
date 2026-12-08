import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ReactElement } from 'react'
const hook = vi.hoisted(() => ({ failed: false }))
vi.mock('react', async original => ({ ...await original<typeof import('react')>(), useState: () => [hook.failed, (value: boolean) => { hook.failed = value }] }))
import { DanmakuEmoteImage, renderDanmakuBody, renderDanmakuMessageHint } from '../src/renderer/src/DanmakuBody'
import { readFileSync } from 'node:fs'
const emote = { text: '[热]', url: 'https://i0.hdslb.com/bfs/live/6df760280b17a6cbac8c1874d357298f982ba4cf.png', width: 20, height: 20 }
beforeEach(() => { hook.failed = false })
describe('弹幕表情统一渲染', () => {
  it('按字号内联图片，占位大小稳定；加载失败用原文字回退而非破图，不发起第二种外部请求', () => {
    const image = DanmakuEmoteImage({ emote }) as ReactElement<any>
    expect(image.type).toBe('img')
    expect(image.props).toMatchObject({ src: 'bili-emote://image/i0.hdslb.com/bfs/live/6df760280b17a6cbac8c1874d357298f982ba4cf.png', alt: '[热]', draggable: false, referrerPolicy: 'no-referrer', style: { width: '1.5em' } })
    image.props.onError()
    const fallback = DanmakuEmoteImage({ emote }) as ReactElement<any>
    expect(fallback.type).not.toBe('img'); expect(fallback.props.children).toBe('[热]')
  })
  it('不允许的资源不创建img，混合文字和图片保留顺序，普通Emoji不经过表情图片请求', () => {
    const fallback = DanmakuEmoteImage({ emote: { ...emote, url: 'https://evil.com/a.png' } }) as ReactElement<any>
    expect(fallback.props.children).toBe('[热]')
    expect(renderDanmakuBody({ text: '😀你好', color: '#ffffff' })).toBe('😀你好')
    const result = renderDanmakuBody({ text: '前[热]后[热]', color: '#ffffff', emotes: [emote] }) as (string | ReactElement<any>)[]
    expect(result.filter(item => typeof item === 'string')).toEqual(['前', '后'])
    expect(result.filter(item => typeof item !== 'string').map(item => (item as ReactElement<any>).type)).toEqual([DanmakuEmoteImage, DanmakuEmoteImage])
  })
  it('21:39纯图片样例在评论列表用48~72px等比显示，行内与滚动仍为1.5em，失败保留原文', () => {
    const sticker = { text: '[阿库娅_Rua！]', url: 'https://i0.hdslb.com/bfs/emote/cbcda2a1c728f578d8b941e742fe65345c529fee.png', width: 20, height: 20, whole: true }
    const message = { text: sticker.text, emotes: [sticker], color: '#ffffff' }
    const comments = renderDanmakuBody(message, 'comments') as ReactElement<any>[]
    const overlay = renderDanmakuBody(message) as ReactElement<any>[]
    expect(comments[0].props.variant).toBe('sticker')
    expect(overlay[0].props.variant).toBe('inline')
    const image = DanmakuEmoteImage(comments[0].props) as ReactElement<any>
    expect(image.props).toMatchObject({ className: 'danmaku-emote is-sticker', style: { width: 'clamp(48px, 3em, 72px)' } })
    image.props.onError()
    expect((DanmakuEmoteImage(comments[0].props) as ReactElement<any>).props.children).toBe(sticker.text)
    const inline = renderDanmakuBody({ text: '前[热]后', emotes: [emote], color: '#ffffff' }, 'comments') as (string | ReactElement<any>)[]
    expect((inline[1] as ReactElement<any>).props.variant).toBe('inline')
  })
  it('列表预览只用同一安全图片源，等比放大到160px高度/192px宽度上限；普通文字仍只提示时间', () => {
    const now = new Date(2026, 0, 1, 21, 39).getTime()
    const message = { id: 1, text: '[热][热]', emotes: [emote], color: '#ffffff', receivedAt: now }
    const preview = renderDanmakuMessageHint(message) as ReactElement<any>
    expect(preview.props.className).toBe('danmaku-message-preview')
    expect(preview.props.children[1].props.children[0]).toBe('21:39')
    const images = preview.props.children[0].props.children
    expect(images).toHaveLength(1) // 同一资源重复出现只预览一次。
    expect(images[0].props.variant).toBe('preview')
    const square = DanmakuEmoteImage(images[0].props) as ReactElement<any>
    expect(square.props.style).toEqual({ width: '160px', height: '160px' })
    expect(square.props.src).toBe('bili-emote://image/i0.hdslb.com/bfs/live/6df760280b17a6cbac8c1874d357298f982ba4cf.png')
    const wide = DanmakuEmoteImage({ emote: { ...emote, width: 300, height: 100 }, variant: 'preview' }) as ReactElement<any>
    expect(wide.props.style).toEqual({ width: '192px', height: '64px' })
    expect(renderDanmakuMessageHint({ ...message, text: '普通文字', emotes: undefined })).toBe('21:39')
    square.props.onError()
    expect((DanmakuEmoteImage(images[0].props) as ReactElement<any>).props.children).toBe('[热]')
  })
  it('多表情预览有界且过滤未知/非法映射，尺寸规则只作用于图片不修改文字或滚动轨道', () => {
    const emotes = Array.from({ length: 8 }, (_, i) => ({ ...emote, text: `[e${i}]`, url: emote.url.replace('6df760280b17a6cbac8c1874d357298f982ba4cf', '0123456789abcdef0123456789abcdef0123456' + String(i)) }))
    const preview = renderDanmakuMessageHint({ id: 1, text: emotes.map(e => e.text).join(''), color: '#ffffff', emotes, receivedAt: Date.now() }) as ReactElement<any>
    expect(preview.props.children[0].props.className).toContain('has-multiple')
    expect(preview.props.children[0].props.children).toHaveLength(4)
    expect(preview.props.children[1].props.children[1]).toBe(' · 另有4个表情')
    expect(typeof renderDanmakuMessageHint({ id: 1, text: '[热]', color: '#ffffff', emotes: [{ ...emote, url: 'https://evil.com/a.png' }], receivedAt: Date.now() })).toBe('string')
    const css = readFileSync('src/renderer/src/styles.css', 'utf8')
    expect(css).toMatch(/\.danmaku-emote\.is-sticker \{[^}]*height: clamp\(48px, 3em, 72px\)/)
    expect(css).toMatch(/\.tooltip\.danmaku-emote-hint \{[^}]*max-height: calc\(100vh - 32px\)/)
    expect(css).toMatch(/\.danmaku-emote-preview-grid\.has-multiple \.danmaku-emote \{[^}]*max-width: 96px;[^}]*max-height: 96px;/)
  })
})
