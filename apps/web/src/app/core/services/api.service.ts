import { HttpClient } from '@angular/common/http';
import { Injectable, inject } from '@angular/core';
import { Observable } from 'rxjs';
import { environment } from '../../../environments/environment';
import {
  BatchesResponse,
  CapturesResponse,
  HistoryResponse,
  StatusResponse,
} from '../models/telemetry.model';

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly base = environment.apiBase.replace(/\/+$/, '');

  getStatus(): Observable<StatusResponse> {
    return this.http.get<StatusResponse>(`${this.base}/api/status`);
  }

  getHistory(hours = 24, limit = 300): Observable<HistoryResponse> {
    return this.http.get<HistoryResponse>(`${this.base}/api/telemetry/history`, {
      params: { hours: String(hours), limit: String(limit) },
    });
  }

  getBatches(): Observable<BatchesResponse> {
    return this.http.get<BatchesResponse>(`${this.base}/api/batches`);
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
    );
  }

  getCaptures(): Observable<CapturesResponse> {
    return this.http.get<CapturesResponse>(`${this.base}/api/captures`);
  }
}
