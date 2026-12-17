import { createHash } from 'crypto';
import Course from '../models/Course';
import Lecture from '../models/Lecture';
import { addVideoProcessingJob } from '../queues/videoProcessor.queue';
import { ApiError } from '../utils/ApiError';
import storageService from './storageService';
import { rememberLegacyMedia } from './courseMediaCleanup';

export type MediaType = 'video' | 'resource' | 'audio';
export type UploadTarget = {
  type: MediaType;
  courseId?: string;
  lectureId?: string;
  contentItemId?: string;
  duration: number;
};

type StoredMedia = { key: string; url: string };

export async function persistUploadedMedia(
  target: UploadTarget,
  result: StoredMedia,
  fileName: string,
  size: number,
  contentType: string,
): Promise<
  StoredMedia & {
    bucket: string;
    status: 'READY' | 'PROCESSING' | 'FAILED';
    processingError?: string;
  }
> {
  const { courseId, lectureId, contentItemId, duration, type } = target;
  const bucket = storageService.bucket;
  const response = { ...result, bucket, status: 'READY' as const };
  const storage = { provider: 'arvan', bucket, key: result.key, originalFileName: fileName };

  if (!lectureId) {
    if (courseId && type === 'video') {
      const existing = await Course.findById(courseId)
        .select('promoVideo promoVideoUrl promoVideoKey promoVideoBucket promoVideoStorage')
        .lean();
      if (!existing) throw ApiError.notFound('دوره یافت نشد');
      await rememberLegacyMedia(courseId, existing);
      const update = await Course.updateOne(
        { _id: courseId },
        {
          $set: {
            promoVideoKey: result.key,
            promoVideoBucket: bucket,
            promoVideoStorage: storage,
            promoVideo: result.url,
            promoVideoUrl: result.url,
            promoVideoType: 'upload',
          },
        },
      );
      if (!update.matchedCount) throw ApiError.notFound('دوره یافت نشد');
    }
    return response;
  }

  const lecture = await Lecture.findOne({ _id: lectureId, course: courseId })
    .select('storage processing fileUrl contentItems')
    .lean();
  if (!lecture) throw ApiError.notFound('درس یافت نشد');
  const item = lecture.contentItems?.find((entry) => String(entry._id) === contentItemId);
  if (contentItemId && !item) throw ApiError.notFound('محتوا یافت نشد');
  const expectedType =
    item?.type === 'image' || item?.type === 'attachment' ? 'resource' : item?.type;
  if (item && expectedType !== type) throw ApiError.badRequest('فایل با نوع محتوا مطابقت ندارد');

  const processing = item ? item.processing : lecture.processing;
  const alreadyStored = (item ? item.storage?.key : lecture.storage?.key) === result.key;
  if (type === 'video' && alreadyStored && processing?.status === 'READY') return response;

  const filter = contentItemId
    ? {
        _id: lectureId,
        course: courseId,
        contentItems: { $elemMatch: { _id: contentItemId, type: item!.type } },
      }
    : { _id: lectureId, course: courseId };
  const prefix = item ? 'contentItems.$.' : '';
  const fields: Record<string, unknown> = {};

  if (item) {
    fields.storage = storage;
    fields.updatedAt = new Date();
  }
  if (type === 'video' && !alreadyStored) {
    fields.storage = storage;
    fields.videoUrl = result.url;
    fields.videoFileName = fileName;
    fields.videoFileSize = size;
    fields[item ? 'videoDuration' : 'duration'] = duration;
    fields.processing = {
      status: 'PROCESSING',
      progress: 0,
      startedAt: new Date(),
      hls: { qualities: [] },
      thumbnails: [],
    };
  } else if (type === 'audio' && item) {
    Object.assign(fields, {
      audioUrl: result.url,
      audioFileName: fileName,
      audioFileSize: size,
      audioDuration: duration,
    });
  } else if (type === 'resource') {
    Object.assign(fields, {
      [item?.type === 'image' ? 'imageUrl' : 'fileUrl']: result.url,
      fileName,
      fileSize: size,
    });
    if (item) fields.fileType = contentType;
  }

  if (Object.keys(fields).length) {
    if (courseId && !alreadyStored) {
      await rememberLegacyMedia(courseId, item ?? lecture);
    }
    const update = await Lecture.updateOne(filter, {
      $set: Object.fromEntries(
        Object.entries(fields).map(([field, value]) => [prefix + field, value]),
      ),
    });
    if (!update.matchedCount) throw ApiError.notFound('محتوا یا درس یافت نشد');
  }
  if (type !== 'video') return response;

  const jobKey = createHash('sha256').update(result.key).digest('hex').slice(0, 24);
  try {
    await addVideoProcessingJob(lectureId, result.key, bucket, contentItemId, `video-${jobKey}`);
    if (alreadyStored && processing?.status === 'FAILED') {
      await Lecture.updateOne(
        contentItemId
          ? {
              _id: lectureId,
              contentItems: {
                $elemMatch: {
                  _id: contentItemId,
                  'storage.key': result.key,
                  'processing.status': 'FAILED',
                },
              },
            }
          : { _id: lectureId, 'storage.key': result.key, 'processing.status': 'FAILED' },
        {
          $set: { [prefix + 'processing.status']: 'PROCESSING' },
          $unset: { [prefix + 'processing.error']: 1 },
        },
      );
    }
    return { ...response, status: 'PROCESSING' };
  } catch (error) {
    console.error('Unable to queue video processing', error);
    const processingError = 'صف پردازش ویدیو موقتاً در دسترس نیست.';
    await Lecture.updateOne(
      contentItemId
        ? {
            _id: lectureId,
            contentItems: { $elemMatch: { _id: contentItemId, 'storage.key': result.key } },
          }
        : { _id: lectureId, 'storage.key': result.key },
      {
        $set: {
          [prefix + 'processing.status']: 'FAILED',
          [prefix + 'processing.error']: processingError,
        },
      },
    );
    return { ...response, status: 'FAILED', processingError };
  }
}
