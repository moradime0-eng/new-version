import express from 'express';
import mongoose, { Types } from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import request from 'supertest';
import {
  AbortMultipartUploadCommand,
  CompleteMultipartUploadCommand,
  DeleteObjectsCommand,
  GetBucketVersioningCommand,
  ListMultipartUploadsCommand,
  ListObjectVersionsCommand,
  ListPartsCommand,
  PutObjectCommand,
} from '@aws-sdk/client-s3';
import { deleteCourse } from '../controllers/courseController';
import {
  completeMultipartUpload,
  initMultipartUpload,
  proxyUpload,
} from '../controllers/uploadController';
import { errorHandler } from '../middlewares/errorHandler';
import Course from '../models/Course';
import Lecture from '../models/Lecture';
import storage from '../services/storageService';
import { addVideoProcessingJob } from '../queues/videoProcessor.queue';
import { withCourseMediaWrite } from '../services/courseMediaWrites';

jest.mock('../queues/videoProcessor.queue', () => ({
  addVideoProcessingJob: jest.fn().mockResolvedValue('job'),
}));
jest.mock('../middlewares/cache', () => ({ invalidateCache: jest.fn() }));
jest.mock('../config/redis', () => ({ __esModule: true, default: {} }));
jest.mock('@aws-sdk/s3-request-presigner', () => ({
  getSignedUrl: jest.fn().mockResolvedValue('https://example.test/part'),
}));

const owner = new Types.ObjectId();
const courseId = new Types.ObjectId();
const lectureId = new Types.ObjectId();
const itemId = new Types.ObjectId();
const prefix = `courses/${courseId}/`;
const app = express();
app.use(express.json());
app.use((req, _res, next) => {
  req.user = {
    _id: new Types.ObjectId(req.get('x-user') || owner),
    role: req.get('x-role') || 'instructor',
  } as any;
  next();
});
app.post('/multipart/init', initMultipartUpload);
app.post('/multipart/complete', completeMultipartUpload);
app.post(
  '/proxy',
  (req, _res, next) => {
    req.file = {
      originalname: 'new.mp4',
      mimetype: 'video/mp4',
      buffer: Buffer.from('video'),
      size: 5,
    } as any;
    next();
  },
  proxyUpload,
);
app.delete('/courses/:id', deleteCourse);
app.use(errorHandler);

let mongo: MongoMemoryServer;
const originalJwtSecret = process.env.JWT_ACCESS_SECRET;

beforeAll(async () => {
  mongo = await MongoMemoryServer.create();
  await mongoose.connect(mongo.getUri());
  process.env.JWT_ACCESS_SECRET = 'course-media-test-key';
});

