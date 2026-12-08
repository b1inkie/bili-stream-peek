import type { RoomPresenceStatus } from '../../shared/live-status'

/** 沿用Lucide UserRoundCheck的人像轮廓，将右下角勾替换为当前播放状态。 */
export function RoomPresenceIcon({ status, size = 16 }: { status: RoomPresenceStatus; size?: number }) {
  return <svg className={`room-presence-icon ${status}`} xmlns="http://www.w3.org/2000/svg" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M2 21a8 8 0 0 1 13.292-6" /><circle cx={10} cy={8} r={5} />
    {status === 'entered-playing' ? <path className="presence-play" d="m17 15.5 5 3-5 3z" fill="currentColor" strokeWidth={1.2} />
      : status === 'entered-paused' ? <path className="presence-pause" d="M17 16v5m4-5v5" strokeWidth={2.4} />
        : <circle className="presence-idle" cx={19} cy={18.5} r={3} strokeDasharray="1 2" />}
  </svg>
}
