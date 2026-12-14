import React, { useState } from 'react';
import { useApp, Empty, fmt, downloadBlob, safeName, profileLabel } from '../components/common';
import { SessionView } from './Compare';
import { referenceReportHTML, sessionReportHTML } from '../../report/report';
import { db } from '../../store/db';
import { fmtTime } from '../viz/draw';

export function Reports() {
  const { sessions, profiles, reload, toast } = useApp(); const [open, setOpen] = useState<string | null>(null); const [tab, setTab] = useState<'sessions' | 'profiles'>('sessions');
  const s = sessions.find(x => x.id === open);
  if (s) return <div className="page"><header className="page-head"><div><h1>Improvement Report</h1></div><div className="actions"><button className="btn" onClick={() => setOpen(null)}>← All reports</button></div></header><SessionView session={s} /></div>;
  return (
    <div className="page">
      <header className="page-head"><div><h1>Improvement Reports</h1><p className="sub">Every training session and comparison is kept on this device. Export any of them as a self-contained HTML report (printable to PDF) or as JSON.</p></div></header>
      <div className="seg tabs"><button className={tab === 'sessions' ? 'on' : ''} onClick={() => setTab('sessions')}>Session reports ({sessions.length})</button><button className={tab === 'profiles' ? 'on' : ''} onClick={() => setTab('profiles')}>Voice profile reports ({profiles.length})</button></div>
      {tab === 'sessions' ? (sessions.length === 0 ? <Empty title="No sessions yet">Record a take in Live Training or run a comparison in the Studio.</Empty> :
        <div className="table-wrap card"><table><thead><tr><th>Date</th><th>Reference</th><th>Section</th><th>Contour diff.</th><th>r</th><th>Top recommendation</th><th></th></tr></thead><tbody>
          {sessions.map(x => { const ref = profiles.find(p => p.id === x.refId), user = profiles.find(p => p.id === x.userId); const top = x.coach.recommendations.find(r => r.severity !== 'info');
            return <tr key={x.id}><td>{new Date(x.createdAt).toLocaleString()}</td><td>{x.refName || x.refTitle}</td><td>{x.section ? `${fmtTime(x.section.start)}–${fmtTime(x.section.end)}` : 'all'}</td><td>{fmt(x.comparison.relative.maeCents)}¢</td><td>{fmt(x.comparison.relative.correlation, 2)}</td><td className="small">{top ? `${top.category}: ${top.target}` : 'No issues flagged'}</td>
              <td className="nowrap"><button className="btn xs primary" onClick={() => setOpen(x.id)}>Open</button> <button className="btn xs" disabled={!ref || !user} onClick={() => ref && user && downloadBlob(new Blob([sessionReportHTML(x, ref, user)], { type: 'text/html' }), `${safeName(`Session report ${x.refName || x.refTitle} ${new Date(x.createdAt).toISOString().slice(0, 10)}`)}.html`)}>Export</button> <button className="btn xs ghost danger" onClick={async () => { if (confirm('Delete this session report? Recordings are kept.')) { await db.del('sessions', x.id); await reload(); toast('Session deleted'); } }}>Delete</button></td></tr>; })}
        </tbody></table></div>) :
        (profiles.length === 0 ? <Empty title="No profiles yet" /> :
          <div className="table-wrap card"><table><thead><tr><th>Profile</th><th>Type</th><th>Duration</th><th>Median</th><th>Quality</th><th></th></tr></thead><tbody>
            {profiles.map(p => <tr key={p.id}><td>{profileLabel(p)}</td><td>{p.kind === 'reference' ? 'Reference' : 'My recording'}</td><td>{fmtTime(p.analysis.source.durationSec)}</td><td>{fmt(p.analysis.pitch.median)} Hz</td><td>{p.analysis.quality.rating}</td>
              <td><button className="btn xs" onClick={() => downloadBlob(new Blob([referenceReportHTML(p)], { type: 'text/html' }), `${safeName(profileLabel(p))} voice profile.html`)}>Export report</button></td></tr>)}
          </tbody></table></div>)}
    </div>
  );
}
