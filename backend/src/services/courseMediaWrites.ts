import { randomUUID } from 'crypto';
import Course from '../models/Course';
import { ApiError } from '../utils/ApiError';

export const courseMediaPrefix = (courseId: string): string => `courses/${courseId}/`;

const WRITE_LEASE_MS = 60 * 60 * 1000;

export async function beginCourseMediaDeletion(courseId: string): Promise<void> {
  const result = await Course.updateOne(
    {
      _id: courseId,
      mediaWriteLeases: { $not: { $elemMatch: { expiresAt: { $gt: new Date() } } } },
    },
    { $set: { mediaDeletionStarted: true } },
  );
  if (!result.matchedCount) {
    throw new ApiError(
      409,
      'فایل‌های این دوره در حال ذخیره شدن هستند. پس از پایان آپلود دوباره تلاش کنید.',
    );
  }
}

export async function withCourseMediaWrite<T>(
  courseId: string,
  write: () => Promise<T>,
): Promise<T> {
  const token = randomUUID();
  const result = await Course.updateOne(
    { _id: courseId, mediaDeletionStarted: { $ne: true } },
    { $push: { mediaWriteLeases: { token, expiresAt: new Date(Date.now() + WRITE_LEASE_MS) } } },
  );
  if (!result.matchedCount) {
    throw new ApiError(409, 'دوره در حال حذف است یا دیگر وجود ندارد.');
  }
  try {
    return await write();
  } finally {
    await Course.updateOne({ _id: courseId }, { $pull: { mediaWriteLeases: { token } } });
  }
}
