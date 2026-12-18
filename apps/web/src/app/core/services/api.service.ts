import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import { AuthResponse } from '../models/auth.model';
import { SnapshotResponse } from '../models/telemetry.model';
import {
  BatchesResponse,
  CapturesResponse,
  HistoryResponse,
  StatusResponse,
} from '../models/telemetry.model';

/** Send the HttpOnly session cookie on every API call. */
const WITH_COOKIE = { withCredentials: true } as const;

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly base = environment.apiBase.replace(/\/+$/, '');

  // ---- Auth (session cookie issued by the API on register/login) ----
  register(payload: { name: string; email: string; password: string }): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${this.base}/api/auth/register`, payload, WITH_COOKIE);
  }

  login(payload: { email: string; password: string }): Observable<AuthResponse> {
    return this.http.post<AuthResponse>(`${this.base}/api/auth/login`, payload, WITH_COOKIE);
  }

  logout(): Observable<{ success: boolean }> {
    return this.http.post<{ success: boolean }>(`${this.base}/api/auth/logout`, {}, WITH_COOKIE);
  }

  me(): Observable<AuthResponse> {
    return this.http.get<AuthResponse>(`${this.base}/api/auth/me`, WITH_COOKIE);
  }

  getStatus(): Observable<StatusResponse> {
    return this.http.get<StatusResponse>(`${this.base}/api/status`, WITH_COOKIE);
  }

  getHistory(hours = 24, limit = 300): Observable<HistoryResponse> {
    return this.http.get<HistoryResponse>(`${this.base}/api/telemetry/history`, {
      params: { hours: String(hours), limit: String(limit) },
      ...WITH_COOKIE,
    });
  }

  getBatches(): Observable<BatchesResponse> {
    return this.http.get<BatchesResponse>(`${this.base}/api/batches`, WITH_COOKIE);
  }

  createBatch(payload: {
    code?: string;
    strain?: string;
    substrateComposition?: string;
    substrateDryWeightKg?: number;
    substrateMoisturePct?: number;
    currentStage?: string;
  }): Observable<{ success: boolean; batch?: unknown; error?: string }> {
    return this.http.post<{ success: boolean; batch?: unknown; error?: string }>(
      `${this.base}/api/batches`,
      payload,
      WITH_COOKIE,
    );
  }

  logYield(payload: {
    batchId: string;
    flushNumber: number;
    freshWeightKg: number;
  }): Observable<{ success: boolean; yield?: unknown; error?: string }> {
    return this.http.post<{ success: boolean; yield?: unknown; error?: string }>(
      `${this.base}/api/yields`,
      payload,
      WITH_COOKIE,
    );
  }

  /** Ask a camera to take a new snapshot on its next wake/upload (202). */
  requestSnapshot(cam: string): Observable<SnapshotResponse> {
    return this.http.post<SnapshotResponse>(
      `${this.base}/api/cameras/${encodeURIComponent(cam)}/snapshot`,
      {},
      WITH_COOKIE,
    );
  }

  /** Latest snapshot request status for a camera (dashboard polling). */
  getSnapshotStatus(cam: string): Observable<SnapshotResponse> {
    return this.http.get<SnapshotResponse>(
      `${this.base}/api/cameras/${encodeURIComponent(cam)}/snapshot`,
      WITH_COOKIE,
    );
  }

  getStream(): Observable<import('../models/telemetry.model').StreamResponse> {
    return this.http.get<import('../models/telemetry.model').StreamResponse>(
      `${this.base}/api/stream`,
      WITH_COOKIE,
    );
  }

  getCaptures(): Observable<CapturesResponse> {
    return this.http.get<CapturesResponse>(`${this.base}/api/captures`, WITH_COOKIE);
  }
}
