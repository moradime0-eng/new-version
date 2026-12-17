import express from 'express';
import { get, Server } from 'http';
import { PassThrough, Readable } from 'stream';
import request from 'supertest';
import Course from '../models/Course';
import Lecture from '../models/Lecture';
import Enrollment from '../models/Enrollment';
import storage from '../services/storageService';
import CourseAccessService from '../services/courseAccess.service';
import { streamLectureVideo, serveFile } from '../controllers/uploadController';
import { errorHandler } from '../middlewares/errorHandler';

jest.mock('../models/Course', () => ({ __esModule: true, default: { findById: jest.fn() } }));
jest.mock('../models/Lecture', () => ({ __esModule: true, default: { findById: jest.fn() } }));
jest.mock('../models/Enrollment', () => ({ __esModule: true, default: { findOne: jest.fn() } }));
jest.mock('../services/storageService', () => ({
  __esModule: true,
  default: { getFileInfo: jest.fn(), getVideoStream: jest.fn() },
}));
jest.mock('../services/courseAccess.service', () => ({
  __esModule: true,
  default: { getLectureAccess: jest.fn() },
}));
const app = express();
app.use((req: any, _res, next) => {
  if (req.headers['x-user'])
    req.user = { _id: req.headers['x-user'], role: req.headers['x-role'] || 'student' };
  next();
});
app.all('/video/:lectureId', streamLectureVideo);
app.get('/file/:lectureId', serveFile);
app.use(errorHandler);

// Use a valid ObjectId for lectureId in tests
const VALID_LECTURE_ID = '507f1f77bcf86cd799439011';
const VALID_COURSE_ID = '507f1f77bcf86cd799439012';

// Module-level state variables
let status = 'published';
let isPublished = true;
let isFreePreview = false;
let enrolled = false;

function setupDefaultMocks() {
  (Course.findById as jest.Mock).mockImplementation(() => {
    const course = { status, isFree: false, instructor: 'owner', coInstructors: [] };
    return { select: () => Object.assign(Promise.resolve(course), { lean: async () => course }) };
  });
  (Lecture.findById as jest.Mock).mockImplementation(async () => ({
    course: VALID_COURSE_ID,
    isPublished,
    isFreePreview,
    storage: { key: 'private/video.mp4' },
    fileUrl: 'private/file.pdf',
    contentItems: [],
  }));
  (Enrollment.findOne as jest.Mock).mockImplementation(() => ({
    select: async () => (enrolled ? { _id: 'enrollment' } : null),
  }));
  (storage.getFileInfo as jest.Mock).mockResolvedValue({ size: 4, contentType: 'application/pdf' });
  (storage.getVideoStream as jest.Mock).mockImplementation(async () => ({
    stream: Readable.from(Buffer.from('data')),
    contentLength: 4,
    totalSize: 4,
  }));
  (CourseAccessService.getLectureAccess as jest.Mock).mockImplementation(async () => ({
    isAccessible: enrolled || isFreePreview,
    isCompleted: false,
    lockReason: enrolled || isFreePreview ? 'none' : 'not_enrolled',
    contentItems: [],
    previousLectureCompleted: true,
    dripPolicy: {
      enabled: false,
      lessonsPerInterval: 1,
      intervalHours: 24,
      requirePreviousCompletion: true,
    },
  }));
}

