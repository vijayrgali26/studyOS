import mongoose from 'mongoose';

const { Schema, model } = mongoose;

const userSchema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 60 },
  email: { type: String, required: true, unique: true, lowercase: true, trim: true },
  password: { type: String, required: true }
}, { timestamps: true });

const revokedTokenSchema = new Schema({
  jti: { type: String, required: true, unique: true },
  expiresAt: { type: Date, required: true, index: { expires: 0 } }
});

const sessionSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  clientId: { type: String, trim: true, maxlength: 100, default: undefined },
  subject: { type: String, required: true, trim: true, maxlength: 80 },
  topic: { type: String, trim: true, maxlength: 120, default: '' },
  description: { type: String, trim: true, maxlength: 1000, default: '' },
  startedAt: { type: Date, required: true },
  endedAt: { type: Date, required: true },
  durationMinutes: { type: Number, required: true, min: 1, max: 1440 },
  source: { type: String, enum: ['manual', 'timer', 'focus'], default: 'manual' }
}, { timestamps: true });
sessionSchema.index({ user: 1, clientId: 1 }, { unique: true, sparse: true });

const subjectSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  name: { type: String, required: true, trim: true, maxlength: 80 },
  color: { type: String, default: '#8b7bff' },
  targetHours: { type: Number, default: 10, min: 0 },
  topics: [{ title: { type: String, trim: true }, completed: { type: Boolean, default: false } }]
}, { timestamps: true });

const taskSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  title: { type: String, required: true, trim: true, maxlength: 140 },
  description: { type: String, trim: true, maxlength: 1000, default: '' },
  priority: { type: String, enum: ['High', 'Medium', 'Low'], default: 'Medium' },
  dueDate: { type: String, required: true },
  completed: { type: Boolean, default: false }
}, { timestamps: true });

const journalSchema = new Schema({
  user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  date: { type: String, required: true },
  learned: { type: String, maxlength: 3000, default: '' },
  topics: { type: String, maxlength: 2000, default: '' },
  challenges: { type: String, maxlength: 2000, default: '' },
  revise: { type: String, maxlength: 2000, default: '' },
  plan: { type: String, maxlength: 2000, default: '' }
}, { timestamps: true });
journalSchema.index({ user: 1, date: 1 }, { unique: true });

export const User = model('User', userSchema);
export const RevokedToken = model('RevokedToken', revokedTokenSchema);
export const StudySession = model('StudySession', sessionSchema);
export const Subject = model('Subject', subjectSchema);
export const Task = model('Task', taskSchema);
export const Journal = model('Journal', journalSchema);
