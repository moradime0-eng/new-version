import './setup';
import express from 'express';
import { Types } from 'mongoose';
import request from 'supertest';
import Category from '../models/Category';
import categoryRoutes from '../routes/categoryRoutes';
import { CourseStatus } from '../types';
import { createCourse } from './factories';

jest.mock('../config/redis', () => ({
  __esModule: true,
  default: { isConnected: false },
}));

it('lists active root categories that have a published free course', async () => {
  const [free, paid, draft, inactive] = await Category.create([
    { name: 'Programming', slug: 'programming' },
    { name: 'Databases', slug: 'databases' },
    { name: 'Networks', slug: 'networks' },
    { name: 'Archived category', slug: 'archived-category', isActive: false },
  ]);
  const child = await Category.create({ name: 'Python', slug: 'python', parent: free._id });
  const instructor = new Types.ObjectId();
  await Promise.all([
    createCourse(instructor, { category: free._id, subCategory: child._id, isFree: true, price: 0 }),
    createCourse(instructor, { category: paid._id, isFree: false }),
    createCourse(instructor, { category: draft._id, status: CourseStatus.DRAFT, isFree: true, price: 0 }),
    createCourse(instructor, { category: inactive._id, isFree: true, price: 0 }),
  ]);

  const app = express();
  app.use('/api/v1/categories', categoryRoutes);
  const filtered = await request(app)
    .get('/api/v1/categories')
    .query({ type: 'parents', hasFreeCourses: true });
  const unfiltered = await request(app).get('/api/v1/categories').query({ type: 'parents' });

  expect(filtered.status).toBe(200);
  expect(filtered.body.data.map((category: { slug: string }) => category.slug)).toEqual(['programming']);
  expect(unfiltered.status).toBe(200);
  expect(unfiltered.body.data.map((category: { slug: string }) => category.slug)).toEqual([
    'databases', 'networks', 'programming',
  ]);
});
