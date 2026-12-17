import { DOCUMENT, isPlatformBrowser } from '@angular/common';
import { HttpBackend, HttpClient } from '@angular/common/http';
import { inject, Injectable, NgZone, PLATFORM_ID, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { catchError, EMPTY, exhaustMap, filter, fromEvent, merge, timer, timeout } from 'rxjs';
import { environment } from '../../../environments/environment.development';
import { ApiResponse } from '../models/api-response.model';

@Injectable({ providedIn: 'root' })
export class ServerClockService {
  private readonly timeSignal = signal<number | null>(null);
  readonly time = this.timeSignal.asReadonly();
  private reference: { serverTime: number; receivedAt: number } | null = null;

  constructor() {
    if (!isPlatformBrowser(inject(PLATFORM_ID))) return;

    const document = inject(DOCUMENT);
    const zone = inject(NgZone);
    const http = new HttpClient(inject(HttpBackend));
    const refresh = merge(
      timer(0, 60_000),
      fromEvent(document, 'visibilitychange').pipe(filter(() => document.visibilityState === 'visible')),
    ).pipe(
      exhaustMap(() => http.get<ApiResponse<{ serverTime: number }>>(`${environment.apiUrl}/time`).pipe(
        timeout(5_000),
        catchError(() => EMPTY),
      )),
      takeUntilDestroyed(),
    );
    const ticks = timer(1_000, 1_000).pipe(takeUntilDestroyed());

    zone.runOutsideAngular(() => {
      refresh.subscribe((response) => {
        const serverTime = response.data?.serverTime;
        if (typeof serverTime !== 'number' || !Number.isFinite(serverTime)) return;
        // Advance the server timestamp with elapsed time, independent of the device clock.
        this.reference = { serverTime, receivedAt: performance.now() };
        this.timeSignal.set(serverTime);
      });
      ticks.subscribe(() => this.timeSignal.set(this.now()));
    });
  }

  now(): number | null {
    if (!this.reference) return null;
    return this.reference.serverTime + (performance.now() - this.reference.receivedAt);
  }
}
