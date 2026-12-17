import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Component, output } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../../environments/environment.development';
import { AuthService } from '../../../core/services/auth.service';
import { SocketService } from '../../../core/services/socket.service';
import { ThemeService } from '../../../core/services/theme.service';
import { MegaMenuComponent } from '../mega-menu/mega-menu.component';
import { TenantSwitcherComponent } from '../tenant-switcher/tenant-switcher.component';
import { NavbarComponent } from './navbar.component';

@Component({ selector: 'app-mega-menu', template: '' })
class MegaMenuStub {
  navigated = output<void>();
}

@Component({ selector: 'app-tenant-switcher', template: '' })
class TenantSwitcherStub {}

describe('Navbar wishlist count', () => {
  const wishlistUrl = `${environment.apiUrl}/wishlist`;
  const statsUrl = `${environment.apiUrl}/dashboard/quick-stats`;
  let fixture: ComponentFixture<NavbarComponent>;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(),
        provideHttpClientTesting(),
        {
          provide: AuthService,
          useValue: {
            isAuthenticated: () => true,
            isAdmin: () => false,
            isInstructor: () => false,
            currentUser: () => ({ role: 'student', email: 'student@example.com' }),
            userAvatar: () => null,
            userName: () => 'Student',
          },
        },
        { provide: SocketService, useValue: { unreadCount: () => 0 } },
        { provide: ThemeService, useValue: { isDark: () => false } },
      ],
    }).overrideComponent(NavbarComponent, {
      remove: { imports: [MegaMenuComponent, TenantSwitcherComponent] },
      add: { imports: [MegaMenuStub, TenantSwitcherStub] },
    });

    fixture = TestBed.createComponent(NavbarComponent);
    http = TestBed.inject(HttpTestingController);
    fixture.detectChanges();
  });

  afterEach(() => http.verify());

  function toggleProfile(): void {
    fixture.nativeElement.querySelector('.profile-trigger').click();
    fixture.detectChanges();
  }

  function wishlistCount(): string {
    return fixture.nativeElement
      .querySelector('.stat-item[href="/dashboard/wishlist"] .stat-value')
      .textContent.trim();
  }

  it('uses the saved courses and refreshes the count when reopened', () => {
    http.expectNone(wishlistUrl);

    toggleProfile();
    http.expectOne(statsUrl).flush({ success: true, data: { wishlist: 0, activeCourses: 1 } });
    http.expectOne(wishlistUrl).flush({
      success: true,
      data: { courses: [{ course: { _id: 'one' } }, { course: { _id: 'two' } }] },
    });
    fixture.detectChanges();
    expect(wishlistCount()).toBe('۲');

    toggleProfile();
    toggleProfile();
    http.expectOne(wishlistUrl).flush({ success: true, data: { courses: [] } });
    fixture.detectChanges();
    expect(wishlistCount()).toBe('۰');
  });

  it('shows an unavailable count when loading the saved courses fails', () => {
    toggleProfile();
    http.expectOne(statsUrl).flush({ success: true, data: { wishlist: 0 } });
    http.expectOne(wishlistUrl).flush(null, { status: 500, statusText: 'Server Error' });
    fixture.detectChanges();
    expect(wishlistCount()).toBe('—');
  });
});
