/**
 * 📤 Upload Controller — S3 Presigned URL + Smart Video Stream
 * ✅ مجهز به اندپوینت هوشمند /file/:lectureId جهت نمایش آنلاین PDF/تصاویر و دانلود خودکار ZIP بدون ارور XML
 * ✅ رفع کامل تداخل فیلدهای ویدیو معرفی دوره (Promo Teaser Video)
 * ✅ FIX: proxyUpload حالا contentItemId را پشتیبانی می‌کند و storage.key را در contentItem ذخیره می‌کند
 * ✅ FIX: proxyUpload برای ویدیو وضعیت واقعی اولیه (PROCESSING) ثبت می‌کند و job پردازش واقعی به صف می‌فرستد
 *        (دیگر READY مصنوعی ثبت نمی‌شود — وضعیت فقط توسط Worker به READY می‌رسد)
 * ✅ FIX: serveFile با فال‌بک بهتر و لاگ تشخیصی
 * ✅ FIX: streamLectureVideo با لاگ تشخیصی دقیق + فال‌بک هوشمند
 */

import { Request, Response } from 'express';
import { OutgoingHttpHeaders } from 'http';
import { Readable } from 'stream';
import jwt from 'jsonwebtoken';
import { Types } from 'mongoose';
import { pipeline } from 'stream/promises';
import { ApiError } from '../utils/ApiError';
import { ApiResponse } from '../utils/ApiResponse';
import { asyncHandler } from '../middlewares/asyncHandler';
import storageService, { MULTIPART_UPLOAD_EXPIRES } from '../services/storageService';
import Lecture from '../models/Lecture';
import Course from '../models/Course';
import Enrollment from '../models/Enrollment';
import { courseAccess } from '../utils/courseAccess';
import { extractS3Key } from '../utils/storageKey';
import { resolveLectureVideoStatus } from '../utils/videoStatus';
import { persistUploadedMedia, MediaType, UploadTarget } from '../services/courseMediaUpload';
import { courseMediaPrefix, withCourseMediaWrite } from '../services/courseMediaWrites';
import CourseAccessService from '../services/courseAccess.service';

const requireInstructor = (req: Request): void => {
  if (!req.user) throw ApiError.unauthorized();
  if (req.user.role !== 'instructor' && req.user.role !== 'admin') {
    throw ApiError.forbidden('فقط مدرسین و مدیران می‌توانند فایل آپلود کنند');
  }
};

// ==================== 🔒 توکن کوتاه‌عمر استریم ====================
const signStreamToken = (userId: string, role: string, lectureId: string): string =>
  jwt.sign({ id: userId, role, lec: lectureId }, process.env.JWT_ACCESS_SECRET!, {
    expiresIn: '15m',
  });

const tryAuthFromStreamToken = (req: Request): void => {
  if (req.user) return;
  const t = (req.query as Record<string, string | undefined>)?.t;
  if (!t || typeof t !== 'string') return;
  try {
    const decoded = jwt.verify(t, process.env.JWT_ACCESS_SECRET!) as {
      id?: string;
      role?: string;
      lec?: string;
    };
    if (decoded?.id && (!decoded.lec || decoded.lec === req.params.lectureId)) {
      (req as any).user = { _id: decoded.id, role: decoded.role || 'student' };
    }
  } catch {
    // توکن نامعتبر → بدون کاربر ادامه می‌دهیم
  }
};

const sanitizeFolder = (raw: unknown, fallback = 'uploads'): string => {
  if (typeof raw !== 'string' || !raw.trim()) return fallback;
  let folder = raw.trim().replace(/\\/g, '/');
  folder = folder.replace(/\.\./g, '');
  folder = folder.replace(/[^a-zA-Z0-9/_-]/g, '_');
  folder = folder.replace(/^\/+|\/+$/g, '');
  folder = folder.replace(/\/{2,}/g, '/');
  return folder || fallback;
};

const assertCourseOwnership = async (req: Request, courseId: any): Promise<void> => {
  if (!courseId) return;
  const course = await Course.findById(courseId).select('instructor coInstructors');
  if (!course) throw ApiError.notFound('دوره یافت نشد');
  if (req.user!.role === 'admin') return;
  if (course.instructor?.toString() === req.user!._id.toString()) return;
  const isCoInstructor = Array.isArray(course.coInstructors)
    && course.coInstructors.some((c: any) => (typeof c === 'object' ? c?._id || c : c)?.toString() === req.user!._id.toString());
  if (!isCoInstructor) {
    throw ApiError.forbidden('شما مالک این دوره نیستید');
  }
};

