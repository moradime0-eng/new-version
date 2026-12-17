import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterOutlet } from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import { AdminBreadcrumbComponent } from './admin-breadcrumb.component';

@Component({
  selector: 'app-admin-layout',
  imports: [AdminBreadcrumbComponent, RouterOutlet],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    @if (pageLabel(); as label) {
      <div class="breadcrumb-bar">
        <app-admin-breadcrumb [label]="label"></app-admin-breadcrumb>
      </div>
    }
    <router-outlet></router-outlet>
  `,
  styles: `
    :host {
      display: block;
    }

    .breadcrumb-bar {
      background: var(--bg-card, #fff);
    }

    app-admin-breadcrumb {
      box-sizing: border-box;
      max-inline-size: 1400px;
      margin-inline: auto;
      padding: 4px clamp(1rem, 3vw, 1.5rem);
    }
  `,
})
export class AdminLayoutComponent {
  private readonly route = inject(ActivatedRoute);

  protected readonly pageLabel = toSignal(inject(Router).events.pipe(
    filter((event) => event instanceof NavigationEnd),
    startWith(null),
    map(() => {
      const label = this.route.snapshot.firstChild?.data['adminBreadcrumb'];
      return typeof label === 'string' ? label : null;
    }),
  ));
}
