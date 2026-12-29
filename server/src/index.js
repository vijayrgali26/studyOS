import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { User, RevokedToken, StudySession, Subject, Task, Journal } from './models.js';

const app = express();
const port = process.env.PORT || 5000;
const jwtSecret = process.env.JWT_SECRET;
if (!process.env.MONGODB_URI || typeof jwtSecret !== 'string' || jwtSecret.length < 32 || jwtSecret.includes('replace-this-with')) {
  throw new Error('MONGODB_URI and a non-placeholder JWT_SECRET of at least 32 characters must be set in the environment.');
}

app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' }));
app.use(express.json({ limit: '1mb' }));

const asyncRoute = (handler) => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);
const isDateOnly = (value) => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const auth = asyncRoute(async (req, res, next) => {
  const token = req.headers.authorization?.replace(/^Bearer\s+/i, '');
  if (!token) return res.status(401).json({ message: 'Please sign in to continue.' });
  let payload;
  try {
    payload = jwt.verify(token, jwtSecret);
  } catch {
    return res.status(401).json({ message: 'Your session expired. Please sign in again.' });
  }
  if (!payload.jti || await RevokedToken.exists({ jti: payload.jti })) {
    return res.status(401).json({ message: 'Your session has ended. Please sign in again.' });
  }
  req.tokenId = payload.jti;
  req.tokenExpiresAt = new Date(payload.exp * 1000);
  req.user = await User.findById(payload.sub).select('_id name email');
  if (!req.user) return res.status(401).json({ message: 'Account not found.' });
  next();
});

app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));

app.post('/api/auth/signup', asyncRoute(async (req, res) => {
  const { name, email, password } = req.body || {};
  if (typeof name !== 'string' || !name.trim() || name.trim().length > 60) return res.status(400).json({ message: 'Enter a name under 60 characters.' });
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return res.status(400).json({ message: 'Enter a valid email address.' });
  if (typeof password !== 'string' || password.length < 8 || password.length > 72) return res.status(400).json({ message: 'Password must be 8–72 characters.' });
  if (await User.exists({ email: email.toLowerCase().trim() })) return res.status(409).json({ message: 'An account with that email already exists.' });
  const user = await User.create({ name: name.trim(), email, password: await bcrypt.hash(password, 12) });
  res.status(201).json({ token: jwt.sign({ sub: user.id, jti: randomUUID() }, jwtSecret, { expiresIn: '7d' }), user: { id: user.id, name: user.name, email: user.email } });
}));

app.post('/api/auth/login', asyncRoute(async (req, res) => {
  const { email, password } = req.body || {};
  const user = await User.findOne({ email: String(email || '').toLowerCase().trim() });
  if (typeof password !== 'string' || !user || !(await bcrypt.compare(password, user.password))) return res.status(401).json({ message: 'Email or password is incorrect.' });
  res.json({ token: jwt.sign({ sub: user.id, jti: randomUUID() }, jwtSecret, { expiresIn: '7d' }), user: { id: user.id, name: user.name, email: user.email } });
}));

app.get('/api/auth/me', auth, (req, res) => res.json({ user: req.user }));
app.post('/api/auth/logout', auth, asyncRoute(async (req, res) => {
  await RevokedToken.create({ jti: req.tokenId, expiresAt: req.tokenExpiresAt });
  res.status(204).end();
}));

const routes = [
  ['/api/sessions', StudySession, ['subject', 'topic', 'description', 'startedAt', 'endedAt', 'durationMinutes', 'source', 'clientId']],
  ['/api/subjects', Subject, ['name', 'color', 'targetHours', 'topics']],
  ['/api/tasks', Task, ['title', 'description', 'priority', 'dueDate', 'completed']],
  ['/api/journals', Journal, ['date', 'learned', 'topics', 'challenges', 'revise', 'plan']]
];

