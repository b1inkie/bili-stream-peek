import { useEffect, useRef, useState } from 'react'
import { Rnd } from 'react-rnd'
import mpegts from 'mpegts.js'
import { MediaLoader } from './media-loader'
import { GripHorizontal, LoaderCircle, Maximize2, PanelTopClose, Pause, Play, Radio, RefreshCw } from 'lucide-react'
import type { RoomTile, StreamInfo } from '../../shared/contracts'
import { IconButton } from './ui'
import { QualityControl } from './QualityControl'
import { VolumeControl } from './VolumeControl'
import { RoomEntryControl } from './RoomEntryControl'
import { DanmakuControl } from './DanmakuControl'
import { AudienceControl } from './AudienceControl'
import { useBoard } from './store'
import { roomDisplayName } from '../../shared/room-name'
import { availableQualityLevels, qualityFeedback } from '../../shared/quality'
import { DEFAULT_TILE_WIDTH, EXPANDED_TILE_WIDTH, MIN_TILE_HEIGHT, MIN_TILE_WIDTH, tileSize } from '../../shared/tile-geometry'
import { shouldKeepControlsVisible, type PlaybackPhase } from '../../shared/playback-state'
import type { LiveState } from '../../shared/live-status'
import { queryRoomStatuses } from './room-status'
import { mergeStreamMediaInfo, readStreamMediaInfo, type StreamMediaInfo } from '../../shared/media-info'
import { useTileGeometryGesture } from './useTileGeometryGesture'
import type { GeometryIntent } from '../../shared/collision-layout'
import { resolveCommentPreferences } from '../../shared/danmaku-preferences'

