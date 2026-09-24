import { useSyncExternalStore } from 'react';
import { onRoomStatus, roomStatus } from '../lib/room';

/** Состояние живой комнаты драфта: онлайн и сколько человек сейчас смотрят драфт */
export function RoomBadge() {
  const st = useSyncExternalStore(onRoomStatus, roomStatus);
  if (st.state === 'off') return null;
  const text =
    st.state === 'live'
      ? `Live · ${st.peers} ${plural(st.peers)} на сайте${st.helpers ? ' · помощник на ПК' : ''}`
      : st.state === 'connecting'
        ? 'Подключение…'
        : 'Нет связи — переподключаюсь';
  return (
    <span className={`room-badge ${st.state}`} title="Драфт обновляется у всех на сайте мгновенно">
      <span className="dot" /> {text}
    </span>
  );
}

function plural(n: number) {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return 'человек';
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return 'человека';
  return 'человек';
}
