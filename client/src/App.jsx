import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity, ArrowDown, ArrowRight, ArrowUpRight, Award, BarChart3, BookOpen,
  CalendarDays, Check, CheckCircle2, ChevronDown, ChevronLeft, ChevronRight,
  Circle, Clock3, Command, Flame, Focus, Gauge, GraduationCap, LogOut,
  Menu, MoreHorizontal, Pause, Pencil, Play, Plus, Search, Settings2, Sparkles,
  Target, Trash2, TrendingUp, X, Zap
} from 'lucide-react';
import { api, localDate } from './api.js';

const navItems = [
  { id: 'dashboard', label: 'Dashboard', icon: Gauge },
  { id: 'focus', label: 'Focus room', icon: Focus },
  { id: 'subjects', label: 'Subjects', icon: BookOpen },
  { id: 'tasks', label: 'Tasks', icon: CheckCircle2 },
  { id: 'calendar', label: 'Calendar', icon: CalendarDays },
  { id: 'journal', label: 'Study journal', icon: Command },
  { id: 'analytics', label: 'Analytics', icon: BarChart3 }
];
const colors = ['#8c7bff', '#58c8bd', '#ffb46b', '#e879a8', '#76a9ff', '#d2c26f'];
const emptyDashboard = { todayMinutes: 0, weeklyMinutes: 0, monthlyMinutes: 0, daysStudied: 0, goalMinutes: 120, goalPercent: 0, currentStreak: 0, longestStreak: 0, week: [], heatmap: [], subjectMinutes: [], recentSessions: [], tasks: [], achievements: [] };
const fmtHours = (minutes) => `${(minutes / 60).toFixed(minutes >= 600 ? 0 : 1)}h`;
const timeLabel = (date) => new Date(date).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
const humanDate = (date) => new Date(`${date}T12:00:00`).toLocaleDateString([], { month: 'long', day: 'numeric', year: 'numeric' });