for (const [path, Model, fields] of routes) {
  app.get(path, auth, asyncRoute(async (req, res) => {
    const query = { user: req.user.id };
    if (path === '/api/sessions' && req.query.from && req.query.to) {
      if (!Number.isFinite(new Date(req.query.from).getTime()) || !Number.isFinite(new Date(req.query.to).getTime())) return res.status(400).json({ message: 'Session date range is invalid.' });
      query.startedAt = { $gte: new Date(req.query.from), $lt: new Date(req.query.to) };
    }
    if (path === '/api/tasks' && req.query.date) query.dueDate = req.query.date;
    if (path === '/api/journals' && req.query.date) query.date = req.query.date;
    res.json(await Model.find(query).sort(path === '/api/sessions' ? { startedAt: -1 } : { createdAt: -1 }));
  }));
  app.post(path, auth, asyncRoute(async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const data = Object.fromEntries(fields.filter((key) => key in body).map((key) => [key, body[key]]));
    if (path === '/api/sessions') {
      const start = new Date(data.startedAt);
      const end = new Date(data.endedAt);
      const minutes = Number(data.durationMinutes);
      if (!data.subject || !Number.isFinite(+start) || !Number.isFinite(+end) || end <= start || !Number.isFinite(minutes) || minutes < 1 || minutes > 1440) {
        return res.status(400).json({ message: 'A subject, valid start and end times, and a duration between 1 and 1440 minutes are required.' });
      }
      if (end > new Date()) return res.status(400).json({ message: 'A completed study session cannot end in the future.' });
      data.durationMinutes = Math.round(minutes);
      if (data.clientId) {
        const existing = await StudySession.findOne({ user: req.user.id, clientId: data.clientId });
        if (existing) return res.json(existing);
      }
      const duplicate = await StudySession.findOne({
        user: req.user.id,
        subject: data.subject,
        startedAt: start,
        endedAt: end,
        durationMinutes: data.durationMinutes
      });
      if (duplicate) return res.json(duplicate);
      const overlap = await StudySession.exists({ user: req.user.id, startedAt: { $lt: end }, endedAt: { $gt: start } });
      if (overlap) return res.status(409).json({ message: 'This session overlaps an existing study record. Adjust its times to avoid counting the same study time twice.' });
    }
    if (path === '/api/subjects' && (typeof data.name !== 'string' || !data.name.trim())) return res.status(400).json({ message: 'Subject name is required.' });
    if (path === '/api/tasks' && (typeof data.title !== 'string' || !data.title.trim())) return res.status(400).json({ message: 'Task title is required.' });
    if (path === '/api/tasks' && !isDateOnly(data.dueDate)) return res.status(400).json({ message: 'A valid task due date is required.' });
    if (path === '/api/journals' && !isDateOnly(data.date)) return res.status(400).json({ message: 'A valid journal date is required.' });
    res.status(201).json(await Model.create({ ...data, user: req.user.id }));
  }));
  app.patch(`${path}/:id`, auth, asyncRoute(async (req, res) => {
    const body = req.body && typeof req.body === 'object' ? req.body : {};
    const data = Object.fromEntries(fields.filter((key) => key in body).map((key) => [key, body[key]]));
    if (path === '/api/subjects' && data.name !== undefined && (typeof data.name !== 'string' || !data.name.trim())) return res.status(400).json({ message: 'Subject name is required.' });
    if (path === '/api/tasks' && data.dueDate !== undefined && !isDateOnly(data.dueDate)) return res.status(400).json({ message: 'A valid task due date is required.' });
    if (path === '/api/tasks' && data.title !== undefined && (typeof data.title !== 'string' || !data.title.trim())) return res.status(400).json({ message: 'Task title is required.' });
    if (path === '/api/journals' && data.date !== undefined && !isDateOnly(data.date)) return res.status(400).json({ message: 'A valid journal date is required.' });
    if (path === '/api/sessions') {
      if (data.durationMinutes !== undefined && (!Number.isFinite(Number(data.durationMinutes)) || Number(data.durationMinutes) < 1 || Number(data.durationMinutes) > 1440)) {
        return res.status(400).json({ message: 'Duration must be between 1 and 1440 minutes.' });
      }
      if (data.startedAt !== undefined && !Number.isFinite(+new Date(data.startedAt))) return res.status(400).json({ message: 'Start time is invalid.' });
      if (data.endedAt !== undefined && !Number.isFinite(+new Date(data.endedAt))) return res.status(400).json({ message: 'End time is invalid.' });
      const existing = await Model.findOne({ _id: req.params.id, user: req.user.id });
      if (!existing) return res.status(404).json({ message: 'Record not found.' });
      const mergedStart = data.startedAt !== undefined ? new Date(data.startedAt) : existing.startedAt;
      const mergedEnd = data.endedAt !== undefined ? new Date(data.endedAt) : existing.endedAt;
      if (mergedEnd <= mergedStart) {
        return res.status(400).json({ message: 'End time must be after start time.' });
      }
      if (mergedEnd > new Date()) return res.status(400).json({ message: 'A completed study session cannot end in the future.' });
      const overlap = await Model.exists({
        _id: { $ne: req.params.id },
        user: req.user.id,
        startedAt: { $lt: mergedEnd },
        endedAt: { $gt: mergedStart }
      });
      if (overlap) return res.status(409).json({ message: 'This session overlaps another study record. Adjust its times to avoid counting the same study time twice.' });
      if (data.durationMinutes !== undefined) data.durationMinutes = Math.round(Number(data.durationMinutes));
    }
    const previousSubject = path === '/api/subjects' ? await Model.findOne({ _id: req.params.id, user: req.user.id }) : null;
    const record = await Model.findOneAndUpdate({ _id: req.params.id, user: req.user.id }, data, { new: true, runValidators: true });
    if (!record) return res.status(404).json({ message: 'Record not found.' });
    if (previousSubject && data.name && previousSubject.name !== record.name) {
      await StudySession.updateMany({ user: req.user.id, subject: previousSubject.name }, { $set: { subject: record.name } });
    }
    res.json(record);
  }));
  app.delete(`${path}/:id`, auth, asyncRoute(async (req, res) => {
    const record = await Model.findOneAndDelete({ _id: req.params.id, user: req.user.id });
    if (!record) return res.status(404).json({ message: 'Record not found.' });
    res.status(204).end();
  }));
}

