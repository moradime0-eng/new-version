import './setup';
import express from 'express';
import request from 'supertest';
import searchRoutes from '../routes/searchRoutes';
import { CourseStatus } from '../types';
import { createCourse, createInstructor } from './factories';

jest.mock('../config/redis', () => ({
  __esModule: true,
  default: { isConnected: false },
}));

const app = express();
app.use('/search', searchRoutes);

it('matches the whole Persian query across words and supports partial terms, spelling variants, and instructor names', async () => {
  const [teacher, otherTeacher] = await Promise.all([
    createInstructor({ fullName: 'کیان رضایی' }),
    createInstructor(),
  ]);
  const [course] = await Promise.all([
    createCourse(teacher._id, { title: 'آموزش جامع کسب‌وکار و دیجیتال مارکتینگ', slug: 'digital-marketing' }),
    createCourse(otherTeacher._id, { title: 'آموزش جامع طراحی گرافیک', slug: 'graphic-design' }),
    createCourse(teacher._id, {
      title: 'آموزش جامع کسب‌وکار و دیجیتال مارکتینگ',
      slug: 'draft-marketing',
      status: CourseStatus.DRAFT,
    }),
  ]);

  for (const q of [
    'آموزش جامع کسب و کار و دیجیتال مارکتینگ',
    'ديجيت',
    'كيان رضا',
  ]) {
    const response = await request(app).get('/search/courses').query({ q }).expect(200);
    expect(response.body.data.map(({ slug }: { slug: string }) => slug)).toEqual([course.slug]);
    expect(response.body.meta.total).toBe(1);
  }

  const filtered = await request(app)
    .get('/search/courses')
    .query({ search: 'مارکتینگ', price_max: 9_000 })
    .expect(200);
  expect(filtered.body.data).toEqual([]);
});

it('treats punctuation in technical course names as literal characters', async () => {
  const teacher = await createInstructor();
  await Promise.all([
    createCourse(teacher._id, { title: 'آموزش تخصصی C++', slug: 'cpp' }),
    createCourse(teacher._id, { title: 'آموزش تخصصی C#', slug: 'c-sharp' }),
  ]);

  const response = await request(app).get('/search/courses').query({ q: 'C++' }).expect(200);
  expect(response.body.data.map(({ slug }: { slug: string }) => slug)).toEqual(['cpp']);
});
