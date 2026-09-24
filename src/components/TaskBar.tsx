import { dismissTask, useStore } from '../lib/store';

/** Прогресс обновления данных */
export function TaskBar() {
  const tasks = useStore(s => s.tasks);
  if (!tasks.length) return null;
  return (
    <div className="task-bar">
      {tasks.map(t => (
        <div key={t.id} className={`task ${t.status}`}>
          <div className="row between">
            <strong>
              {t.status === 'running' && <span className="spinner" />} {t.label}
            </strong>
            <span className="small">
              {t.done}/{t.total}
              {t.status !== 'running' && (
                <button className="icon-btn" onClick={() => dismissTask(t.id)}>
                  ✕
                </button>
              )}
            </span>
          </div>
          <div className="progress">
            <div style={{ width: `${t.total ? (t.done / t.total) * 100 : 0}%` }} />
          </div>
          {t.message && <div className="small task-msg">{t.message}</div>}
        </div>
      ))}
    </div>
  );
}