afterAll(async () => {
  await mongoose.disconnect();
  await mongo?.stop();
  if (originalJwtSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
  else process.env.JWT_ACCESS_SECRET = originalJwtSecret;
});

beforeEach(async () => {
  await mongoose.connection.dropDatabase();
  await Course.collection.insertOne({
    _id: courseId,
    slug: 'course',
    title: 'Course',
    instructor: owner,
    promoVideoKey: 'videos/original-promo.mp4',
  } as any);
  await Lecture.collection.insertOne({
    _id: lectureId,
    course: courseId,
    contentItems: [{ _id: itemId, type: 'video', title: 'Video' }],
  } as any);
  jest.clearAllMocks();
});

afterEach(() => jest.restoreAllMocks());

test('multipart uses server-side parts and saves and queues the intended content item', async () => {
  const send = jest.spyOn(storage.s3Client, 'send').mockImplementation(async (command: any) => {
    if (command instanceof ListPartsCommand) {
      return {
        Parts: [
          { PartNumber: 1, ETag: '"one"', Size: 5 * 1024 ** 2 },
          { PartNumber: 2, ETag: '"two"', Size: 5 },
        ],
      };
    }
    return { UploadId: 'multipart-id' };
  });
  const {
    body: { data },
  } = await request(app)
    .post('/multipart/init')
    .send({
      courseId,
      lectureId,
      contentItemId: itemId,
      type: 'video',
      fileName: 'lesson.mp4',
      contentType: 'video/mp4',
      totalSize: 5 * 1024 ** 2 + 5,
      partSize: 5 * 1024 ** 2,
    })
    .expect(200);
  expect(data.key).toMatch(new RegExp(`^${prefix}lectures/${lectureId}/${itemId}/`));

  await request(app)
    .post('/multipart/complete')
    .set('x-user', String(new Types.ObjectId()))
    .send({ ticket: data.ticket })
    .expect(403);
  const response = await request(app)
    .post('/multipart/complete')
    .send({ ticket: data.ticket })
    .expect(200);
  expect(response.body.data).toMatchObject({ key: data.key, status: 'PROCESSING' });
  expect(
    send.mock.calls.some(([command]) => command instanceof CompleteMultipartUploadCommand),
  ).toBe(true);
  const lecture = await Lecture.findById(lectureId).lean();
  expect(lecture?.contentItems[0].storage?.key).toBe(data.key);
  expect(lecture?.storage?.key).toBeUndefined();
  expect((await Course.findById(courseId).lean())?.promoVideoKey).toBe('videos/original-promo.mp4');
  expect(addVideoProcessingJob).toHaveBeenCalledWith(
    String(lectureId),
    data.key,
    storage.bucket,
    String(itemId),
    expect.any(String),
  );
});

test('the proxy saves promotion and lesson video independently and retains the old promo for cleanup', async () => {
  const send = jest.spyOn(storage.s3Client, 'send').mockResolvedValue({} as never);
  const promo = await request(app).post('/proxy').send({ courseId, type: 'video' }).expect(200);
  const lesson = await request(app)
    .post('/proxy')
    .send({ courseId, lectureId, type: 'video' })
    .expect(200);
  expect(promo.body.data).toMatchObject({
    status: 'READY',
    key: expect.stringContaining(prefix + 'promo/'),
  });
  expect(lesson.body.data.status).toBe('PROCESSING');
  const course = await Course.findById(courseId).select('+retiredMedia').lean();
  expect(course?.promoVideoKey).toBe(promo.body.data.key);
  expect(course?.retiredMedia).toEqual([
    { bucket: storage.bucket, key: 'videos/original-promo.mp4' },
  ]);
  expect((await Lecture.findById(lectureId).lean())?.storage?.key).toBe(lesson.body.data.key);
  expect(send.mock.calls.filter(([command]) => command instanceof PutObjectCommand)).toHaveLength(
    2,
  );
});

test('course deletion aborts outstanding uploads and deletes originals, derivatives and versions before deleting records', async () => {
  const otherCourse = new Types.ObjectId();
  await Course.collection.insertOne({
    _id: otherCourse,
    title: 'Other',
    slug: 'other',
    instructor: owner,
  } as any);
  const legacyVideo = 'lectures/old.mp4';
  const sharedFile = 'resources/shared.pdf';
  const privateObject = prefix + 'lectures/source.mp4';
  const derivative = 'lectures/old/hls/segment_720p_000.ts';
  const added = new Map([
    [privateObject, ['1', '2']],
    [legacyVideo, ['null']],
    [derivative, ['1']],
    ['videos/original-promo.mp4', ['1']],
    [sharedFile, ['1']],
    [`courses/${otherCourse}/other.mp4`, ['1']],
  ]);
  await Lecture.updateOne(
    { _id: lectureId },
    { $set: { 'storage.key': legacyVideo, fileUrl: sharedFile } },
  );
  await Lecture.collection.insertOne({ course: otherCourse, fileUrl: sharedFile } as any);
  let canDelete = false;
  let aborted = false;
  jest.spyOn(storage.s3Client, 'send').mockImplementation(async (command: any) => {
    if (command instanceof GetBucketVersioningCommand) return { Status: 'Enabled' };
    if (command instanceof ListMultipartUploadsCommand)
      return {
        Uploads: aborted ? [] : [{ Key: prefix + 'incomplete.mp4', UploadId: 'upload' }],
      };
    if (command instanceof AbortMultipartUploadCommand) {
      aborted = true;
      return {};
    }
    if (command instanceof ListObjectVersionsCommand) {
      return {
        Versions: [...added].flatMap(([Key, ids]) =>
          Key.startsWith(command.input.Prefix!) ? ids.map((VersionId) => ({ Key, VersionId })) : [],
        ),
      };
    }
    if (command instanceof DeleteObjectsCommand) {
      if (!canDelete) return { Errors: [{ Code: 'AccessDenied' }] };
      for (const { Key, VersionId } of command.input.Delete!.Objects!) {
        const remaining = added.get(Key!)!.filter((version) => version !== VersionId);
        if (remaining.length) added.set(Key!, remaining);
        else added.delete(Key!);
      }
    }
    return {};
  });

  const remove = () => request(app).delete(`/courses/${courseId}`).set('x-role', 'admin');
  await remove().expect(503);
  expect(await Course.exists({ _id: courseId })).toBeTruthy();
  expect(await Lecture.exists({ _id: lectureId })).toBeTruthy();
  await expect(withCourseMediaWrite(String(courseId), async () => {})).rejects.toMatchObject({
    statusCode: 409,
  });

  canDelete = true;
  await remove().expect(200);
  expect(aborted).toBe(true);
  expect([...added.keys()]).toEqual([sharedFile, `courses/${otherCourse}/other.mp4`]);
  expect(await Course.exists({ _id: courseId })).toBeNull();
  expect(await Lecture.exists({ _id: lectureId })).toBeNull();
});
