import { HttpContextToken, HttpInterceptorFn, HttpXhrBackend } from '@angular/common/http';
import { inject } from '@angular/core';

export const USE_UPLOAD_XHR = new HttpContextToken(() => false);

export const uploadXhrInterceptor: HttpInterceptorFn = (request, next) =>
  request.context.get(USE_UPLOAD_XHR) ? inject(HttpXhrBackend).handle(request) : next(request);
