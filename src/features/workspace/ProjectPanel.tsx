import { useEffect, useRef, useState } from 'react';
import { FolderGit2, RefreshCw, Search, X } from 'lucide-react';
import type { ProjectStatus } from '../../server/projectStatus';
import './projectPanel.css';

type Props = {name?: string; diagnostics: string[]; modelStatus?: string; persistence: string};

export function ProjectPanel({name, diagnostics, modelStatus, persistence}: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [tab, select] = useState('Overview');
  const [open, setOpen] = useState(false);
  const [refresh, reload] = useState(0);
  const [status, setStatus] = useState<ProjectStatus>();
  const [error, setError] = useState(false);
  const [search, setSearch] = useState('');
  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    setError(false);
    setStatus(undefined);
    void fetch('/api/modeling/workspaces/project?view=status', {signal: controller.signal, cache: 'no-store'})
      .then(async response => {
        if (!response.ok) throw Error();
        const snapshot: ProjectStatus = await response.json();
        if (!controller.signal.aborted) setStatus(snapshot);
      }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [open, refresh, persistence]);

  const impact = status?.impact;
  const query = search.trim().toLowerCase();
  const rows = impact?.status === 'Current' ? impact.rows.filter(item =>
    [item.id, item.name, item.context, item.kind, item.status, item.fields?.map(f => f.name)].join(' ').toLowerCase().includes(query)) : [];
  return (
    <>
      <button type="button" title="Project status" aria-label="Project status" aria-haspopup="dialog"
        onClick={() => { setOpen(true); dialog.current?.showModal(); }}>
        <FolderGit2 size={16} /><span>source.medol</span>
      </button>
      <dialog className="project-panel" ref={dialog} aria-label="Project status"
        onClose={() => { setOpen(false); setStatus(undefined); setSearch(''); }}>
        <header>
          <strong>{name ?? 'Project'}</strong>
          <button type="button" title="Refresh project status" aria-label="Refresh project status" onClick={() => reload(n => n + 1)}><RefreshCw size={16} /></button>
          <button type="button" title="Close" aria-label="Close" onClick={() => dialog.current?.close()}><X size={18} /></button>
        </header>
        <nav aria-label="Project views">
          {['Overview', 'Model impact', 'Diagnostics'].map(label =>
            <button key={label} type="button" aria-pressed={tab === label} onClick={() => select(label)}>
              {label}{label === 'Diagnostics' && diagnostics.length ? ' (' + diagnostics.length + ')' : ''}
            </button>)}
        </nav>
        <section>
          {tab === 'Diagnostics' ? <>
            <h3>Editor · {modelStatus}</h3>
            <ol>{diagnostics.map((message, index) => <li key={index}>{message}</li>)}</ol>
          </> : error ? <p role="alert">Cannot read project metadata.</p> : !status ? <p role="status">Loading…</p> : <>
            {persistence !== 'Saved' && <p className="project-notice">Disk snapshot · Editor: {persistence}</p>}
            {tab === 'Overview' ? <>
              {status.review && <p className="project-notice">{status.review.kind} review · {status.review.pending} pending of {status.review.total}</p>}
              <dl>
                <dt>Editor</dt><dd>{modelStatus} · {persistence}</dd>
                <dt>Source</dt><dd>source.medol <code>{status.revision?.slice(0, 12) ?? 'Missing'}</code></dd>
                <dt>Export</dt><dd data-state={status.exported}>{status.exported}</dd>
                <dt>Generator</dt><dd>{status.generator ?? (status.locked ? 'Locked' : 'Not locked')}</dd>
              </dl>
              <h3>Generation baselines</h3>
              {status.targets.length ? <table>
                <thead><tr><th>Target</th><th>Inputs</th><th>Files</th><th>Kept</th></tr></thead>
                <tbody>{status.targets.map(t => <tr key={t.target}><td>{t.target}</td>
                  <td data-state={t.status}>{t.status}</td><td>{t.count ?? '-'}</td><td>{t.kept ?? '-'}</td></tr>)}</tbody>
              </table> : <p>No generation baselines</p>}
            </> : impact?.status === 'Current' ? <>
              <h3>{impact.direct} direct · {impact.downstream} downstream · {impact.unresolved} unresolved</h3>
              <p>Base <code>{impact.before.slice(0, 12)}</code>{impact.exporterChanged && ' · Exporter changed'}</p>
              <label><Search size={15} /><input type="search" placeholder="Filter by context, element or ID" aria-label="Filter changes"
                value={search} onChange={event => setSearch(event.target.value)} /></label>
              {rows.length === 0 && <p>{query ? 'No matches' : 'No element changes'}</p>}
              {rows.map(row => <article key={row.id}>
                <small>{row.status} · {row.kind}{row.review && ' · Compatibility review'}</small>
                <strong>{row.context && row.context !== row.name ? row.context + ' / ' : ''}{row.name}</strong>
                <code>{row.path?.join(' → ') ?? row.properties?.join(', ') ?? row.id}</code>
                {row.fields?.map((field, index) => <code key={index}>
                  {field.status} {field.name}: {field.from ?? '-'} → {field.to ?? '-'}{field.changed && ' (' + field.changed + ')'}
                </code>)}
              </article>)}
            </> : <p>Model impact · {impact?.status}</p>}
          </>}
        </section>
      </dialog>
    </>
  );
}