const assertContentAccess = async (
  req: Request,
  courseId: any,
  isFreePreview: boolean,
  lectureId?: string,
  resourceId?: string,
): Promise<void> => {
  // Validate courseId early to prevent BSONError
  if (!courseId || !Types.ObjectId.isValid(courseId)) {
    throw ApiError.notFound('دوره یافت نشد');
  }

  // Free previews skip the enrollment check — unless the course owner enabled
  // sequential/drip gating, in which case previews are gated like normal lessons.
  let previewBypass = false;
  if (isFreePreview) {
    const course = await Course.findById(courseId).select('status accessSettings').lean();
    if (!course || course.status !== 'published') {
      throw ApiError.notFound('دوره یافت نشد');
    }
    const gatingEnabled =
      !!(course as any).accessSettings?.sequentialAccess?.enabled ||
      !!(course as any).accessSettings?.dripContent?.enabled;
    if (!gatingEnabled) return;
    previewBypass = true;
  }
  
  // For students, check full course access (sequential + drip)
  if (req.user && req.user.role === 'student') {
    if (!lectureId || !Types.ObjectId.isValid(lectureId)) {
      // Fallback to basic course access for backward compatibility
      const access = await courseAccess(req, courseId);
      if (access.canViewContent) return;
      if (!req.user) throw ApiError.unauthorized('برای دسترسی به این محتوا ابتدا وارد شوید');
      throw ApiError.forbidden('شما در این دوره ثبت‌نام نکرده‌اید');
    }
    
    try {
      // Use new CourseAccessService for lecture-level access check
      const lectureAccess = await CourseAccessService.getLectureAccess(
        req.user._id,
        new Types.ObjectId(courseId),
        new Types.ObjectId(lectureId)
      );
      
      if (!lectureAccess.isAccessible) {
        const lockMessages: Record<string, string> = {
          sequential: 'این درس قفل است. ابتدا درس قبلی را کامل کنید.',
          drip: lectureAccess.availableAt 
            ? `این درس در ${new Date(lectureAccess.availableAt).toLocaleString('fa-IR')} آزاد می‌شود.`
            : 'این درس بر اساس برنامه زمانی آزاد می‌شود.',
          quota: 'سهمیه روزانه آزادسازی درس تمام شده است. فردا مجدداً تلاش کنید.',
          not_enrolled: 'برای دسترسی به این درس باید در دوره ثبت‌نام کنید.',
          processing: 'این ویدیو در حال پردازش است. لطفاً بعداً مراجعه کنید.',
        };
        throw ApiError.forbidden(lockMessages[lectureAccess.lockReason] || 'دسترسی به این درس امکان‌پذیر نیست.');
      }
      
      // If specific resourceId is provided, check that content item is accessible
      if (resourceId) {
        const contentItem = lectureAccess.contentItems.find(item => item.id.toString() === resourceId);
        if (contentItem && !contentItem.isAccessible) {
          throw ApiError.forbidden('دسترسی به این محتوا امکان‌پذیر نیست.');
        }
      }
      
      return;
    } catch (error) {
      // If CourseAccessService fails (e.g., DB not available in tests), fall back to basic course access
      if (error instanceof ApiError) throw error;
      const access = await courseAccess(req, courseId);
      if (access.canViewContent) return;
      if (!req.user) throw ApiError.unauthorized('برای دسترسی به این محتوا ابتدا وارد شوید');
      throw ApiError.forbidden('شما در این دوره ثبت‌نام نکرده‌اید');
    }
  }
  
  // For instructors/admins/anonymous, use basic course access
  const access = await courseAccess(req, courseId);
  if (access.canViewContent || (isFreePreview && !previewBypass)) return;
  if (!req.user) throw ApiError.unauthorized('برای دسترسی به این محتوا ابتدا وارد شوید');
  throw ApiError.forbidden('شما در این دوره ثبت‌نام نکرده‌اید');
};