function App() {
  const [user, setUser] = useState(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [page, setPage] = useState('dashboard');
  const [collapsed, setCollapsed] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [data, setData] = useState({ subjects: [], sessions: [], tasks: [], journals: [], dashboard: emptyDashboard });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [modal, setModal] = useState(null);
  const [selectedDate, setSelectedDate] = useState(localDate());
  const [month, setMonth] = useState(new Date());
  const [running, setRunning] = useState(null);
  const [elapsed, setElapsed] = useState(0);
  const [focusMinutes, setFocusMinutes] = useState(25);
  const [timerPresets, setTimerPresets] = useState({ focus: 25, short: 5, long: 15 });
  const [focusMode, setFocusMode] = useState('focus');
  const [timerKind, setTimerKind] = useState('focus');
  const [timerState, setTimerState] = useState('idle');
  const [searchOpen, setSearchOpen] = useState(false);
  const completionHandled = useRef(false);

  const refresh = useCallback(async () => {
    if (!localStorage.getItem('studyos-token')) return;
    setLoading(true);
    setError('');
    try {
      const today = localDate();
      const [dashboard, subjects, sessions, tasks, journals] = await Promise.all([
        api(`/dashboard?date=${today}&timeZone=${encodeURIComponent(Intl.DateTimeFormat().resolvedOptions().timeZone)}`),
        api('/subjects'), api('/sessions'), api('/tasks'), api('/journals')
      ]);
      setData({ dashboard, subjects, sessions, tasks, journals });
    } catch (err) {
      if (err.message.includes('session') || err.message.includes('sign in')) {
        localStorage.removeItem('studyos-token');
        setUser(null);
      }
      useEffect(() => {
        if (timerState !== 'done') { completionHandled.current = false; return; }
        if (completionHandled.current) return;
        completionHandled.current = true;
        if ('Notification' in window && Notification.permission === 'granted') {
          new Notification(focusMode === 'focus' ? 'Focus session complete' : 'Break complete', {
            body: focusMode === 'focus' ? 'Your study session was saved.' : 'Ready for your next focus session.'
          });
        }
        completeFocus();
      }, [timerState, focusMode]);
      setError(err.message);
    } finally { setLoading(false); }
  }, []);

  useEffect(() => {
    api('/auth/me').then(({ user: current }) => setUser(current)).catch(() => localStorage.removeItem('studyos-token')).finally(() => setAuthLoading(false));
  }, []);
  useEffect(() => { if (user) refresh(); }, [user, refresh]);
  useEffect(() => { if (!toast) return; const timer = setTimeout(() => setToast(''), 3200); return () => clearTimeout(timer); }, [toast]);
  useEffect(() => {
    if (timerState !== 'running') return;
    const timer = setInterval(() => setElapsed((value) => timerKind === 'manual' ? value + 1 : Math.min(value + 1, focusMinutes * 60)), 1000);
    return () => clearInterval(timer);
  }, [timerState, focusMinutes, timerKind]);
  useEffect(() => {
    if (timerState !== 'running' || timerKind === 'manual' || elapsed < focusMinutes * 60) return;
    setTimerState('done');
    setToast(`${focusMode === 'focus' ? 'Focus session' : 'Break'} complete. Take a moment to reset.`);
  }, [elapsed, focusMinutes, focusMode, timerKind, timerState]);

  async function saveRecord(path, body, method = 'POST', id) {
    try {
      await api(id ? `${path}/${id}` : path, { method, body: JSON.stringify(body) });
      setModal(null);
      setToast(method === 'PATCH' ? 'Changes saved.' : 'Added successfully.');
      await refresh();
      return true;
    } catch (err) { setError(err.message); return false; }
  }
  async function removeRecord(path, id) {
    if (!window.confirm('Delete this record? This cannot be undone.')) return;
    try { await api(`${path}/${id}`, { method: 'DELETE' }); setToast('Record deleted.'); await refresh(); }
    catch (err) { setError(err.message); }
  }
  async function toggleTask(task) {
    try { await api(`/tasks/${task._id}`, { method: 'PATCH', body: JSON.stringify({ completed: !task.completed }) }); await refresh(); }
    catch (err) { setError(err.message); }
  }
  async function logout() {
    let logoutError = '';
    try { await api('/auth/logout', { method: 'POST' }); }
    catch (err) { logoutError = `Signed out on this device, but server revocation failed: ${err.message}`; }
    localStorage.removeItem('studyos-token');
    setUser(null); setPage('dashboard'); setData({ subjects: [], sessions: [], tasks: [], journals: [], dashboard: emptyDashboard });
    setRunning(null); setTimerState('idle'); setElapsed(0); setError(logoutError);
  }
  async function authSubmit(event, mode) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    try {
      const result = await api(`/auth/${mode}`, { method: 'POST', body: JSON.stringify(Object.fromEntries(form)) });
      localStorage.setItem('studyos-token', result.token);
      setUser(result.user);
      return true;
    } catch (err) { setError(err.message); return false; }
  }
  function startTracking() { setRunning({ kind: 'manual', startedAt: new Date(), subject: data.subjects[0]?.name || '', clientId: crypto.randomUUID() }); setElapsed(0); setTimerKind('manual'); setTimerState('running'); }
  async function endTracking() {
    if (!running) return;
    const durationMinutes = Math.max(1, Math.round(elapsed / 60));
    const endedAt = new Date();
    const saved = await saveRecord('/sessions', { subject: running.subject || 'General study', startedAt: running.startedAt, endedAt, durationMinutes, source: 'timer', description: 'Tracked study session', clientId: running.clientId || crypto.randomUUID() });
    if (!saved) return;
    setRunning(null); setElapsed(0); setTimerKind('focus'); setTimerState('idle');
  }
  async function completeFocus() {
    if (focusMode === 'focus') {
      const endedAt = new Date();
      const startedAt = running?.startedAt || new Date(endedAt.getTime() - focusMinutes * 60000);
      const saved = await saveRecord('/sessions', { subject: running?.subject || data.subjects[0]?.name || 'Focused study', topic: running?.topic || '', startedAt, endedAt, durationMinutes: focusMinutes, source: 'focus', description: 'Completed focus session', clientId: running?.clientId || crypto.randomUUID() });
      if (saved) setRunning(null);
    } else { setRunning(null); setTimerState('idle'); setElapsed(0); setToast('Break complete. Ready when you are.'); }
  }

  if (authLoading) return <div className="boot"><div className="brand-mark"><GraduationCap size={24} /></div><div className="loader" /></div>;
  if (!user) return <AuthScreen onSubmit={authSubmit} error={error} clearError={() => setError('')} />;

  const title = navItems.find((item) => item.id === page)?.label || 'Dashboard';
  return <div className={`app-shell ${collapsed ? 'sidebar-collapsed' : ''}`}>
    <aside className={`sidebar ${mobileNav ? 'mobile-open' : ''}`}>
      <div className="brand"><div className="brand-mark"><GraduationCap size={21} strokeWidth={2.2} /></div><span className="brand-name">study<span>os</span></span><button className="icon-btn sidebar-collapse" onClick={() => setCollapsed(!collapsed)} aria-label="Collapse sidebar"><ChevronLeft size={17} /></button></div>
      <div className="workspace-label">WORKSPACE</div>
      <nav className="side-nav">
        {navItems.map(({ id, label, icon: Icon }) => <button key={id} className={`nav-link ${page === id ? 'active' : ''}`} onClick={() => { setPage(id); setMobileNav(false); }} title={collapsed ? label : undefined}><Icon size={18} /><span>{label}</span>{id === 'focus' && <span className="nav-live" />}</button>)}
      </nav>
      <div className="sidebar-bottom">
        <div className="mini-goal"><div className="mini-goal-top"><Target size={15} /><span>Daily goal</span><strong>{data.dashboard.goalPercent}%</strong></div><div className="progress-track"><div className="progress-fill" style={{ width: `${data.dashboard.goalPercent}%` }} /></div><small>{fmtHours(data.dashboard.todayMinutes)} of 2h focused</small></div>
        <button className="nav-link" onClick={logout}><LogOut size={18} /><span>Sign out</span></button>
        <div className="user-mini"><div className="avatar">{user.name?.slice(0, 1).toUpperCase()}</div><div className="user-info"><b>{user.name}</b><small>Personal workspace</small></div><MoreHorizontal size={17} className="muted-icon" /></div>
      </div>
    </aside>
    {mobileNav && <button className="mobile-backdrop" aria-label="Close menu" onClick={() => setMobileNav(false)} />}
    <main className="main-area">
      <header className="topbar"><div className="topbar-left"><button className="icon-btn mobile-menu" onClick={() => setMobileNav(true)} aria-label="Open menu"><Menu size={20} /></button><div className="breadcrumbs"><span>Workspace</span><ChevronRight size={14} /><b>{title}</b></div></div><div className="topbar-actions"><div className="date-chip"><CalendarDays size={15} />{new Date().toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}</div><button className="icon-btn search-btn" onClick={() => setSearchOpen(!searchOpen)} aria-label="Search"><Search size={18} /></button><div className="avatar top-avatar">{user.name?.slice(0, 1).toUpperCase()}</div></div></header>
      {searchOpen && <div className="search-panel"><Search size={17} /><input autoFocus placeholder="Search pages, subjects, tasks..." onKeyDown={(event) => { const found = navItems.find((item) => item.label.toLowerCase().includes(event.target.value.toLowerCase())); if (event.key === 'Enter' && found) { setPage(found.id); setSearchOpen(false); } }} /><span>↵</span><button className="icon-btn" onClick={() => setSearchOpen(false)}><X size={15} /></button></div>}
      <div className="page-wrap">
        {error && <div className="error-banner"><span>{error}</span><button onClick={() => setError('')}><X size={16} /></button></div>}
        {loading && <div className="loading-line" />}
        {page === 'dashboard' && <Dashboard data={data} user={user} onNavigate={setPage} onAdd={() => setModal({ type: 'session' })} onEditSession={(item) => setModal({ type: 'session', item })} onDeleteSession={(id) => removeRecord('/sessions', id)} onToggleTask={toggleTask} onStartTracking={startTracking} onPauseTracking={() => setTimerState('paused')} onResumeTracking={() => setTimerState('running')} onEndTracking={endTracking} running={running} timerState={timerState} elapsed={elapsed} />}
        {page === 'focus' && <FocusPage subjects={data.subjects} mode={focusMode} setMode={setFocusMode} minutes={focusMinutes} setMinutes={setFocusMinutes} presets={timerPresets} setPresets={setTimerPresets} elapsed={elapsed} state={timerState} setState={setTimerState} setElapsed={setElapsed} setRunning={setRunning} running={running} onComplete={completeFocus} onEndTracking={endTracking} setTimerKind={setTimerKind} />}
        {page === 'subjects' && <SubjectsPage subjects={data.subjects} sessions={data.sessions} onAdd={() => setModal({ type: 'subject' })} onEdit={(item) => setModal({ type: 'subject', item })} onDelete={(id) => removeRecord('/subjects', id)} onRefresh={refresh} />}
        {page === 'tasks' && <TasksPage tasks={data.tasks} onAdd={() => setModal({ type: 'task' })} onEdit={(item) => setModal({ type: 'task', item })} onDelete={(id) => removeRecord('/tasks', id)} onToggle={toggleTask} />}
        {page === 'calendar' && <CalendarPage month={month} setMonth={setMonth} selectedDate={selectedDate} setSelectedDate={setSelectedDate} sessions={data.sessions} tasks={data.tasks} />}
        {page === 'journal' && <JournalPage journals={data.journals} selectedDate={selectedDate} setSelectedDate={setSelectedDate} onSave={(entry) => saveRecord('/journals', entry, entry._id ? 'PATCH' : 'POST', entry._id)} />}
        {page === 'analytics' && <AnalyticsPage data={data} onEditSession={(item) => setModal({ type: 'session', item })} onDeleteSession={(id) => removeRecord('/sessions', id)} onExport={async () => { try { const response = await api('/reports/export'); const blob = await response.blob(); const link = document.createElement('a'); link.href = URL.createObjectURL(blob); link.download = 'studyos-report.csv'; link.click(); URL.revokeObjectURL(link.href); } catch (err) { setError(err.message); } }} />}
        {modal && <RecordModal modal={modal} subjects={data.subjects} onClose={() => setModal(null)} onSave={saveRecord} />}
      </div>
    </main>
    {toast && <div className="toast"><CheckCircle2 size={17} />{toast}<button onClick={() => setToast('')}><X size={15} /></button></div>}
  </div>;
}

