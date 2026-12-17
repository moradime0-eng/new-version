import { Injectable, inject } from '@angular/core';
import { map } from 'rxjs';
import { Course } from '../models/course.model';
import { ApiService } from './api.service';

type WishlistItem = Course | { course: Course | null };
type WishlistResponse = WishlistItem[] | { courses: WishlistItem[] };

@Injectable({ providedIn: 'root' })
export class WishlistService {
  private readonly api = inject(ApiService);

  getCourses() {
    return this.api.get<WishlistResponse>('/wishlist').pipe(
      map(({ success, data }) => {
        if (!success || !data) throw new Error('Could not load wishlist');

        const items = Array.isArray(data) ? data : data.courses;
        return items
          .map((item) => ('course' in item ? item.course : item))
          .filter((course) => course !== null);
      }),
    );
  }
}
