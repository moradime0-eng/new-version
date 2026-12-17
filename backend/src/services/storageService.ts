/**
 * 📦 Storage Service — S3-Compatible Object Storage (ArvanCloud)
 * ✅ مجهز به متدهای تولید لینک دانلود امن با نام اصلی فایل به همراه استخراج هوشمند کلید
 */

import {
  S3Client,
  PutObjectCommand,
  CreateMultipartUploadCommand,
  UploadPartCommand,
  CompleteMultipartUploadCommand,
  AbortMultipartUploadCommand,
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetBucketVersioningCommand,
  ListMultipartUploadsCommand,
  paginateListObjectsV2,
  ListObjectVersionsCommand,
  paginateListParts,
  HeadObjectCommand,
  GetObjectCommand,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { Agent as HttpsAgent } from 'https';
import { Agent as HttpAgent } from 'http';
import crypto from 'crypto';
import { Readable } from 'stream';
import { ApiError } from '../utils/ApiError';

const S3_ENDPOINT = process.env.S3_ENDPOINT || 'https://s3.ir-thr-at1.arvanstorage.ir';
const S3_REGION = process.env.S3_REGION || 'ir-thr-at1';
const S3_ACCESS_KEY = process.env.S3_ACCESS_KEY || '';
const S3_SECRET_KEY = process.env.S3_SECRET_KEY || '';
const S3_BUCKET = process.env.S3_BUCKET || 'iranian-udemy-videos';
const S3_FORCE_PATH_STYLE = process.env.S3_FORCE_PATH_STYLE === 'true';

const DEFAULT_PART_SIZE = parseInt(process.env.MULTIPART_PART_SIZE || '10485760', 10);
const MAX_VIDEO_SIZE = Number(process.env.MAX_VIDEO_SIZE || 20 * 1024 ** 3);
// ✅ حداکثر حجم فایل‌های منابع/صوتی/پیوست (پیش‌فرض: ۱۰۰ مگابایت — قابل تنظیم با MAX_RESOURCE_SIZE)
const MAX_RESOURCE_SIZE = parseInt(process.env.MAX_RESOURCE_SIZE || '104857600', 10);
// حداکثر حجم برای آپلود پروکسی (پیش‌فرض: ۵۰۰ مگابایت)
const PROXY_UPLOAD_MAX_SIZE = parseInt(process.env.PROXY_UPLOAD_MAX_SIZE || '524288000', 10);
const PRESIGNED_UPLOAD_EXPIRES = 3600;
export const MULTIPART_UPLOAD_EXPIRES = 24 * 60 * 60;
const PRESIGNED_PLAYBACK_EXPIRES = 7200;

class StorageService {
  private static instance: StorageService;
  public s3Client: S3Client;
  public bucket: string;

  private constructor() {
    this.bucket = S3_BUCKET;

    const httpsAgent = new HttpsAgent({ maxSockets: 50, keepAlive: true });
    const httpAgent = new HttpAgent({ maxSockets: 50, keepAlive: true });

    this.s3Client = new S3Client({
      endpoint: S3_ENDPOINT,
      region: S3_REGION,
      credentials: {
        accessKeyId: S3_ACCESS_KEY,
        secretAccessKey: S3_SECRET_KEY,
      },
      forcePathStyle: S3_FORCE_PATH_STYLE,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
      requestHandler: new NodeHttpHandler({
        requestTimeout: 600_000,
        connectionTimeout: 10_000,
        httpsAgent,
        httpAgent,
      }),
    });
  }

  public static getInstance(): StorageService {
    if (!StorageService.instance) {
      StorageService.instance = new StorageService();
    }
    return StorageService.instance;
  }

  // ─── استخراج کلید فایل از آدرس خام ───
  public extractKey(raw: string): string {
    if (!raw) return '';
    let key = raw.trim();
    if (key.includes('?')) {
      key = key.split('?')[0];
    }
    if (key.startsWith('http://') || key.startsWith('https://')) {
      try {
        const urlObj = new URL(key);
        const parts = urlObj.pathname.split('/').filter(Boolean);
        if (parts[0] === this.bucket) {
          parts.shift();
        }
        key = parts.join('/');
      } catch {
        // اگر آدرس استاندارد نبود، نام فایل را به عنوان کلید برگردان
        const lastSlash = key.lastIndexOf('/');
        if (lastSlash !== -1) key = key.substring(lastSlash + 1);
      }
    }
    return key;
  }

  validateContentType(contentType: string, type: 'video' | 'resource' | 'audio'): boolean {
    if (type === 'video') {
      return [
        'video/mp4',
        'video/webm',
        'video/quicktime',
        'video/x-msvideo',
        'video/x-matroska',
      ].includes(contentType);
    }
    if (type === 'audio') {
      return [
        'audio/mpeg',
        'audio/wav',
        'audio/ogg',
        'audio/mp4',
        'audio/aac',
        'audio/flac',
        'audio/x-m4a',
      ].includes(contentType);
    }
    return true;
  }

  validateFileSize(size: number, type: 'video' | 'resource' | 'audio'): boolean {
    if (type === 'video') return size > 0 && size <= MAX_VIDEO_SIZE;
    if (type === 'audio') return size > 0 && size <= MAX_RESOURCE_SIZE;
    return size > 0 && size <= MAX_RESOURCE_SIZE; // منابع/پیوست
  }

  /**
   * اعتبارسنجی حجم برای آپلود پروکسی (memory storage)
   */
  validateProxyUploadSize(size: number): boolean {
    return size > 0 && size <= PROXY_UPLOAD_MAX_SIZE;
  }

  /**
   * دریافت پیام خطای دقیق برای اعتبارسنجی حجم
   */
  getFileSizeErrorMessage(size: number, type: 'video' | 'resource' | 'audio'): string {
    const formatSize = (bytes: number) => {
      if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
      if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
      return (bytes / 1024).toFixed(1) + ' KB';
    };

    if (type === 'video') {
      return `حجم ویدیو (${formatSize(size)}) از حداکثر مجاز (${formatSize(MAX_VIDEO_SIZE)}) بیشتر است`;
    }
    if (type === 'audio') {
      return `حجم فایل صوتی (${formatSize(size)}) از حداکثر مجاز (${formatSize(MAX_RESOURCE_SIZE)}) بیشتر است`;
    }
    return `حجم فایل (${formatSize(size)}) از حداکثر مجاز برای منابع (${formatSize(MAX_RESOURCE_SIZE)}) بیشتر است`;
  }

  /**
   * دریافت پیام خطای دقیق برای آپلود پروکسی
   */
  getProxyUploadSizeErrorMessage(size: number): string {
    const formatSize = (bytes: number) => {
      if (bytes >= 1024 * 1024 * 1024) return (bytes / (1024 * 1024 * 1024)).toFixed(1) + ' GB';
      if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
      return (bytes / 1024).toFixed(1) + ' KB';
    };
    return `حجم فایل (${formatSize(size)}) از حداکثر مجاز برای آپلود مستقیم (${formatSize(PROXY_UPLOAD_MAX_SIZE)}) بیشتر است. برای فایل‌های بزرگ‌تر از آپلود چندبخشی (Multipart) استفاده کنید.`;
  }

  async getPresignedUploadUrl(fileName: string, contentType: string, folder: string) {
    const timestamp = Date.now();
    const uniqueId = crypto.randomBytes(8).toString('hex');
    const sanitizedFileName = this.sanitizeFileName(fileName);
    const key = `${folder}/${timestamp}_${uniqueId}_${sanitizedFileName}`;

    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
    });

    const uploadUrl = await getSignedUrl(this.s3Client, command, {
      expiresIn: PRESIGNED_UPLOAD_EXPIRES,
    });
    return { uploadUrl, key };
  }

  async uploadBuffer(folder: string, fileName: string, contentType: string, buffer: Buffer) {
    const timestamp = Date.now();
    const uniqueId = crypto.randomBytes(8).toString('hex');
    const sanitizedFileName = this.sanitizeFileName(fileName);
    const key = `${folder}/${timestamp}_${uniqueId}_${sanitizedFileName}`;

    const command = new PutObjectCommand({
      Bucket: this.bucket,
      Key: key,
      Body: buffer,
      ContentType: contentType,
    });

    await this.s3Client.send(command);
    return { url: `${S3_ENDPOINT}/${this.bucket}/${key}`, key };
  }

  async getFileInfo(key: string): Promise<{ size: number; contentType: string } | null> {
    try {
      const cleanKey = this.extractKey(key);
      const command = new HeadObjectCommand({
        Bucket: this.bucket,
        Key: cleanKey,
      });
      const response = await this.s3Client.send(command);
      return {
        size: response.ContentLength || 0,
        contentType: response.ContentType || 'video/mp4',
      };
    } catch {
      return null;
    }
  }

  // ─── دریافت مستقیم Stream جهت پخش هوشمند ───
  async getVideoStream(
    key: string,
    range?: string,
    abortSignal?: AbortSignal,
  ): Promise<{
    stream: Readable;
    contentLength: number;
    contentRange?: string;
    totalSize: number;
    contentType?: string;
  }> {
    const cleanKey = this.extractKey(key);
    if (range && !/^bytes=(?:\d+-\d*|-\d+)$/.test(range)) {
      throw new ApiError(416, 'محدودهٔ درخواست فایل نامعتبر است');
    }
    try {
      const response = await this.s3Client.send(
        new GetObjectCommand({
          Bucket: this.bucket,
          Key: cleanKey,
          Range: range,
        }),
        { abortSignal },
      );
      const contentLength = response.ContentLength ?? 0;
      const total = response.ContentRange?.match(/\/(\d+)$/)?.[1];
      return {
        stream: response.Body as Readable,
        contentLength,
        contentRange: response.ContentRange,
        totalSize: total ? Number(total) : contentLength,
        contentType: response.ContentType,
      };
    } catch (error) {
      const { name } = error as Error;
      if (name === 'InvalidRange') throw new ApiError(416, 'محدودهٔ درخواست فایل نامعتبر است');
      if (name === 'NoSuchKey' || name === 'NotFound') throw ApiError.notFound('فایل یافت نشد');
      throw error;
    }
  }

  // ─── تولید Signed URL سنتی برای مشاهده آنلاین ───
  async getSignedPlaybackUrl(
    key: string,
    expiresInSeconds: number = PRESIGNED_PLAYBACK_EXPIRES,
  ): Promise<string> {
    const cleanKey = this.extractKey(key);
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: cleanKey,
    });
    return getSignedUrl(this.s3Client, command, { expiresIn: expiresInSeconds });
  }

  // ─── ✅ متد جدید: تولید لینک دانلود اختصاصی با نام اصلی فایل ───
  async getSignedDownloadUrl(
    key: string,
    originalName: string,
    expiresInSeconds: number = 600,
  ): Promise<string> {
    const cleanKey = this.extractKey(key);
    const sanitizedName = originalName.replace(/[/\\?%*:|"<>\s]/g, '_');
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: cleanKey,
      ResponseContentDisposition: `attachment; filename="${encodeURIComponent(sanitizedName)}"`,
    });
    return getSignedUrl(this.s3Client, command, { expiresIn: expiresInSeconds });
  }

  async initiateMultipartUpload(
    fileName: string,
    contentType: string,
    folder: string,
    totalSize: number,
    partSize: number = DEFAULT_PART_SIZE,
  ) {
    const totalParts = Math.ceil(totalSize / partSize);
    if (
      !Number.isSafeInteger(partSize) ||
      partSize < 5 * 1024 ** 2 ||
      totalParts < 1 ||
      totalParts > 10000
    ) {
      throw new Error('Invalid multipart part size');
    }
    const timestamp = Date.now();
    const uniqueId = crypto.randomBytes(8).toString('hex');
    const sanitizedFileName = this.sanitizeFileName(fileName);
    const key = `${folder}/${timestamp}_${uniqueId}_${sanitizedFileName}`;

    const createCommand = new CreateMultipartUploadCommand({
      Bucket: this.bucket,
      Key: key,
      ContentType: contentType,
    });
    const createResponse = await this.s3Client.send(createCommand);
    const uploadId = createResponse.UploadId;
    if (!uploadId) throw new Error('Object storage did not return a multipart upload ID');
    const partUrls: { partNumber: number; url: string }[] = [];

    try {
      for (let partNumber = 1; partNumber <= totalParts; partNumber++) {
        const uploadPartCommand = new UploadPartCommand({
          Bucket: this.bucket,
          Key: key,
          PartNumber: partNumber,
          UploadId: uploadId,
        });
        const partUrl = await getSignedUrl(this.s3Client, uploadPartCommand, {
          expiresIn: MULTIPART_UPLOAD_EXPIRES,
        });
        partUrls.push({ partNumber, url: partUrl });
      }
    } catch (error) {
      await this.abortMultipartUpload(key, uploadId).catch(console.error);
      throw error;
    }
    return { uploadId, key, partUrls, totalParts, partSize };
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    totalSize: number,
    partSize: number,
  ) {
    try {
      const parts: { ETag: string; PartNumber: number }[] = [];
      for await (const page of paginateListParts(
        { client: this.s3Client },
        {
          Bucket: this.bucket,
          Key: key,
          UploadId: uploadId,
        },
      )) {
        for (const part of page.Parts ?? []) {
          const number = parts.length + 1;
          const expectedSize = Math.min(partSize, totalSize - (number - 1) * partSize);
          if (
            !part.ETag ||
            part.PartNumber !== number ||
            expectedSize <= 0 ||
            part.Size !== expectedSize
          ) {
            throw new Error('Invalid multipart upload part');
          }
          parts.push({ ETag: part.ETag, PartNumber: number });
        }
      }
      if (parts.length !== Math.ceil(totalSize / partSize))
        throw new Error('Multipart upload is incomplete');
      await this.s3Client.send(
        new CompleteMultipartUploadCommand({
          Bucket: this.bucket,
          Key: key,
          UploadId: uploadId,
          MultipartUpload: { Parts: parts },
        }),
      );
    } catch (error) {
      const existing = await this.getFileInfo(key);
      if (existing?.size !== totalSize) throw error;
    }
    return { url: `${S3_ENDPOINT}/${this.bucket}/${key}`, key };
  }

  async abortMultipartUpload(key: string, uploadId: string, bucket = this.bucket) {
    try {
      await this.s3Client.send(
        new AbortMultipartUploadCommand({ Bucket: bucket, Key: key, UploadId: uploadId }),
      );
    } catch (error) {
      if ((error as Error).name !== 'NoSuchUpload') throw error;
    }
  }

  async abortMultipartUploadsUnder(prefix: string): Promise<void> {
    let keyMarker: string | undefined;
    let uploadIdMarker: string | undefined;
    do {
      const page = await this.s3Client.send(
        new ListMultipartUploadsCommand({
          Bucket: this.bucket,
          Prefix: prefix,
          KeyMarker: keyMarker,
          UploadIdMarker: uploadIdMarker,
        }),
      );
      for (const upload of page.Uploads ?? []) {
        if (upload.Key?.startsWith(prefix) && upload.UploadId) {
          await this.abortMultipartUpload(upload.Key, upload.UploadId);
        }
      }
      if (!page.IsTruncated) break;
      if (!page.NextKeyMarker) throw new Error('Missing multipart pagination marker');
      keyMarker = page.NextKeyMarker;
      uploadIdMarker = page.NextUploadIdMarker;
    } while (keyMarker);
  }

  async isVersioned(bucket: string): Promise<boolean> {
    const { Status } = await this.s3Client.send(new GetBucketVersioningCommand({ Bucket: bucket }));
    return Status === 'Enabled' || Status === 'Suspended';
  }

  async deleteStoredMedia(
    bucket: string,
    path: string,
    matchPrefix: boolean,
    versioned: boolean,
  ): Promise<void> {
    const matches = (key?: string): key is string =>
      !!key && (matchPrefix ? key.startsWith(path) : key === path);
    const config = { client: this.s3Client, pageSize: 500 };
    const params = { Bucket: bucket, Prefix: path };
    if (!versioned && !matchPrefix) {
      await this.s3Client.send(new DeleteObjectCommand({ Bucket: bucket, Key: path }));
      return;
    }

    const deleteBatch = async (objects: { Key: string; VersionId?: string }[]) => {
      if (objects.length === 0) return;
      const result = await this.s3Client.send(
        new DeleteObjectsCommand({
          Bucket: bucket,
          Delete: { Objects: objects, Quiet: true },
        }),
      );
      if (result.Errors?.length)
        throw new Error(`Object storage deletion failed: ${result.Errors[0].Code}`);
    };
    if (versioned) {
      let keyMarker: string | undefined;
      let versionIdMarker: string | undefined;
      do {
        const page = await this.s3Client.send(
          new ListObjectVersionsCommand({
            ...params,
            KeyMarker: keyMarker,
            VersionIdMarker: versionIdMarker,
            MaxKeys: config.pageSize,
          }),
        );
        await deleteBatch(
          [...(page.Versions ?? []), ...(page.DeleteMarkers ?? [])].flatMap(({ Key, VersionId }) =>
            matches(Key) && VersionId ? [{ Key, VersionId }] : [],
          ),
        );
        if (!page.IsTruncated) break;
        if (!page.NextKeyMarker) throw new Error('Missing object version pagination marker');
        keyMarker = page.NextKeyMarker;
        versionIdMarker = page.NextVersionIdMarker;
      } while (keyMarker);
    } else {
      for await (const page of paginateListObjectsV2(config, params)) {
        await deleteBatch(
          (page.Contents ?? []).flatMap(({ Key }) => (matches(Key) ? [{ Key }] : [])),
        );
      }
    }
  }

  private sanitizeFileName(fileName: string): string {
    return fileName.replace(/[^a-zA-Z0-9._-]/g, '_').replace(/\.{2,}/g, '_');
  }

  // ─── حذف فایل از S3 ───
  async deleteFile(key: string): Promise<boolean> {
    try {
      const cleanKey = this.extractKey(key);
      const command = new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: cleanKey,
      });
      await this.s3Client.send(command);
      return true;
    } catch {
      return false;
    }
  }
}

export default StorageService.getInstance();