function AuthScreen({ onSubmit, error, clearError }) {
  const [mode, setMode] = useState('login');
  const [submitting, setSubmitting] = useState(false);
  async function submit(event) {
    setSubmitting(true);
    try { await onSubmit(event, mode); }
    finally { setSubmitting(false); }
  }
  return <main className="auth-page"><div className="auth-art"><div className="auth-glow" /><div className="auth-brand"><div className="brand-mark"><GraduationCap size={22} /></div><span className="brand-name">study<span>os</span></span></div><div className="auth-message"><div className="eyebrow"><Sparkles size={14} /> YOUR PERSONAL LEARNING OS</div><h1>Small steps.<br /><span>Big momentum.</span></h1><p>Build your study rhythm, stay focused, and make progress you can actually see.</p><div className="auth-quote"><div className="quote-stars">★★★★★</div><p>“A calmer way to show up for the goals that matter.”</p><span>Made for curious minds</span></div></div><div className="auth-art-foot">PLAN SMART. STUDY CONSISTENTLY. ACHIEVE MORE.</div></div><section className="auth-panel"><div className="auth-form-wrap"><div className="auth-mobile-brand"><div className="brand-mark"><GraduationCap size={20} /></div><span className="brand-name">study<span>os</span></span></div><div className="auth-heading"><div className="eyebrow">{mode === 'login' ? 'WELCOME BACK' : 'GET STARTED'}</div><h2>{mode === 'login' ? 'Sign in to your space' : 'Create your account'}</h2><p>{mode === 'login' ? 'Your next focused session is waiting.' : 'A little consistency goes a long way.'}</p></div>
    <form className="auth-form" onSubmit={submit}>{mode === 'signup' && <label>Your name<input name="name" autoComplete="name" placeholder="Alex Morgan" maxLength="60" required /></label>}<label>Email address<input name="email" type="email" autoComplete="email" placeholder="you@example.com" required /></label><label>Password<input name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} placeholder="At least 8 characters" minLength="8" required /></label>{error && <div className="auth-error">{error}<button type="button" onClick={clearError}><X size={14} /></button></div>}<button className="primary-btn auth-submit" type="submit" disabled={submitting}>{submitting ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}<ArrowRight size={17} /></button></form>
    <div className="auth-switch">{mode === 'login' ? 'New to StudyOS?' : 'Already have an account?'} <button onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); clearError(); }}>{mode === 'login' ? 'Create an account' : 'Sign in'}</button></div><div className="auth-privacy"><span>🔒</span> Your study data stays private and yours.</div></div><div className="auth-panel-foot">© 2025 STUDYOS <span>•</span> BUILT FOR YOUR NEXT CHAPTER</div></section></main>;
}

function PageHeading({ eyebrow, title, subtitle, action }) {
  return <div className="page-heading"><div><div className="eyebrow">{eyebrow}</div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{action}</div>;
}
function MetricCard({ label, value, note, icon: Icon, tone = 'purple', trend }) {
  return <article className={`metric-card tone-${tone}`}><div className="metric-top"><span>{label}</span><div className="metric-icon"><Icon size={17} /></div></div><div className="metric-value">{value}</div><div className="metric-note">{trend && <span className="trend"><ArrowUpRight size={14} />{trend}</span>}{note}</div></article>;
}
function Dashboard({ data, user, onNavigate, onAdd, onEditSession, onDeleteSession, onToggleTask, onStartTracking, onPauseTracking, onResumeTracking, onEndTracking, running, timerState, elapsed }) {
  const dash = data.dashboard;
  const tasks = dash.tasks || [];
  const done = tasks.filter((task) => task.completed).length;
  const hour = new Date().getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 18 ? 'Good afternoon' : 'Good evening';
  return <><PageHeading eyebrow={new Date().toLocaleDateString([], { weekday: 'long', month: 'long', day: 'numeric' }).toUpperCase()} title={<>{greeting}, {user.name.split(' ')[0]} <span className="wave">✦</span></>} subtitle="A little progress today adds up to a lot over time." action={<button className="primary-btn" onClick={onAdd}><Plus size={17} />Log study time</button>} />
    <section className="metric-grid"><MetricCard label="Current streak" value={`${dash.currentStreak} ${dash.currentStreak === 1 ? 'day' : 'days'}`} note={`Longest: ${dash.longestStreak} days`} icon={Flame} tone="orange" /><MetricCard label="Today’s focus" value={fmtHours(dash.todayMinutes)} note={`${dash.goalPercent}% of daily goal`} icon={Clock3} tone="blue" /><MetricCard label="This week" value={fmtHours(dash.weeklyMinutes)} note={`${dash.daysStudied} study days`} icon={Activity} tone="teal" /><MetricCard label="This month" value={fmtHours(dash.monthlyMinutes)} note="Keep your rhythm going" icon={TrendingUp} tone="purple" /></section>
    <div className="dashboard-grid"><section className="panel weekly-panel"><div className="panel-heading"><div><h2>Your week</h2><p>Study time, day by day</p></div><button className="text-action" onClick={() => onNavigate('analytics')}>View analytics <ArrowRight size={14} /></button></div><WeekChart week={dash.week} /></section>
    <section className="panel goal-panel"><div className="panel-heading"><div><h2>Daily focus goal</h2><p>Your consistency, one day at a time</p></div><button className="icon-btn" onClick={() => onNavigate('analytics')} aria-label="View goal analytics"><MoreHorizontal size={18} /></button></div><div className="goal-visual"><div className="goal-ring" style={{ '--percent': `${Math.min(dash.goalPercent, 100)}%` }}><div className="goal-ring-inner"><Target size={20} /><strong>{dash.goalPercent}<small>%</small></strong></div></div><div className="goal-copy"><strong>{dash.goalPercent >= 100 ? 'Goal reached!' : 'You’re building a habit'}</strong><span>{fmtHours(dash.todayMinutes)} of 2h completed</span><div className="progress-track"><div className="progress-fill" style={{ width: `${dash.goalPercent}%` }} /></div></div></div><div className="goal-footer"><span><span className="legend-dot purple-dot" />Daily target</span><b>2h 00m</b></div></section></div>
    <div className="dashboard-grid lower-grid"><section className="panel heat-panel"><div className="panel-heading"><div><h2>Study consistency</h2><p>Your activity over the last 6 months</p></div><span className="subtle-badge"><span className="legend-dot green-dot" />{data.sessions.length} sessions</span></div><Heatmap values={dash.heatmap} /></section>
    <section className="panel subjects-panel"><div className="panel-heading"><div><h2>Subject mix</h2><p>Where your time goes</p></div><button className="text-action" onClick={() => onNavigate('subjects')}>All subjects <ArrowRight size={14} /></button></div>{dash.subjectMinutes?.length ? <div className="subject-mix">{dash.subjectMinutes.slice(0, 4).map((subject) => <div className="mix-row" key={subject.name}><span className="mix-dot" style={{ background: subject.color }} /><span className="mix-name">{subject.name}</span><div className="mix-track"><i style={{ background: subject.color, width: `${Math.max(4, subject.minutes / Math.max(1, dash.subjectMinutes[0].minutes) * 100)}%` }} /></div><b>{fmtHours(subject.minutes)}</b></div>)}</div> : <EmptyState icon={BookOpen} title="Your subjects will show up here" text="Add a subject and log your first session." action="Add a subject" onClick={() => onNavigate('subjects')} />}</section></div>
    <div className="dashboard-grid lower-grid activity-grid"><section className="panel recent-panel"><div className="panel-heading"><div><h2>Recent sessions</h2><p>A quick look at your latest progress</p></div><button className="text-action" onClick={() => onNavigate('analytics')}>Session history <ArrowRight size={14} /></button></div>{data.sessions.length ? <div className="activity-list">{data.sessions.slice(0, 4).map((session) => <div className="activity-item" key={session._id}><div className="activity-symbol" style={{ color: data.subjects.find((s) => s.name === session.subject)?.color || '#8c7bff' }}><BookOpen size={16} /></div><div className="activity-main"><b>{session.subject}</b><span>{session.topic || session.description || 'Study session'} · {new Date(session.startedAt).toLocaleDateString([], { month: 'short', day: 'numeric' })}</span></div><b className="activity-duration">{fmtHours(session.durationMinutes)}</b><button className="icon-btn session-action" onClick={() => onEditSession(session)} aria-label="Edit session"><Pencil size={13} /></button><button className="icon-btn danger-hover session-action" onClick={() => onDeleteSession(session._id)} aria-label="Delete session"><Trash2 size={13} /></button></div>)}</div> : <EmptyState icon={Clock3} title="Ready when you are" text="Log your first study session to see your progress here." action="Log a session" onClick={onAdd} />}</section>
    <section className="panel today-panel"><div className="panel-heading"><div><h2>Today’s plan</h2><p>{done} of {tasks.length} tasks completed</p></div><button className="text-action" onClick={() => onNavigate('tasks')}>View all <ArrowRight size={14} /></button></div><div className="task-progress"><div className="progress-track"><div className="progress-fill" style={{ width: `${tasks.length ? done / tasks.length * 100 : 0}%` }} /></div><span>{tasks.length ? Math.round(done / tasks.length * 100) : 0}%</span></div>{tasks.length ? <div className="today-tasks">{tasks.slice(0, 4).map((task) => <button className={`today-task ${task.completed ? 'is-done' : ''}`} key={task._id} onClick={() => onToggleTask(task)}><span className="task-check">{task.completed && <Check size={12} />}</span><span>{task.title}</span><span className={`priority-dot priority-${task.priority.toLowerCase()}`} /></button>)}</div> : <EmptyState icon={CheckCircle2} title="A clear mind starts here" text="Add a task to plan your study day." action="Plan a task" onClick={() => onNavigate('tasks')} />}</section></div>
    <section className="inspiration-strip"><div className="inspiration-icon"><Sparkles size={18} /></div><div><b>{running?.kind === 'manual' ? `Tracking ${running.subject || 'a study session'}` : running?.kind === 'focus' && timerState === 'done' ? 'Your focus session is ready to save' : 'Progress isn’t always loud.'}</b><span>{running?.kind === 'manual' || (running?.kind === 'focus' && timerState === 'done') ? `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')} elapsed · ${timerState === 'paused' ? 'Paused' : timerState === 'done' ? 'Complete' : 'In progress'}` : 'Showing up for your goals today is already a win. Keep going.'}</span></div>{running?.kind === 'manual' || (running?.kind === 'focus' && timerState === 'done') ? <div className="tracking-controls">{timerState === 'done' ? <button onClick={onEndTracking}><Check size={15} />Save session</button> : timerState === 'paused' ? <button onClick={onResumeTracking}><Play size={15} />Resume</button> : <button onClick={onPauseTracking}><Pause size={15} />Pause</button>}{running.kind === 'manual' && <button onClick={onEndTracking}><Check size={15} />End session</button>}</div> : <button onClick={running ? () => onNavigate('focus') : onStartTracking}>{running ? 'Focus timer' : <><Play size={15} />Start tracking</>}<ArrowRight size={15} /></button>}</section>
  </>;
}

