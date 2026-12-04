import { Component, effect, inject, signal } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { DevToolsGuardService } from './services/devtools-guard.service';
import { startDateFieldEnhancer } from './shared/utils/date-field-enhancer';
import { lockButtonOnClick } from './core/http/submit-lock.interceptor';
import { AuthService } from './core/auth/auth.service';
import { NavLayoutService } from './services/nav-layout.service';

@Component({
  selector: 'app-root',
  imports: [RouterOutlet],
  templateUrl: './app.html',
  styleUrl: './app.scss'
})
export class App {
  protected readonly title = signal('erp-software');

  private readonly auth = inject(AuthService);
  private readonly layout = inject(NavLayoutService);

  constructor(private readonly devToolsGuard: DevToolsGuardService) {
    // a franchise login sees the whole app in its franchise's colour; signing out (or any other login) restores the default
    effect(() => this.layout.setBrandColor(this.auth.currentUser()?.theme_color));
  }

  ngOnInit(): void {
    lockButtonOnClick(); // a button that starts a save is locked until the API answers
    startDateFieldEnhancer(); // every date field in the project: dd-mm-yyyy + the shared calendar popup
    this.devToolsGuard.init();
  }

  ngOnDestroy(): void {
    this.devToolsGuard.destroy();
  }
}