beforeEach(() => {
  jest.clearAllMocks();
  status = 'published';
  isPublished = true;
  isFreePreview = false;
  enrolled = false;
  setupDefaultMocks();
});
test('anonymous and unregistered students cannot stream private video or download file', async () => {
  expect((await request(app).head(`/video/${VALID_LECTURE_ID}`)).status).toBe(401);
  expect((await request(app).get(`/file/${VALID_LECTURE_ID}`)).status).toBe(401);
  expect(
    (await request(app).head(`/video/${VALID_LECTURE_ID}`).set('x-user', 'student')).status,
  ).toBe(403);
  expect(
    (await request(app).get(`/file/${VALID_LECTURE_ID}`).set('x-user', 'student')).status,
  ).toBe(403);
  expect(storage.getFileInfo).not.toHaveBeenCalled();
});
test('enrolled student can stream while responses cannot be cached publicly', async () => {
  enrolled = true;
  const result = await request(app).head(`/video/${VALID_LECTURE_ID}`).set('x-user', 'student');
  expect(result.status).toBe(200);
  expect(result.headers['cache-control']).toBe('private, no-store');
});
test('preview is inaccessible for unpublished course or unpublished lecture', async () => {
  isFreePreview = true;
  status = 'draft';
  // Mock Course.findById to return draft course for free preview check
  (Course.findById as jest.Mock).mockImplementationOnce(() => ({
    select: () => ({
      lean: async () => ({
        status: 'draft',
        isFree: false,
        instructor: 'owner',
        coInstructors: [],
      }),
    }),
  }));
  expect((await request(app).head(`/video/${VALID_LECTURE_ID}`)).status).toBe(404);

  status = 'published';
  isPublished = false;
  // Mock Course.findById to return published course but lecture is unpublished
  (Course.findById as jest.Mock).mockImplementationOnce(() => ({
    select: () => ({
      lean: async () => ({
        status: 'published',
        isFree: false,
        instructor: 'owner',
        coInstructors: [],
      }),
    }),
  }));
  // Mock Lecture.findById to return unpublished lecture
  (Lecture.findById as jest.Mock).mockImplementationOnce(async () => ({
    course: 'course',
    isPublished: false,
    isFreePreview: true,
    storage: { key: 'private/video.mp4' },
    fileUrl: 'private/file.pdf',
    contentItems: [],
  }));
  expect((await request(app).head(`/video/${VALID_LECTURE_ID}`)).status).toBe(404);
  expect((await request(app).get(`/file/${VALID_LECTURE_ID}`)).status).toBe(404);

  // Reset mocks for subsequent tests
  (Course.findById as jest.Mock).mockImplementation(() => ({
    select: () => ({
      lean: async () => ({
        status: 'published',
        isFree: false,
        instructor: 'owner',
        coInstructors: [],
      }),
    }),
  }));
  (Lecture.findById as jest.Mock).mockImplementation(async () => ({
    course: 'course',
    isPublished: true,
    isFreePreview: false,
    storage: { key: 'private/video.mp4' },
    fileUrl: 'private/file.pdf',
    contentItems: [],
  }));
});
test('owner and admin can access draft, another instructor cannot', async () => {
  status = 'draft';
  expect(
    (
      await request(app)
        .head(`/video/${VALID_LECTURE_ID}`)
        .set('x-user', 'owner')
        .set('x-role', 'instructor')
    ).status,
  ).toBe(200);
  expect(
    (
      await request(app)
        .head(`/video/${VALID_LECTURE_ID}`)
        .set('x-user', 'admin')
        .set('x-role', 'admin')
    ).status,
  ).toBe(200);
  expect(
    (
      await request(app)
        .head(`/video/${VALID_LECTURE_ID}`)
        .set('x-user', 'other')
        .set('x-role', 'instructor')
    ).status,
  ).toBe(404);
});

test('enrolled student receives mocked private video and attachment bytes without shared caching', async () => {
  enrolled = true;
  const video = await request(app).get(`/video/${VALID_LECTURE_ID}`).set('x-user', 'student');
  expect(video.status).toBe(200);
  expect(video.body.toString()).toBe('data');
  expect(video.headers['cache-control']).toBe('private, no-store');
  const file = await request(app).get(`/file/${VALID_LECTURE_ID}`).set('x-user', 'student');
  expect(file.status).toBe(200);
  expect(file.body.toString()).toBe('data');
  expect(file.headers['cache-control']).toBe('private, no-store');
});

test('unknown content item never falls back to another video or file', async () => {
  enrolled = true;
  expect(
    (
      await request(app)
        .get(`/video/${VALID_LECTURE_ID}?resourceId=unknown`)
        .set('x-user', 'student')
    ).status,
  ).toBe(404);
  expect(
    (
      await request(app)
        .get(`/file/${VALID_LECTURE_ID}?resourceId=unknown`)
        .set('x-user', 'student')
    ).status,
  ).toBe(404);
  expect(storage.getVideoStream).not.toHaveBeenCalled();
});

