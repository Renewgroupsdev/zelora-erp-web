import { Injectable } from '@angular/core';
import { HttpClient,HttpHeaders } from '@angular/common/http';
import { forkJoin, map, of, switchMap } from 'rxjs';
import { environment } from '../../../environments/environment';

@Injectable({
  providedIn: 'root'
})
export class ApiDataService {
  APIURL:string="";
  constructor(private http:HttpClient) { }

  GET(path:string):any{
    //this.APIURL=path;
    this.APIURL=`${environment.apiBaseUrl}${path}`;
    return this.http.get<any>(this.APIURL).pipe(map(result=>{
        return result;
    }));
  }

  /** Appends `page=N` whether or not `path` already carries a query string (filters, search, ...). */
  private withPage(path: string, page: number): string {
    return `${path}${path.includes('?') ? '&' : '?'}page=${page}`;
  }

  /** Some list endpoints paginate (Laravel's paginate()) even when the caller wants the whole
   *  set at once - e.g. a parent/child tree breaks if a parent lands on page 2 while its
   *  children are on page 1. Walks every page via `last_page` and returns the flattened
   *  `data.data` rows from all of them. `path` may already include query params (filters,
   *  search, per_page, ...) - they're preserved on every subsequent page request. */
  GetAllPages(path: string): any {
    return this.GET(path).pipe(
      switchMap((firstResponse: any) => {
        const firstPage = firstResponse?.data;
        const rows: any[] = firstPage?.data ?? [];

        if (!firstResponse?.success || !Array.isArray(firstPage?.data)) {
          return of([]);
        }

        const lastPage = Number(firstPage?.last_page ?? 1);
        if (lastPage <= 1) {
          return of(rows);
        }

        const remainingPages = Array.from({ length: lastPage - 1 }, (_, index) => index + 2);
        return forkJoin(
          remainingPages.map((pageNumber) => this.GET(this.withPage(path, pageNumber)))
        ).pipe(
          map((responses: any[]) => [
            ...rows,
            ...responses.flatMap((response: any) => response?.data?.data ?? []),
          ])
        );
      })
    );
  }

  /** File-download endpoints (exports) return a binary body, not JSON, so this bypasses
   *  the `map()` used above and returns the raw Blob for the caller to save. */
  GET_BLOB(path: string): any {
    this.APIURL = `${environment.apiBaseUrl}${path}`;
    return this.http.get(this.APIURL, { responseType: 'blob' });
  }

  /** Export endpoints that take a body and answer with a file. */
  POST_BLOB(path: string, json: unknown): any {
    this.APIURL = `${environment.apiBaseUrl}${path}`;
    return this.http.post(this.APIURL, json, { responseType: 'blob' });
  }

  POST(path:string,json:any):any{
    this.APIURL=`${environment.apiBaseUrl}${path}`;
    return this.http.post<any>(this.APIURL, json).pipe(map(result => {
          return result;
    }));
  }
  PUT(path:string,json:any):any{
    this.APIURL=`${environment.apiBaseUrl}${path}`;
    return this.http.put<any>(this.APIURL, json).pipe(map(result => {
          return result;
    }));
  }

  PATCH(path: string, json: any): any {
    this.APIURL = `${environment.apiBaseUrl}${path}`;
    return this.http.patch<any>(this.APIURL, json).pipe(map(result => result));
  }

  Delete(path: string, json: any): any {
    this.APIURL = `${environment.apiBaseUrl}${path}`;
    const headers = new HttpHeaders({
      'Content-Type': 'application/json'
    });
  
    return this.http.delete<any>(this.APIURL, { headers, body: json }).pipe(map(result => {
      return result;
    }));
  }
}