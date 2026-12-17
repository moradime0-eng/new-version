import Course, { ICourse } from '../models/Course';
import Lecture from '../models/Lecture';
import Progress from '../models/Progress';
import { courseMediaPrefix } from './courseMediaWrites';
import storageService from './storageService';

type MediaObject = { bucket: string; key: string };
const mediaId = ({ bucket, key }: MediaObject) => JSON.stringify([bucket, key]);

function storedUrl(value: unknown): MediaObject | undefined {
  if (typeof value !== 'string' || !/^https?:\/\//i.test(value)) return;
  try {
    const url = new URL(value);
    const endpoint = new URL(process.env.S3_ENDPOINT || 'https://s3.ir-thr-at1.arvanstorage.ir');
    const segments = url.pathname.slice(1).split('/').map(decodeURIComponent);
    let bucket: string | undefined;
    if (url.host === endpoint.host || /^s3\.[\w-]+\.arvanstorage\.ir$/.test(url.hostname)) {
      bucket = segments.shift();
    } else if (url.host.endsWith('.' + endpoint.host)) {
      bucket = url.host.slice(0, -endpoint.host.length - 1);
    } else if (
      url.hostname.endsWith('.arvanstorage.ir') &&
      url.hostname.split('.')[0] === storageService.bucket
    ) {
      bucket = storageService.bucket;
    }
    if (bucket === storageService.bucket && segments.join('/'))
      return { bucket, key: segments.join('/') };
  } catch {
    return;
  }
}

function trustedKey(value: unknown, bucket = storageService.bucket): MediaObject | undefined {
  if (typeof value !== 'string') return;
  const url = storedUrl(value);
  if (url) return url;
  if (
    bucket === storageService.bucket &&
    /^[\w.-]+(?:\/[\w.%() +\p{L}-]+)+$/u.test(value) &&
    !value.split('/').some((part) => part === '.' || part === '..')
  ) {
    return { bucket, key: value };
  }
}

export function collectCourseMedia(record: Record<string, any>): Map<string, MediaObject> {
  const objects = new Map<string, MediaObject>();
  const add = (object?: MediaObject) => {
    if (object) objects.set(mediaId(object), object);
  };
  const visit = (entry: Record<string, any>) => {
    const storage = entry.storage;
    const processing = entry.processing;
    const supportedStorage = storage && ['arvan', 's3', undefined].includes(storage.provider);
    if (supportedStorage) add(trustedKey(storage.key, storage.bucket));
    if (
      entry.promoVideoStorage?.provider !== 'b2' &&
      entry.promoVideoStorage?.provider !== 'cloudinary'
    ) {
      add(trustedKey(entry.promoVideoKey || entry.promoVideoStorage?.key, entry.promoVideoBucket));
    }
    for (const field of [
      'thumbnail',
      'promoVideo',
      'promoVideoUrl',
      'videoUrl',
      'videoThumbnail',
      'fileUrl',
      'imageUrl',
      'audioUrl',
    ]) {
      add(
        storedUrl(entry[field]) ??
          (['videoUrl', 'fileUrl', 'audioUrl', 'imageUrl', 'promoVideo', 'promoVideoUrl'].includes(
            field,
          ) && /^(lectures|videos|resources|audio|uploads|courses)\//.test(entry[field] ?? '')
            ? trustedKey(entry[field], supportedStorage ? storage.bucket : undefined)
            : undefined),
      );
    }
    add(trustedKey(processing?.hls?.masterPlaylist, supportedStorage ? storage.bucket : undefined));
    add(trustedKey(processing?.playbackKey, supportedStorage ? storage.bucket : undefined));
    add(storedUrl(entry.assignmentSubmission?.fileUrl));
    for (const thumbnail of processing?.thumbnails ?? []) {
      add(trustedKey(thumbnail, supportedStorage ? storage.bucket : undefined));
    }
    for (const asset of [...(entry.resources ?? []), ...(entry.videoQualities ?? [])]) {
      add(storedUrl(asset.url));
    }
    for (const child of [
      ...(entry.contentItems ?? []),
      ...(entry.sections ?? []),
      ...(entry.lectures ?? []),
    ]) {
      if (child && typeof child === 'object') visit(child);
    }
  };
  visit(record);
  return objects;
}

export function videoOutputPrefixes(key: string): string[] {
  const base = key.replace(/\.[^/.]+$/, '');
  return [base + '/hls/', base + '/thumbs/'];
}

export async function rememberLegacyMedia(
  courseId: string,
  record: Record<string, any>,
): Promise<void> {
  const prefix = courseMediaPrefix(courseId);
  const entries = [...collectCourseMedia(record).values()].filter(
    ({ bucket, key }) => bucket !== storageService.bucket || !key.startsWith(prefix),
  );
  if (entries.length) {
    await Course.updateOne({ _id: courseId }, { $addToSet: { retiredMedia: { $each: entries } } });
  }
}

export async function deleteCourseMedia(
  course: ICourse,
  lectureFilter: Record<string, unknown>,
): Promise<void> {
  const id = course._id;
  const prefix = courseMediaPrefix(String(id));
  // Read legacy embedded sections that predate the current course schema.
  const storedCourse = await Course.collection.findOne({ _id: id });
  const objects = collectCourseMedia(storedCourse ?? course.toObject());
  for (const object of storedCourse?.retiredMedia ?? []) objects.set(mediaId(object), object);
  for await (const lecture of Lecture.find(lectureFilter).lean().cursor()) {
    for (const [objectId, object] of collectCourseMedia(lecture)) objects.set(objectId, object);
  }
  for await (const progress of Progress.find({
    course: id,
    'assignmentSubmission.fileUrl': { $exists: true },
  })
    .select('assignmentSubmission.fileUrl')
    .lean()
    .cursor()) {
    for (const [objectId, object] of collectCourseMedia(progress)) objects.set(objectId, object);
  }

  const bucket = storageService.bucket;
  for (const [objectId, object] of objects) {
    if (object.bucket === bucket && object.key.startsWith('courses/')) objects.delete(objectId);
  }

  // Old uploads used shared top-level folders. Preserve objects referenced by another course.
  const shared = new Map<string, MediaObject>();
  const checkReferences = (record: Record<string, any>) => {
    for (const [objectId, object] of collectCourseMedia(record)) {
      if (objects.delete(objectId)) shared.set(objectId, object);
    }
  };
  if (objects.size) {
    for await (const other of Course.collection.find({ _id: { $ne: id } })) checkReferences(other);
    for await (const other of Lecture.collection.find({ $nor: [lectureFilter] }))
      checkReferences(other);
    for await (const other of Progress.collection.find(
      {
        course: { $ne: id },
        'assignmentSubmission.fileUrl': { $exists: true },
      },
      { projection: { 'assignmentSubmission.fileUrl': 1 } },
    ))
      checkReferences(other);
  }

  const sharedPrefixes = [...shared.values()].flatMap((object) =>
    videoOutputPrefixes(object.key).map((key) => ({ ...object, key })),
  );
  const versioning = new Map<string, boolean>();
  const versioned = async (targetBucket: string) => {
    if (!versioning.has(targetBucket))
      versioning.set(targetBucket, await storageService.isVersioned(targetBucket));
    return versioning.get(targetBucket)!;
  };

  await storageService.abortMultipartUploadsUnder(prefix);
  await storageService.deleteStoredMedia(bucket, prefix, true, await versioned(bucket));
  const deletedPrefixes: MediaObject[] = [];
  for (const object of objects.values()) {
    const { bucket, key } = object;
    const artifactPrefix = key.match(/^(.+\/(?:hls|thumbs)\/)[^/]+$/)?.[1];
    const prefixes = artifactPrefix
      ? [artifactPrefix]
      : /\.(mp4|webm|mov|avi|mkv|m4v)$/i.test(key)
        ? videoOutputPrefixes(key)
        : [];
    if (sharedPrefixes.some((shared) => bucket === shared.bucket && key.startsWith(shared.key)))
      continue;
    const hasSharedDerivative = (path: string) =>
      [...shared.values()].some((media) => media.bucket === bucket && media.key.startsWith(path));
    for (const path of prefixes) {
      if (deletedPrefixes.some((deleted) => deleted.bucket === bucket && deleted.key === path))
        continue;
      if (
        sharedPrefixes.some((shared) => shared.bucket === bucket && shared.key === path) ||
        hasSharedDerivative(path)
      )
        continue;
      await storageService.deleteStoredMedia(bucket, path, true, await versioned(bucket));
      deletedPrefixes.push({ bucket, key: path });
    }
    if (
      !deletedPrefixes.some((deleted) => deleted.bucket === bucket && key.startsWith(deleted.key))
    ) {
      await storageService.deleteStoredMedia(bucket, key, false, await versioned(bucket));
    }
  }
}