// ==================== ۱. دریافت Presigned URL ====================
export const getPresignedUrl = asyncHandler(async (req: Request, res: Response) => {
  requireInstructor(req);
  const { fileName, contentType, folder, type } = req.body;
  if (!fileName || !contentType || !folder) throw ApiError.badRequest('اطلاعات ناقص است');

  const safeFolder = unscopedFolder(folder);
  const safeContentType = /^[a-zA-Z0-9!#$&^_.+-]{1,100}\/[a-zA-Z0-9!#$&^_.+-]{1,100}$/.test(
    String(contentType),
  )
    ? String(contentType)
    : 'application/octet-stream';

  const uploadType = (type as string) || 'resource';
  if (!storageService.validateContentType(safeContentType, uploadType as 'video' | 'resource' | 'audio')) {
    throw ApiError.badRequest('فرمت فایل مجاز نیست');
  }

    // برای presigned URL، کلاینت باید totalSize را ارسال کند
    const totalSize = parseInt(req.body.totalSize as string, 10) || 0;
    if (totalSize > 0 && !storageService.validateFileSize(totalSize, uploadType as 'video' | 'resource' | 'audio')) {
      throw ApiError.badRequest(storageService.getFileSizeErrorMessage(totalSize, uploadType as 'video' | 'resource' | 'audio'));
    }

  const { uploadUrl, key } = await storageService.getPresignedUploadUrl(fileName, safeContentType, safeFolder);
  return ApiResponse.success(res, { uploadUrl, key }, 'Presigned URL ساخته شد');
});

function parseMediaType(value: unknown): MediaType {
  if (value == null || value === 'resource') return 'resource';
  if (value === 'video' || value === 'promo-video') return 'video';
  if (value === 'audio') return 'audio';
  throw ApiError.badRequest('نوع آپلود نامعتبر است');
}

function readMediaId(value: unknown): string | undefined {
  if (value == null || value === '') return;
  if (typeof value !== 'string' || !Types.ObjectId.isValid(value)) {
    throw ApiError.badRequest('شناسهٔ مقصد آپلود نامعتبر است');
  }
  return value.toLowerCase();
}

async function resolveUploadTarget(req: Request, body: Record<string, unknown>): Promise<UploadTarget> {
  const type = parseMediaType(body.type);
  const lectureId = readMediaId(body.lectureId);
  const contentItemId = readMediaId(body.contentItemId);
  let courseId = readMediaId(body.courseId);
  if (contentItemId && !lectureId) throw ApiError.badRequest('شناسهٔ درس الزامی است');
  if (lectureId) {
    const lecture = await Lecture.findById(lectureId).select('course contentItems._id contentItems.type').lean();
    if (!lecture || (courseId && String(lecture.course) !== courseId)) throw ApiError.notFound('درس یافت نشد');
    courseId = String(lecture.course);
    if (contentItemId) {
      const item = lecture.contentItems?.find((entry) => String(entry._id) === contentItemId);
      if (!item) throw ApiError.notFound('محتوا یافت نشد');
      const expected = item.type === 'attachment' || item.type === 'image' ? 'resource' : item.type;
      if (expected !== type) throw ApiError.badRequest('فایل با نوع محتوا مطابقت ندارد');
    }
  }
  if (courseId) await assertCourseOwnership(req, courseId);
  const seconds = Number(body.duration);
  const duration = Number.isFinite(seconds) && seconds > 0 ? Math.round(seconds) : 0;
  return { courseId, lectureId, contentItemId, duration, type };
}

function unscopedFolder(raw: unknown) {
  const folder = sanitizeFolder(raw);
  if (folder === 'courses' || folder.startsWith('courses/')) {
    throw ApiError.badRequest('مسیر ذخیره‌سازی نامعتبر است');
  }
  return folder;
}

function uploadFolder(target: UploadTarget, raw: unknown) {
  if (!target.courseId) return unscopedFolder(raw);
  const prefix = courseMediaPrefix(target.courseId);
  if (!target.lectureId) return prefix + (target.type === 'video' ? 'promo' : 'resources');
  return prefix + 'lectures/' + target.lectureId + (target.contentItemId ? '/' + target.contentItemId : '');
}

function runMediaWrite<T>(target: UploadTarget, write: () => Promise<T>): Promise<T> {
  return target.courseId ? withCourseMediaWrite(target.courseId, write) : write();
}

function validateUpload(size: number, contentType: string, type: MediaType) {
  if (!storageService.validateContentType(contentType, type)) {
    throw ApiError.badRequest('فرمت فایل مجاز نیست');
  }
  if (!Number.isSafeInteger(size) || !storageService.validateFileSize(size, type)) {
    throw ApiError.badRequest(storageService.getFileSizeErrorMessage(size, type));
  }
}

export const proxyUpload = asyncHandler(async (req: Request, res: Response) => {
  requireInstructor(req);
  const file = req.file;
  if (!file) throw ApiError.badRequest('فایلی ارسال نشد');
  const target = await resolveUploadTarget(req, req.body);
  const contentType = uploadContentType(file.mimetype, file.originalname, target.type);
  validateUpload(file.size, contentType, target.type);
  if (!storageService.validateProxyUploadSize(file.size)) {
    throw new ApiError(413, storageService.getProxyUploadSizeErrorMessage(file.size));
  }
  const folder = uploadFolder(target, req.body.folder);
  const result = await runMediaWrite(target, async () => {
    const stored = await storageService.uploadBuffer(folder, file.originalname, contentType, file.buffer);
    return persistUploadedMedia(target, stored, file.originalname, file.size, contentType);
  });
  return ApiResponse.success(res, result, 'آپلود با موفقیت انجام شد');
});