app.get('/api/dashboard', auth, asyncRoute(async (req, res) => {
  const sessions = await StudySession.find({ user: req.user.id }).sort({ startedAt: 1 }).lean();
  const subjects = await Subject.find({ user: req.user.id }).lean();
  const tasks = await Task.find({ user: req.user.id }).lean();
  const localToday = req.query.date;
  if (!isDateOnly(localToday)) return res.status(400).json({ message: 'A valid local date is required.' });
  const todayKey = localToday;
  const timeZone = req.query.timeZone || 'UTC';
  let dateFormatter;
  try {
    dateFormatter = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' });
  } catch {
    return res.status(400).json({ message: 'A valid time zone is required.' });
  }
  const toKey = (date) => {
    const parts = Object.fromEntries(dateFormatter.formatToParts(new Date(date)).map((part) => [part.type, part.value]));
    return `${parts.year}-${parts.month}-${parts.day}`;
  };
  const utcKey = (date) => `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
  const weekStart = new Date(`${todayKey}T12:00:00Z`);
  weekStart.setUTCDate(weekStart.getUTCDate() - ((weekStart.getUTCDay() + 6) % 7));
  const weekStartKey = utcKey(weekStart);
  const monthStartKey = `${todayKey.slice(0, 7)}-01`;
  const previousWeekEnd = new Date(weekStart);
  previousWeekEnd.setUTCDate(previousWeekEnd.getUTCDate() + ((new Date(`${todayKey}T12:00:00Z`).getUTCDay() + 6) % 7) - 7);
  const previousWeekStart = new Date(weekStart);
  previousWeekStart.setUTCDate(previousWeekStart.getUTCDate() - 7);
  const previousWeekStartKey = utcKey(previousWeekStart);
  const previousWeekEndKey = utcKey(previousWeekEnd);
  const todayMonth = new Date(`${monthStartKey}T12:00:00Z`);
  const previousMonthEnd = new Date(todayMonth);
  previousMonthEnd.setUTCDate(0);
  const previousMonthStart = new Date(previousMonthEnd);
  previousMonthStart.setUTCDate(1);
  previousMonthEnd.setUTCDate(Math.min(new Date(`${todayKey}T12:00:00Z`).getUTCDate(), previousMonthEnd.getUTCDate()));
  const previousMonthStartKey = utcKey(previousMonthStart);
  const previousMonthEndKey = utcKey(previousMonthEnd);
  const dateKeys = [...new Set(sessions.map((s) => toKey(s.startedAt)))].sort();
  const streakFrom = (keys, end) => {
    const active = new Set(keys);
    let cursor = new Date(`${end}T12:00:00Z`);
    if (!active.has(utcKey(cursor))) cursor.setUTCDate(cursor.getUTCDate() - 1);
    let days = 0;
    while (active.has(utcKey(cursor))) { days += 1; cursor.setUTCDate(cursor.getUTCDate() - 1); }
    return days;
  };
  const durations = (filter) => sessions.filter(filter).reduce((sum, s) => sum + s.durationMinutes, 0);
  const todayTasks = tasks.filter((task) => task.dueDate === todayKey);
  const todayMinutes = durations((s) => toKey(s.startedAt) === todayKey);
  const weeklyMinutes = durations((s) => { const key = toKey(s.startedAt); return key >= weekStartKey && key <= todayKey; });
  const monthlyMinutes = durations((s) => { const key = toKey(s.startedAt); return key >= monthStartKey && key <= todayKey; });
  const previousWeekMinutes = durations((s) => { const key = toKey(s.startedAt); return key >= previousWeekStartKey && key <= previousWeekEndKey; });
  const previousMonthMinutes = durations((s) => { const key = toKey(s.startedAt); return key >= previousMonthStartKey && key <= previousMonthEndKey; });
  const goalMinutes = 120;
  const week = Array.from({ length: 7 }, (_, index) => {
    const date = new Date(weekStart);
    date.setUTCDate(date.getUTCDate() + index);
    const key = utcKey(date);
    return { day: new Date(`${key}T12:00:00Z`).toLocaleDateString('en', { weekday: 'short', timeZone: 'UTC' }), date: key, minutes: durations((s) => toKey(s.startedAt) === key) };
  });
  const heatmapStart = new Date(`${todayKey}T12:00:00Z`);
  heatmapStart.setUTCDate(heatmapStart.getUTCDate() - ((heatmapStart.getUTCDay() + 6) % 7) - 25 * 7);
  const heatmap = Array.from({ length: 26 * 7 }, (_, index) => {
    const date = new Date(heatmapStart);
    date.setUTCDate(date.getUTCDate() + index);
    const key = utcKey(date);
    return { date: key, minutes: durations((s) => toKey(s.startedAt) === key) };
  });
  const monthFirst = new Date(`${monthStartKey}T12:00:00Z`);
  const monthOffset = (monthFirst.getUTCDay() + 6) % 7;
  const monthDays = new Date(Date.UTC(monthFirst.getUTCFullYear(), monthFirst.getUTCMonth() + 1, 0)).getUTCDate();
  const monthWeeks = Math.ceil((monthOffset + monthDays) / 7);
  const monthTrend = Array.from({ length: monthWeeks }, (_, index) => {
    const start = new Date(monthFirst);
    start.setUTCDate(start.getUTCDate() - monthOffset + index * 7);
    const end = new Date(start);
    end.setUTCDate(end.getUTCDate() + 6);
    const rawStartKey = utcKey(start);
    const startKey = rawStartKey < monthStartKey ? monthStartKey : rawStartKey;
    const endKey = utcKey(end);
    const rangeEndKey = endKey > todayKey ? todayKey : endKey;
    return {
      label: `W${index + 1}`,
      date: endKey,
      minutes: startKey <= rangeEndKey
        ? durations((session) => { const key = toKey(session.startedAt); return key >= startKey && key <= rangeEndKey; })
        : 0
    };
  });
  const activeKeys = new Set(dateKeys);
  const consistencyStart = new Date(`${todayKey}T12:00:00Z`);
  consistencyStart.setUTCDate(consistencyStart.getUTCDate() - 29);
  let consistencyDays = 0;
  for (let index = 0; index < 30; index += 1) {
    const date = new Date(consistencyStart);
    date.setUTCDate(date.getUTCDate() + index);
    if (activeKeys.has(utcKey(date))) consistencyDays += 1;
  }
  const subjectColors = new Map(subjects.map((subject) => [subject.name, subject.color]));
  const subjectNames = new Set([...subjects.map((subject) => subject.name), ...sessions.map((session) => session.subject)]);
  const subjectMinutes = [...subjectNames].map((name) => ({
    name, color: subjectColors.get(name) || '#8c7bff',
    minutes: durations((session) => session.subject === name)
  })).sort((a, b) => b.minutes - a.minutes);
  const history = sessions.slice(-30);
  const achievements = [
    { id: 'streak7', title: '7-day streak', unlocked: streakFrom(dateKeys, todayKey) >= 7 },
    { id: 'streak30', title: '30-day streak', unlocked: streakFrom(dateKeys, todayKey) >= 30 },
    { id: 'hours50', title: '50 study hours', unlocked: durations(() => true) >= 3000 },
    { id: 'hours100', title: '100 study hours', unlocked: durations(() => true) >= 6000 },
    { id: 'tasks100', title: '100 tasks completed', unlocked: tasks.filter((task) => task.completed).length >= 100 },
    { id: 'dailyGoal', title: 'Daily goal reached', unlocked: todayMinutes >= goalMinutes }
  ];
  res.json({
    todayMinutes, weeklyMinutes, monthlyMinutes,
    previousWeekMinutes, previousMonthMinutes, monthTrend,
    consistencyPercent: consistencyDays / 30 * 100,
    daysStudied: new Set(week.filter((item) => item.minutes > 0).map((item) => item.date)).size,
    goalMinutes, goalPercent: Math.min(100, Math.round(todayMinutes / goalMinutes * 100)),
    currentStreak: streakFrom(dateKeys, todayKey),
    longestStreak: (() => { let best = 0; let run = 0; let prior = null; for (const key of dateKeys) { const date = new Date(`${key}T12:00:00Z`); if (prior) { const diff = (date - prior) / 86400000; run = diff === 1 ? run + 1 : 1; } else run = 1; best = Math.max(best, run); prior = date; } return best; })(),
    week, heatmap, subjectMinutes, recentSessions: history.reverse(),
    tasks: todayTasks, achievements
  });
}));

app.get('/api/reports/export', auth, asyncRoute(async (req, res) => {
  const sessions = await StudySession.find({ user: req.user.id }).sort({ startedAt: 1 }).lean();
  const escape = (value) => `"${String(value ?? '').replace(/"/g, '""')}"`;
  const csv = ['Date,Subject,Topic,Description,Start,End,Duration (minutes)',
    ...sessions.map((s) => [new Date(s.startedAt).toISOString(), s.subject, s.topic, s.description, s.startedAt, s.endedAt, s.durationMinutes].map(escape).join(','))].join('\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="studyos-report.csv"');
  res.send(csv);
}));

const clientDist = fileURLToPath(new URL('../../client/dist/', import.meta.url));
if (existsSync(clientDist)) {
  app.use(express.static(clientDist));
  app.get('*', (_req, res) => res.sendFile(path.join(clientDist, 'index.html')));
}

app.use((err, _req, res, _next) => {
  console.error(err);
  if (err.code === 11000) return res.status(409).json({ message: 'A record with these details already exists.' });
  if (err.name === 'ValidationError' || err.name === 'CastError') return res.status(400).json({ message: err.message });
  res.status(500).json({ message: 'Something went wrong. Please try again.' });
});

await mongoose.connect(process.env.MONGODB_URI);
app.listen(port, () => console.log(`StudyOS API listening on port ${port}`));
