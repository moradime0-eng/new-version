import './setup';
import express from 'express';
import { Types } from 'mongoose';
import request from 'supertest';
import { startQuiz, submitQuiz } from '../controllers/progressController';
import { errorHandler } from '../middlewares/errorHandler';
import Lecture from '../models/Lecture';
import Progress from '../models/Progress';
import { LectureType } from '../types';

jest.mock('../config/redis', () => ({ __esModule: true, default: { isConnected: false } }));

it('keeps the server quiz deadline on resume and rejects expired or already used attempts', async () => {
  const user = new Types.ObjectId();
  const course = new Types.ObjectId();
  const lecture = await Lecture.create({
    title: 'Timed quiz', type: LectureType.QUIZ, course, section: new Types.ObjectId(),
    quiz: {
      timeLimit: 2, passingScore: 70,
      questions: [{ question: 'Choose A', options: ['A', 'B'], correctAnswer: 0 }],
    },
  });
  await Progress.init();

  const app = express();
  app.use(express.json(), (req, _res, next) => {
    req.user = { _id: user, role: 'admin' } as NonNullable<typeof req.user>;
    next();
  });
  app.post('/quiz/start', startQuiz);
  app.post('/quiz', submitQuiz);
  app.use(errorHandler);

  const ids = { courseId: String(course), lectureId: String(lecture._id) };
  const start = () => request(app).post('/quiz/start').send(ids);
  const submit = (attemptId: string) => request(app).post('/quiz').send({ ...ids, attemptId, answers: [1] });
  const [first, resumed] = await Promise.all([start(), start()]);
  expect(first.status).toBe(200);
  expect(resumed.status).toBe(200);
  expect(resumed.body.data).toEqual(first.body.data);

  const missingAttempt = await request(app).post('/quiz').send({ ...ids, answers: [1] });
  expect(missingAttempt.status).toBe(409);

  const key = { user, course, lecture: lecture._id };
  await Progress.updateOne(key, { $set: { quizDeadlineAt: new Date(0) } });
  const expired = await submit(first.body.data.attemptId);
  expect(expired.status).toBe(409);
  expect(expired.body.errors.code).toBe('QUIZ_ATTEMPT_EXPIRED');

  const fresh = await start();
  expect(fresh.body.data.attemptId).not.toBe(first.body.data.attemptId);
  const accepted = await submit(fresh.body.data.attemptId);
  expect(accepted.status).toBe(200);
  const duplicate = await submit(fresh.body.data.attemptId);
  expect(duplicate.status).toBe(409);
  const progress = await Progress.findOne(key);
  expect(progress?.quizAttempts).toHaveLength(1);
});
