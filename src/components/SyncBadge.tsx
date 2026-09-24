import { useSyncExternalStore } from 'react';
import { onSyncStatus, pull, syncStatus } from '../lib/sync';

/** Состояние синхронизации в шапке */
export function SyncBadge() {
  const st = useSyncExternalStore(onSyncStatus, syncStatus);
  if (st.state === 'off') return null;
  const text = st.state === 'ok' ? 'Синхронизировано' : st.state === 'syncing' ? 'Синхронизация…' : 'Нет синхронизации';
  return (
    <button
      className={`sync-badge ${st.state}`}
      title={st.message ?? (st.at ? new Date(st.at).toLocaleTimeString('ru-RU') : '')}
      onClick={() => pull()}
    >
      <span className="dot" /> <span className="sync-text">{text}</span>
    </button>
  );
}
