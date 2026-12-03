import { HttpClient, HttpParams } from '@angular/common/http';
import { Injectable } from '@angular/core';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';
import { Pagination } from '../banners/banner.model';

export interface ImageUrl {
  id: number;
  title: string;
  description: string | null;
  /** The full public link, e.g. https://crm.example.com/uploads/image_to_url/20261202_111746_fwrilijr.png */
  image_url: string | null;
  original_name: string | null;
  mime_type: string | null;
  size_kb: number;
  width: number | null;
  height: number | null;
  created_by: string | null;
  created_at: string | null;
  updated_at: string | null;
}

export interface ImageUrlQuery { search?: string; date_from?: string; date_to?: string; sort?: string; page?: number; per_page?: number; }

/** The Image to URL API (`/api/image-urls`): upload a picture, get its public link. */
@Injectable({ providedIn: 'root' })
export class ImageUrlService {
  private readonly base = `${environment.apiBaseUrl}image-urls`;

  constructor(private http: HttpClient) {}

  list(q: ImageUrlQuery): Observable<{ items: ImageUrl[]; pagination: Pagination; total: number }> {
    let params = new HttpParams();
    for (const [k, v] of Object.entries(q)) if (v !== null && v !== undefined && v !== '') params = params.set(k, String(v));
    return this.http.get<any>(this.base, { params }).pipe(map((r) => ({ items: r.data as ImageUrl[], pagination: r.pagination as Pagination, total: r.summary?.total ?? 0 })));
  }

  /** Multipart. An update is a POST with `_method=PUT` (a browser cannot send a file in a real PUT); the image is optional then. */
  save(form: FormData, id?: number): Observable<ImageUrl> {
    if (id) form.set('_method', 'PUT');
    return this.http.post<any>(id ? `${this.base}/${id}` : this.base, form).pipe(map((r) => r.data as ImageUrl));
  }

  remove(id: number): Observable<void> {
    return this.http.delete<any>(`${this.base}/${id}`).pipe(map(() => undefined));
  }

  errorMessage(err: any, fallback: string): string {
    const body = err?.error;
    const first = body?.errors ? (Object.values(body.errors).flat() as string[])[0] : null;
    if (err?.status === 429) return 'You are doing that too often. Please wait a minute and try again.';
    if (err?.status === 413) return 'The image is too large to upload.';
    return first || body?.message || fallback;
  }
}
