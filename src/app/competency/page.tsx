'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { Avatar, Badge, Drawer, EmptyState, ErrorBox, Loading, Modal, useToast } from '@/components/ui';
import { useUser } from '@/components/UserProvider';
import { api, qs } from '@/lib/client';
import { cn, fmtDateShort, fmtRelative, ymd } from '@/lib/format';

const CATEGORIES = ['technical', 'behavioral', 'leadership', 'domain'];
const FAMILIES = ['all', 'engineering', 'sales', 'people', 'finance', 'product', 'it', 'leadership'];
const REVIEW_TYPES = [
  { value: 'annual', label: 'Annual' },
  { value: 'mid_year', label: 'Mid-year' },
  { value: 'probation', label: 'Probation' },
  { value: 'ojt_review', label: 'OJT review' },
  { value: 'quarterly', label: 'Quarterly' },
];
const STATUS_TONE: Record<string, any> = { draft: 'gray', self_submitted: 'blue', manager_reviewed: 'amber', finalized: 'green' };
const STATUS_LABEL: Record<string, string> = { draft: 'Draft', self_submitted: 'Self submitted', manager_reviewed: 'Manager reviewed', finalized: 'Finalized' };
const CAT_TONE: Record<string, any> = { technical: 'blue', behavioral: 'teal', leadership: 'purple', domain: 'amber' };
const RATING_LABELS: Record<number, string> = { 1: 'Needs Improvement', 2: 'Developing', 3: 'Proficient', 4: 'Strong', 5: 'Outstanding' };

function levelTone(level?: string | null): any {
  if (!level) return 'gray';
  if (level === 'Outstanding') return 'purple';
  if (level === 'Strong') return 'green';
  if (level === 'Proficient') return 'blue';
  if (level === 'Developing') return 'amber';
  return 'red';
}
function ratingColor(r: number | null) {
  if (r === null) return 'var(--ink-400)';
  if (r >= 4) return 'var(--green-600)';
  if (r >= 3) return 'var(--blue-600)';
  if (r >= 2) return 'var(--amber-700)';
  return 'var(--red-600)';
}
function ratingLabel(n: number) {
  return RATING_LABELS[Math.round(n)] || `${n}`;
}