// ==================== ۳. دریافت آدرس پخش استریم ====================
export const getPlaybackUrl = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw ApiError.unauthorized();

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  const { lectureId } = req.params;
  const resourceId = req.query.resourceId as string | undefined;

  let courseId: any = null;
  let isFreePreview = false;
  let duration = 0;
  let hasValidVideo = false;

  const lecture = await Lecture.findById(lectureId);
  if (lecture) {
    courseId = lecture.course;
    isFreePreview = !!lecture.isFreePreview;
    duration = lecture.duration || 0;

    // ✅ جستجو در contentItems
    if (lecture.contentItems && lecture.contentItems.length > 0) {
      let videoItem: any = null;

      if (resourceId) {
        videoItem = lecture.contentItems.find((item: any) =>
          item._id?.toString() === resourceId
        );
      }

      if (!videoItem && !resourceId) {
        videoItem = lecture.contentItems.find((item: any) =>
          item.type === 'video' && (item.storage?.key || item.videoUrl)
        );
      }

      if (videoItem && (videoItem.storage?.key || videoItem.videoUrl)) {
        hasValidVideo = true;
        duration = videoItem.videoDuration || duration;
      }
    }

    if (!resourceId && !hasValidVideo && (lecture.storage?.key || lecture.videoUrl)) {
      hasValidVideo = true;
    }
  }


  if (!hasValidVideo) {
    throw ApiError.notFound('فایل ویدیو یافت نشد');
  }

    await assertContentAccess(req, courseId, isFreePreview, lectureId, resourceId);
  if (lecture?.isPublished === false && !(await courseAccess(req, courseId)).manager) throw ApiError.notFound('درس یافت نشد');

  const apiBase = process.env.API_URL || (req.hostname === 'localhost' ? 'http://localhost:5000' : `${req.protocol}://${req.get('host')}`);
  const streamToken = signStreamToken(req.user._id.toString(), req.user.role, lectureId);
  const streamUrl = `${apiBase}/api/v1/upload/stream/${lectureId}?t=${encodeURIComponent(streamToken)}${resourceId ? `&resourceId=${resourceId}` : ''}`;

  return ApiResponse.success(res, {
    url: streamUrl,
    type: 'mp4',
    duration,
    expiresIn: 900,
  });
});

async function sendStoredMedia(
  req: Request,
  res: Response,
  key: string,
  fallbackContentType: string,
  headers?: OutgoingHttpHeaders,
): Promise<void> {
  if (res.destroyed) return;

  const controller = new AbortController();
  let stream: Readable | undefined;
  const onClose = () => {
    // A source error also closes the response through pipeline. Preserve that error.
    if (!res.writableFinished && !stream?.errored) controller.abort();
  };

  res.once('close', onClose);
  try {
    const media = await storageService.getVideoStream(key, req.headers.range, controller.signal);
    stream = media.stream;
    if (res.destroyed) return;

    const { contentRange, contentLength, totalSize, contentType } = media;
    res.writeHead(contentRange ? 206 : 200, {
      'Content-Type': contentType || fallbackContentType,
      'Content-Length': contentRange ? contentLength : totalSize || contentLength,
      ...(contentRange ? { 'Content-Range': contentRange } : {}),
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
      'Content-Security-Policy': "default-src 'self'; img-src 'self'; media-src 'self'; connect-src 'self'; frame-src 'self'",
      ...headers,
    });
    await pipeline(stream, res);
  } catch (error) {
    if (!controller.signal.aborted) throw error;
  } finally {
    res.off('close', onClose);
    stream?.destroy();
  }
}

