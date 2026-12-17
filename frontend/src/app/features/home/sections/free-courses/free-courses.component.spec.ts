import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { environment } from '../../../../../environments/environment.development';
import { CourseService } from '../../../../core/services/course.service';
import { FreeCoursesComponent } from './free-courses.component';

it('shows only categories returned for free courses, without count badges', async () => {
  await TestBed.configureTestingModule({
    imports: [FreeCoursesComponent],
    providers: [provideHttpClient(), provideHttpClientTesting(), provideRouter([])],
  }).compileComponents();

  const courseService = TestBed.inject(CourseService);
  const free = {
    _id: 'programming', name: 'Programming', slug: 'programming', level: 0,
    isActive: true, order: 0, totalCourses: 12, createdAt: '', updatedAt: '',
  };
  const paid = { ...free, _id: 'databases', name: 'Databases', slug: 'databases', totalCourses: 3 };
  courseService.categories.set([free, paid]);

  const http = TestBed.inject(HttpTestingController);
  const fixture = TestBed.createComponent(FreeCoursesComponent);
  fixture.detectChanges();
  const categories = http.expectOne((req) => req.url === `${environment.apiUrl}/categories`
    && req.params.get('type') === 'parents' && req.params.get('hasFreeCourses') === 'true');
  categories.flush({ success: true, data: [free] });
  http.expectOne((req) => req.url === `${environment.apiUrl}/search/courses`
    && req.params.get('isFree') === 'true' && req.params.get('limit') === '4').flush({ data: [] });
  fixture.detectChanges();

  const chips = fixture.nativeElement.querySelectorAll('.cfb__chip:not(.cfb__chip--all)');
  expect(chips.length).toBe(1);
  expect(chips[0].textContent).toContain('Programming');
  expect(chips[0].querySelector('.cfb__chip-count')).toBeNull();
  expect(courseService.categories()).toEqual([free, paid]);

  chips[0].click();
  http.expectOne((req) => req.url === `${environment.apiUrl}/search/courses`
    && req.params.get('isFree') === 'true'
    && req.params.get('category') === free._id).flush({ data: [] });
  http.verify();
});
