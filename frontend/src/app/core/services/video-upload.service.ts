import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpContext, HttpErrorResponse, HttpEventType, HttpResponse } from '@angular/common/http';
import { Observable, exhaustMap, filter, firstValueFrom, fromEvent, map, takeUntil, takeWhile, tap, timer } from 'rxjs';
import { environment } from '../../../environments/environment.development';
import { USE_UPLOAD_XHR } from '../interceptors/upload-xhr.interceptor';

export type UploadStatus = 'INITIALIZING' | 'UPLOADING' | 'PROCESSING' | 'READY' | 'FAILED';

export interface UploadProgressEvent {
  type: 'progress' | 'success' | 'error' | 'status';
  progress?: number;
  status?: UploadStatus;
  url?: string;
  error?: string;
  key?: string;
  uploadId?: string;
}

export interface ProcessingStatus {
  status: UploadStatus;
  progress: number;
  error?: string;
  hls?: {
    masterPlaylist: string;
    qualities: string[];
  };
  thumbnails?: string[];
}

type UploadKind = 'lecture-video' | 'promo-video' | 'resource' | 'audio';
type UploadedFile = {
  url: string;
  key: string;
  bucket: string;
  status: 'READY' | 'PROCESSING' | 'FAILED';
  processingError?: string;
};
type Envelope<T> = { data: T };
type MultipartUpload = {
  ticket: string;
  partSize: number;
  partUrls: { partNumber: number; url: string }[];
};

const MULTIPART_THRESHOLD = 100 * 1024 ** 2;
const POLL_INTERVAL = 10_000;
const VIDEO_EXTENSION = /\.(mp4|webm|mov|avi|mkv|m4v)$/i;

export function isVideoUploadFile(file: File): boolean {
  return file.type.startsWith('video/') ||
    ((!file.type || file.type === 'application/octet-stream') && VIDEO_EXTENSION.test(file.name));
}

function detectDuration(file: File): Promise<number> {
  const audio = file.type.startsWith('audio/');
  if (!audio && !isVideoUploadFile(file)) return Promise.resolve(0);

  return new Promise((resolve) => {
    const media = document.createElement(audio ? 'audio' : 'video');
    const url = URL.createObjectURL(file);
    const finish = (seconds: number) => {
      clearTimeout(timeout);
      media.onloadedmetadata = null;
      media.onerror = null;
      media.removeAttribute('src');
      URL.revokeObjectURL(url);
      resolve(Number.isFinite(seconds) ? Math.round(seconds) : 0);
    };
    const timeout = setTimeout(() => finish(0), 5_000);
    media.preload = 'metadata';
    media.onloadedmetadata = () => finish(media.duration);
    media.onerror = () => finish(0);
    media.src = url;
  });
}