// ==================== ۴. استریم زنده ویدیو درس‌ها ====================
export const streamLectureVideo = async (req: Request, res: Response): Promise<void> => {
  try {
    tryAuthFromStreamToken(req);
    const { lectureId } = req.params;
    const resourceId = req.query.resourceId as string | undefined;
    let s3Key = '';
    let courseId: any = null;
    let isFreePreview = false;
    let foundVia = 'none';

    const lecture = await Lecture.findById(lectureId);
    if (lecture) {
      courseId = lecture.course;
      isFreePreview = !!lecture.isFreePreview;

      if (lecture.contentItems && lecture.contentItems.length > 0) {
        let videoItem: any = null;

        if (resourceId) {
          videoItem = lecture.contentItems.find((item: any) =>
            item._id?.toString() === resourceId
          );

          if (videoItem) {
            const rawKey = videoItem.processing?.playbackKey || videoItem.storage?.key || videoItem.videoUrl || '';
            s3Key = extractS3Key(rawKey);
            if (s3Key) foundVia = `contentItem[${resourceId}].${videoItem.storage?.key ? 'storage.key' : 'videoUrl'}`;
          }
        }

        if (!s3Key && !resourceId) {
          videoItem = lecture.contentItems.find((item: any) =>
            item.type === 'video' && (item.storage?.key || item.videoUrl || item.fileUrl)
          );
          if (videoItem) {
            const rawKey = videoItem.processing?.playbackKey || videoItem.storage?.key || videoItem.videoUrl || '';
            s3Key = extractS3Key(rawKey);
            if (s3Key) foundVia = `contentItem[first-video].${videoItem.storage?.key ? 'storage.key' : 'videoUrl'}`;
          }
        }
      }

      if (!s3Key && !resourceId) {
        const rawKey = lecture.processing?.playbackKey || lecture.storage?.key || lecture.videoUrl || '';
        s3Key = extractS3Key(rawKey);
        if (s3Key) foundVia = `lecture.${lecture.storage?.key ? 'storage.key' : 'videoUrl'}`;
      }
    }

    if (!s3Key && !resourceId) {
      const course = await Course.findById(lectureId);
      if (course) {
        const anyCourse = course as any;
        const rawKey = anyCourse.promoVideoKey || anyCourse.promoVideo || anyCourse.promoVideoUrl || '';
        s3Key = extractS3Key(rawKey);
        if (s3Key) { foundVia = 'promoVideo'; courseId = course._id; isFreePreview = true; }
      }
    }

    if (!s3Key) {
      res.status(404).json({ message: 'فایل ویدیو یافت نشد' });
      return;
    }



        await assertContentAccess(req, courseId, isFreePreview, lectureId, resourceId);
    if (lecture?.isPublished === false && !(await courseAccess(req, courseId)).manager) throw ApiError.notFound('درس یافت نشد');

    if (req.method === 'HEAD') {
      const fileInfo = await storageService.getFileInfo(s3Key);
      if (res.destroyed) return;
      if (!fileInfo) throw ApiError.notFound('فایل ویدیو یافت نشد');
      res.writeHead(200, {
        'Content-Type': fileInfo.contentType || 'video/mp4',
        'Content-Length': fileInfo?.size || 0,
        'Accept-Ranges': 'bytes',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
        'Content-Security-Policy': "default-src 'self'; img-src 'self'; media-src 'self'; connect-src 'self'; frame-src 'self'",
      });
      res.end();
      return;
    }

    await sendStoredMedia(req, res, s3Key, 'video/mp4');
  } catch (error) {
    if (error instanceof ApiError) {
      if (!res.headersSent && !res.destroyed) {
        res.status(error.statusCode).json({
          success: false,
          statusCode: error.statusCode,
          message: error.message,
        });
      }
      return;
    }
    console.error('❌ خطا در استریم ویدیو:', error);
    if (!res.headersSent && !res.destroyed) {
      res.status(500).json({ message: 'خطا در بارگذاری استریم ویدیو' });
    }
  }
};

// ==================== ۴ب. استریم ویدیوی معرفی دوره ====================
export const streamPromoVideo = async (req: Request, res: Response): Promise<void> => {
  try {
    tryAuthFromStreamToken(req);
    const { courseId } = req.params;
    if (!Types.ObjectId.isValid(courseId)) throw ApiError.notFound('دوره یافت نشد');
    const course = await Course.findById(courseId).select('+mediaDeletionStarted');
    if (!course || course.mediaDeletionStarted || course.promoVideoType !== 'upload') {
      throw ApiError.notFound('ویدیوی معرفی یافت نشد');
    }
    const key = course.promoVideoKey || course.promoVideoStorage?.key ||
      course.promoVideo || course.promoVideoUrl || '';
    const s3Key = extractS3Key(key);
    if (!s3Key) throw ApiError.notFound('ویدیوی معرفی یافت نشد');
    if (course.status !== 'published' && !(await courseAccess(req, courseId)).manager) {
      throw ApiError.notFound('ویدیوی معرفی یافت نشد');
    }

    if (req.method === 'HEAD') {
      const fileInfo = await storageService.getFileInfo(s3Key);
      if (res.destroyed) return;
      if (!fileInfo) throw ApiError.notFound('فایل ویدیو یافت نشد');
      res.writeHead(200, {
        'Content-Type': fileInfo.contentType || 'video/mp4',
        'Content-Length': fileInfo?.size || 0,
        'Accept-Ranges': 'bytes',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'private, no-store',
        'Content-Security-Policy': "default-src 'self'; img-src 'self'; media-src 'self'; connect-src 'self'; frame-src 'self'",
      });
      res.end();
      return;
    }

    await sendStoredMedia(req, res, s3Key, 'video/mp4');
  } catch (error) {
    if (error instanceof ApiError) {
      if (!res.headersSent && !res.destroyed) {
        res.status(error.statusCode).json({
          success: false,
          statusCode: error.statusCode,
          message: error.message,
        });
      }
      return;
    }
    console.error('❌ خطا در استریم ویدیوی معرفی:', error);
    if (!res.headersSent && !res.destroyed) {
      res.status(500).json({ message: 'خطا در بارگذاری استریم ویدیوی معرفی' });
    }
  }
};

