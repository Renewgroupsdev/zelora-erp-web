import { Injectable } from '@angular/core';
import Swal, { SweetAlertIcon } from 'sweetalert2';

/**
 * Thin wrapper around SweetAlert2's standard centered modal (icon, title, OK
 * button) so every part of the app shows success/error messages the same way,
 * without repeating the Swal.fire config everywhere it's needed.
 */
@Injectable({
  providedIn: 'root',
})
export class ToastService {
  private fire(icon: SweetAlertIcon, title: string, text?: string): void {
    Swal.fire({
      icon,
      title,
      text,
      confirmButtonText: 'OK',
      confirmButtonColor: '#6C63FF',
    });
  }

  success(title: string, text?: string): void {
    this.fire('success', title, text);
  }

  error(title: string, text?: string): void {
    this.fire('error', title, text);
  }

  warning(title: string, text?: string): void {
    this.fire('warning', title, text);
  }

  info(title: string, text?: string): void {
    this.fire('info', title, text);
  }

  /** Alert with a primary action button next to Close (only the two buttons dismiss it); resolves 'action' or 'close'. */
  action(icon: SweetAlertIcon, title: string, text: string | undefined, actionText: string): Promise<'action' | 'close'> {
    return Swal.fire({
      icon,
      title,
      text,
      showCancelButton: true,
      allowOutsideClick: false,
      allowEscapeKey: false,
      confirmButtonText: actionText,
      cancelButtonText: 'Close',
      confirmButtonColor: '#0f4c3a',
      cancelButtonColor: '#6C63FF',
      reverseButtons: true,
    }).then(result => (result.isConfirmed ? 'action' : 'close'));
  }

  /** Swal-based Yes/No prompt so destructive actions never fall back to the browser's native confirm(). */
  confirm(title: string, text?: string, confirmButtonText = 'Yes, delete it'): Promise<boolean> {
    return Swal.fire({
      icon: 'warning',
      title,
      text,
      showCancelButton: true,
      confirmButtonText,
      cancelButtonText: 'Cancel',
      confirmButtonColor: '#dc4c4c',
      cancelButtonColor: '#6C63FF',
      reverseButtons: true,
    }).then(result => result.isConfirmed);
  }

  /**
   * Yes/No prompt for a normal (non-destructive) change - a question icon and a green confirm button instead of the red
   * "delete" look. `html` is trusted markup built by the caller (escape any user text with escapeHtml).
   */
  confirmAction(title: string, html: string, confirmButtonText = 'Confirm', cancelButtonText = 'Cancel'): Promise<boolean> {
    return Swal.fire({
      icon: 'question',
      title,
      html,
      showCancelButton: true,
      confirmButtonText,
      cancelButtonText,
      confirmButtonColor: '#0f766e',
      cancelButtonColor: '#6C63FF',
      reverseButtons: true,
      focusCancel: true,
    }).then(result => result.isConfirmed);
  }

  escapeHtml(value: unknown): string {
    return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c] as string));
  }
}
