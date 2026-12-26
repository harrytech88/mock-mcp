'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Icon } from '@/components/icons';
import { Avatar, Badge, Drawer, EmptyState, ErrorBox, Loading, Modal, useToast } from '@/components/ui';
import { useUser } from '@/components/UserProvider';
import { api, qs } from '@/lib/client';
import { cn, fmtDateShort, fmtRelative, ymd } from '@/lib/format';

const AUD: Record<string, { label: string; tone: any }> = {
  fresher: { label: 'Fresher', tone: 'blue' },
  ojt: { label: 'OJT', tone: 'amber' },
  employee: { label: 'Employee', tone: 'purple' },
};
const KIND_TONE: Record<string, any> = { quiz: 'gray', midterm: 'blue', practical: 'teal', final: 'red' };
const CLASS_TONE: Record<string, any> = { planned: 'gray', ongoing: 'blue', completed: 'green', cancelled: 'red' };
const ROLE_LABEL: Record<string, string> = { master_trainer: 'Master Trainer', trainer_officer: 'Trainer Officer' };

export default function TrainingPage() {
  const { email, users } = useUser();
  const toast = useToast();
  const [tab, setTab] = useState<'courses' | 'classes' | 'trainers' | 'transcripts'>('courses');
  const [summary, setSummary] = useState<any>(null);
  const [courses, setCourses] = useState<any[]>([]);
  const [classes, setClasses] = useState<any[]>([]);
  const [trainers, setTrainers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tick, setTick] = useState(0);
  const [cFilters, setCFilters] = useState({ audience: '', status: '', q: '' });
  const [cQ, setCQ] = useState('');
  const [kStatus, setKStatus] = useState('');
  const [rRole, setRRole] = useState('');
  const [courseRef, setCourseRef] = useState<string | null>(null);
  const [course, setCourse] = useState<any>(null);
  const [classId, setClassId] = useState<number | null>(null);
  const [cls, setCls] = useState<any>(null);
  const [transcriptEmail, setTranscriptEmail] = useState('lucas.meyer@acme.com');
  const [transcript, setTranscript] = useState<any>(null);
  const [transcriptLoading, setTranscriptLoading] = useState(false);
  const [courseModal, setCourseModal] = useState<any | null>(null);
  const [examModal, setExamModal] = useState<any | null>(null);
  const [classModal, setClassModal] = useState<any | null>(null);
  const [traineeModal, setTraineeModal] = useState<number | null>(null);
  const [resultModal, setResultModal] = useState<any | null>(null);
  const [trainerModal, setTrainerModal] = useState<any | null>(null);
  const refresh = useCallback(() => setTick((t) => t + 1), []);

  useEffect(() => {
    const t = setTimeout(() => setCFilters((f) => (f.q === cQ ? f : { ...f, q: cQ })), 250);
    return () => clearTimeout(t);
  }, [cQ]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    Promise.all([
      api('/api/training/summary'),
      api(`/api/training/courses${qs({ audience: cFilters.audience, status: cFilters.status, q: cFilters.q })}`),
      api(`/api/training/classes${qs({ status: kStatus })}`),
      api(`/api/training/trainers${qs({ role: rRole })}`),
    ]).then(([s, c, k, t]) => { if (!cancelled) { setSummary(s); setCourses(c); setClasses(k); setTrainers(t); setError(null); } })
      .catch((e) => { if (!cancelled) setError(e.message); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [cFilters, kStatus, rRole, tick]);

  useEffect(() => {
    if (!courseRef) { setCourse(null); return; }
    let cancelled = false;
    api(`/api/training/courses/${encodeURIComponent(courseRef)}`).then((c) => { if (!cancelled) setCourse(c); }).catch((e) => { if (!cancelled) toast.push(e.message, 'error'); });
    return () => { cancelled = true; };
  }, [courseRef, tick, toast]);

  useEffect(() => {
    if (classId == null) { setCls(null); return; }
    let cancelled = false;
    api(`/api/training/classes/${classId}`).then((c) => { if (!cancelled) setCls(c); }).catch((e) => { if (!cancelled) toast.push(e.message, 'error'); });
    return () => { cancelled = true; };
  }, [classId, tick, toast]);

  useEffect(() => {
    if (tab !== 'transcripts' || !transcriptEmail) return;
    let cancelled = false;
    setTranscriptLoading(true);
    api(`/api/training/transcripts/${encodeURIComponent(transcriptEmail)}`).then((t) => { if (!cancelled) setTranscript(t); }).catch((e) => { if (!cancelled) { toast.push(e.message, 'error'); setTranscript(null); } })
      .finally(() => { if (!cancelled) setTranscriptLoading(false); });
    return () => { cancelled = true; };
  }, [tab, transcriptEmail, tick, toast]);

  async function removeExam(exam: any) {
    if (!course || !window.confirm(`Delete exam "${exam.title}" and its results?`)) return;
    try {
      await api(`/api/training/exams/${exam.id}`, { method: 'DELETE' });
      toast.push('Exam deleted', 'success');
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function deleteCourse(c: any) {
    if (!window.confirm(`Delete course "${c.code} — ${c.title}" (with all its exams)?`)) return;
    try {
      await api(`/api/training/courses/${encodeURIComponent(c.code)}`, { method: 'DELETE' });
      toast.push(`Course ${c.code} deleted`, 'success');
      setCourseRef(null);
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function deleteClass(c: any) {
    if (!window.confirm(`Delete class "${c.code}" together with its enrollments and exam results?`)) return;
    try {
      await api(`/api/training/classes/${c.id}`, { method: 'DELETE' });
      toast.push(`Class ${c.code} deleted`, 'success');
      setClassId(null);
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function removeTrainee(t: any) {
    if (!cls || !window.confirm(`Remove ${t.name} (${t.email}) from class ${cls.code}? Their exam results in this class will be deleted.`)) return;
    try {
      await api(`/api/training/classes/${cls.id}/trainees/${encodeURIComponent(t.email)}`, { method: 'DELETE' });
      toast.push(`${t.name} removed from ${cls.code}`, 'success');
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  async function deleteTrainer(t: any) {
    if (!window.confirm(`Remove ${t.name} from the trainer roster?`)) return;
    try {
      await api(`/api/training/trainers/${encodeURIComponent(t.email)}`, { method: 'DELETE' });
      toast.push('Trainer removed', 'success');
      refresh();
    } catch (e: any) { toast.push(e.message, 'error'); }
  }

  const masters = trainers.filter((t) => t.trainerRole === 'master_trainer');
  const officers = trainers.filter((t) => t.trainerRole === 'trainer_officer');

  return (
    <div className="page">
      <div className="page-header">
        <div>
          <div className="page-title"><span className="service-icon" style={{ background: '#b45309', width: 30, height: 30, borderRadius: 8 }}><Icon name="award" size={16} /></span> Training</div>
          <div className="page-subtitle">Corporate training management: courses for <b>Fresher</b>, <b>OJT</b> and <b>Employee</b> audiences, one or more exams per course with at least one <b>final exam</b>, classes led by a <b>Master Trainer</b> + <b>Trainer Officer</b> with enrolled trainees, graded exam attempts and automatic certificates.</div>
        </div>
        <div className="page-actions">
          <button className="btn" onClick={refresh}><Icon name="refresh" /> Refresh</button>
          <button className="btn" onClick={() => setCourseModal({ mode: 'create' })}><Icon name="plus" /> New course</button>
          <button className="btn btn-primary" onClick={() => setClassModal({ mode: 'create', courseCode: courseRef || '', users })} disabled={!courses.length}><Icon name="plus" /> New class</button>
        </div>
      </div>

      {error && <div className="mb-12"><ErrorBox message={error} /></div>}

      {summary && (
        <div className="card mb-12"><div className="card-body">
          <div className="stat-tiles" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(150px, 1fr))' }}>
            <div className="stat-tile"><div className="v">{summary.courses.total}</div><div className="l">Courses · {summary.courses.fresher} fresher · {summary.courses.ojt} OJT · {summary.courses.employee} employee</div></div>
            <div className="stat-tile"><div className="v">{summary.exams.total} <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-500)' }}>({summary.exams.finals} final)</span></div><div className="l">Exams across all courses</div></div>
            <div className="stat-tile"><div className="v">{summary.classes.total} <span style={{ fontSize: 13, fontWeight: 500, color: 'var(--ink-500)' }}>({summary.classes.byStatus.ongoing || 0} ongoing)</span></div><div className="l">Classes · {summary.classes.byStatus.completed || 0} completed · {summary.classes.byStatus.planned || 0} planned</div></div>
            <div className="stat-tile"><div className="v">{summary.enrollments.completed}/{summary.enrollments.total}</div><div className="l">Trainees completed · {summary.enrollments.completionRate}% · {summary.enrollments.certificates} certificates</div></div>
            <div className="stat-tile"><div className="v">{summary.examResults.passRate}%</div><div className="l">Exam pass rate · {summary.examResults.passed} passed / {summary.examResults.failed} failed / {summary.examResults.absent} absent</div></div>
            <div className="stat-tile"><div className="v">{summary.trainers.masterTrainers} + {summary.trainers.trainerOfficers}</div><div className="l">Master Trainers + Trainer Officers</div></div>
          </div>
        </div></div>
      )}

      <div className="tabs">
        <button className={cn('tab', tab === 'courses' && 'active')} onClick={() => setTab('courses')}><Icon name="award" size={14} /> Courses <span className="count">{courses.length}</span></button>
        <button className={cn('tab', tab === 'classes' && 'active')} onClick={() => setTab('classes')}><Icon name="users" size={14} /> Classes <span className="count">{classes.length}</span></button>
        <button className={cn('tab', tab === 'trainers' && 'active')} onClick={() => setTab('trainers')}><Icon name="briefcase" size={14} /> Trainers <span className="count">{trainers.length}</span></button>
        <button className={cn('tab', tab === 'transcripts' && 'active')} onClick={() => setTab('transcripts')}><Icon name="doc" size={14} /> Transcripts</button>
      </div>

      {tab === 'courses' && (
        <>
          <div className="card mb-12"><div className="card-body" style={{ padding: '10px 12px' }}>
            <div className="toolbar">
              <div className="search-box" style={{ width: 240 }}><Icon name="search" /><input className="input input-sm" placeholder="Search courses…" value={cQ} onChange={(e) => setCQ(e.target.value)} /></div>
              <select className="select input-sm" style={{ width: 150 }} value={cFilters.audience} onChange={(e) => setCFilters({ ...cFilters, audience: e.target.value })}>
                <option value="">All audiences</option><option value="fresher">Fresher</option><option value="ojt">OJT</option><option value="employee">Employee</option>
              </select>
              <select className="select input-sm" style={{ width: 130 }} value={cFilters.status} onChange={(e) => setCFilters({ ...cFilters, status: e.target.value })}>
                <option value="">Any status</option><option value="active">Active</option><option value="draft">Draft</option><option value="archived">Archived</option>
              </select>
              {(cFilters.audience || cFilters.status || cFilters.q) && <button className="btn btn-sm btn-ghost" onClick={() => { setCFilters({ audience: '', status: '', q: '' }); setCQ(''); }}><Icon name="close" /> Clear</button>}
            </div>
          </div></div>
          <div className="card">
            {loading && !summary ? <Loading /> : courses.length === 0 ? <EmptyState icon="award" title="No courses match" hint="Try clearing filters or create a new course." /> : (
              <div className="table-wrap">
                <table className="table">
                  <thead><tr><th>Course</th><th>Audience</th><th>Category</th><th className="num">Hours</th><th>Exams</th><th className="num">Classes</th><th className="num">Trainees</th><th>Status</th></tr></thead>
                  <tbody>
                    {courses.map((c) => (
                      <tr key={c.id} className="clickable" onClick={() => setCourseRef(c.code)}>
                        <td><span className="id-chip" style={{ marginRight: 7 }}>{c.code}</span><span className="cell-main">{c.title}</span><div className="cell-sub">{c.description?.slice(0, 110)}{c.description?.length > 110 ? '…' : ''}</div></td>
                        <td><Badge tone={AUD[c.audience]?.tone}>{AUD[c.audience]?.label || c.audience}</Badge></td>
                        <td className="small">{c.category}</td>
                        <td className="num small">{c.durationHours}h</td>
                        <td><div className="row wrap" style={{ gap: 4 }}><Badge tone="blue">{c.examCount} exam{c.examCount === 1 ? '' : 's'}</Badge>{c.finalExamCount > 0 ? <Badge tone="red">{c.finalExamCount} final</Badge> : <Badge tone="red">missing final!</Badge>}{c.totalWeight !== 100 && <Badge tone="amber">weight {c.totalWeight}%</Badge>}</div></td>
                        <td className="num small">{c.classCount}</td>
                        <td className="num small">{c.completedCount}/{c.traineeCount}</td>
                        <td><Badge tone={c.status === 'active' ? 'green' : c.status === 'draft' ? 'amber' : 'gray'} dot>{c.status}</Badge></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      {tab === 'classes' && (
        <>
          <div className="card mb-12"><div className="card-body" style={{ padding: '10px 12px' }}>
            <div className="toolbar">
              <select className="select input-sm" style={{ width: 160 }} value={kStatus} onChange={(e) => setKStatus(e.target.value)}>
                <option value="">Any status</option><option value="planned">Planned</option><option value="ongoing">Ongoing</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option>
              </select>
              <span className="small muted">{classes.length} class{classes.length === 1 ? '' : 'es'}</span>
            </div>
          </div></div>
          <div className="card">
            <div className="table-wrap">
              <table className="table">
                <thead><tr><th>Class</th><th>Course</th><th>Master Trainer</th><th>Trainer Officer</th><th>Schedule</th><th className="num">Trainees</th><th>Status</th></tr></thead>
                <tbody>
                  {classes.map((k) => (
                    <tr key={k.id} className="clickable" onClick={() => setClassId(k.id)}>
                      <td><div className="cell-main">{k.name}</div><div className="cell-sub"><span className="mono">{k.code}</span> · {k.mode} · {k.location || '—'}</div></td>
                      <td><span className="id-chip" style={{ marginRight: 6 }}>{k.courseCode}</span><Badge tone={AUD[k.courseAudience]?.tone}>{AUD[k.courseAudience]?.label}</Badge></td>
                      <td className="small"><div className="row" style={{ gap: 6 }}><Avatar name={k.masterTrainerName} size="sm" color={users.find((u) => u.email === k.masterTrainerEmail)?.avatarColor} /><span>{k.masterTrainerName}</span></div></td>
                      <td className="small"><div className="row" style={{ gap: 6 }}><Avatar name={k.trainerOfficerName} size="sm" color={users.find((u) => u.email === k.trainerOfficerEmail)?.avatarColor} /><span>{k.trainerOfficerName}</span></div></td>
                      <td className="small nowrap">{fmtDateShort(k.startDate)} – {fmtDateShort(k.endDate)}</td>
                      <td className="num small"><b>{k.completedCount}</b>/{k.traineeCount} <span className="muted">of {k.maxSeats}</span></td>
                      <td><Badge tone={CLASS_TONE[k.status]} dot>{k.status}</Badge></td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {classes.length === 0 && <EmptyState icon="users" title="No classes" hint="Create a class with a Master Trainer and Trainer Officer." />}
            </div>
          </div>
        </>
      )}

      {tab === 'trainers' && (
        <>
          <div className="card mb-12"><div className="card-body" style={{ padding: '10px 12px' }}>
            <div className="toolbar">
              <select className="select input-sm" style={{ width: 190 }} value={rRole} onChange={(e) => setRRole(e.target.value)}>
                <option value="">All trainer roles</option><option value="master_trainer">Master Trainer</option><option value="trainer_officer">Trainer Officer</option>
              </select>
              <span className="spacer" />
              <button className="btn btn-sm btn-primary" onClick={() => setTrainerModal({ users, existing: trainers })}><Icon name="plus" /> Register trainer</button>
            </div>
          </div></div>
          <div className="service-grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))' }}>
            {trainers.map((t) => (
              <div key={t.email} className="card">
                <div className="card-body">
                  <div className="row" style={{ alignItems: 'flex-start' }}>
                    <Avatar name={t.name} color={t.avatarColor} size="lg" />
                    <div className="grow" style={{ minWidth: 0 }}>
                      <div className="strong">{t.name}</div>
                      <div className="small muted">{t.jobTitle} · {t.department}</div>
                      <div className="row wrap mt-4" style={{ gap: 5 }}>
                        <Badge tone={t.trainerRole === 'master_trainer' ? 'purple' : 'teal'} dot>{ROLE_LABEL[t.trainerRole]}</Badge>
                        <Badge outline>{t.yearsExperience} yrs exp</Badge>
                      </div>
                    </div>
                  </div>
                  <div className="small mt-8"><b>Specialization:</b> {t.specialization || '—'}</div>
                  <div className="small muted mt-4">{t.bio || 'No bio.'}</div>
                  <div className="row wrap mt-12" style={{ gap: 6 }}>
                    <Badge tone="blue">{t.classesAsMaster} class{t.classesAsMaster === 1 ? '' : 'es'} as Master Trainer</Badge>
                    <Badge tone="teal">{t.classesAsOfficer} class{t.classesAsOfficer === 1 ? '' : 'es'} as Trainer Officer</Badge>
                  </div>
                  <div className="row mt-12">
                    <button className="btn btn-sm" onClick={() => setTrainerModal({ users, existing: trainers, trainer: t })}><Icon name="edit" /> Edit</button>
                    <button className="btn btn-sm btn-danger" onClick={() => deleteTrainer(t)}><Icon name="trash" /> Remove</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {tab === 'transcripts' && (
        <div className="col gap-16">
          <div className="card"><div className="card-body" style={{ padding: '10px 12px' }}>
            <div className="toolbar">
              <span className="small strong">Employee / trainee:</span>
              <select className="select input-sm" style={{ width: 340 }} value={transcriptEmail} onChange={(e) => setTranscriptEmail(e.target.value)}>
                {users.map((u) => <option key={u.email} value={u.email}>{u.name} — {u.jobTitle} ({u.email})</option>)}
              </select>
              {transcriptLoading && <span className="spinner" />}
            </div>
          </div></div>
          {transcript && (
            <>
              <div className="card"><div className="card-body">
                <div className="row wrap" style={{ gap: 14 }}>
                  <Avatar name={transcript.user.name} color={transcript.user.avatarColor} size="lg" />
                  <div className="grow">
                    <div className="strong" style={{ fontSize: 16 }}>{transcript.user.name}</div>
                    <div className="small muted">{transcript.user.jobTitle} · {transcript.user.department} · {transcript.user.email}</div>
                  </div>
                  <div className="stat-tiles" style={{ gridTemplateColumns: 'repeat(3, minmax(110px, 1fr))', minWidth: 330 }}>
                    <div className="stat-tile"><div className="v">{transcript.summary.enrollments}</div><div className="l">Enrollments</div></div>
                    <div className="stat-tile"><div className="v" style={{ color: 'var(--green-600)' }}>{transcript.summary.completed}</div><div className="l">Completed</div></div>
                    <div className="stat-tile"><div className="v">{transcript.summary.certificates.length}</div><div className="l">Certificates</div></div>
                  </div>
                </div>
              </div></div>
              {transcript.enrollments.length === 0 && <div className="card"><EmptyState icon="award" title="No training history" hint="This employee has not been enrolled in any class yet." /></div>}
              {transcript.enrollments.map((en: any) => (
                <div key={en.enrollmentId} className="card">
                  <div className="card-header" style={{ flexWrap: 'wrap' }}>
                    <div>
                      <div className="card-title"><span className="id-chip">{en.course.code}</span> {en.course.title}</div>
                      <div className="tiny muted">Class {en.classCode} · {en.className} · {fmtDateShort(en.startDate)} – {fmtDateShort(en.endDate)}</div>
                    </div>
                    <div className="row wrap" style={{ gap: 6 }}>
                      <Badge tone={AUD[en.course.audience]?.tone}>{AUD[en.course.audience]?.label}</Badge>
                      <Badge tone={en.status === 'completed' ? 'green' : en.status === 'in_progress' ? 'blue' : 'gray'} dot>{en.status.replace('_', ' ')}</Badge>
                      {en.certificateNo && <Badge tone="purple"><Icon name="award" size={11} /> {en.certificateNo}</Badge>}
                    </div>
                  </div>
                  <div className="card-body">
                    <div className="row wrap mb-8" style={{ gap: 8 }}>
                      <span className="small"><b>Weighted score:</b> {en.weightedScore}</span>
                      <span className="small"><b>Passed exams:</b> {en.passedExams}/{en.totalExams}</span>
                      {en.completedAt && <span className="small muted">Completed {fmtRelative(en.completedAt)}</span>}
                    </div>
                    <div className="table-wrap">
                      <table className="table table-compact">
                        <thead><tr><th>Exam</th><th>Kind</th><th className="num">Weight</th><th className="num">Pass mark</th><th>Attempts (score → result)</th><th>Status</th></tr></thead>
                        <tbody>
                          {en.exams.map((ex: any) => {
                            const attempts = en.results.filter((r: any) => r.examId === ex.examId);
                            return (
                              <tr key={ex.examId}>
                                <td className="small strong">{ex.title}</td>
                                <td><Badge tone={KIND_TONE[ex.kind]}>{ex.kind}</Badge></td>
                                <td className="num small">{ex.weight}%</td>
                                <td className="num small">{ex.passScore}/{ex.maxScore}</td>
                                <td className="small">{attempts.length === 0 ? <span className="muted">Not taken yet</span> : attempts.map((a: any) => <span key={a.id} style={{ marginRight: 8 }}>#{a.attemptNo}: {a.score ?? '—'} → <b style={{ color: a.result === 'passed' ? 'var(--green-600)' : a.result === 'failed' ? 'var(--red-600)' : 'var(--amber-700)' }}>{a.result}</b></span>)}</td>
                                <td><Badge tone={ex.passed ? 'green' : 'gray'} dot>{ex.passed ? `Passed${ex.bestScore !== null ? ` (best ${ex.bestScore})` : ''}` : 'Pending'}</Badge></td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              ))}
            </>
          )}
        </div>
      )}

      {/* ── Course drawer ── */}
      {courseRef && (
        <Drawer
          onClose={() => setCourseRef(null)}
          header={course ? (
            <div className="grow">
              <div className="row wrap mb-8" style={{ gap: 6 }}>
                <span className="id-chip">{course.code}</span>
                <Badge tone={AUD[course.audience]?.tone}>{AUD[course.audience]?.label}</Badge>
                <Badge>{course.category}</Badge>
                <Badge tone={course.status === 'active' ? 'green' : course.status === 'draft' ? 'amber' : 'gray'} dot>{course.status}</Badge>
                <Badge outline>{course.durationHours}h</Badge>
              </div>
              <div style={{ fontSize: 18, fontWeight: 700, lineHeight: 1.3 }}>{course.title}</div>
            </div>
          ) : <div className="strong">Loading…</div>}
          footer={course ? (
            <>
              <button className="btn btn-danger" onClick={() => deleteCourse(course)}><Icon name="trash" /> Delete course</button>
              <span className="spacer" />
              <button className="btn" onClick={() => setCourseRef(null)}>Close</button>
              <button className="btn btn-primary" onClick={() => setCourseModal({ mode: 'edit', course })}><Icon name="edit" /> Edit course</button>
            </>
          ) : undefined}
        >
          {!course ? <Loading /> : (
            <div className="col gap-16">
              <div className="desc-block">{course.description || <span className="muted">No description.</span>}</div>
              <div className="row wrap" style={{ gap: 6 }}>
                <Badge tone="blue">{course.exams.length} exam{course.exams.length === 1 ? '' : 's'}</Badge>
                <Badge tone={course.exams.some((e: any) => e.isFinal) ? 'red' : 'amber'}>{course.exams.filter((e: any) => e.isFinal).length} final exam{course.exams.filter((e: any) => e.isFinal).length === 1 ? '' : 's'}</Badge>
                <Badge tone={course.totalWeight === 100 ? 'green' : 'amber'}>total weight {course.totalWeight}%</Badge>
                <Badge outline>created by {course.createdByName}</Badge>
              </div>
              <div>
                <div className="row-between mb-8">
                  <div className="section-title" style={{ fontSize: 13, marginBottom: 0 }}><Icon name="list" size={14} /> Exams / assessment sittings</div>
                  <button className="btn btn-sm btn-primary" onClick={() => setExamModal({ courseCode: course.code, courseExams: course.exams })}><Icon name="plus" /> Add exam</button>
                </div>
                {course.exams.length === 0 && <div className="alert alert-warn"><Icon name="alert" size={15} /><div>This course has no exams yet — every course needs at least one exam and at least one final exam.</div></div>}
                {course.exams.map((e: any) => (
                  <div key={e.id} className="card mb-8">
                    <div className="card-body" style={{ padding: '10px 12px' }}>
                      <div className="row-between wrap" style={{ alignItems: 'flex-start' }}>
                        <div className="grow" style={{ minWidth: 200 }}>
                          <div className="row wrap" style={{ gap: 6 }}>
                            <span className="pill">#{e.sequenceNo}</span>
                            <Badge tone={KIND_TONE[e.kind]} dot>{e.kind}{e.isFinal ? ' · FINAL' : ''}</Badge>
                            <span className="strong">{e.title}</span>
                          </div>
                          <div className="small muted mt-4">Weight {e.weight}% · pass {e.passScore}/{e.maxScore} · {e.durationMinutes} min · {e.resultCount} attempt{e.resultCount === 1 ? '' : 's'}{e.avgScore != null ? ` · avg ${e.avgScore}` : ''}</div>
                          {e.instructions && <div className="small muted mt-4">{e.instructions}</div>}
                        </div>
                        <div className="row" style={{ gap: 4 }}>
                          <button className="btn btn-sm" onClick={() => setExamModal({ courseCode: course.code, courseExams: course.exams, exam: e })}><Icon name="edit" /> Edit</button>
                          <button className="btn btn-sm btn-danger btn-icon" title="Delete exam" onClick={() => removeExam(e)}><Icon name="trash" /></button>
                        </div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
              <div>
                <div className="section-title" style={{ fontSize: 13 }}><Icon name="users" size={14} /> Classes ({course.classes.length})</div>
                {course.classes.length === 0 && <div className="small muted">No classes for this course yet.</div>}
                {course.classes.map((k: any) => (
                  <div key={k.id} className="thread-item" onClick={() => { setCourseRef(null); setClassId(k.id); }}>
                    <div className="row-between wrap" style={{ gap: 6 }}>
                      <span><span className="mono small strong">{k.code}</span> <span className="strong">{k.name}</span></span>
                      <Badge tone={CLASS_TONE[k.status]} dot>{k.status}</Badge>
                    </div>
                    <div className="tiny muted mt-4">{fmtDateShort(k.startDate)} – {fmtDateShort(k.endDate)} · Master: {k.masterTrainerName} · Officer: {k.trainerOfficerName} · {k.completedCount}/{k.traineeCount} completed of {k.maxSeats} seats</div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Drawer>
      )}

      {/* ── Class drawer ── */}
      {classId != null && (
        <Drawer
          onClose={() => setClassId(null)}
          header={cls ? (
            <div className="grow">
              <div className="row wrap mb-8" style={{ gap: 6 }}>
                <span className="id-chip">{cls.code}</span>
                <Badge tone={AUD[cls.course.audience]?.tone}>{AUD[cls.course.audience]?.label}</Badge>
                <Badge tone={CLASS_TONE[cls.status]} dot>{cls.status}</Badge>
                <Badge outline>{cls.mode}</Badge>
              </div>
              <div style={{ fontSize: 18, fontWeight: 700, lineHeight: 1.3 }}>{cls.name}</div>
              <div className="small muted mt-4"><span className="id-chip" style={{ marginRight: 6 }}>{cls.course.code}</span>{cls.course.title}</div>
            </div>
          ) : <div className="strong">Loading…</div>}
          footer={cls ? (
            <>
              <button className="btn btn-danger" onClick={() => deleteClass(cls)}><Icon name="trash" /> Delete class</button>
              <span className="spacer" />
              <button className="btn" onClick={() => setClassId(null)}>Close</button>
              <button className="btn" onClick={() => setClassModal({ mode: 'edit', cls, trainers, users })}><Icon name="edit" /> Edit class</button>
              <button className="btn btn-primary" onClick={() => setResultModal({ classId: cls.id, cls })} disabled={cls.trainees.length === 0 || cls.exams.length === 0}><Icon name="check" /> Record exam result</button>
            </>
          ) : undefined}
        >
          {!cls ? <Loading /> : (
            <div className="col gap-16">
              <div className="card"><div className="card-body">
                <div className="field-row">
                  <div>
                    <div className="field-label">Master Trainer</div>
                    <div className="row mt-4"><Avatar name={cls.masterTrainer.name} size="sm" color={users.find((u) => u.email === cls.masterTrainer.email)?.avatarColor} /><div><div className="strong small">{cls.masterTrainer.name}</div><div className="tiny muted">{cls.masterTrainer.email}</div></div></div>
                  </div>
                  <div>
                    <div className="field-label">Trainer Officer</div>
                    <div className="row mt-4"><Avatar name={cls.trainerOfficer.name} size="sm" color={users.find((u) => u.email === cls.trainerOfficer.email)?.avatarColor} /><div><div className="strong small">{cls.trainerOfficer.name}</div><div className="tiny muted">{cls.trainerOfficer.email}</div></div></div>
                  </div>
                </div>
                <div className="divider" />
                <dl className="kv">
                  <dt>Schedule</dt><dd>{fmtDateShort(cls.startDate)} – {fmtDateShort(cls.endDate)}</dd>
                  <dt>Mode / location</dt><dd>{cls.mode} · {cls.location || '—'}</dd>
                  <dt>Seats</dt><dd>{cls.stats.traineeCount} / {cls.maxSeats} enrolled ({cls.stats.seatsLeft} left) · {cls.stats.completedCount} completed ({cls.stats.completionRate}%)</dd>
                  <dt>Avg exam score</dt><dd>{cls.stats.avgScore ?? '—'} · {cls.stats.resultsCount} attempts recorded</dd>
                </dl>
              </div></div>

              <div>
                <div className="row-between mb-8">
                  <div className="section-title" style={{ fontSize: 13, marginBottom: 0 }}><Icon name="users" size={14} /> Trainees ({cls.trainees.length})</div>
                  <button className="btn btn-sm btn-primary" onClick={() => setTraineeModal(cls.id)}><Icon name="plus" /> Add trainee</button>
                </div>
                {cls.trainees.length === 0 && <div className="card"><EmptyState icon="users" title="No trainees enrolled" hint={`Add ${AUD[cls.course.audience]?.label || cls.course.audience} employees to this class.`} /></div>}
                {cls.trainees.map((t: any) => (
                  <div key={t.email} className="card mb-8">
                    <div className="card-body" style={{ padding: '10px 12px' }}>
                      <div className="row wrap" style={{ alignItems: 'flex-start' }}>
                        <Avatar name={t.name} size="sm" color={t.avatarColor} />
                        <div className="grow" style={{ minWidth: 180 }}>
                          <div className="row wrap" style={{ gap: 6 }}>
                            <span className="strong">{t.name}</span>
                            <Badge tone={t.status === 'completed' ? 'green' : t.status === 'in_progress' ? 'blue' : 'gray'} dot>{t.status.replace('_', ' ')}</Badge>
                            {t.certificateNo && <Badge tone="purple"><Icon name="award" size={11} /> {t.certificateNo}</Badge>}
                          </div>
                          <div className="tiny muted">{t.email} · {t.jobTitle}</div>
                        </div>
                        <div className="row" style={{ gap: 4 }}>
                          <button className="btn btn-sm" onClick={() => setResultModal({ classId: cls.id, cls, traineeEmail: t.email })}><Icon name="check" /> Record result</button>
                          <button className="btn btn-sm btn-ghost btn-icon" title="Remove trainee" onClick={() => removeTrainee(t)}><Icon name="trash" style={{ color: 'var(--red-600)' }} /></button>
                        </div>
                      </div>
                      <div className="table-wrap mt-8">
                        <table className="table table-compact">
                          <thead><tr><th>Exam</th><th>Kind</th><th className="num">Target / pass</th><th>Best score</th><th>Attempts</th><th>Status</th></tr></thead>
                          <tbody>
                            {t.progress.exams.map((ex: any) => (
                              <tr key={ex.examId}>
                                <td className="small strong">{ex.title}</td>
                                <td><Badge tone={KIND_TONE[ex.kind]}>{ex.kind}</Badge></td>
                                <td className="num small">{ex.passScore}/{ex.maxScore}</td>
                                <td className="small">{ex.bestScore ?? '—'}</td>
                                <td className="small">{ex.attempts}</td>
                                <td><Badge tone={ex.passed ? 'green' : ex.lastResult === 'failed' ? 'red' : ex.lastResult === 'absent' ? 'amber' : 'gray'} dot>{ex.passed ? 'Passed' : ex.lastResult === 'failed' ? 'Failed — retake needed' : ex.lastResult === 'absent' ? 'Absent' : 'Not taken'}</Badge></td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                      <div className="row wrap mt-8" style={{ gap: 8 }}>
                        <span className="small"><b>Weighted score:</b> {t.progress.weightedScore}</span>
                        <span className="small"><b>Passed:</b> {t.progress.passedExams}/{t.progress.totalExams}</span>
                        {t.completedAt && <span className="tiny muted">Completed {fmtRelative(t.completedAt)}</span>}
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </Drawer>
      )}

      {/* ── Modals ── */}
      {courseModal && <CourseModal mode={courseModal.mode} course={courseModal.course} email={email} onClose={() => setCourseModal(null)} onSaved={(c: any) => { setCourseModal(null); refresh(); if (c?.code) setCourseRef(c.code); }} />}
      {examModal && <ExamModal {...examModal} onClose={() => setExamModal(null)} onSaved={() => { setExamModal(null); refresh(); }} />}
      {classModal && <ClassModal {...classModal} email={email} courses={courses} trainers={trainers} masters={masters} officers={officers} onClose={() => setClassModal(null)} onSaved={(c: any) => { setClassModal(null); refresh(); if (c?.id) setClassId(c.id); }} />}
      {traineeModal != null && cls && <TraineeModal cls={cls} users={users} actor={email} onClose={() => setTraineeModal(null)} onSaved={() => { setTraineeModal(null); refresh(); }} />}
      {resultModal && <ResultModal {...resultModal} email={email} onClose={() => setResultModal(null)} onSaved={(msg: string) => { setResultModal(null); refresh(); if (msg) toast.push(msg, 'success'); }} />}
      {trainerModal && <TrainerModal {...trainerModal} email={email} onClose={() => setTrainerModal(null)} onSaved={() => { setTrainerModal(null); refresh(); }} />}
    </div>
  );
}

/* ───────────────────────────── Course modal ───────────────────────────── */

function CourseModal({ mode, course, email, onClose, onSaved }: any) {
  const toast = useToast();
  const [form, setForm] = useState<any>(course ? { code: course.code, title: course.title, description: course.description, audience: course.audience, category: course.category, durationHours: course.durationHours, status: course.status } : { code: '', title: '', description: '', audience: 'fresher', category: 'Engineering', durationHours: 24, status: 'active' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  async function submit() {
    setBusy(true); setErr(null);
    try {
      const res = mode === 'edit' ? await api(`/api/training/courses/${encodeURIComponent(form.code)}`, { method: 'PATCH', body: { ...form, actor: email } }) : await api('/api/training/courses', { method: 'POST', body: { ...form, durationHours: Number(form.durationHours), actor: email } });
      toast.push(mode === 'edit' ? `Course ${res.code} updated` : `Course ${res.code} created with a default final exam`, 'success');
      onSaved(res);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal title={mode === 'edit' ? `Edit course ${course.code}` : 'New training course'} size="lg" onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : mode === 'edit' ? 'Save changes' : 'Create course'}</button></>}>
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field-row-3">
          <div className="field"><label className="field-label">Course code *</label><input className="input mono" value={form.code} disabled={mode === 'edit'} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="e.g. FR-104" /></div>
          <div className="field"><label className="field-label">Audience *</label>
            <select className="select" value={form.audience} onChange={(e) => setForm({ ...form, audience: e.target.value })}><option value="fresher">Fresher — new graduates</option><option value="ojt">OJT — on-the-job trainees</option><option value="employee">Employee — full-time staff</option></select>
          </div>
          <div className="field"><label className="field-label">Status</label>
            <select className="select" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="active">Active</option><option value="draft">Draft</option><option value="archived">Archived</option></select>
          </div>
        </div>
        <div className="field"><label className="field-label">Title *</label><input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="Course title" autoFocus /></div>
        <div className="field-row">
          <div className="field"><label className="field-label">Category</label><input className="input" value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} placeholder="Engineering, Security, Sales, Professional Skills…" /></div>
          <div className="field"><label className="field-label">Duration (hours)</label><input type="number" min={0} className="input" value={form.durationHours} onChange={(e) => setForm({ ...form, durationHours: e.target.value })} /></div>
        </div>
        <div className="field"><label className="field-label">Description</label><textarea className="textarea" value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="Learning objectives, target audience, format…" /></div>
        {mode !== 'edit' && <div className="alert alert-info"><Icon name="info" size={15} /><div>Every course needs at least one exam and at least one final exam — a default <b>Final Exam</b> (weight 100%, pass 70/100) is created automatically. Add quizzes, midterms or practicals and adjust the weights afterwards.</div></div>}
      </div>
    </Modal>
  );
}

/* ───────────────────────────── Exam modal ───────────────────────────── */

function ExamModal({ courseCode, courseExams, exam, onClose, onSaved }: any) {
  const toast = useToast();
  const [form, setForm] = useState<any>(exam ? { title: exam.title, kind: exam.kind, weight: exam.weight, maxScore: exam.maxScore, passScore: exam.passScore, durationMinutes: exam.durationMinutes, instructions: exam.instructions } : { title: '', kind: 'quiz', weight: 20, maxScore: 100, passScore: 70, durationMinutes: 30, instructions: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const otherWeight = (courseExams || []).filter((e: any) => e.id !== exam?.id).reduce((s: number, e: any) => s + Number(e.weight), 0);
  async function submit() {
    setBusy(true); setErr(null);
    try {
      const body = { ...form, weight: Number(form.weight), maxScore: Number(form.maxScore), passScore: Number(form.passScore), durationMinutes: Number(form.durationMinutes) };
      if (exam) await api(`/api/training/exams/${exam.id}`, { method: 'PATCH', body });
      else await api(`/api/training/courses/${encodeURIComponent(courseCode)}/exams`, { method: 'POST', body });
      toast.push(exam ? 'Exam updated' : 'Exam added', 'success');
      onSaved();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal title={exam ? `Edit exam — ${courseCode}` : `Add exam — ${courseCode}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : exam ? 'Save changes' : 'Add exam'}</button></>}>
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field"><label className="field-label">Exam title *</label><input className="input" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="e.g. Final Exam — Software Engineering Foundations" autoFocus /></div>
        <div className="field-row-3">
          <div className="field"><label className="field-label">Kind *</label>
            <select className="select" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}><option value="quiz">Quiz</option><option value="midterm">Midterm</option><option value="practical">Practical</option><option value="final">Final exam</option></select>
          </div>
          <div className="field"><label className="field-label">Weight (%)</label><input type="number" min={0} max={100} className="input" value={form.weight} onChange={(e) => setForm({ ...form, weight: e.target.value })} /><div className="field-hint">Other exams: {otherWeight}% → total {otherWeight + Number(form.weight || 0)}%</div></div>
          <div className="field"><label className="field-label">Duration (minutes)</label><input type="number" min={1} max={600} className="input" value={form.durationMinutes} onChange={(e) => setForm({ ...form, durationMinutes: e.target.value })} /></div>
        </div>
        <div className="field-row">
          <div className="field"><label className="field-label">Max score</label><input type="number" min={1} className="input" value={form.maxScore} onChange={(e) => setForm({ ...form, maxScore: e.target.value })} /></div>
          <div className="field"><label className="field-label">Pass score</label><input type="number" min={0} className="input" value={form.passScore} onChange={(e) => setForm({ ...form, passScore: e.target.value })} /></div>
        </div>
        <div className="field"><label className="field-label">Instructions</label><textarea className="textarea" style={{ minHeight: 70 }} value={form.instructions} onChange={(e) => setForm({ ...form, instructions: e.target.value })} placeholder="Scope, allowed materials, grading notes…" /></div>
        {form.kind !== 'final' && exam?.isFinal && <div className="alert alert-warn"><Icon name="alert" size={15} /><div>Changing the only final exam of a course to another kind is rejected by the server.</div></div>}
      </div>
    </Modal>
  );
}

/* ───────────────────────────── Class modal ───────────────────────────── */

function ClassModal({ mode, cls, courseCode, email, courses, trainers, masters, officers, onClose, onSaved }: any) {
  const toast = useToast();
  const [form, setForm] = useState<any>(cls ? {
    course: cls.course.code, code: cls.code, name: cls.name, status: cls.status, startDate: cls.startDate, endDate: cls.endDate, mode: cls.mode, location: cls.location,
    maxSeats: cls.maxSeats, masterTrainer: cls.masterTrainer.email, trainerOfficer: cls.trainerOfficer.email,
  } : {
    course: courseCode || courses[0]?.code || '', code: '', name: '', status: 'planned', startDate: ymd(new Date()), endDate: ymd(new Date(Date.now() + 42 * 864e5)), mode: 'onsite', location: '', maxSeats: 20,
    masterTrainer: masters[0]?.email || '', trainerOfficer: officers[0]?.email || '',
  });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const selectedCourse = courses.find((c: any) => c.code === form.course);
  const auditors = trainers.filter((t: any) => t.email === form.masterTrainer || t.email === form.trainerOfficer);

  async function submit() {
    setBusy(true); setErr(null);
    try {
      const body = { ...form, maxSeats: Number(form.maxSeats), actor: email };
      const res = mode === 'edit' ? await api(`/api/training/classes/${cls.id}`, { method: 'PATCH', body: { ...body, course: undefined, code: undefined } }) : await api('/api/training/classes', { method: 'POST', body });
      toast.push(mode === 'edit' ? `Class ${res.code} updated` : `Class ${res.code} created`, 'success');
      onSaved(res);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal title={mode === 'edit' ? `Edit class ${cls.code}` : 'New training class'} size="lg" onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : mode === 'edit' ? 'Save changes' : 'Create class'}</button></>}>
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field-row-3">
          <div className="field"><label className="field-label">Course *</label>
            <select className="select" value={form.course} disabled={mode === 'edit'} onChange={(e) => setForm({ ...form, course: e.target.value })}>
              {courses.map((c: any) => <option key={c.code} value={c.code}>{c.code} — {c.title} ({AUD[c.audience]?.label})</option>)}
            </select>
          </div>
          <div className="field"><label className="field-label">Class code *</label><input className="input mono" value={form.code} disabled={mode === 'edit'} onChange={(e) => setForm({ ...form, code: e.target.value.toUpperCase() })} placeholder="e.g. FR-101-2027-02" /></div>
          <div className="field"><label className="field-label">Status</label>
            <select className="select" value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}><option value="planned">Planned</option><option value="ongoing">Ongoing</option><option value="completed">Completed</option><option value="cancelled">Cancelled</option></select>
          </div>
        </div>
        <div className="field"><label className="field-label">Class name</label><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder={selectedCourse ? `${selectedCourse.title} — ${form.code || 'cohort'}` : 'Class name'} /></div>
        <div className="field-row-3">
          <div className="field"><label className="field-label">Start date *</label><input type="date" className="input" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} /></div>
          <div className="field"><label className="field-label">End date *</label><input type="date" className="input" value={form.endDate} onChange={(e) => setForm({ ...form, endDate: e.target.value })} /></div>
          <div className="field"><label className="field-label">Max seats</label><input type="number" min={1} max={500} className="input" value={form.maxSeats} onChange={(e) => setForm({ ...form, maxSeats: e.target.value })} /></div>
        </div>
        <div className="field-row">
          <div className="field"><label className="field-label">Master Trainer * <span className="muted" style={{ fontWeight: 400 }}>(owner of content & grading)</span></label>
            <select className="select" value={form.masterTrainer} onChange={(e) => setForm({ ...form, masterTrainer: e.target.value })}>
              <option value="">Select Master Trainer…</option>
              {masters.map((t: any) => <option key={t.email} value={t.email}>{t.name} — {t.specialization}</option>)}
            </select>
          </div>
          <div className="field"><label className="field-label">Trainer Officer * <span className="muted" style={{ fontWeight: 400 }}>(coordinates the class)</span></label>
            <select className="select" value={form.trainerOfficer} onChange={(e) => setForm({ ...form, trainerOfficer: e.target.value })}>
              <option value="">Select Trainer Officer…</option>
              {officers.filter((t: any) => t.email !== form.masterTrainer).map((t: any) => <option key={t.email} value={t.email}>{t.name} — {t.specialization}</option>)}
            </select>
          </div>
        </div>
        <div className="field-row-3">
          <div className="field"><label className="field-label">Mode</label>
            <select className="select" value={form.mode} onChange={(e) => setForm({ ...form, mode: e.target.value })}><option value="onsite">Onsite</option><option value="online">Online</option><option value="hybrid">Hybrid</option></select>
          </div>
          <div className="field"><label className="field-label">Location</label><input className="input" value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} placeholder="e.g. Singapore HQ — L12 / Teams" /></div>
          <div className="field"><label className="field-label">Audience</label><div className="input" style={{ display: 'flex', alignItems: 'center', background: 'var(--bg-subtle)' }}>{selectedCourse ? <Badge tone={AUD[selectedCourse.audience]?.tone}>{AUD[selectedCourse.audience]?.label}</Badge> : '—'}</div></div>
        </div>
        <div className="field-hint">Master Trainer must be registered as <b>master_trainer</b> and Trainer Officer as <b>trainer_officer</b> (two different people). Register new trainers in the Trainers tab. Trainees enrolled in this class must match the course audience ({AUD[form.audience || selectedCourse?.audience]?.label || '—'}).</div>
      </div>
    </Modal>
  );
}

/* ───────────────────────────── Trainee modal ───────────────────────────── */

function TraineeModal({ cls, users, actor, onClose, onSaved }: any) {
  const toast = useToast();
  const enrolled = new Set(cls.trainees.map((t: any) => t.email));
  const [email, setEmail] = useState('');
  const [traineeType, setTraineeType] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const candidates = users.filter((u: any) => !enrolled.has(u.email));
  const selected = users.find((u: any) => u.email === email);
  const inferred = selected ? (selected.jobTitle || '').toLowerCase().startsWith('fresher') ? 'fresher' : (selected.jobTitle || '').toLowerCase().includes('ojt') ? 'ojt' : 'employee' : '';

  async function submit() {
    if (!email) { setErr('Select an employee'); return; }
    setBusy(true); setErr(null);
    try {
      const res = await api(`/api/training/classes/${cls.id}/trainees`, { method: 'POST', body: { email, traineeType: traineeType || undefined, actor } });
      toast.push(`${selected?.name || email} enrolled in ${cls.code}`, 'success');
      onSaved(res);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal title={`Add trainee — ${cls.code}`} subtitle={`Course ${cls.course.code} is for audience "${cls.course.audience}" · ${cls.stats.seatsLeft} seat(s) left`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy || !email}>{busy ? 'Enrolling…' : 'Enroll trainee'}</button></>}>
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field"><label className="field-label">Employee (shared directory account) *</label>
          <select className="select" value={email} onChange={(e) => { setEmail(e.target.value); setTraineeType(''); }}>
            <option value="">Select employee…</option>
            {candidates.map((u: any) => <option key={u.email} value={u.email}>{u.name} — {u.jobTitle} · {u.department}</option>)}
          </select>
          {selected && <div className="field-hint">Inferred trainee type from job title: <b>{inferred}</b> {inferred !== cls.course.audience && <span style={{ color: 'var(--red-600)' }}>— does not match the course audience "{cls.course.audience}" (enrollment will be rejected unless you override traineeType).</span>}</div>}
        </div>
        <div className="field"><label className="field-label">Trainee type</label>
          <select className="select" value={traineeType} onChange={(e) => setTraineeType(e.target.value)}>
            <option value="">Auto — infer from job title{inferred ? ` (${inferred})` : ''}</option><option value="fresher">Fresher</option><option value="ojt">OJT</option><option value="employee">Employee</option>
          </select>
          <div className="field-hint">Must match the course audience “{AUD[cls.course.audience]?.label || cls.course.audience}”.</div>
        </div>
      </div>
    </Modal>
  );
}

/* ───────────────────────────── Result modal ───────────────────────────── */

function ResultModal({ classId, cls, traineeEmail, email, onClose, onSaved }: any) {
  const [examId, setExamId] = useState<any>((cls.exams || []).find((e: any) => e.kind === 'final')?.id || cls.exams?.[0]?.id || '');
  const [trainee, setTrainee] = useState<any>(traineeEmail || cls.trainees[0]?.email || '');
  const [score, setScore] = useState('');
  const [absent, setAbsent] = useState(false);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const exam = cls.exams.find((e: any) => e.id === Number(examId));
  const traineeInfo = cls.trainees.find((t: any) => t.email === trainee);
  const examProgress = traineeInfo?.progress?.exams?.find((x: any) => x.examId === Number(examId));
  const nextAttempt = (examProgress?.attempts || 0) + 1;

  async function submit() {
    if (!examId || !trainee) { setErr('Exam and trainee are required'); return; }
    if (!absent && (score === '' || !Number.isFinite(Number(score)))) { setErr('Enter a score, or tick "absent"'); return; }
    setBusy(true); setErr(null);
    try {
      const res = await api('/api/training/results', { method: 'POST', body: { examId: Number(examId), classId, traineeEmail: trainee, score: absent ? undefined : Number(score), absent, note, actor: email } });
      const r = res.result;
      let msg = `${r.examTitle}: ${absent ? 'absent' : `${r.score}/${exam?.maxScore} → ${r.result}`} (attempt #${r.attemptNo})`;
      if (res.enrollment.status === 'completed') msg += ` · 🎓 ${traineeInfo?.name || trainee} completed the course! Certificate ${res.enrollment.certificateNo}`;
      onSaved(msg);
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }

  return (
    <Modal title={`Record exam result — ${cls.code}`} onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy}><Icon name="check" /> {busy ? 'Saving…' : 'Save result'}</button></>}>
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field-row">
          <div className="field"><label className="field-label">Exam *</label>
            <select className="select" value={examId} onChange={(e) => setExamId(e.target.value)}>
              {cls.exams.map((e: any) => <option key={e.id} value={e.id}>{e.sequenceNo}. {e.title} ({e.kind}, pass {e.passScore}/{e.maxScore})</option>)}
            </select>
          </div>
          <div className="field"><label className="field-label">Trainee *</label>
            <select className="select" value={trainee} onChange={(e) => setTrainee(e.target.value)}>
              {cls.trainees.map((t: any) => <option key={t.email} value={t.email}>{t.name} — {t.email}</option>)}
            </select>
          </div>
        </div>
        {exam && (
          <div className="alert alert-info" style={{ padding: '8px 10px' }}>
            <Icon name="info" size={15} style={{ flex: 'none', marginTop: 1 }} />
            <div><b>{exam.title}</b> ({exam.kind}, weight {exam.weight}%) — pass mark <b>{exam.passScore}/{exam.maxScore}</b>. {traineeInfo ? `${traineeInfo.name} has ${examProgress?.attempts || 0} attempt(s)${examProgress?.passed ? ` and already passed (best ${examProgress.bestScore})` : ''}; this will be attempt #${nextAttempt}.` : ''}</div>
          </div>
        )}
        <div className="field-row">
          <div className="field"><label className="field-label">Score {absent ? '' : '*'}</label><input type="number" step="0.5" min={0} max={exam?.maxScore} className="input" value={score} disabled={absent} onChange={(e) => setScore(e.target.value)} placeholder={exam ? `0 – ${exam.maxScore}` : 'Score'} /></div>
          <div className="field"><label className="field-label">Or</label><label className="checkbox-row" style={{ height: 34 }}><input type="checkbox" checked={absent} onChange={(e) => { setAbsent(e.target.checked); if (e.target.checked) setScore(''); }} /> Trainee was absent</label></div>
        </div>
        <div className="field"><label className="field-label">Note</label><input className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Optional grader note" /></div>
        <div className="field-hint">Retakes are supported: just record another result — the attempt number increments automatically. Once every exam of the course has a passing attempt, the trainee is marked completed and a certificate number is issued.</div>
      </div>
    </Modal>
  );
}

/* ───────────────────────────── Trainer modal ───────────────────────────── */

function TrainerModal({ users, existing, trainer, email, onClose, onSaved }: any) {
  const toast = useToast();
  const [form, setForm] = useState<any>(trainer ? { email: trainer.email, trainerRole: trainer.trainerRole, specialization: trainer.specialization, yearsExperience: trainer.yearsExperience, bio: trainer.bio } : { email: '', trainerRole: 'master_trainer', specialization: '', yearsExperience: 5, bio: '' });
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const taken = new Set((existing || []).map((t: any) => t.email));
  async function submit() {
    if (!form.email) { setErr('Select an employee'); return; }
    setBusy(true); setErr(null);
    try {
      await api('/api/training/trainers', { method: 'POST', body: { ...form, yearsExperience: Number(form.yearsExperience), actor: email } });
      toast.push(trainer ? 'Trainer updated' : `${form.email} registered as ${ROLE_LABEL[form.trainerRole]}`, 'success');
      onSaved();
    } catch (e: any) { setErr(e.message); } finally { setBusy(false); }
  }
  return (
    <Modal title={trainer ? `Edit trainer — ${trainer.name}` : 'Register trainer'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose} disabled={busy}>Cancel</button><button className="btn btn-primary" onClick={submit} disabled={busy}>{busy ? 'Saving…' : trainer ? 'Save changes' : 'Register trainer'}</button></>}>
      <div className="form-grid">
        {err && <ErrorBox message={err} />}
        <div className="field-row">
          <div className="field"><label className="field-label">Employee *</label>
            <select className="select" value={form.email} disabled={!!trainer} onChange={(e) => setForm({ ...form, email: e.target.value })}>
              <option value="">Select employee…</option>
              {users.filter((u: any) => trainer ? u.email === trainer.email : !taken.has(u.email)).map((u: any) => <option key={u.email} value={u.email}>{u.name} — {u.jobTitle}</option>)}
            </select>
          </div>
          <div className="field"><label className="field-label">Trainer role *</label>
            <select className="select" value={form.trainerRole} onChange={(e) => setForm({ ...form, trainerRole: e.target.value })}><option value="master_trainer">Master Trainer</option><option value="trainer_officer">Trainer Officer</option></select>
          </div>
        </div>
        <div className="field-row">
          <div className="field"><label className="field-label">Specialization</label><input className="input" value={form.specialization} onChange={(e) => setForm({ ...form, specialization: e.target.value })} placeholder="e.g. Cloud Architecture & SRE" /></div>
          <div className="field"><label className="field-label">Years of experience</label><input type="number" min={0} max={60} className="input" value={form.yearsExperience} onChange={(e) => setForm({ ...form, yearsExperience: e.target.value })} /></div>
        </div>
        <div className="field"><label className="field-label">Bio</label><textarea className="textarea" style={{ minHeight: 70 }} value={form.bio} onChange={(e) => setForm({ ...form, bio: e.target.value })} /></div>
        <div className="field-hint">A class needs one <b>Master Trainer</b> and one <b>Trainer Officer</b>. Changing a trainer's role is rejected while they are still assigned in the old role.</div>
      </div>
    </Modal>
  );
}