// ==================== ۵. سرویس هوشمند مدیریت فایل‌ها ====================
export const serveFile = asyncHandler(async (req: Request, res: Response) => {
  tryAuthFromStreamToken(req);
  const { lectureId } = req.params;
  const download = req.query.download === 'true';
  const resourceId = req.query.resourceId as string | undefined;

  let fileKey = '';
  let originalName = 'file';
  let accessCourseId: any = null;
  let isFreePreview = false;
  let contentTypeOverride: string | null = null;

  const lecture = await Lecture.findById(lectureId);

  if (lecture) {
    accessCourseId = lecture.course;
    isFreePreview = !!lecture.isFreePreview;

    if (resourceId) {
      const contentItem = lecture.contentItems?.find((item: any) => {
        const itemId = item._id?.toString() || item.id?.toString();
        return itemId === resourceId;
      });

      if (contentItem) {
        const rawKey = (contentItem as any).storage?.key
          || (contentItem as any).imageUrl
          || (contentItem as any).fileUrl
          || (contentItem as any).audioUrl
          || (contentItem as any).videoUrl
          || '';

        fileKey = extractS3Key(rawKey);

        originalName = (contentItem as any).title
          || (contentItem as any).fileName
          || (contentItem as any).audioFileName
          || (contentItem as any).videoFileName
          || 'file';

        contentTypeOverride = (contentItem as any).fileType
          || (contentItem as any).mimeType
          || null;


      } else {
        const resource = lecture.resources?.find(
          (r: any) => r._id?.toString() === resourceId || r.id?.toString() === resourceId
        );
        if (resource) {
          fileKey = extractS3Key(resource.url || '');
          originalName = resource.title || 'file';
        }
      }
    }

    if (!fileKey && !resourceId) {
      const rawLegacy = lecture.storage?.key || lecture.fileUrl || '';
      fileKey = extractS3Key(rawLegacy);
      originalName = lecture.storage?.originalFileName || lecture.fileName || 'file';
    }
  }

  if (!fileKey) {
    throw ApiError.notFound('فایل یافت نشد');
  }

    await assertContentAccess(req, accessCourseId, isFreePreview, lectureId, resourceId);
  if (lecture?.isPublished === false && !(await courseAccess(req, accessCourseId)).manager) throw ApiError.notFound('درس یافت نشد');

  const lowerKey = fileKey.toLowerCase();
  const isInlineType = /\.(pdf|png|jpg|jpeg|gif|txt|webp|svg|avif)$/.test(lowerKey);

  const disposition = isInlineType && !download ? 'inline' : 'attachment';
  const safeName = originalName.replace(/[/\\?%*:|"<>\s]/g, '_') || 'file';

  const contentDisposition = `${disposition}; filename="${encodeURIComponent(safeName)}"`;
  if (req.method === 'HEAD') {
    const fileInfo = await storageService.getFileInfo(fileKey);
    if (res.destroyed) return;
    res.writeHead(200, {
      'Content-Type': contentTypeOverride || fileInfo?.contentType || 'application/octet-stream',
      'Content-Length': fileInfo?.size || 0,
      'Content-Disposition': contentDisposition,
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': 'private, no-store',
    });
    res.end();
    return;
  }

  await sendStoredMedia(req, res, fileKey, 'application/octet-stream', {
    'Content-Disposition': contentDisposition,
    ...(contentTypeOverride ? { 'Content-Type': contentTypeOverride } : {}),
  });
});

// ==================== ۶. تمدید URL منقضی‌شده ====================
export const refreshPlaybackUrl = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw ApiError.unauthorized();

  const lectureId = req.body?.lectureId;
  const resourceId = req.body?.resourceId;
  if (!lectureId || lectureId === 'undefined' || lectureId === 'null') {
    throw ApiError.badRequest('lectureId نامعتبر است');
  }

  let refreshCourseId: any = null;
  let isFreePreview = false;
  const lectureDoc = await Lecture.findById(lectureId).select('course isFreePreview isPublished contentItems storage videoUrl');

  if (lectureDoc) {
    refreshCourseId = lectureDoc.course;
    isFreePreview = !!lectureDoc.isFreePreview;

    let hasVideo = false;
    if (lectureDoc.contentItems && lectureDoc.contentItems.length > 0) {
      let videoItem;
      if (resourceId) {
        videoItem = lectureDoc.contentItems.find((item: any) =>
          item._id?.toString() === resourceId &&
          (item.storage?.key || item.videoUrl)
        );
      } else {
        videoItem = lectureDoc.contentItems.find((item: any) =>
          item.type === 'video' && (item.storage?.key || item.videoUrl)
        );
      }
      if (videoItem) hasVideo = true;
    }

    if (!resourceId && !hasVideo && (lectureDoc.storage?.key || lectureDoc.videoUrl)) {
      hasVideo = true;
    }

    if (!hasVideo) {
      throw ApiError.notFound('ویدیو در محتوای درس یافت نشد');
    }
  } else {
    const promoCourse = await Course.findById(lectureId).select('_id');
    if (!promoCourse) throw ApiError.notFound('محتوا یافت نشد');
    refreshCourseId = promoCourse._id;
    isFreePreview = true;
  }

      await assertContentAccess(req, refreshCourseId, isFreePreview, lectureId, resourceId);
  if (lectureDoc?.isPublished === false && !(await courseAccess(req, refreshCourseId)).manager) throw ApiError.notFound('درس یافت نشد');

  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  const apiBase = process.env.API_URL || (req.hostname === 'localhost' ? 'http://localhost:5000' : `${req.protocol}://${req.get('host')}`);
  const streamToken = signStreamToken(req.user._id.toString(), req.user.role, lectureId);
  const streamUrl = `${apiBase}/api/v1/upload/stream/${lectureId}?t=${encodeURIComponent(streamToken)}${resourceId ? `&resourceId=${resourceId}` : ''}`;

  return ApiResponse.success(res, {
    url: streamUrl,
    type: 'mp4',
    expiresIn: 900,
  });
});