function WeekChart({ week = [] }) {
  const max = Math.max(120, ...week.map((d) => d.minutes));
  const today = localDate();
  return <div className="week-chart">{week.map((item) => <div className="chart-col" key={item.date}><span className="bar-value">{item.minutes ? fmtHours(item.minutes) : ''}</span><div className="bar-area"><div className={`week-bar ${item.date === today ? 'bar-today' : ''}`} style={{ height: `${Math.max(item.minutes ? 7 : 3, item.minutes / max * 100)}%` }}><i /></div></div><span className={`bar-label ${item.date === today ? 'active-day' : ''}`}>{item.day}</span></div>)}</div>;
}
function Heatmap({ values = [] }) {
  const monthLabels = Array.from({ length: 6 }, (_, index) => {
    const date = new Date();
    date.setDate(1);
    date.setMonth(date.getMonth() - (5 - index));
    return date.toLocaleDateString([], { month: 'short' });
  });
  return <div className="heatmap-wrap"><div className="heat-month-labels">{monthLabels.map((label) => <span key={label}>{label}</span>)}</div><div className="heatmap">{values.map((item) => <div className={`heat-cell heat-${item.minutes === 0 ? 0 : item.minutes < 30 ? 1 : item.minutes < 60 ? 2 : item.minutes < 120 ? 3 : 4}`} key={item.date} title={`${item.date} · ${item.minutes} min`} />)}</div><div className="heat-legend"><span>Less</span>{[0, 1, 2, 3, 4].map((level) => <i className={`heat-cell heat-${level}`} key={level} />)}<span>More</span></div></div>;
}
function EmptyState({ icon: Icon, title, text, action, onClick }) {
  return <div className="empty-state"><div className="empty-icon"><Icon size={19} /></div><b>{title}</b><p>{text}</p>{action && <button className="empty-action" onClick={onClick}>{action} <ArrowRight size={13} /></button>}</div>;
}

function FocusPage({ subjects, mode, setMode, minutes, setMinutes, presets, setPresets, elapsed, state, setState, setElapsed, setRunning, running, onComplete, onEndTracking, setTimerKind }) {
  const remaining = Math.max(0, minutes * 60 - elapsed);
  const display = running?.kind === 'manual'
    ? `${String(Math.floor(elapsed / 60)).padStart(2, '0')}:${String(elapsed % 60).padStart(2, '0')}`
    : `${String(Math.floor(remaining / 60)).padStart(2, '0')}:${String(remaining % 60).padStart(2, '0')}`;
  const [subject, setSubject] = useState(subjects[0]?.name || '');
  const [topic, setTopic] = useState('');
  useEffect(() => { if (!subject && subjects.length) setSubject(subjects[0].name); }, [subjects, subject]);
  const progress = elapsed / Math.max(1, minutes * 60) * 100;
  function start() {
    if (state === 'done') {
      if (running?.kind === 'focus') onComplete();
      else { setElapsed(0); setState('idle'); }
      return;
    }
    if (state === 'paused') { setState('running'); return; }
    if (state === 'running') { setState('paused'); return; }
    setTimerKind('focus');
    if ('Notification' in window && Notification.permission === 'default') Notification.requestPermission().catch(() => {});
    setRunning({ kind: 'focus', subject, topic, startedAt: new Date(), clientId: crypto.randomUUID() });
    setState('running');
  }
  return <>
    <PageHeading eyebrow="MAKE SPACE TO THINK" title="Focus room" subtitle="One thing at a time. Let the rest wait." />
    <div className="focus-layout">
      <section className="panel focus-timer-panel">
        <div className="focus-tabs">{[['focus', 'Focus'], ['short', 'Short break'], ['long', 'Long break']].map(([key, label]) => <button className={mode === key ? 'selected' : ''} key={key} disabled={state === 'running' || state === 'paused'} onClick={() => { setMode(key); setElapsed(0); setState('idle'); setRunning(null); setTimerKind('focus'); setMinutes(presets[key]); }}>{label}</button>)}</div>
        <div className="timer-stage">
          <div className="timer-halo" />
          <svg className="timer-svg" viewBox="0 0 250 250"><circle className="timer-track" cx="125" cy="125" r="112" /><circle className="timer-progress" cx="125" cy="125" r="112" style={{ strokeDasharray: `${2 * Math.PI * 112}`, strokeDashoffset: `${2 * Math.PI * 112 * (1 - progress / 100)}` }} /></svg>
          <div className="timer-content"><div className="timer-status"><span className={`status-pip ${state}`} />{running?.kind === 'manual' ? state === 'paused' ? 'SESSION PAUSED' : 'SESSION IN PROGRESS' : state === 'running' ? 'IN THE ZONE' : state === 'paused' ? 'PAUSED' : state === 'done' ? 'SESSION COMPLETE' : mode === 'focus' ? 'TIME TO FOCUS' : 'TAKE A BREATH'}</div><div className="timer-display">{state === 'done' ? '00:00' : display}</div><div className="timer-caption">{running?.kind === 'manual' ? 'Tracked study time' : mode === 'focus' ? 'A focused session' : 'A little reset goes a long way'}</div></div>
        </div>
        <div className="focus-controls"><button className={`primary-btn timer-cta ${state === 'running' ? 'pause-btn' : ''}`} disabled={mode === 'focus' && subjects.length > 0 && !subject && state !== 'running' && state !== 'paused'} onClick={start}>{state === 'running' ? <><Pause size={17} />Pause timer</> : state === 'paused' ? <><Play size={17} />Resume focus</> : state === 'done' && running?.kind === 'focus' ? <><Check size={17} />Retry save</> : state === 'done' ? <><Check size={17} />Start again</> : <><Play size={17} fill="currentColor" />Start focusing</>}</button>{running?.kind === 'manual' && <button className="secondary-btn" onClick={onEndTracking}><Check size={15} />End session</button>}{(state === 'running' || state === 'paused') && running?.kind !== 'manual' && <button className="icon-btn reset-btn" title="Reset timer" onClick={() => { setState('idle'); setElapsed(0); setRunning(null); }}><X size={17} /></button>}</div>
        <div className="focus-subject"><BookOpen size={16} /><span>Studying</span><select value={subject} disabled={state === 'running' || state === 'paused'} onChange={(event) => setSubject(event.target.value)}><option value="">Choose subject</option>{subjects.map((item) => <option key={item._id} value={item.name}>{item.name}</option>)}</select><ChevronDown size={14} /></div>
        {mode === 'focus' && subject && <label className="focus-subject"><Pencil size={15} /><span>Topic</span><select value={topic} disabled={state === 'running' || state === 'paused'} onChange={(event) => setTopic(event.target.value)}><option value="">Choose topic (optional)</option>{(subjects.find((item) => item.name === subject)?.topics || []).map((item, index) => <option key={`${item.title}-${index}`} value={item.title}>{item.title}</option>)}</select><ChevronDown size={14} /></label>}
      </section>
      <aside className="focus-aside">
        <section className="panel focus-tip"><div className="tip-icon"><Zap size={17} /></div><div className="eyebrow">THE POMODORO METHOD</div><h3>Protect your attention.</h3><p>Focus fully, then take a real break. Small, intentional intervals help make deep work feel lighter.</p><div className="method-steps"><div><span>01</span><b>Focus</b><small>25 minutes</small></div><ArrowRight size={14} /><div><span>02</span><b>Reset</b><small>5 minutes</small></div><ArrowRight size={14} /><div><span>03</span><b>Repeat</b><small>Find your flow</small></div></div></section>
        <section className="panel timer-settings"><div className="panel-heading"><div><h2>Timer settings</h2><p>Make it work for you</p></div><Settings2 size={16} className="muted-icon" /></div>{[['Focus session', 'focus'], ['Short break', 'short'], ['Long break', 'long']].map(([label, key]) => <label className="setting-row" key={key}><span>{label}</span><div><input aria-label={`${label} minutes`} type="number" min="1" max="180" value={presets[key]} onChange={(event) => { const value = Math.max(1, Math.min(180, Number(event.target.value))); setPresets((current) => ({ ...current, [key]: value })); if (mode === key && state !== 'running') setMinutes(value); }} /><span>min</span></div></label>)}</section>
        <div className="focus-quote"><Sparkles size={16} /><span>“The secret of getting ahead is getting started.”</span><small>— Mark Twain</small></div>
      </aside>
    </div>
  </>;
}