type Phase = PlaybackPhase
export function LiveTile({ room, selected, zIndex, onFocus }: { room: RoomTile; selected: boolean; zIndex: number; onFocus: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const update = useBoard(state => state.update)
  const soloAudio = useBoard(state => state.soloAudio)
  const closeCard = useBoard(state => state.closeCard)
  const pause = useBoard(state => state.pause)
  const paused = useBoard(state => !!state.paused[room.id])
  const controlsOnFocus = useBoard(state => state.controlsOnFocus)
  const avoidOverlap = useBoard(state => state.avoidOverlap)
  const danmakuStyle = useBoard(state => state.danmakuStyle ?? 'comments')
  const manipulating = useBoard(state => state.geometryGesture?.id === room.id)
  const gesture = useTileGeometryGesture(room.id, onFocus)
  const setLiveStatus = useBoard(state => state.setLiveStatus)
  const [phase, setPhase] = useState<Phase>('loading')
  const [info, setInfo] = useState<(StreamInfo & { requestedQuality: RoomTile['quality'] }) | null>(null)
  const [mediaInfo, setMediaInfo] = useState<{ qn: number; data: StreamMediaInfo } | null>(null)
  const actualQuality = info?.quality
  const levels = info ? availableQualityLevels(info.currentQn, info.availableQualities?.map(level => level.qn), info.availableQualities?.map(level => ({ qn: level.qn, desc: level.label })) || [{ qn: info.currentQn, desc: info.quality }]) : []
  const pendingQuality = typeof room.quality === 'number' && room.quality !== info?.currentQn && room.quality !== info?.requestedQuality ? levels.find(level => level.qn === room.quality) : undefined
  const selectedQn = pendingQuality?.qn ?? info?.currentQn
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [surface, setSurface] = useState<HTMLDivElement | null>(null)


  useEffect(() => {
    if (room.anchor || (phase !== 'error' && phase !== 'paused')) return
    let cancelled = false
    void window.peek.lookupRoom({ value: room.id, kind: 'room' }).then(result => {
      if (cancelled || !result.ok) return
      const metadata: Partial<RoomTile> = {}
      if (result.data.title) metadata.title = result.data.title
      if (result.data.anchor) metadata.anchor = result.data.anchor
      if (result.data.liveState) setLiveStatus(room.id, { state: result.data.liveState, checkedAt: Date.now() })
      if (Object.keys(metadata).length) update(room.id, metadata)
    }).catch(() => { /* 信息缺失时保留名称占位，不显示房间号。 */ })
    return () => { cancelled = true }
  }, [room.id, room.anchor, phase, update, setLiveStatus])

  useEffect(() => {
    const element = video.current!
    let disposed = false
    let failed = false
    let player: mpegts.Player | undefined
    let token: string | undefined
    let watchdog: ReturnType<typeof setTimeout> | undefined
    const destroy = () => {
      if (watchdog) clearTimeout(watchdog)
      const previous = player
      player = undefined
      try { previous?.pause(); previous?.unload(); previous?.detachMediaElement(); previous?.destroy() } catch { /* 重复销毁安全 */ }
      element.pause()
      element.removeAttribute('src')
      element.load()
      if (token) { void window.peek.releaseStream(token); token = undefined }
    }
    const fail = (message: string, liveState?: LiveState) => {
      if (disposed || failed) return
      failed = true
      setError(message); setPhase('error'); destroy()
      useBoard.getState().setPlayback(room.id, { phase: 'error', quality: actualQuality, error: message })
      if (liveState && liveState !== 'unknown') setLiveStatus(room.id, { state: liveState, checkedAt: Date.now() })
      else if (typeof window.peek.checkRoomStatus === 'function') void queryRoomStatuses([room.id])
    }
    const onPlaying = () => {
      if (disposed || failed || paused) return
      setPhase('playing')
      setLiveStatus(room.id, { state: 'live', checkedAt: Date.now() })
      if (watchdog) clearTimeout(watchdog)
      watchdog = undefined
    }
    const onWaiting = () => {
      if (disposed || failed || paused) return
      setPhase(current => current === 'playing' ? 'loading' : current)
      if (!watchdog) watchdog = setTimeout(() => fail('等待视频超时，请重试或切换画质'), 30000)
    }
    const onStalled = () => { if (element.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) onWaiting() }
    element.addEventListener('playing', onPlaying)
    element.addEventListener('waiting', onWaiting)
    element.addEventListener('stalled', onStalled)
    if (paused) setPhase('paused')
    else {
      setError(''); setPhase('loading')
      setMediaInfo(null)
      watchdog = setTimeout(() => fail('等待视频超时，请重试或切换画质'), 30000)
      void (async () => {
        if (!mpegts.getFeatureList().mseLivePlayback) { fail('当前环境不支持 MSE 直播播放'); return }
        const response = await window.peek.resolveRoom(room.id, room.quality)
        if (!response.ok) { fail(response.error, response.liveState); return }
        if (disposed || failed) { await window.peek.releaseStream(response.data.token); return }
        token = response.data.token
        setInfo({ ...response.data, requestedQuality: room.quality })
        const currentQn = response.data.currentQn
        let currentMediaInfo: StreamMediaInfo = {}
        const reportMediaInfo = (value: unknown, source: 'metadata' | 'media-info') => {
          if (disposed || failed) return
          const next = mergeStreamMediaInfo(currentMediaInfo, readStreamMediaInfo(value, source))
          if (next === currentMediaInfo) return
          currentMediaInfo = next
          setMediaInfo({ qn: currentQn, data: next })
        }
        setLiveStatus(room.id, { state: 'live', checkedAt: Date.now() })
        const metadata: Partial<RoomTile> = {}
        if (response.data.title) metadata.title = response.data.title
        if (response.data.anchor) metadata.anchor = response.data.anchor
        if (Object.keys(metadata).length) update(room.id, metadata)
        try {
          player = mpegts.createPlayer({ type: 'flv', isLive: true, url: response.data.url, cors: true, withCredentials: false }, {
            customLoader: MediaLoader,
            enableWorker: false, enableStashBuffer: false, stashInitialSize: 128 * 1024,
            lazyLoad: false, autoCleanupSourceBuffer: true, autoCleanupMaxBackwardDuration: 12,
            autoCleanupMinBackwardDuration: 4, liveBufferLatencyChasing: true,
            liveBufferLatencyMaxLatency: 3, liveBufferLatencyMinRemain: 0.5
          })
          player.on(mpegts.Events.ERROR, (type: string) => fail(type === 'NetworkError' ? '媒体连接中断，请点击重试' : '视频解码失败，请尝试其他可用画质或重试'))
          player.on(mpegts.Events.METADATA_ARRIVED, (value: unknown) => reportMediaInfo(value, 'metadata'))
          player.on(mpegts.Events.MEDIA_INFO, (value: unknown) => reportMediaInfo(value, 'media-info'))
          player.attachMediaElement(element)
          player.load()
          const playPromise = player.play()
          if (playPromise) await playPromise.catch(() => fail('播放未能启动，请点击重试'))
        } catch { fail('播放器初始化失败，请重试') }
      })().catch(() => fail('播放请求失败，请重试'))
    }
    return () => {
      disposed = true
      element.removeEventListener('playing', onPlaying)
      element.removeEventListener('waiting', onWaiting)
      element.removeEventListener('stalled', onStalled)
      destroy()
    }
  }, [room.id, room.quality, paused, attempt])

  useEffect(() => { if (video.current) { video.current.muted = room.muted; video.current.volume = room.volume } }, [room.muted, room.volume, phase])

  useEffect(() => {
    useBoard.getState().setPlayback(room.id, { phase, quality: actualQuality, error: phase === 'error' ? error : undefined })
  }, [room.id, phase, actualQuality, error])

  return <Rnd
    className={`live-tile ${selected ? 'is-selected' : ''} ${paused ? 'is-paused' : ''} ${manipulating || shouldKeepControlsVisible(phase, paused, controlsOnFocus) ? 'controls-always' : ''}`}
    size={{ width: room.width, height: room.height }} position={{ x: room.x, y: room.y }}
    minWidth={MIN_TILE_WIDTH} minHeight={MIN_TILE_HEIGHT} bounds="parent" dragHandleClassName="tile-drag-handle"
    cancel="button,[role=combobox],input,.comment-panel" style={{ zIndex }}
    disableDragging={!!avoidOverlap} enableResizing={!avoidOverlap}
    onMouseDown={onFocus} onDragStart={onFocus} onResizeStart={onFocus}
    onDragStop={(_event, position) => update(room.id, { x: position.x, y: position.y })}
    onResizeStop={(_event, _direction, element, _delta, position) => update(room.id, { width: Math.min(4000, element.offsetWidth), height: Math.min(3000, element.offsetHeight), x: Math.max(0, position.x), y: Math.max(0, position.y) })}
    data-room-id={room.id}
  >
    <div ref={setSurface} className="video-surface" tabIndex={0} role="group" aria-label={`${roomDisplayName(room)}的直播卡片`} onFocus={onFocus}>
      <header className="tile-heading tile-chrome tile-drag-handle"
        onPointerDown={event => gesture.onPointerDown(event, 'drag')} onPointerMove={gesture.onPointerMove}
        onPointerUp={gesture.onPointerUp} onPointerCancel={gesture.onPointerCancel} onLostPointerCapture={gesture.onLostPointerCapture}>
        <span className={`signal-dot ${phase === 'playing' ? 'live' : ''}`} />
        <div className="tile-identity"><strong title={roomDisplayName(room)}>{roomDisplayName(room)}</strong></div>
        <GripHorizontal className="grip-icon" size={16} />
        <IconButton label={`收起卡片 ${room.id}`} hint="收起卡片" hintDelayDuration={50} onClick={() => closeCard(room.id)}><PanelTopClose size={15} /></IconButton>
      </header>
      <video ref={video} muted={room.muted} playsInline disablePictureInPicture aria-label={`直播画面 ${room.id}`} />
      {phase !== 'playing' && <div className={`video-placeholder ${phase === 'error' ? 'has-error' : ''}`}>
        {phase === 'loading' ? <LoaderCircle size={24} className="spin" /> : phase === 'error' ? <Radio size={26} /> : <Pause size={26} />}
        <strong>{phase === 'loading' ? '正在连接直播流' : phase === 'paused' ? '已暂停 · 拉流已停止' : '暂时无法播放'}</strong>
        <p>{phase === 'loading' ? '只获取媒体，不加载直播间网页' : phase === 'paused' ? '点击下方播放按钮继续' : error}</p>
      </div>}
    <footer className="tile-controls tile-chrome" aria-label="播放控制">
      <IconButton label={paused ? `播放 ${room.id}` : `暂停 ${room.id}`} hint={paused ? '播放' : <><strong className="tooltip-title">暂停播放</strong><span className="tooltip-description">已用账号进入直播间时，暂停只停止视频加载，不会退出直播间。不看画面，也能继续“陪”着你喜欢的主播。</span></>} hintDelayDuration={50} onClick={() => pause(room.id, !paused)}>{paused ? <Play size={15} /> : <Pause size={15} />}</IconButton>
      <VolumeControl roomId={room.id} muted={room.muted} volume={room.volume} onMute={() => update(room.id, { muted: !room.muted })} onSolo={() => soloAudio(room.id)} onVolume={volume => update(room.id, { volume, muted: volume === 0 })} />
      <RoomEntryControl roomId={room.id} paused={paused} playbackPhase={phase} />
      <DanmakuControl roomId={room.id} roomName={roomDisplayName(room)} enabled={room.danmakuEnabled ?? false} paused={paused} surface={surface} onToggle={() => update(room.id, { danmakuEnabled: !room.danmakuEnabled })}
        style={danmakuStyle} commentPreferences={room.commentPreferences} onCommentPreferences={patch => update(room.id, { commentPreferences: { ...resolveCommentPreferences(room.commentPreferences), ...patch } })} />
      <AudienceControl roomId={room.id} roomName={roomDisplayName(room)} />
      <span className="control-spacer" />
      <QualityControl roomId={room.id} selectedQn={selectedQn} description={qualityFeedback(actualQuality, paused, pendingQuality?.label)} levels={levels} mediaInfo={mediaInfo?.qn === info?.currentQn ? mediaInfo?.data : undefined} actualLabel={actualQuality} snapshot={paused || phase === 'error'} onChange={qn => update(room.id, { quality: qn })} />
      <IconButton label={`重连 ${room.id}`} hint="重连" hintDelayDuration={50} onClick={() => { pause(room.id, false); setAttempt(value => value + 1) }}><RefreshCw size={14} /></IconButton>
      <IconButton label={`放大 ${room.id}`} hint={room.width < 600 ? '放大' : '还原'} hintDelayDuration={50} onClick={() => update(room.id, tileSize(room.width < 600 ? EXPANDED_TILE_WIDTH : DEFAULT_TILE_WIDTH))}><Maximize2 size={14} /></IconButton>
    </footer>
    </div>
    {avoidOverlap && <div className="tile-resize-handles" aria-hidden="true">{(['top', 'right', 'bottom', 'left', 'topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as GeometryIntent[]).map(direction => <span key={direction} className={`tile-resize-handle ${direction}`}
      onPointerDown={event => gesture.onPointerDown(event, direction)} onPointerMove={gesture.onPointerMove}
      onPointerUp={gesture.onPointerUp} onPointerCancel={gesture.onPointerCancel} onLostPointerCapture={gesture.onLostPointerCapture} />)}</div>}
    <div className="resize-corner" />
  </Rnd>
}