// ==================== ۷. Multipart Upload ====================
type MultipartTicket = UploadTarget & {
  userId: string;
  key: string;
  uploadId: string;
  fileName: string;
  contentType: string;
  totalSize: number;
  partSize: number;
};

function readMultipartTicket(req: Request): MultipartTicket {
  requireInstructor(req);
  if (typeof req.body?.ticket !== 'string') throw ApiError.badRequest('شناسهٔ آپلود الزامی است');
  let ticket: MultipartTicket;
  try {
    ticket = jwt.verify(req.body.ticket, process.env.JWT_ACCESS_SECRET!, {
      audience: 'course-multipart-upload',
      algorithms: ['HS256'],
    }) as MultipartTicket;
  } catch {
    throw ApiError.badRequest('جلسهٔ آپلود منقضی یا نامعتبر است');
  }
  if (ticket.userId !== String(req.user!._id)) throw ApiError.forbidden();
  return ticket;
}

function uploadContentType(contentType: string, name: string, type: MediaType): string {
  if (type !== 'video' || (contentType && contentType !== 'application/octet-stream')) return contentType;
  const byExtension: Record<string, string> = {
    mp4: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime',
    avi: 'video/x-msvideo', mkv: 'video/x-matroska', m4v: 'video/mp4',
  };
  return byExtension[name.split('.').pop()!.toLowerCase()] ?? contentType;
}