function SubjectsPage({ subjects, sessions, onAdd, onEdit, onDelete, onRefresh }) {
  const weekStart = new Date();
  weekStart.setHours(12, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
  const weekStartKey = localDate(weekStart);
  const todayKey = localDate();
  async function toggleTopic(subject, index) {
    const topics = subject.topics.map((topic, topicIndex) => topicIndex === index ? { ...topic, completed: !topic.completed } : topic);
    try { await api(`/subjects/${subject._id}`, { method: 'PATCH', body: JSON.stringify({ topics }) }); await onRefresh(); }
    catch (error) { window.alert(error.message); }
  }
  async function addTopic(subject) {
    const title = window.prompt('Topic name');
    if (!title?.trim()) return;
    try { await api(`/subjects/${subject._id}`, { method: 'PATCH', body: JSON.stringify({ topics: [...(subject.topics || []), { title: title.trim(), completed: false }] }) }); await onRefresh(); }
    catch (error) { window.alert(error.message); }
  }
  return <><PageHeading eyebrow="YOUR LEARNING MAP" title="Subjects" subtitle="Keep your learning organized, one subject at a time." action={<button className="primary-btn" onClick={onAdd}><Plus size={17} />Add subject</button>} />{subjects.length ? <div className="subjects-grid">{subjects.map((subject) => {
    const subjectSessions = sessions.filter((session) => session.subject === subject.name);
    const minutes = subjectSessions.reduce((sum, session) => sum + session.durationMinutes, 0);
    const weeklyMinutes = subjectSessions.filter((session) => {
      const date = localDate(new Date(session.startedAt));
      return date >= weekStartKey && date <= todayKey;
    }).reduce((sum, session) => sum + session.durationMinutes, 0);
    const completed = subject.topics?.filter((topic) => topic.completed).length || 0;
    const topicCount = subject.topics?.length || 0;
    const targetPercent = subject.targetHours ? Math.min(100, Math.round(weeklyMinutes / (subject.targetHours * 60) * 100)) : 0;
    return <article className="panel subject-card" key={subject._id}><div className="subject-card-head"><div className="subject-icon" style={{ '--subject-color': subject.color }}><BookOpen size={20} /></div><div className="card-actions"><button className="icon-btn" aria-label={`Edit ${subject.name}`} onClick={() => onEdit(subject)}><Pencil size={15} /></button><button className="icon-btn danger-hover" aria-label={`Delete ${subject.name}`} onClick={() => onDelete(subject._id)}><Trash2 size={15} /></button></div></div><h2>{subject.name}</h2><div className="subject-stats"><span><Clock3 size={14} />{fmtHours(minutes)} studied</span><span><Target size={14} />{subject.targetHours || 0}h weekly goal</span></div><div className="subject-progress-label"><span>This week’s goal</span><b>{targetPercent}%</b></div><div className="progress-track"><div className="progress-fill subject-fill" style={{ width: `${targetPercent}%`, background: subject.color }} /></div><div className="subject-progress-label"><span>Topic progress</span><b>{topicCount ? `${completed}/${topicCount}` : 'No topics yet'}</b></div><div className="progress-track"><div className="progress-fill subject-fill" style={{ width: `${topicCount ? completed / topicCount * 100 : 0}%`, background: subject.color }} /></div><div className="topic-list">{subject.topics?.slice(0, 3).map((topic, index) => <button key={`${topic.title}-${index}`} className={`topic-row ${topic.completed ? 'topic-complete' : ''}`} onClick={() => toggleTopic(subject, index)}><span className="topic-check">{topic.completed && <Check size={11} />}</span><span>{topic.title}</span></button>)}</div><button className="add-topic" onClick={() => addTopic(subject)}><Plus size={14} />Add a topic</button></article>;
  })}<button className="add-subject-card" onClick={onAdd}><div><Plus size={20} /></div><b>Add another subject</b><span>Make room for something new</span></button></div> : <div className="empty-page panel"><EmptyState icon={BookOpen} title="Your learning starts with a subject" text="Create a subject to track time, topics, and progress." action="Create first subject" onClick={onAdd} /></div>}</>;
}

function TasksPage({ tasks, onAdd, onEdit, onDelete, onToggle }) {
  const [filter, setFilter] = useState('all');
  const visible = tasks.filter((task) => filter === 'all' || (filter === 'done' ? task.completed : !task.completed)).sort((a, b) => new Date(a.dueDate) - new Date(b.dueDate));
  const complete = tasks.filter((task) => task.completed).length;
  return <><PageHeading eyebrow="MAKE TODAY COUNT" title="Your planner" subtitle="Clear priorities make room for focused work." action={<button className="primary-btn" onClick={onAdd}><Plus size={17} />Add task</button>} /><section className="planner-summary"><div className="planner-icon"><CheckCircle2 size={20} /></div><div><b>{complete === tasks.length && tasks.length ? 'Look at you go.' : 'One step at a time.'}</b><span>{complete} of {tasks.length} tasks complete</span></div><div className="planner-progress"><div className="progress-track"><div className="progress-fill" style={{ width: `${tasks.length ? complete / tasks.length * 100 : 0}%` }} /></div><b>{tasks.length ? Math.round(complete / tasks.length * 100) : 0}%</b></div></section><section className="panel tasks-panel"><div className="tasks-toolbar"><div><h2>All tasks <span>{tasks.length}</span></h2><p>Plan your next study milestone.</p></div><div className="filter-tabs">{[['all', 'All'], ['pending', 'Pending'], ['done', 'Completed']].map(([key, label]) => <button key={key} className={filter === key ? 'selected' : ''} onClick={() => setFilter(key)}>{label}</button>)}</div></div>{visible.length ? <div className="task-table">{visible.map((task) => <div className={`task-row ${task.completed ? 'task-row-done' : ''}`} key={task._id}><button className={`task-toggle ${task.completed ? 'checked' : ''}`} onClick={() => onToggle(task)} aria-label={task.completed ? 'Mark pending' : 'Mark completed'}>{task.completed && <Check size={14} />}</button><div className="task-table-main"><b>{task.title}</b><span>{task.description || 'No description'}</span></div><span className={`priority-pill ${task.priority.toLowerCase()}`}><i />{task.priority}</span><span className="due-date">{task.dueDate === localDate() ? 'Today' : humanDate(task.dueDate)}</span><div className="task-row-actions"><button className="icon-btn" onClick={() => onEdit(task)} aria-label="Edit task"><Pencil size={15} /></button><button className="icon-btn danger-hover" onClick={() => onDelete(task._id)} aria-label="Delete task"><Trash2 size={15} /></button></div></div>)}</div> : <EmptyState icon={CheckCircle2} title="Nothing on your list" text={filter === 'done' ? 'Completed tasks will appear here.' : 'Add a task and make your next step clear.'} action={filter === 'all' ? 'Add your first task' : undefined} onClick={onAdd} />}</section></>;
}

function CalendarPage({ month, setMonth, selectedDate, setSelectedDate, sessions, tasks }) {
  const year = month.getFullYear(); const monthIndex = month.getMonth();
  const first = new Date(year, monthIndex, 1); const offset = (first.getDay() + 6) % 7;
  const days = new Date(year, monthIndex + 1, 0).getDate();
  const studyByDate = useMemo(() => sessions.reduce((result, session) => { const key = localDate(new Date(session.startedAt)); result[key] = (result[key] || 0) + session.durationMinutes; return result; }, {}), [sessions]);
  const selectedSessions = sessions.filter((session) => localDate(new Date(session.startedAt)) === selectedDate);
  const selectedTasks = tasks.filter((task) => task.dueDate === selectedDate);
  return <><PageHeading eyebrow="YOUR MONTH AT A GLANCE" title="Study calendar" subtitle="A visual reminder of every day you showed up." /><div className="calendar-layout"><section className="panel calendar-panel"><div className="calendar-header"><div><h2>{month.toLocaleDateString([], { month: 'long', year: 'numeric' })}</h2><p>{Object.keys(studyByDate).filter((key) => key.startsWith(`${year}-${String(monthIndex + 1).padStart(2, '0')}`)).length} study days this month</p></div><div className="calendar-controls"><button className="icon-btn" onClick={() => setMonth(new Date(year, monthIndex - 1, 1))}><ChevronLeft size={18} /></button><button className="icon-btn" onClick={() => setMonth(new Date())}>Today</button><button className="icon-btn" onClick={() => setMonth(new Date(year, monthIndex + 1, 1))}><ChevronRight size={18} /></button></div></div><div className="calendar-grid"><div className="weekday-row">{['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => <span key={day}>{day}</span>)}</div><div className="days-grid">{Array.from({ length: offset }, (_, i) => <span className="calendar-empty" key={`empty-${i}`} />)}{Array.from({ length: days }, (_, i) => { const day = i + 1; const key = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`; const value = studyByDate[key] || 0; const intensity = value === 0 ? 0 : value < 30 ? 1 : value < 60 ? 2 : value < 120 ? 3 : 4; return <button key={key} className={`calendar-day day-intensity-${intensity} ${selectedDate === key ? 'selected-day' : ''} ${localDate() === key ? 'today-day' : ''}`} onClick={() => setSelectedDate(key)}><span>{day}</span>{value > 0 && <i />}</button>; })}</div></div><div className="calendar-legend"><span>Less</span>{[0, 1, 2, 3, 4].map((level) => <i className={`heat-cell heat-${level}`} key={level} />)}<span>More study</span></div></section><aside className="panel date-detail"><div className="date-detail-top"><div className="detail-calendar-icon"><CalendarDays size={18} /></div><div><div className="eyebrow">DAY DETAILS</div><h2>{humanDate(selectedDate)}</h2></div></div><div className="date-total"><span>Total study time</span><b>{fmtHours(studyByDate[selectedDate] || 0)}</b></div><div className="detail-section"><h3>Study sessions <span>{selectedSessions.length}</span></h3>{selectedSessions.length ? selectedSessions.map((session) => <div className="detail-item" key={session._id}><span className="detail-mark"><BookOpen size={14} /></span><div><b>{session.subject}</b><small>{timeLabel(session.startedAt)} · {fmtHours(session.durationMinutes)}</small></div></div>) : <div className="detail-empty">No study sessions logged.</div>}</div><div className="detail-section"><h3>Tasks <span>{selectedTasks.length}</span></h3>{selectedTasks.length ? selectedTasks.map((task) => <div className="detail-item" key={task._id}><span className={`detail-mark ${task.completed ? 'done-mark' : ''}`}>{task.completed ? <Check size={14} /> : <Circle size={14} />}</span><div><b>{task.title}</b><small>{task.priority} priority · {task.completed ? 'Completed' : 'Pending'}</small></div></div>) : <div className="detail-empty">No tasks planned for this day.</div>}</div></aside></div></>;
}

function JournalPage({ journals, selectedDate, setSelectedDate, onSave }) {
  const existing = journals.find((entry) => entry.date === selectedDate);
  const [form, setForm] = useState({ learned: '', topics: '', challenges: '', revise: '', plan: '' });
  const [savedId, setSavedId] = useState('');
  const [saving, setSaving] = useState(false);
  useEffect(() => { setForm(existing ? { learned: existing.learned || '', topics: existing.topics || '', challenges: existing.challenges || '', revise: existing.revise || '', plan: existing.plan || '' } : { learned: '', topics: '', challenges: '', revise: '', plan: '' }); setSavedId(existing?._id || ''); }, [selectedDate, existing?._id]);
  function update(key, value) { setForm((current) => ({ ...current, [key]: value })); }
  async function save() {
    if (saving) return;
    setSaving(true);
    try { await onSave({ ...form, date: selectedDate, ...(savedId ? { _id: savedId } : {}) }); }
    finally { setSaving(false); }
  }
  return <><PageHeading eyebrow="REFLECT, RETAIN, REPEAT" title="Study journal" subtitle="Capture the small insights that turn into lasting understanding." action={<label className="date-input-chip"><CalendarDays size={15} /><input type="date" value={selectedDate} onChange={(event) => setSelectedDate(event.target.value)} /></label>} /><div className="journal-layout"><section className="panel journal-form"><div className="journal-date-heading"><div className="journal-pen"><Pencil size={18} /></div><div><div className="eyebrow">DAILY REFLECTION</div><h2>{humanDate(selectedDate)}</h2></div><span className={`journal-status ${existing ? 'has-entry' : ''}`}><i />{existing ? 'Saved entry' : 'New entry'}</span></div><label className="journal-field"><span><b>What did I learn today?</b><small>The ideas, concepts, and little lightbulb moments.</small></span><textarea rows="4" maxLength="3000" placeholder="Today I learned..." value={form.learned} onChange={(event) => update('learned', event.target.value)} /></label><div className="journal-two-col"><label className="journal-field"><span><b>Topics completed</b></span><textarea rows="3" maxLength="2000" placeholder="Topics I worked through..." value={form.topics} onChange={(event) => update('topics', event.target.value)} /></label><label className="journal-field"><span><b>Challenges faced</b></span><textarea rows="3" maxLength="2000" placeholder="What felt tricky?" value={form.challenges} onChange={(event) => update('challenges', event.target.value)} /></label></div><div className="journal-two-col"><label className="journal-field"><span><b>What do I need to revise?</b></span><textarea rows="3" maxLength="2000" placeholder="Things to revisit..." value={form.revise} onChange={(event) => update('revise', event.target.value)} /></label><label className="journal-field"><span><b>Tomorrow’s study plan</b></span><textarea rows="3" maxLength="2000" placeholder="A small plan for tomorrow..." value={form.plan} onChange={(event) => update('plan', event.target.value)} /></label></div><div className="journal-actions"><span>Make your reflection as short or detailed as you like.</span><button className="primary-btn" disabled={saving} onClick={save}><Check size={16} />{saving ? 'Saving…' : 'Save reflection'}</button></div></section><aside className="journal-side"><section className="panel journal-prompt"><div className="prompt-spark"><Sparkles size={16} /></div><div className="eyebrow">A GENTLE PROMPT</div><h3>What made sense today that didn’t yesterday?</h3><p>Not every win is a finished chapter. Sometimes it’s one confusing idea finally clicking.</p></section><section className="panel journal-history"><div className="panel-heading"><div><h2>Recent reflections</h2><p>Your learning, in your words</p></div></div>{journals.length ? journals.slice(0, 5).map((entry) => <button className="journal-history-item" key={entry._id} onClick={() => setSelectedDate(entry.date)}><div className="history-date"><b>{new Date(`${entry.date}T12:00:00`).getDate()}</b><small>{new Date(`${entry.date}T12:00:00`).toLocaleDateString([], { month: 'short' })}</small></div><div><b>{entry.learned?.split('\n')[0]?.slice(0, 45) || 'Daily reflection'}</b><small>{entry.date}</small></div><ChevronRight size={15} /></button>) : <div className="detail-empty">Your saved reflections will appear here.</div>}</section></aside></div></>;
}

function AnalyticsPage({ data, onExport, onEditSession, onDeleteSession }) {
  const [sessionRange, setSessionRange] = useState('week');
  const dash = data.dashboard;
  const total = data.sessions.reduce((sum, session) => sum + session.durationMinutes, 0);
  const days = new Set(data.sessions.map((session) => localDate(new Date(session.startedAt)))).size;
  const average = days ? total / days : 0;
  const weekdays = Array.from({ length: 7 }, (_, index) => ({ index, minutes: data.sessions.filter((session) => new Date(session.startedAt).getDay() === index).reduce((sum, session) => sum + session.durationMinutes, 0) }));
  const productive = weekdays.reduce((best, item) => item.minutes > best.minutes ? item : best, { index: 0, minutes: 0 });
  const consistency = Math.round(dash.consistencyPercent || 0);
  const weekdayNames = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  const todayKey = localDate();
  const weekStart = new Date();
  weekStart.setHours(12, 0, 0, 0);
  weekStart.setDate(weekStart.getDate() - ((weekStart.getDay() + 6) % 7));
  const weekKey = localDate(weekStart);
  const filteredSessions = data.sessions.filter((session) => {
    const key = localDate(new Date(session.startedAt));
    if (sessionRange === 'today') return key === todayKey;
    if (sessionRange === 'week') return key >= weekKey && key <= todayKey;
    if (sessionRange === 'month') return key.slice(0, 7) === todayKey.slice(0, 7);
    return true;
  });
  return <><PageHeading eyebrow="YOUR PROGRESS, IN PERSPECTIVE" title="Analytics" subtitle="Understand your habits and celebrate how far you’ve come." action={<div className="export-actions"><button className="secondary-btn" onClick={onExport}><ArrowDown size={15} />Export CSV</button><button className="secondary-btn" onClick={() => window.print()}><ArrowDown size={15} />Save PDF</button></div>} /><section className="metric-grid analytics-metrics"><MetricCard label="Total study time" value={fmtHours(total)} note="Across all your sessions" icon={Clock3} tone="blue" /><MetricCard label="Daily average" value={fmtHours(average)} note="On days you studied" icon={Activity} tone="teal" /><MetricCard label="Consistency" value={`${consistency}%`} note={`${days} active study days`} icon={Target} tone="purple" /><MetricCard label="Current streak" value={`${dash.currentStreak} days`} note={`Personal best: ${dash.longestStreak}`} icon={Flame} tone="orange" /></section><div className="dashboard-grid analytics-charts"><section className="panel weekly-panel"><div className="panel-heading"><div><h2>Weekly study trends</h2><p>{dash.previousWeekMinutes !== undefined ? `${dash.weeklyMinutes >= dash.previousWeekMinutes ? 'Up' : 'Down'} ${Math.abs(dash.weeklyMinutes - dash.previousWeekMinutes)} min vs previous week` : 'Your minutes of focused learning this week'}</p></div><span className="subtle-badge">This week</span></div><WeekChart week={dash.week} /></section><section className="panel analytics-subjects"><div className="panel-heading"><div><h2>Hours by subject</h2><p>{dash.previousMonthMinutes !== undefined ? `${fmtHours(dash.monthlyMinutes)} this month · ${dash.monthlyMinutes >= dash.previousMonthMinutes ? 'Up' : 'Down'} ${Math.abs(dash.monthlyMinutes - dash.previousMonthMinutes)} min vs last month` : 'Time invested across your subjects'}</p></div></div>{dash.subjectMinutes?.length ? <div className="analytics-subject-list">{dash.subjectMinutes.map((subject) => { const share = total ? subject.minutes / total * 100 : 0; return <div className="analytics-subject" key={subject.name}><div className="analytics-subject-head"><span className="mix-dot" style={{ background: subject.color }} /><b>{subject.name}</b><span>{fmtHours(subject.minutes)}</span></div><div className="analytics-track"><i style={{ width: `${share}%`, background: subject.color }} /></div><small>{Math.round(share)}% of total study time</small></div>; })}</div> : <EmptyState icon={BookOpen} title="No subject data yet" text="Log study sessions to see your subject breakdown." />}</section></div><section className="panel monthly-trend"><div className="panel-heading"><div><h2>Monthly study trend</h2><p>Study time by calendar week this month</p></div></div><WeekChart week={dash.monthTrend || []} /></section><div className="dashboard-grid analytics-bottom"><section className="panel productive-panel"><div className="panel-heading"><div><h2>Most productive day</h2><p>Based on your saved sessions</p></div><TrendingUp size={17} className="muted-icon" /></div><div className="productive-day"><div className="productive-icon"><Zap size={19} /></div><div><b>{weekdays[productive.index].minutes ? weekdayNames[productive.index] : 'Your next study day'}</b><span>{weekdays[productive.index].minutes ? `${fmtHours(weekdays[productive.index].minutes)} total across sessions` : 'Your most productive day will show here'}</span></div></div></section><section className="panel achievement-panel"><div className="panel-heading"><div><h2>Milestones</h2><p>Little wins worth celebrating</p></div><Award size={17} className="muted-icon" /></div><div className="achievement-row">{dash.achievements?.map((achievement) => <div className={`achievement ${achievement.unlocked ? 'unlocked' : ''}`} key={achievement.id}><span>{achievement.unlocked ? <Award size={17} /> : <Circle size={17} />}</span><b>{achievement.title}</b></div>)}</div></section></div><section className="panel analytics-history"><div className="panel-heading"><div><h2>Study history</h2><p>{filteredSessions.length} sessions in this view · edit or remove a record</p></div><div className="filter-tabs history-filters">{[['today', 'Day'], ['week', 'Week'], ['month', 'Month'], ['all', 'All']].map(([key, label]) => <button key={key} className={sessionRange === key ? 'selected' : ''} onClick={() => setSessionRange(key)}>{label}</button>)}</div></div>{filteredSessions.length ? <div className="activity-list">{filteredSessions.slice(0, 30).map((session) => <div className="activity-item" key={session._id}><div className="activity-symbol"><BookOpen size={16} /></div><div className="activity-main"><b>{session.subject}</b><span>{session.topic || session.description || 'Study session'} · {new Date(session.startedAt).toLocaleDateString()} · {timeLabel(session.startedAt)}</span></div><b className="activity-duration">{fmtHours(session.durationMinutes)}</b><button className="icon-btn session-action" onClick={() => onEditSession(session)} aria-label="Edit session"><Pencil size={13} /></button><button className="icon-btn danger-hover session-action" onClick={() => onDeleteSession(session._id)} aria-label="Delete session"><Trash2 size={13} /></button></div>)}</div> : <EmptyState icon={Clock3} title="No sessions in this time range" text="Your saved study sessions will appear here." />}</section></>;
}

function RecordModal({ modal, subjects, onClose, onSave }) {
  const item = modal.item;
  const type = modal.type;
  const localInput = (value) => { const date = value ? new Date(value) : new Date(); return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16); };
  const [formError, setFormError] = useState('');
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState(() => type === 'session' ? { subject: item?.subject || subjects[0]?.name || 'General study', topic: item?.topic || '', description: item?.description || '', startedAt: localInput(item?.startedAt || Date.now() - 3600000), endedAt: localInput(item?.endedAt || Date.now()), durationMinutes: String(item?.durationMinutes || 60) } : type === 'subject' ? { name: item?.name || '', color: item?.color || colors[0], targetHours: item ? item.targetHours : 10, topicsText: item?.topics?.map((topic) => topic.title).join('\n') || '' } : { title: item?.title || '', description: item?.description || '', priority: item?.priority || 'Medium', dueDate: item?.dueDate || localDate(), completed: item?.completed || false });
  const title = type === 'session' ? (item ? 'Edit study session' : 'Log study time') : type === 'subject' ? (item ? 'Edit subject' : 'Add a subject') : (item ? 'Edit task' : 'Add a task');
  function change(key, value) { setForm((current) => ({ ...current, [key]: value })); }
  async function submit(event) {
    event.preventDefault();
    if (saving) return;
    setFormError('');
    let path;
    let body;
    let method = item ? 'PATCH' : 'POST';
    if (type === 'session') {
      const startedAt = new Date(form.startedAt); const endedAt = new Date(form.endedAt);
      const durationMinutes = Number(form.durationMinutes);
      if (endedAt <= startedAt) { setFormError('End time must be after the start time.'); return; }
      if (!Number.isFinite(durationMinutes) || durationMinutes < 1 || durationMinutes > 1440) { setFormError('Duration must be between 1 and 1440 minutes.'); return; }
      path = '/sessions';
      body = { ...form, startedAt, endedAt, durationMinutes: Math.round(durationMinutes), ...(!item && { source: 'manual', clientId: crypto.randomUUID() }) };
    } else if (type === 'subject') {
      const completedTopics = new Map((item?.topics || []).map((topic) => [topic.title, topic.completed]));
      const topics = form.topicsText.split('\n').map((line) => line.trim()).filter(Boolean).map((title) => ({ title, completed: completedTopics.get(title) || false }));
      path = '/subjects';
      body = { name: form.name.trim(), color: form.color, targetHours: Number(form.targetHours), topics };
    } else {
      path = '/tasks';
      body = { ...form, title: form.title.trim() };
    }
    setSaving(true);
    try { await onSave(path, body, method, item?._id); }
    finally { setSaving(false); }
  }
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><form className="record-modal" onSubmit={submit}><div className="modal-head"><div><div className="eyebrow">{type === 'session' ? 'TRACK YOUR LEARNING' : type === 'subject' ? 'YOUR LEARNING MAP' : 'MAKE A PLAN'}</div><h2>{title}</h2></div><button type="button" className="icon-btn" onClick={onClose}><X size={19} /></button></div>
    {type === 'session' && <><label>Subject<select required value={form.subject} onChange={(event) => change('subject', event.target.value)}>{!subjects.some((subject) => subject.name === form.subject) && <option value="General study">General study</option>}{subjects.map((subject) => <option key={subject._id}>{subject.name}</option>)}</select>{!subjects.length && <small className="field-note">Add a subject later to organize your study time.</small>}</label><label>Topic<input maxLength="120" placeholder="e.g. Linear equations" value={form.topic} onChange={(event) => change('topic', event.target.value)} /></label><label>What did you work on?<textarea maxLength="1000" rows="2" placeholder="A quick note about this session" value={form.description} onChange={(event) => change('description', event.target.value)} /></label><div className="modal-two"><label>Started<input type="datetime-local" required value={form.startedAt} onChange={(event) => change('startedAt', event.target.value)} /></label><label>Ended<input type="datetime-local" required value={form.endedAt} onChange={(event) => change('endedAt', event.target.value)} /></label></div><label>Duration (minutes)<input type="number" required min="1" max="1440" value={form.durationMinutes} onChange={(event) => change('durationMinutes', event.target.value)} /></label></>}
    {type === 'subject' && <><label>Subject name<input required autoFocus maxLength="80" placeholder="e.g. Biology" value={form.name} onChange={(event) => change('name', event.target.value)} /></label><div className="modal-two"><label>Weekly target (hours)<input type="number" min="0" max="168" value={form.targetHours} onChange={(event) => change('targetHours', event.target.value)} /></label><label>Color<select value={form.color} onChange={(event) => change('color', event.target.value)}>{colors.map((color, index) => <option value={color} key={color}>Color {index + 1}</option>)}</select></label></div><label>Topics <span className="label-optional">one per line</span><textarea rows="4" placeholder={'Cell structure\\nGenetics\\nEcology'} value={form.topicsText} onChange={(event) => change('topicsText', event.target.value)} /></label></>}
    {type === 'task' && <><label>Task title<input required autoFocus maxLength="140" placeholder="e.g. Review chapter 4 notes" value={form.title} onChange={(event) => change('title', event.target.value)} /></label><label>Description<textarea rows="3" maxLength="1000" placeholder="Add a little context..." value={form.description} onChange={(event) => change('description', event.target.value)} /></label><div className="modal-two"><label>Priority<select value={form.priority} onChange={(event) => change('priority', event.target.value)}>{['High', 'Medium', 'Low'].map((priority) => <option key={priority}>{priority}</option>)}</select></label><label>Due date<input type="date" required value={form.dueDate} onChange={(event) => change('dueDate', event.target.value)} /></label></div><label className="modal-checkbox"><input type="checkbox" checked={form.completed} onChange={(event) => change('completed', event.target.checked)} />Mark as completed</label></>}
    {formError && <div className="auth-error" role="alert">{formError}</div>}<div className="modal-actions"><button className="secondary-btn" type="button" disabled={saving} onClick={onClose}>Cancel</button><button className="primary-btn" type="submit" disabled={saving}>{saving ? 'Saving…' : item ? 'Save changes' : type === 'session' ? 'Save session' : type === 'subject' ? 'Create subject' : 'Add task'}<ArrowRight size={16} /></button></div></form></div>;
}

export default App;
