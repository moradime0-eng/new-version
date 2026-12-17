import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { fakeAsync, TestBed, tick } from '@angular/core/testing';
import { environment } from '../../../environments/environment.development';
import { ServerClockService } from './server-clock.service';

it('uses the server timestamp and advances independently of changes to the device clock', fakeAsync(() => {
  TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
  let elapsedTime = 500;
  spyOn(performance, 'now').and.callFake(() => elapsedTime);
  const deviceTime = spyOn(Date, 'now').and.returnValue(Date.UTC(2040, 0, 1));
  const clock = TestBed.inject(ServerClockService);
  const http = TestBed.inject(HttpTestingController);
  const serverTime = Date.UTC(2026, 11, 15, 9);

  expect(clock.now()).toBeNull();
  tick(0);
  http.expectOne(`${environment.apiUrl}/time`).flush({ success: true, data: { serverTime } });
  expect(clock.now()).toBe(serverTime);

  deviceTime.and.returnValue(Date.UTC(2001, 0, 1));
  elapsedTime += 1_000;
  tick(1_000);
  expect(clock.now()).toBe(serverTime + 1_000);
  expect(clock.time()).toBe(serverTime + 1_000);
  http.verify();
  TestBed.resetTestingModule();
}));