export const initMultipartUpload = asyncHandler(async (req: Request, res: Response) => {
  requireInstructor(req);
  const { fileName, folder, totalSize, partSize: requestedPartSize } = req.body;
  if (typeof fileName !== 'string' || !fileName.trim() || fileName.length > 255) {
    throw ApiError.badRequest('نام فایل نامعتبر است');
  }
  const target = await resolveUploadTarget(req, req.body);
  const contentType = uploadContentType(
    typeof req.body.contentType === 'string' && req.body.contentType ? req.body.contentType : 'application/octet-stream',
    fileName, target.type,
  );
  validateUpload(totalSize, contentType, target.type);
  const partSize = requestedPartSize ?? 50 * 1024 ** 2;
  if (!Number.isSafeInteger(partSize) || partSize < 5 * 1024 ** 2 || partSize > 5 * 1024 ** 3 ||
      Math.ceil(totalSize / partSize) > 10000) {
    throw ApiError.badRequest('اندازهٔ بخش آپلود نامعتبر است');
  }

  const result = await runMediaWrite(target, () => storageService.initiateMultipartUpload(
    fileName, contentType, uploadFolder(target, folder), totalSize, partSize,
  ));
  const ticket = jwt.sign({
    ...target, userId: String(req.user!._id), fileName, contentType, totalSize, partSize,
    uploadId: result.uploadId, key: result.key,
  } satisfies MultipartTicket, process.env.JWT_ACCESS_SECRET!, {
    audience: 'course-multipart-upload', expiresIn: MULTIPART_UPLOAD_EXPIRES,
  });
  return ApiResponse.success(res, { ...result, ticket }, 'Multipart upload آغاز شد');
});

export const completeMultipartUpload = asyncHandler(async (req: Request, res: Response) => {
  const ticket = readMultipartTicket(req);
  const target = await resolveUploadTarget(req, ticket);
  const { key, uploadId, totalSize, partSize, fileName, contentType } = ticket;
  const result = await runMediaWrite(target, async () => {
    const stored = await storageService.completeMultipartUpload(key, uploadId, totalSize, partSize);
    return persistUploadedMedia(target, stored, fileName, totalSize, contentType);
  });
  return ApiResponse.success(res, result, 'Multipart upload تکمیل شد');
});

export const abortMultipartUpload = asyncHandler(async (req: Request, res: Response) => {
  const { key, uploadId } = readMultipartTicket(req);
  await storageService.abortMultipartUpload(key, uploadId);
  return ApiResponse.success(res, {}, 'Multipart upload لغو شد');
});

export const getProcessingStatus = asyncHandler(async (req: Request, res: Response) => {
  const { lectureId } = req.params;
  if (!Types.ObjectId.isValid(lectureId)) throw ApiError.notFound('درس یافت نشد');
  const lecture = await Lecture.findById(lectureId)
    .select('course isPublished isFreePreview processing videoUrl storage contentItems.type contentItems.storage contentItems.videoUrl contentItems.processing')
    .lean();
  if (!lecture) throw ApiError.notFound('درس یافت نشد');
  const access = await courseAccess(req, lecture.course);
  if (!access.manager && (lecture.isPublished === false || (!access.canViewContent && !lecture.isFreePreview))) {
    throw ApiError.forbidden('دسترسی به این درس امکان‌پذیر نیست');
  }

  const itemId = req.query.resourceId;
  if (typeof itemId === 'string') {
    const item = lecture.contentItems?.find((entry) => String(entry._id) === itemId && entry.type === 'video');
    if (!item) throw ApiError.notFound('ویدیو یافت نشد');
    return ApiResponse.success(res, resolveLectureVideoStatus({
      processing: item.processing, storage: item.storage, videoUrl: item.videoUrl,
    }), 'وضعیت پردازش');
  }
  return ApiResponse.success(res, resolveLectureVideoStatus(lecture), 'وضعیت پردازش');
});

// ==================== ۸. آپلود فایل تمرین توسط دانشجو ====================
export const submitDocument = asyncHandler(async (req: Request, res: Response) => {
  if (!req.user) throw ApiError.unauthorized();
  if (!req.file) throw ApiError.badRequest('فایلی ارسال نشد');

  const file = req.file;
  const courseId = readMediaId(req.body.courseId);
  const lectureId = readMediaId(req.body.lectureId);
  let folder = `submissions/${req.user._id.toString()}`;
  if (courseId || lectureId) {
    if (!courseId || !lectureId || !await Lecture.exists({ _id: lectureId, course: courseId })) {
      throw ApiError.notFound('درس یافت نشد');
    }
    if (req.user.role !== 'admin' && !await Enrollment.exists({
      student: req.user._id, course: courseId, isRefunded: false,
    })) {
      throw ApiError.forbidden('شما در این دوره ثبت‌نام نکرده‌اید');
    }
    folder = courseMediaPrefix(courseId) + folder;
  }
  const write = () => storageService.uploadBuffer(folder, file.originalname, file.mimetype, file.buffer);
  const result = courseId ? await withCourseMediaWrite(courseId, write) : await write();

  return ApiResponse.success(
    res,
    {
      url: result.url,
      key: result.key,
      name: req.file.originalname,
      size: req.file.size,
      mimeType: req.file.mimetype,
    },
    'فایل با موفقیت آپلود شد',
  );
});