test.each(['video', 'file'])('returns the requested byte range for %s', async (route) => {
  enrolled = true;
  (storage.getVideoStream as jest.Mock).mockResolvedValueOnce({
    stream: Readable.from(Buffer.from('at')),
    contentLength: 2,
    contentRange: 'bytes 1-2/4',
    totalSize: 4,
  });
  const result = await request(app)
    .get(`/${route}/${VALID_LECTURE_ID}`)
    .set('x-user', 'student')
    .set('Range', 'bytes=1-2');

  expect(result.status).toBe(206);
  expect(result.headers['content-range']).toBe('bytes 1-2/4');
  expect(result.headers['content-length']).toBe('2');
  expect(result.body.toString()).toBe('at');
  expect(storage.getVideoStream).toHaveBeenCalledWith(
    'private/video.mp4', 'bytes=1-2', expect.any(AbortSignal),
  );
});

describe('media connection lifecycle', () => {
  let server: Server;
  let baseUrl: string;

  beforeAll(async () => {
    await new Promise<void>((resolve) => {
      server = app.listen(0, '127.0.0.1', resolve);
    });
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('No HTTP test server address');
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
      server.closeAllConnections();
    });
  });

  test.each(['video', 'file'])('disposes of a late %s body after the client disconnects', async (route) => {
    enrolled = true;
    const body = new PassThrough();
    const bodyClosed = new Promise<void>((resolve) => body.once('close', resolve));
    const logError = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const requestStarted = new Promise<AbortSignal>((resolve) => {
        (storage.getVideoStream as jest.Mock).mockImplementationOnce(
          (_key: string, _range: string, signal: AbortSignal) => {
            resolve(signal);
            return new Promise((resolveBody) => {
              signal.addEventListener('abort', () => {
                resolveBody({ stream: body, contentLength: 4, totalSize: 4 });
              }, { once: true });
            });
          },
        );
      });
      const client = get(`${baseUrl}/${route}/${VALID_LECTURE_ID}`, { headers: { 'x-user': 'student' } });
      client.on('error', () => {});

      const signal = await requestStarted;
      client.destroy();
      await bodyClosed;

      expect(signal.aborted).toBe(true);
      expect(logError).not.toHaveBeenCalled();
    } finally {
      logError.mockRestore();
    }
  });

  test.each(['video', 'file'])('handles a client disconnect during a %s transfer', async (route) => {
    enrolled = true;
    const body = new PassThrough();
    const bodyClosed = new Promise<void>((resolve) => body.once('close', resolve));
    body.write('part');
    (storage.getVideoStream as jest.Mock).mockResolvedValueOnce({
      stream: body, contentLength: 8, totalSize: 8,
    });
    const logError = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const client = get(`${baseUrl}/${route}/${VALID_LECTURE_ID}`, { headers: { 'x-user': 'student' } }, () => {
        client.destroy();
      });
      client.on('error', () => {});
      await bodyClosed;
      await new Promise<void>((resolve) => setImmediate(resolve));

      expect(logError).not.toHaveBeenCalled();
    } finally {
      logError.mockRestore();
    }
  });

  test('logs genuine storage failures after a file response has started', async () => {
    enrolled = true;
    const storageError = Object.assign(new Error('Object storage connection reset'), { code: 'ECONNRESET' });
    const body = new PassThrough();
    body.write('part');
    (storage.getVideoStream as jest.Mock).mockResolvedValueOnce({
      stream: body, contentLength: 8, totalSize: 8,
    });
    const logError = jest.spyOn(console, 'error').mockImplementation(() => {});
    try {
      await new Promise<void>((resolve, reject) => {
        const client = get(`${baseUrl}/file/${VALID_LECTURE_ID}?t=example-token`, { headers: { 'x-user': 'student' } }, (res) => {
          res.once('error', (error: NodeJS.ErrnoException) => {
            if (error.code === 'ECONNRESET') resolve();
            else reject(error);
          });
          body.destroy(storageError);
        });
        client.once('error', reject);
      });

      expect(logError).toHaveBeenCalledTimes(1);
      expect(logError).toHaveBeenCalledWith(expect.stringContaining('?t=[redacted]'), storageError);
    } finally {
      logError.mockRestore();
    }
  });
});