export default function CompetencyPage() {
  const { email, users } = useUser();
  const toast = useToast();
  const [tab, setTab] = useState<'competencies' | 'assessments' | 'profile'>('competencies');
  const [summary, setSummary] = useState<any>(null);
  const [competencies, setCompetencies] = useState<any[]>([]);
  const [assessments, setAssessments] = useState<any[]>([]);
  const [courses, setCourses] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [cFilters, setCFilters] = useState({ category: '', jobFamily: '', status: '' });
  const [cQ, setCQ] = useState('');
  const [aFilters, setAFilters] = useState({ status: '', period: '', department: '' });
  const [aQ, setAQ] = useState('');
  const [assessmentId, setAssessmentId] = useState<number | null>(null);
  const [assessment, setAssessment] = useState<any>(null);
  const [profileEmail, setProfileEmail] = useState('lucas.meyer@acme.com');
  const [profile, setProfile] = useState<any>(null);
  const [profileLoading, setProfileLoading] = useState(false);
  const [compModal, setCompModal] = useState<any | null>(null);
  const [newModal, setNewModal] = useState(false);
  const [editId, setEditId] = useState<number | null>(null);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      api('/api/competency/summary'),
      api(`/api/competency/competencies${qs({ ...cFilters, q: cQ })}`),
      api(`/api/competency/assessments${qs({ ...aFilters, q: aQ, limit: 200 })}`),
      api('/api/training/courses').catch(() => []),
    ]).then(([s, c, a, tr]) => { if (!cancelled) { setSummary(s); setCompetencies(c); setAssessments(a); setCourses(Array.isArray(tr) ? tr : []); setError(null); } })
      .catch((e) => { if (!cancelled) setError(e.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [cFilters, cQ, aFilters, aQ, tick]);

  useEffect(() => {
    if (assessmentId == null) { setAssessment(null); return; }
    let cancelled = false;
    api(`/api/competency/assessments/${assessmentId}`).then((a) => { if (!cancelled) setAssessment(a); }).catch((e) => { if (!cancelled) toast.push(e.message, 'error'); });
    return () => { cancelled = true; };
  }, [assessmentId, tick, toast]);

  useEffect(() => {
    if (tab !== 'profile' || !profileEmail) return;
    let cancelled = false;
    setProfileLoading(true);
    api(`/api/competency/employees/${encodeURIComponent(profileEmail)}/profile`)
      .then((p) => { if (!cancelled) setProfile(p); })
      .catch((e) => { if (!cancelled) { toast.push(e.message, 'error'); setProfile(null); } })
      .finally(() => { if (!cancelled) setProfileLoading(false); });
    return () => { cancelled = true; };
  }, [tab, profileEmail, tick, toast]);

  async function deleteAssessment(a: any) {
    if (!window.confirm(`Delete draft assessment for ${a.employeeName} (${a.period})?`)) return;
    try {
      await api(`/api/competency/assessments/${a.id}`, { method: 'DELETE' });
      toast.push('Draft assessment deleted', 'success');
      setAssessmentId(null);
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  const periods = useMemo(() => [...new Set(assessments.map((a) => a.period))].sort().reverse(), [assessments]);
  const departments = useMemo(() => [...new Set(users.map((u: any) => u.department).filter(Boolean))].sort(), [users]);

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title"><span className="service-icon" style={{ background: '#7c3aed', width: 30, height: 30, borderRadius: 8 }}><Icon name="target" size={16} /></span> Employee Competency</div>
          <div className="page-subtitle">Skills framework and assessment workflow on the shared employee directory: <b>self-assessment → manager review → calibration &amp; finalization</b> on a 1–5 scale. Weighted scores, gap analysis against target levels, recommended training courses and per-employee development profiles.</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={refresh}><Icon name="refresh" /> Refresh</button>
          <button className="btn" onClick={() => setCompModal({ mode: 'create' })}><Icon name="plus" /> New competency</button>
          <button className="btn btn-primary" onClick={() => setNewModal(true)} disabled={!users.length}><Icon name="plus" /> New assessment</button>
        </div>
      </div>

      {error && <div className="mb-12"><ErrorBox message={error} /></div>}

      {summary && (
        <div className="dash-grid mb-12" style={{ gridTemplateColumns: '1fr 1fr' }}>
          <div className="card"><div className="card-body">
            <div className="stat-tiles" style={{ gridTemplateColumns: 'repeat(2, 1fr)' }}>
              <div className="stat-tile"><div className="v">{summary.competencies.active} <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-500)' }}>/ {summary.competencies.total} skills</span></div><div className="l">Active competencies</div></div>
              <div className="stat-tile"><div className="v">{summary.assessments.finalized}<span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-500)' }}> / {summary.assessments.total}</span></div><div className="l">Finalized assessments · {summary.assessments.draft} draft · {summary.assessments.selfSubmitted} self · {summary.assessments.managerReviewed} mgr</div></div>
              <div className="stat-tile"><div className="v">{summary.assessments.avgOverallScore ?? '—'} <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-500)' }}>/ 5</span></div><div className="l">Average finalized score · {summary.assessments.meetsOrExceeds} at Strong or above</div></div>
              <div className="stat-tile"><div className="v">{summary.assessments.overallLevel ?? '—'}</div><div className="l">Latest finalized level</div></div>
            </div>
          </div></div>
          <div className="card">
            <div className="card-header"><div className="card-title"><Icon name="alert" size={15} style={{ color: '#b45309' }} /> Most common skill gaps</div><span className="tiny muted">from finalized assessments</span></div>
            <div className="card-body flush">
              {(summary.topGaps || []).length === 0 ? <div className="small muted" style={{ padding: 12 }}>No gaps recorded yet.</div> : (summary.topGaps || []).map((g: any) => (
                <div key={g.competencyId} className="dash-item" style={{ alignItems: 'center' }}>
                  <span className="id-chip">{g.code}</span>
                  <div className="grow"><div className="strong" style={{ fontSize: 13 }}>{g.name}</div><div className="tiny muted">avg gap {g.avgGap} below target</div></div>
                  <Badge tone="red">{g.gapCount} employee{g.gapCount === 1 ? '' : 's'}</Badge>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="tabs">
        <button className={cn('tab', tab === 'competencies' && 'active')} onClick={() => setTab('competencies')}><Icon name="target" size={14} /> Competencies <span className="count">{competencies.length}</span></button>
        <button className={cn('tab', tab === 'assessments' && 'active')} onClick={() => setTab('assessments')}><Icon name="list" size={14} /> Assessments <span className="count">{assessments.length}</span></button>
        <button className={cn('tab', tab === 'profile' && 'active')} onClick={() => setTab('profile')}><Icon name="users" size={14} /> Employee profile</button>
      </div>

      {tab === 'competencies' && (
        <>
          <div className="card mb-12"><div className="card-body" style={{ padding: '10px 12px' }}>
            <div className="toolbar">
              <div className="search-box" style={{ width: 240 }}><Icon name="search" /><input className="input input-sm" placeholder="Search competencies…" value={cQ} onChange={(e) => setCQ(e.target.value)} /></div>
              <select className="select input-sm" style={{ width: 150 }} value={cFilters.category} onChange={(e) => setCFilters({ ...cFilters, category: e.target.value })}>
                <option value="">All categories</option>{CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select className="select input-sm" style={{ width: 160 }} value={cFilters.jobFamily} onChange={(e) => setCFilters({ ...cFilters, jobFamily: e.target.value })}>
                <option value="">All job families</option>{FAMILIES.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
              <select className="select input-sm" style={{ width: 130 }} value={cFilters.status} onChange={(e) => setCFilters({ ...cFilters, status: e.target.value })}>
                <option value="">Any status</option><option value="active">Active</option><option value="archived">Archived</option>
              </select>
              {(cFilters.category || cFilters.jobFamily || cFilters.status || cQ) && <button className="btn btn-sm btn-ghost" onClick={() => { setCFilters({ category: '', jobFamily: '', status: '' }); setCQ(''); }}><Icon name="close" /> Clear</button>}
              <span className="spacer" />
              <span className="tiny muted">Ratings are 1–5 · target level is the expected proficiency for the role</span>
            </div>
          </div></div>
          <div className="card">
            {loading && !summary ? <Loading /> : competencies.length === 0 ? <EmptyState icon="target" title="No competencies match" hint="Adjust the filters or create a new competency." /> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Competency</th><th>Category</th><th>Job family</th><th className="num">Target</th><th className="num">Weight</th><th>Recommended training</th><th className="num">Used in</th><th>Status</th><th /></tr></thead>
                  <tbody>
                    {competencies.map((c) => (
                      <tr key={c.id}>
                        <td><span className="id-chip" style={{ marginRight: 7 }}>{c.code}</span><span className="cell-main">{c.name}</span><div className="cell-sub">{c.description?.slice(0, 120)}{c.description?.length > 120 ? '…' : ''}</div></td>
                        <td><Badge tone={CAT_TONE[c.category]}>{c.category}</Badge></td>
                        <td className="small">{c.jobFamily}</td>
                        <td className="num small"><b>{c.targetLevel}</b>/5 <span className="tiny muted">{ratingLabel(c.targetLevel)}</span></td>
                        <td className="num small">{c.weight}×</td>
                        <td>{(c.courseCodes || []).length === 0 ? <span className="tiny muted">—</span> : (c.courseCodes || []).map((code: string) => <span key={code} className="id-chip" style={{ marginRight: 4 }}>{code}</span>)}</td>
                        <td className="num small">{c.assessmentsCount}</td>
                        <td><Badge tone={c.status === 'active' ? 'green' : 'gray'} dot>{c.status}</Badge></td>
                        <td><button className="btn btn-sm" onClick={() => setCompModal({ mode: 'edit', comp: c })}><Icon name="edit" /> Edit</button></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'assessments' && (
        <>
          <div className="card mb-12"><div className="card-body" style={{ padding: '10px 12px' }}>
            <div className="toolbar">
              <div className="search-box" style={{ width: 240 }}><Icon name="search" /><input className="input input-sm" placeholder="Search employee or period…" value={aQ} onChange={(e) => setAQ(e.target.value)} /></div>
              <select className="select input-sm" style={{ width: 180 }} value={aFilters.status} onChange={(e) => setAFilters({ ...aFilters, status: e.target.value })}>
                <option value="">Any status</option>{Object.keys(STATUS_LABEL).map((s) => <option key={s} value={s}>{STATUS_LABEL[s]}</option>)}
              </select>
              <select className="select input-sm" style={{ width: 130 }} value={aFilters.period} onChange={(e) => setAFilters({ ...aFilters, period: e.target.value })}>
                <option value="">All periods</option>{periods.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <select className="select input-sm" style={{ width: 180 }} value={aFilters.department} onChange={(e) => setAFilters({ ...aFilters, department: e.target.value })}>
                <option value="">All departments</option>{departments.map((d) => <option key={d as string} value={d as string}>{d}</option>)}
              </select>
              {(aFilters.status || aFilters.period || aFilters.department || aQ) && <button className="btn btn-sm btn-ghost" onClick={() => { setAFilters({ status: '', period: '', department: '' }); setAQ(''); }}><Icon name="close" /> Clear</button>}
              <span className="spacer" />
              {loading && <span className="spinner" />}
            </div>
          </div></div>
          <div className="card">
            {assessments.length === 0 ? <EmptyState icon="list" title="No assessments match" hint="Create an assessment to start a review cycle." action={<button className="btn btn-primary" onClick={() => setNewModal(true)}><Icon name="plus" /> New assessment</button>} /> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Employee</th><th>Period</th><th>Review type</th><th>Reviewer</th><th>Progress</th><th className="num">Score</th><th>Level</th><th>Status</th><th>Due</th></tr></thead>
                  <tbody>
                    {assessments.map((a) => (
                      <tr key={a.id} className="clickable" onClick={() => setAssessmentId(a.id)}>
                        <td><div className="row" style={{ gap: 8 }}><Avatar name={a.employeeName} size="sm" color={a.employeeAvatarColor} /><div><div className="cell-main">{a.employeeName}</div><div className="cell-sub">{a.employeeJobTitle} · {a.employeeDepartment || '—'}</div></div></div></td>
                        <td><span className="pill">{a.period}</span></td>
                        <td className="small">{REVIEW_TYPES.find((r) => r.value === a.reviewType)?.label || a.reviewType}</td>
                        <td className="small">{a.reviewerName}</td>
                        <td className="small nowrap">{a.selfRated}/{a.itemCount} self · {a.managerRated}/{a.itemCount} mgr</td>
                        <td className="num strong">{a.overallScore ?? '—'}{a.overallScore != null && <span className="tiny muted">/5</span>}</td>
                        <td>{a.overallLevel ? <Badge tone={levelTone(a.overallLevel)}>{a.overallLevel}</Badge> : <span className="tiny muted">—</span>}</td>
                        <td><Badge tone={STATUS_TONE[a.status]} dot>{STATUS_LABEL[a.status]}</Badge></td>
                        <td className="small nowrap">{a.dueDate ? fmtDateShort(a.dueDate) : '—'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'profile' && (
        <div className="col gap-16">
          <div className="card"><div className="card-body" style={{ padding: '10px 12px' }}>
            <div className="toolbar">
              <span className="small strong">Employee:</span>
              <select className="select input-sm" style={{ width: 360 }} value={profileEmail} onChange={(e) => setProfileEmail(e.target.value)}>
                {users.map((u: any) => <option key={u.email} value={u.email}>{u.name} — {u.jobTitle} · {u.department}</option>)}
              </select>
              {profileLoading && <span className="spinner" />}
            </div>
          </div></div>
          {profile && (
            <>
              <div className="card"><div className="card-body">
                <div className="row wrap" style={{ gap: 14 }}>
                  <Avatar name={profile.user.name} color={profile.user.avatarColor} size="lg" />
                  <div className="grow">
                    <div className="strong" style={{ fontSize: 16 }}>{profile.user.name}</div>
                    <div className="small muted">{profile.user.jobTitle} · {profile.user.department} · {profile.user.email}</div>
                    <div className="tiny muted">Manager: {profile.user.managerEmail || '—'}</div>
                  </div>
                  {profile.latestAssessment && (
                    <div className="row wrap" style={{ gap: 10 }}>
                      <div className="stat-tile" style={{ minWidth: 110 }}><div className="v">{profile.latestAssessment.overallScore}<span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-500)' }}>/5</span></div><div className="l">Latest score ({profile.latestAssessment.period})</div></div>
                      <div className="stat-tile" style={{ minWidth: 130 }}><div className="v" style={{ fontSize: 16, paddingTop: 5 }}><Badge tone={levelTone(profile.latestAssessment.overallLevel)}>{profile.latestAssessment.overallLevel}</Badge></div><div className="l">Overall level</div></div>
                    </div>
                  )}
                </div>
              </div></div>

              {!profile.latestAssessment ? <div className="card"><EmptyState icon="target" title="No finalized assessment yet" hint="Finalize an assessment to build this employee's skill profile." /></div> : (
                <div className="dash-grid" style={{ gridTemplateColumns: '1.4fr 1fr' }}>
                  <div className="card">
                    <div className="card-header"><div className="card-title"><Icon name="target" size={15} /> Skill profile — {profile.latestAssessment.period}</div><Badge tone={levelTone(profile.latestAssessment.overallLevel)}>{profile.latestAssessment.overallLevel}</Badge></div>
                    <div className="card-body">
                      {profile.skillProfile.map((s: any) => (
                        <div key={s.code} style={{ marginBottom: 10 }}>
                          <div className="row-between" style={{ gap: 8 }}>
                            <div className="row wrap" style={{ gap: 6 }}>
                              <span className="id-chip">{s.code}</span>
                              <span className="small strong">{s.name}</span>
                              {s.finalRating < s.targetLevel && <Badge tone="red">below target</Badge>}
                            </div>
                            <div className="small nowrap"><b style={{ color: ratingColor(s.finalRating) }}>{s.finalRating}</b> <span className="muted">/ target {s.targetLevel}</span></div>
                          </div>
                          <div style={{ position: 'relative', height: 8, background: '#eef1f4', borderRadius: 4, marginTop: 5 }}>
                            <div style={{ width: `${(s.finalRating / 5) * 100}%`, height: '100%', background: ratingColor(s.finalRating), borderRadius: 4 }} />
                            <div title={`Target level ${s.targetLevel}`} style={{ position: 'absolute', top: -2, left: `calc(${(s.targetLevel / 5) * 100}% - 1px)`, width: 2, height: 12, background: 'var(--ink-700)' }} />
                          </div>
                          <div className="tiny muted mt-4">Self {s.selfRating ?? '—'} · Manager {s.managerRating ?? '—'} · Final {s.finalRating ?? '—'} {s.gap !== null && s.gap < 0 ? `· gap ${s.gap}` : ''}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="col gap-16">
                    <div className="card">
                      <div className="card-header"><div className="card-title"><Icon name="award" size={15} style={{ color: '#b45309' }} /> Recommended training</div></div>
                      <div className="card-body flush">
                        {(profile.recommendedCourses || []).length === 0 ? <div className="small muted" style={{ padding: 12 }}>No training recommendations — all competencies meet target.</div> : profile.recommendedCourses.map((c: any) => (
                          <div key={c.code} className="dash-item" style={{ alignItems: 'center' }}>
                            <span className="id-chip">{c.code}</span>
                            <div className="grow"><div className="strong" style={{ fontSize: 13 }}>{c.title}</div><div className="tiny muted">{c.audience} · {c.category} · {c.durationHours}h</div></div>
                          </div>
                        ))}
                      </div>
                    </div>
                    <div className="card">
                      <div className="card-header"><div className="card-title"><Icon name="doc" size={15} /> Latest review notes</div></div>
                      <div className="card-body">
                        <dl className="kv">
                          <dt>Strengths</dt><dd>{profile.latestAssessment.strengths || '—'}</dd>
                          <dt>Gaps</dt><dd>{profile.latestAssessment.gaps || '—'}</dd>
                          <dt>Development plan</dt><dd>{profile.latestAssessment.developmentPlan || '—'}</dd>
                        </dl>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              <div className="card">
                <div className="card-header"><div className="card-title"><Icon name="list" size={15} /> Assessment history ({profile.assessments.length})</div></div>
                <div className="card-body flush">
                  {profile.assessments.map((a: any) => (
                    <div key={a.id} className="dash-item clickable" style={{ alignItems: 'center', cursor: 'pointer' }} onClick={() => setAssessmentId(a.id)}>
                      <span className="pill">{a.period}</span>
                      <div className="grow"><div className="strong" style={{ fontSize: 13 }}>{REVIEW_TYPES.find((r) => r.value === a.reviewType)?.label || a.reviewType} · reviewer {a.reviewerName}</div><div className="tiny muted">Updated {fmtRelative(a.updatedAt || a.finalizedAt)}</div></div>
                      {a.overallScore != null ? <Badge tone={levelTone(a.overallLevel)}>{a.overallScore} · {a.overallLevel}</Badge> : <span className="tiny muted">not scored</span>}
                      <Badge tone={STATUS_TONE[a.status]} dot>{STATUS_LABEL[a.status]}</Badge>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      )}

      {/* ── Assessment drawer ── */}
      {assessmentId != null && (
        <Drawer
          onClose={() => setAssessmentId(null)}
          header={assessment ? (
            <div className="grow">
              <div className="row wrap mb-8" style={{ gap: 6 }}>
                <span className="pill">{assessment.period}</span>
                <Badge tone={STATUS_TONE[assessment.status]} dot>{STATUS_LABEL[assessment.status]}</Badge>
                <Badge outline>{REVIEW_TYPES.find((r) => r.value === assessment.reviewType)?.label || assessment.reviewType}</Badge>
                {assessment.overallScore != null && <Badge tone={levelTone(assessment.overallLevel)}>{assessment.overallScore}/5 · {assessment.overallLevel}</Badge>}
              </div>
              <div style={{ fontSize: 18, fontWeight: 700, lineHeight: 1.3 }}>{assessment.employee.name}</div>
              <div className="small muted mt-4">{assessment.employee.jobTitle} · {assessment.employee.department} · reviewer {assessment.reviewer.name}</div>
            </div>
          ) : <div className="strong">Loading…</div>}
          footer={assessment ? (
            <>
              {assessment.status === 'draft' && <button className="btn btn-danger" onClick={() => deleteAssessment(assessment)}><Icon name="trash" /> Delete draft</button>}
              <span className="spacer" />
              <button className="btn" onClick={() => setAssessmentId(null)}>Close</button>
            </>
          ) : undefined}
        >
          {!assessment ? <Loading /> : (
            <div className="col gap-16">
              <WorkflowSteps status={assessment.status} />

              {assessment.status === 'finalized' && (
                <div className="card"><div className="card-body">
                  <div className="row wrap" style={{ gap: 12 }}>
                    <div className="stat-tile" style={{ minWidth: 120 }}><div className="v">{assessment.overallScore}<span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-500)' }}>/5</span></div><div className="l">Weighted overall score</div></div>
                    <div className="stat-tile" style={{ minWidth: 140 }}><div className="v" style={{ fontSize: 16, paddingTop: 5 }}><Badge tone={levelTone(assessment.overallLevel)}>{assessment.overallLevel}</Badge></div><div className="l">Level label</div></div>
                    <div className="grow">
                      <dl className="kv" style={{ gridTemplateColumns: '110px 1fr' }}>
                        <dt>Finalized</dt><dd>{assessment.finalizedAt ? fmtDateShort(assessment.finalizedAt) : '—'} by {assessment.finalizedByName || assessment.finalizedBy || '—'}</dd>
                        <dt>Strengths</dt><dd>{assessment.strengths || '—'}</dd>
                        <dt>Gaps</dt><dd>{assessment.gaps || '—'}</dd>
                        <dt>Development plan</dt><dd>{assessment.developmentPlan || '—'}</dd>
                        {assessment.selfComment && <><dt>Self comment</dt><dd>{assessment.selfComment}</dd></>}
                        {assessment.reviewerComment && <><dt>Reviewer comment</dt><dd>{assessment.reviewerComment}</dd></>}
                      </dl>
                    </div>
                  </div>
                </div></div>
              )}

              {assessment.status === 'draft' && (
                <SelfForm assessment={assessment} actor={email} onDone={(msg: string) => { toast.push(msg, 'success'); refresh(); }} />
              )}
              {assessment.status === 'self_submitted' && (
                <ManagerForm assessment={assessment} actor={email} onDone={(msg: string) => { toast.push(msg, 'success'); refresh(); }} />
              )}
              {assessment.status === 'manager_reviewed' && (
                <FinalizeForm assessment={assessment} actor={email} onDone={(msg: string) => { toast.push(msg, 'success'); refresh(); }} />
              )}

              <ItemsTable items={assessment.items} status={assessment.status} />

              {(assessment.recommendedCourses || []).length > 0 && (
                <div className="card">
                  <div className="card-header"><div className="card-title"><Icon name="award" size={15} style={{ color: '#b45309' }} /> Recommended training for gaps</div></div>
                  <div className="card-body flush">
                    {assessment.recommendedCourses.map((c: any) => (
                      <div key={c.code} className="dash-item" style={{ alignItems: 'center' }}>
                        <span className="id-chip">{c.code}</span>
                        <div className="grow"><div className="strong" style={{ fontSize: 13 }}>{c.title}</div><div className="tiny muted">{c.audience} · {c.category} · {c.durationHours}h</div></div>
                      </div>
                    ))}
                    <div className="tiny muted" style={{ padding: '8px 12px' }}>
                      From: {(assessment.recommendationReasons || []).map((r: any) => `${r.competencyCode} (${r.finalRating}/${r.targetLevel})`).join(', ')}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )}
        </Drawer>
      )}

      {compModal && <CompetencyModal {...compModal} courses={courses} onClose={() => setCompModal(null)} onSaved={(msg: string) => { setCompModal(null); toast.push(msg, 'success'); refresh(); }} />}
      {newModal && <NewAssessmentModal users={users} departments={departments} email={email} onClose={() => setNewModal(false)} onSaved={(a: any) => { setNewModal(false); toast.push(`Assessment created for ${a.employee.name} (${a.period})`, 'success'); refresh(); setAssessmentId(a.id); }} />}
    </div>
  );
}

/* ───────────────────────────── Workflow steps ───────────────────────────── */

function WorkflowSteps({ status }: { status: string }) {
  const steps = [
    { key: 'draft', label: 'Draft', desc: 'Employee self-assessment' },
    { key: 'self_submitted', label: 'Manager review', desc: 'Rate & comment' },
    { key: 'manager_reviewed', label: 'Finalize', desc: 'Calibrate & score' },
    { key: 'finalized', label: 'Finalized', desc: 'Profile & courses' },
  ];
  const order = ['draft', 'self_submitted', 'manager_reviewed', 'finalized'];
  const current = order.indexOf(status);
  return (
    <div className="row wrap" style={{ gap: 6 }}>
      {steps.map((s, i) => {
        const done = i < current;
        const active = i === current;
        return (
          <div key={s.key} className="card" style={{ flex: 1, minWidth: 130, borderColor: active ? 'var(--blue-500)' : undefined, background: active ? 'var(--blue-050)' : done ? '#f3fbf5' : '#fff' }}>
            <div className="card-body" style={{ padding: '8px 10px' }}>
              <div className="row" style={{ gap: 6 }}>
                <span style={{ width: 18, height: 18, borderRadius: '50%', display: 'inline-grid', placeItems: 'center', fontSize: 10, fontWeight: 700, background: done ? 'var(--green-600)' : active ? 'var(--blue-600)' : '#d5dbe2', color: done || active ? '#fff' : 'var(--ink-500)' }}>{done ? '✓' : i + 1}</span>
                <span className="small strong">{s.label}</span>
              </div>
              <div className="tiny muted" style={{ marginTop: 3 }}>{s.desc}</div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

/* ───────────────────────────── Self-assessment form ───────────────────────────── */

function SelfForm({ assessment, actor, onDone }: any) {
  const [ratings, setRatings] = useState<Record<number, number>>(() => Object.fromEntries(assessment.items.map((i: any) => [i.competencyId, i.selfRating ?? i.targetLevel ?? 3])));
  const [comments, setComments] = useState<Record<number, string>>(() => Object.fromEntries(assessment.items.map((i: any) => [i.competencyId, i.selfComment || ''])));
  const [comment, setComment] = useState(assessment.selfComment || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit() {
    setBusy(true); setErr(null);
    try {
      await api(`/api/competency/assessments/${assessment.id}/self`, {
        method: 'POST',
        body: { ratings: assessment.items.map((i: any) => ({ competencyId: i.competencyId, rating: ratings[i.competencyId], comment: comments[i.competencyId] || undefined })), comment, actor },
      });
      onDone('Self-assessment submitted — ready for manager review');
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="card">
      <div className="card-header"><div className="card-title"><Icon name="edit" size={15} /> Step 1 — Employee self-assessment</div><span className="tiny muted">{assessment.employee.name}</span></div>
      <div className="card-body">
        {err && <div className="mb-12"><ErrorBox message={err} /></div>}
        <div className="table-wrap">
          <table className="table table-compact">
            <thead><tr><th>Competency</th><th className="num">Target</th><th>Self rating (1–5)</th><th>Self comment</th></tr></thead>
            <tbody>
              {assessment.items.map((it: any) => (
                <tr key={it.id}>
                  <td><div className="strong small">{it.name}</div><div className="tiny muted"><span className="id-chip">{it.code}</span> {it.category} · weight {it.weight}×</div></td>
                  <td className="num small">{it.targetLevel}</td>
                  <td>
                    <select className="select input-sm" style={{ width: 150 }} value={ratings[it.competencyId]} onChange={(e) => setRatings({ ...ratings, [it.competencyId]: Number(e.target.value) })}>
                      {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} — {RATING_LABELS[n]}</option>)}
                    </select>
                  </td>
                  <td><input className="input input-sm" value={comments[it.competencyId]} onChange={(e) => setComments({ ...comments, [it.competencyId]: e.target.value })} placeholder="Evidence / examples" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="field mt-12"><label className="field-label">Overall self comment</label><textarea className="textarea" style={{ minHeight: 60 }} value={comment} onChange={(e) => setComment(e.target.value)} placeholder="Highlights of the period, aspirations, support needed…" /></div>
        <div className="row mt-12"><span className="spacer" /><button className="btn btn-primary" onClick={submit} disabled={busy}><Icon name="check" /> {busy ? 'Submitting…' : 'Submit self-assessment'}</button></div>
      </div>
    </div>
  );
}

/* ───────────────────────────── Manager review form ───────────────────────────── */

function ManagerForm({ assessment, actor, onDone }: any) {
  const [ratings, setRatings] = useState<Record<number, number>>(() => Object.fromEntries(assessment.items.map((i: any) => [i.competencyId, i.managerRating ?? i.selfRating ?? i.targetLevel ?? 3])));
  const [comments, setComments] = useState<Record<number, string>>(() => Object.fromEntries(assessment.items.map((i: any) => [i.competencyId, i.managerComment || ''])));
  const [strengths, setStrengths] = useState(assessment.strengths || '');
  const [gaps, setGaps] = useState(assessment.gaps || '');
  const [devPlan, setDevPlan] = useState(assessment.developmentPlan || '');
  const [comment, setComment] = useState(assessment.reviewerComment || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function submit() {
    setBusy(true); setErr(null);
    try {
      await api(`/api/competency/assessments/${assessment.id}/manager-review`, {
        method: 'POST',
        body: { ratings: assessment.items.map((i: any) => ({ competencyId: i.competencyId, rating: ratings[i.competencyId], comment: comments[i.competencyId] || undefined })), strengths, gaps, developmentPlan: devPlan, comment, actor },
      });
      onDone('Manager review submitted — ready to finalize');
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="card">
      <div className="card-header"><div className="card-title"><Icon name="edit" size={15} /> Step 2 — Manager review</div><span className="tiny muted">reviewer {assessment.reviewer.name}</span></div>
      <div className="card-body">
        {err && <div className="mb-12"><ErrorBox message={err} /></div>}
        {assessment.selfComment && <div className="alert alert-info mb-12" style={{ padding: '8px 10px' }}><Icon name="info" size={15} style={{ flex: 'none', marginTop: 1 }} /><div><b>Employee self comment:</b> {assessment.selfComment}</div></div>}
        <div className="table-wrap">
          <table className="table table-compact">
            <thead><tr><th>Competency</th><th className="num">Target</th><th className="num">Self</th><th>Manager rating (1–5)</th><th>Manager comment</th></tr></thead>
            <tbody>
              {assessment.items.map((it: any) => (
                <tr key={it.id}>
                  <td><div className="strong small">{it.name}</div><div className="tiny muted"><span className="id-chip">{it.code}</span> weight {it.weight}× {it.selfComment ? `· “${it.selfComment}”` : ''}</div></td>
                  <td className="num small">{it.targetLevel}</td>
                  <td className="num small strong" style={{ color: ratingColor(it.selfRating) }}>{it.selfRating ?? '—'}</td>
                  <td>
                    <select className="select input-sm" style={{ width: 150 }} value={ratings[it.competencyId]} onChange={(e) => setRatings({ ...ratings, [it.competencyId]: Number(e.target.value) })}>
                      {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} — {RATING_LABELS[n]}</option>)}
                    </select>
                  </td>
                  <td><input className="input input-sm" value={comments[it.competencyId]} onChange={(e) => setComments({ ...comments, [it.competencyId]: e.target.value })} placeholder="Observed behaviour / examples" /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="field-row mt-12">
          <div className="field"><label className="field-label">Strengths</label><textarea className="textarea" style={{ minHeight: 56 }} value={strengths} onChange={(e) => setStrengths(e.target.value)} placeholder="Leave blank to auto-generate from ratings ≥ target + 1" /></div>
          <div className="field"><label className="field-label">Gaps</label><textarea className="textarea" style={{ minHeight: 56 }} value={gaps} onChange={(e) => setGaps(e.target.value)} placeholder="Leave blank to auto-generate from ratings below target" /></div>
        </div>
        <div className="field mt-12"><label className="field-label">Development plan</label><textarea className="textarea" style={{ minHeight: 56 }} value={devPlan} onChange={(e) => setDevPlan(e.target.value)} placeholder="Actions, training courses, mentoring, stretch assignments…" /></div>
        <div className="field mt-12"><label className="field-label">Overall reviewer comment</label><textarea className="textarea" style={{ minHeight: 56 }} value={comment} onChange={(e) => setComment(e.target.value)} /></div>
        <div className="row mt-12"><span className="spacer" /><button className="btn btn-primary" onClick={submit} disabled={busy}><Icon name="check" /> {busy ? 'Submitting…' : 'Submit manager review'}</button></div>
      </div>
    </div>
  );
}

/* ───────────────────────────── Finalize form ───────────────────────────── */

function FinalizeForm({ assessment, actor, onDone }: any) {
  const [calibration, setCalibration] = useState<Record<number, string>>({});
  const [strengths, setStrengths] = useState(assessment.strengths || '');
  const [gaps, setGaps] = useState(assessment.gaps || '');
  const [devPlan, setDevPlan] = useState(assessment.developmentPlan || '');
  const [comment, setComment] = useState(assessment.reviewerComment || '');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const preview = useMemo(() => {
    const totalW = assessment.items.reduce((s: number, i: any) => s + i.weight, 0) || 1;
    const score = Math.round((assessment.items.reduce((s: number, i: any) => s + Number(calibration[i.competencyId] || i.managerRating || i.selfRating || 0) * i.weight, 0) / totalW) * 100) / 100;
    const lvl = score < 2 ? 'Needs Improvement' : score < 3 ? 'Developing' : score < 3.75 ? 'Proficient' : score < 4.5 ? 'Strong' : 'Outstanding';
    return { score, lvl };
  }, [assessment.items, calibration]);

  async function submit() {
    setBusy(true); setErr(null);
    try {
      const cal = Object.entries(calibration).filter(([, v]) => v !== '').map(([id, v]) => ({ competencyId: Number(id), rating: Number(v) }));
      const res = await api(`/api/competency/assessments/${assessment.id}/finalize`, { method: 'POST', body: { calibration: cal, strengths, gaps, developmentPlan: devPlan, comment, actor } });
      onDone(`Assessment finalized — ${res.overallScore}/5 (${res.overallLevel})${res.recommendedCourses?.length ? ` · ${res.recommendedCourses.length} course(s) recommended` : ''}`);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <div className="card">
      <div className="card-header"><div className="card-title"><Icon name="check" size={15} /> Step 3 — Calibration &amp; finalization</div><Badge tone={levelTone(preview.lvl)}>{preview.score}/5 · {preview.lvl}</Badge></div>
      <div className="card-body">
        {err && <div className="mb-12"><ErrorBox message={err} /></div>}
        <div className="small muted mb-8">Override a manager rating only where calibration requires it. Leave blank to use the manager rating.</div>
        <div className="table-wrap">
          <table className="table table-compact">
            <thead><tr><th>Competency</th><th className="num">Target</th><th className="num">Self</th><th className="num">Manager</th><th>Final rating override</th></tr></thead>
            <tbody>
              {assessment.items.map((it: any) => (
                <tr key={it.id}>
                  <td><div className="strong small">{it.name}</div><div className="tiny muted"><span className="id-chip">{it.code}</span> weight {it.weight}× {it.managerComment ? `· “${it.managerComment}”` : ''}</div></td>
                  <td className="num small">{it.targetLevel}</td>
                  <td className="num small">{it.selfRating ?? '—'}</td>
                  <td className="num small strong" style={{ color: ratingColor(it.managerRating) }}>{it.managerRating ?? '—'}</td>
                  <td>
                    <select className="select input-sm" style={{ width: 165 }} value={calibration[it.competencyId] ?? ''} onChange={(e) => setCalibration({ ...calibration, [it.competencyId]: e.target.value })}>
                      <option value="">Use manager rating ({it.managerRating})</option>
                      {[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} — {RATING_LABELS[n]}</option>)}
                    </select>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div className="field-row mt-12">
          <div className="field"><label className="field-label">Strengths</label><textarea className="textarea" style={{ minHeight: 56 }} value={strengths} onChange={(e) => setStrengths(e.target.value)} placeholder="Leave blank for auto-generated strengths" /></div>
          <div className="field"><label className="field-label">Gaps</label><textarea className="textarea" style={{ minHeight: 56 }} value={gaps} onChange={(e) => setGaps(e.target.value)} placeholder="Leave blank for auto-generated gaps" /></div>
        </div>
        <div className="field mt-12"><label className="field-label">Development plan</label><textarea className="textarea" style={{ minHeight: 56 }} value={devPlan} onChange={(e) => setDevPlan(e.target.value)} /></div>
        <div className="field mt-12"><label className="field-label">Final comment</label><textarea className="textarea" style={{ minHeight: 56 }} value={comment} onChange={(e) => setComment(e.target.value)} /></div>
        <div className="row mt-12"><span className="spacer" /><button className="btn btn-primary" onClick={submit} disabled={busy}><Icon name="check" /> {busy ? 'Finalizing…' : `Finalize assessment (${preview.score} · ${preview.lvl})`}</button></div>
      </div>
    </div>
  );
}

/* ───────────────────────────── Items table ───────────────────────────── */

function ItemsTable({ items, status }: { items: any[]; status: string }) {
  return (
    <div className="card">
      <div className="card-header"><div className="card-title"><Icon name="list" size={15} /> Assessment items ({items.length})</div><span className="tiny muted">1 = Needs Improvement · 2 = Developing · 3 = Proficient · 4 = Strong · 5 = Outstanding</span></div>
      <div className="card-body flush">
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Competency</th><th>Category</th><th className="num">Target</th><th className="num">Weight</th><th className="num">Self</th><th className="num">Manager</th><th className="num">Final</th><th>Gap vs target</th><th>Recommended courses</th></tr></thead>
            <tbody>
              {items.map((it) => (
                <tr key={it.id}>
                  <td><div className="cell-main">{it.name}</div><div className="cell-sub"><span className="id-chip">{it.code}</span> {it.selfComment && <span>· “{it.selfComment}”</span>}{it.managerComment && <span> · Mgr: “{it.managerComment}”</span>}</div></td>
                  <td><Badge tone={CAT_TONE[it.category]}>{it.category}</Badge></td>
                  <td className="num small">{it.targetLevel}</td>
                  <td className="num small">{it.weight}×</td>
                  <td className="num strong" style={{ color: ratingColor(it.selfRating) }}>{it.selfRating ?? '—'}</td>
                  <td className="num strong" style={{ color: ratingColor(it.managerRating) }}>{it.managerRating ?? '—'}</td>
                  <td className="num strong" style={{ color: ratingColor(it.finalRating) }}>{status === 'finalized' ? it.finalRating : '—'}</td>
                  <td>{it.meetsTarget === null ? <span className="tiny muted">—</span> : it.meetsTarget ? <Badge tone="green">meets target</Badge> : <Badge tone="red">{it.gap} gap</Badge>}</td>
                  <td>{(it.courseCodes || []).length === 0 ? <span className="tiny muted">—</span> : (it.courseCodes || []).map((code: string) => <span key={code} className="id-chip" style={{ marginRight: 4 }}>{code}</span>)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

/* ───────────────────────────── Competency modal ───────────────────────────── */

function CompetencyModal({ mode, comp, courses, onClose, onSaved }: any) {
  const [form, setForm] = useState<any>(comp ? {
    code: comp.code, name: comp.name, category: comp.category, jobFamily: comp.jobFamily, description: comp.description,
    targetLevel: comp.targetLevel, weight: comp.weight, courseCodes: comp.courseCodes || [], status: comp.status,
  } : { code: '', name: '', category: 'technical', jobFamily: 'all', description: '', targetLevel: 3, weight: 1, courseCodes: [], status: 'active' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  function toggleCourse(code: string) {
    const list: string[] = form.courseCodes || [];
    setForm({ ...form, courseCodes: list.includes(code) ? list.filter((x) => x !== code) : [...list, code] });
  }

  async function submit() {
    setBusy(true); setErr(null);
    try {
      const body: any = { ...form, targetLevel: Number(form.targetLevel), weight: Number(form.weight) };
      if (mode === 'edit') {
        delete body.code;
        await api(`/api/competency/competencies/${encodeURIComponent(comp.code)}`, { method: 'PATCH', body });
        onSaved(`Competency ${comp.code} updated`);
      } else {
        const res = await api('/api/competency/competencies', { method: 'POST', body });
        onSaved(`Competency ${res.code} created`);
      }
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title={mode === 'edit' ? `Edit competency ${comp.code}` : 'New competency'} size="lg" onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : mode === 'edit' ? 'Save changes' : 'Create competency'}</button></>}>
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field-row-3">
          <div className="field"><label className="field-label">Code *</label><input className="input mono" value={form.code} disabled={mode === 'edit'} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="e.g. TECH-CLOUD" /></div>
          <div className="field"><label className="field-label">Category</label>
            <select className="select" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}</select>
          </div>
          <div className="field"><label className="field-label">Job family</label>
            <select className="select" value={form.jobFamily} onChange={(e) => setForm({ ...form, jobFamily: e.target.value })}>{FAMILIES.map((f) => <option key={f} value={f}>{f}</option>)}</select>
          </div>
        </div>
        <div className="field"><label className="field-label">Name *</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Competency name" autoFocus /></div>
        <div className="field-row-3">
          <div className="field"><label className="field-label">Target level (1–5)</label>
            <select className="select" value={form.targetLevel} onChange={(e) => setForm({ ...form, targetLevel: e.target.value })}>{[1, 2, 3, 4, 5].map((n) => <option key={n} value={n}>{n} — {RATING_LABELS[n]}</option>)}</select>
          </div>
          <div className="field"><label className="field-label">Weight in overall score</label><input type="number" min={0.1} max={10} step={0.1} className="input" value={form.weight} onChange={(e) => setForm({ ...form, weight: e.target.value })} /></div>
          {mode === 'edit' && <div className="field"><label className="field-label">Status</label>
            <select className="select" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="active">Active</option><option value="archived">Archived</option></select>
          </div>}
        </div>
        <div className="field"><label className="field-label">Description</label><textarea className="textarea" style={{ minHeight: 60 }} value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What good looks like, observable behaviours…" /></div>
        <div className="field">
          <label className="field-label">Recommended training courses when below target</label>
          {courses.length === 0 ? <div className="small muted">No training courses available (needs the training scope).</div> : (
            <div className="row wrap" style={{ gap: 6 }}>
              {courses.map((c: any) => (
                <button key={c.code} type="button" className={cn('btn btn-sm', (form.courseCodes || []).includes(c.code) && 'btn-primary')} onClick={() => toggleCourse(c.code)} title={c.title}>{c.code} · {c.audience}</button>
              ))}
            </div>
          )}
          <div className="field-hint">When an assessment item is finalized below its target level, these courses appear as recommendations in the assessment and the employee's development profile.</div>
        </div>
      </div>
    </Modal>
  );
}

/* ───────────────────────────── New assessment modal ───────────────────────────── */

function NewAssessmentModal({ users, departments, email, onClose, onSaved }: any) {
  const [form, setForm] = useState<any>({ employeeEmail: '', period: '2026-H2', reviewType: 'annual', reviewerEmail: '', dueDate: ymd(new Date(Date.now() + 14 * 864e5)), jobFamily: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const employee = users.find((u: any) => u.email === form.employeeEmail);

  async function submit() {
    if (!form.employeeEmail) { setErr('Select an employee'); return; }
    if (!form.period.trim()) { setErr('Period is required (e.g. 2026-H2)'); return; }
    setBusy(true); setErr(null);
    try {
      const body: any = { employeeEmail: form.employeeEmail, period: form.period.trim(), reviewType: form.reviewType, dueDate: form.dueDate || undefined, actor: email };
      if (form.reviewerEmail) body.reviewerEmail = form.reviewerEmail;
      if (form.jobFamily) body.jobFamily = form.jobFamily;
      const res = await api('/api/competency/assessments', { method: 'POST', body });
      onSaved(res);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title="New competency assessment" subtitle="Creates a draft with the competencies matching the employee's job family" onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy || !form.employeeEmail}>{busy ? 'Creating…' : 'Create assessment'}</button></>}>
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field"><label className="field-label">Employee (shared directory) *</label>
          <select className="select" value={form.employeeEmail} onChange={(e) => setForm({ ...form, employeeEmail: e.target.value })}>
            <option value="">Select employee…</option>
            {users.map((u: any) => <option key={u.email} value={u.email}>{u.name} — {u.jobTitle} · {u.department}</option>)}
          </select>
          {employee && <div className="field-hint">Department: <b>{employee.department}</b> · Manager: <b>{employee.managerEmail || 'none'}</b>. Job family is derived from the department; the manager is the default reviewer.</div>}
        </div>
        <div className="field-row-3">
          <div className="field"><label className="field-label">Period *</label><input className="input" value={form.period} onChange={(e) => setForm({ ...form, period: e.target.value })} placeholder="e.g. 2026-H2" /></div>
          <div className="field"><label className="field-label">Review type</label>
            <select className="select" value={form.reviewType} onChange={(e) => setForm({ ...form, reviewType: e.target.value })}>{REVIEW_TYPES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select>
          </div>
          <div className="field"><label className="field-label">Due date</label><input type="date" className="input" value={form.dueDate} onChange={(e) => setForm({ ...form, dueDate: e.target.value })} /></div>
        </div>
        <div className="field-row">
          <div className="field"><label className="field-label">Reviewer (manager)</label>
            <select className="select" value={form.reviewerEmail} onChange={(e) => setForm({ ...form, reviewerEmail: e.target.value })}>
              <option value="">Default — employee's manager in the directory</option>
              {users.filter((u: any) => u.email !== form.employeeEmail).map((u: any) => <option key={u.email} value={u.email}>{u.name} — {u.jobTitle}</option>)}
            </select>
          </div>
          <div className="field"><label className="field-label">Job family override</label>
            <select className="select" value={form.jobFamily} onChange={(e) => setForm({ ...form, jobFamily: e.target.value })}>
              <option value="">Auto from department</option>{FAMILIES.map((f) => <option key={f} value={f}>{f}</option>)}
            </select>
          </div>
        </div>
        <div className="field-hint">One assessment per employee and period. The workflow is: employee self-assessment → manager review → calibration &amp; finalization (weighted 1–5 score, level label, gap analysis and recommended training courses).</div>
      </div>
    </Modal>
  );
}