@Injectable({ providedIn: 'root' })
export class VideoUploadService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/upload`;

  async uploadVideo(
    file: File,
    lectureId: string | null,
    courseId: string | null,
    kind: UploadKind = 'lecture-video',
    onProgress?: (event: UploadProgressEvent) => void,
    abortSignal = new AbortController().signal,
    contentItemId?: string | null,
  ): Promise<UploadedFile & { duration: number }> {
    try {
      abortSignal.throwIfAborted();
      if (!file.size) throw new Error('فایل خالی است');
      onProgress?.({ type: 'status', status: 'INITIALIZING' });
      const duration = await detectDuration(file);
      abortSignal.throwIfAborted();
      const type = kind === 'lecture-video' || kind === 'promo-video' ? 'video' : kind;
      const folder = { 'lecture-video': 'lectures', 'promo-video': 'videos', resource: 'resources', audio: 'audio' }[kind];
      const target = { type, folder, lectureId, courseId, contentItemId, duration };
      onProgress?.({ type: 'status', status: 'UPLOADING' });
      let result: UploadedFile;
      if (file.size >= MULTIPART_THRESHOLD) {
        result = await this.uploadMultipart(file, target, abortSignal, onProgress);
      } else {
        try {
          result = await this.uploadSingle(file, target, abortSignal, onProgress);
        } catch (error) {
          if ((error as HttpErrorResponse)?.status !== 413 || abortSignal.aborted) throw error;
          onProgress?.({ type: 'progress', progress: 0 });
          result = await this.uploadMultipart(file, target, abortSignal, onProgress);
        }
      }
      onProgress?.({ type: 'progress', progress: 100 });
      onProgress?.({ type: 'status', status: result.status, error: result.processingError });
      onProgress?.({ type: 'success', url: result.url, key: result.key });
      return { ...result, duration };
    } catch (error) {
      if (abortSignal.aborted) throw new DOMException('آپلود لغو شد', 'AbortError');
      const uploadError = error as HttpErrorResponse | undefined;
      const message = uploadError?.error?.message || uploadError?.message || 'خطا در آپلود فایل';
      onProgress?.({ type: 'error', error: message });
      throw new Error(message);
    }
  }

  private async uploadSingle(
    file: File, target: Record<string, unknown>, signal: AbortSignal,
    onProgress?: (event: UploadProgressEvent) => void,
  ): Promise<UploadedFile> {
    const form = new FormData();
    form.append('file', file);
    for (const [field, value] of Object.entries(target)) {
      if (value != null) form.append(field, String(value));
    }
    const response = await firstValueFrom(this.http.post<Envelope<UploadedFile>>(`${this.apiUrl}/proxy`, form, {
      context: new HttpContext().set(USE_UPLOAD_XHR, true),
      observe: 'events',
      reportProgress: true,
    }).pipe(
      takeUntil(fromEvent(signal, 'abort')),
      tap((event) => {
        if (event.type === HttpEventType.UploadProgress && event.total) {
          onProgress?.({ type: 'progress', progress: Math.min(99, Math.round(event.loaded / event.total * 100)) });
        }
      }),
      filter((event): event is HttpResponse<Envelope<UploadedFile>> => event.type === HttpEventType.Response),
    ));
    if (!response.body?.data?.key) throw new Error('پاسخ آپلود نامعتبر است');
    return response.body.data;
  }

  private async uploadMultipart(
    file: File, target: Record<string, unknown>, signal: AbortSignal,
    onProgress?: (event: UploadProgressEvent) => void,
  ): Promise<UploadedFile> {
    const { data: session } = await firstValueFrom(this.http.post<Envelope<MultipartUpload>>(
      `${this.apiUrl}/multipart/init`,
      { ...target, fileName: file.name, contentType: file.type, totalSize: file.size },
    ));

    try {
      for (const { partNumber, url } of session.partUrls) {
        const start = (partNumber - 1) * session.partSize;
        const chunk = file.slice(start, start + session.partSize);
        for (let attempt = 1; ; attempt++) {
          try {
            await this.uploadPart(chunk, url, signal, (loaded) => {
              onProgress?.({ type: 'progress', progress: Math.min(99, Math.round((start + loaded) / file.size * 100)) });
            });
            break;
          } catch (error) {
            if (signal.aborted || attempt === 3 || !(error instanceof HttpErrorResponse) ||
                (error.status !== 0 && error.status < 500 && error.status !== 429)) throw error;
          }
        }
      }
      signal.throwIfAborted();
      const { data } = await firstValueFrom(this.http.post<Envelope<UploadedFile>>(
        `${this.apiUrl}/multipart/complete`, { ticket: session.ticket },
      ));
      if (!data?.key) throw new Error('پاسخ تکمیل آپلود نامعتبر است');
      return data;
    } catch (error) {
      await firstValueFrom(this.http.post(`${this.apiUrl}/multipart/abort`, { ticket: session.ticket }))
        .catch(() => undefined);
      throw error;
    }
  }

  private uploadPart(chunk: Blob, url: string, signal: AbortSignal, progress: (loaded: number) => void) {
    signal.throwIfAborted();
    return new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      const abort = () => xhr.abort();
      xhr.open('PUT', url);
      xhr.timeout = 10 * 60_000;
      xhr.upload.onprogress = (event) => progress(event.loaded);
      xhr.onload = () => xhr.status >= 200 && xhr.status < 300
        ? resolve()
        : reject(new HttpErrorResponse({ status: xhr.status, statusText: xhr.statusText }));
      xhr.onerror = xhr.ontimeout = () => reject(new HttpErrorResponse({ status: 0, statusText: 'خطای شبکه در آپلود بخش' }));
      xhr.onabort = () => reject(new DOMException('آپلود لغو شد', 'AbortError'));
      xhr.onloadend = () => signal.removeEventListener('abort', abort);
      signal.addEventListener('abort', abort, { once: true });
      xhr.send(chunk);
    });
  }

  checkProcessingStatus(lectureId: string, contentItemId?: string): Observable<ProcessingStatus> {
    const endpoint = `${this.apiUrl}/status/${lectureId}`;
    return timer(0, POLL_INTERVAL).pipe(
      exhaustMap(() => this.http.get<Envelope<ProcessingStatus>>(endpoint, {
        params: contentItemId ? { resourceId: contentItemId } : {},
      })),
      map((response) => response.data),
      takeWhile((status) => status.status !== 'READY' && status.status !== 'FAILED', true),
    );
  }

  getPlaybackUrl(lectureId: string, resourceId?: string): Observable<any> {
    const params = resourceId ? `?resourceId=${resourceId}` : '';
    return this.http.get<any>(`${this.apiUrl}/playback/${lectureId}${params}`);
  }

  refreshPlaybackUrl(lectureId: string, resourceId?: string): Observable<any> {
    return this.http.post<any>(`${this.apiUrl}/refresh-url`, { lectureId, resourceId });
  }

}
