import type { AnsweredCall, VoiceLine, VoiceSlot, BrandDto, ConversationDto, Metrics, ShipmentDetail, ShipmentRow } from './types';

/** Thin API client - all calls go through the Next.js /api proxy. */

export class ApiError extends Error {
  constructor(readonly status: number, detail: string) {
    super(`${status}: ${detail}`);
  }
}

async function json<T>(res: Response): Promise<T> {
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new ApiError(res.status, body.slice(0, 200));
  }
  return res.json() as Promise<T>;
}

async function opsFetch(path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  const key = sessionStorage.getItem('opsKey');
  if (key) headers.set('Authorization', `Bearer ${key}`);
  const response = await fetch(path, { ...init, headers, cache: 'no-store' });
  if (response.status === 401 && sessionStorage.getItem('opsKey') === key) {
    sessionStorage.removeItem('opsKey');
    window.dispatchEvent(new Event('ops-unauthorized'));
  }
  return response;
}

function chatHeaders(id: string) {
  const token = sessionStorage.getItem('chat:' + id);
  return { 'Content-Type': 'application/json', Authorization: 'Bearer ' + (token ?? '') };
}

export const api = {
  async session() {
    return json<{ role: 'operator' | 'reviewer' }>(await opsFetch('/api/ops/session'));
  },

  async reviewerCase() {
    return json<{ awb: string }>(await opsFetch('/api/chat/reviewer-case', { method: 'POST' }));
  },

  async openCase() {
    return json<{ awb: string }>(await opsFetch('/api/ops/open-case'));
  },

  async desk() {
    return json<import('./types').Desk>(await opsFetch('/api/ops/desk'));
  },

  async replay() {
    return json<import('./types').Replay>(await opsFetch('/api/ops/replay', { method: 'POST' }));
  },

  async verifyDelivery(awb: string) {
    return json<{ status: string }>(await opsFetch('/api/ops/shipments/' + encodeURIComponent(awb) + '/verify', { method: 'POST' }));
  },

  // ------------------------------------------------------------- chat demo
  async startChat(awb: string): Promise<ConversationDto> {
    const res = await opsFetch('/api/chat/start', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ awb }),
    });
    const chat = await json<ConversationDto & { chatToken: string }>(res);
    sessionStorage.setItem('chat:' + chat.conversationId, chat.chatToken);
    return chat;
  },

  async testCall(id: string) {
    const response = await opsFetch('/api/chat/conversations/' + encodeURIComponent(id) + '/test-call', { method: 'POST' });
    const { chatToken } = await json<{ chatToken: string }>(response);
    sessionStorage.setItem('chat:' + id, chatToken);
    location.assign('/chat/' + encodeURIComponent(id));
  },

  async callResponse(id: string, action: 'answer' | 'decline') {
    return json<{ answered: boolean; call: AnsweredCall | null }>(await fetch('/api/chat/conversations/' + encodeURIComponent(id) + '/call', {
      method: 'POST', headers: chatHeaders(id), body: JSON.stringify({ action }),
    }));
  },

  async callChoice(id: string, action: 'propose' | 'confirm' | 'change', slot: VoiceSlot) {
    return json<{ result: 'confirm' | 'booked' | 'declined' | 'uncertain' }>(
      await fetch('/api/chat/conversations/' + encodeURIComponent(id) + '/call/choice', {
        method: 'POST', headers: chatHeaders(id), body: JSON.stringify({ action, slot }),
      }),
    );
  },

  async callAudio(id: string, line: VoiceLine) {
    return json<{ audio: string | null }>(await fetch('/api/chat/conversations/' + encodeURIComponent(id) + '/call/audio', {
      method: 'POST', headers: chatHeaders(id), body: JSON.stringify({ line }),
    }));
  },

  async invite(id: string) {
    const res = await opsFetch('/api/chat/conversations/' + encodeURIComponent(id) + '/invite', { method: 'POST' });
    const { chatToken } = await json<{ chatToken: string }>(res);
    return location.origin + '/chat/' + encodeURIComponent(id) + '#access=' + chatToken;
  },

  async getConversation(id: string): Promise<ConversationDto> {
    return json<ConversationDto>(await fetch(`/api/chat/conversations/${encodeURIComponent(id)}`, { headers: chatHeaders(id), cache: "no-store" }));
  },

  async sendCustomerMessage(
    id: string,
    text: string,
  ): Promise<{ messages: { id: string; role: string; text: string; createdAt: string }[] }> {
    const res = await fetch(`/api/chat/conversations/${encodeURIComponent(id)}/messages`, {
      method: 'POST',
      headers: chatHeaders(id),
      body: JSON.stringify({ text }),
    });
    return json(res);
  },

  // ------------------------------------------------------------------ ops
  async metrics(): Promise<Metrics> {
    return json<Metrics>(await opsFetch('/api/ops/metrics'));
  },

  async shipments(params: Record<string, string | number | undefined>): Promise<{
    total: number;
    page: number;
    pageSize: number;
    rows: ShipmentRow[];
  }> {
    const qs = new URLSearchParams(
      Object.entries(params)
        .filter(([, v]) => v !== undefined && v !== '')
        .map(([k, v]) => [k, String(v)]),
    ).toString();
    return json(await opsFetch(`/api/ops/shipments?${qs}`));
  },

  async shipmentDetail(awb: string): Promise<ShipmentDetail> {
    return json<ShipmentDetail>(await opsFetch(`/api/ops/shipments/${encodeURIComponent(awb)}`));
  },

  async takeover(conversationId: string, operator: string) {
    return json(await opsFetch(`/api/ops/conversations/${conversationId}/takeover`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operator }),
    }));
  },

  async release(conversationId: string, operator: string) {
    return json(await opsFetch(`/api/ops/conversations/${conversationId}/release`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operator }),
    }));
  },

  async operatorMessage(conversationId: string, text: string, operator: string) {
    return json(await opsFetch(`/api/ops/conversations/${conversationId}/messages`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text, operator }),
    }));
  },

  async resolveConversation(conversationId: string, operator: string, outcome?: string) {
    return json(await opsFetch(`/api/ops/conversations/${conversationId}/resolve`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ operator, outcome }),
    }));
  },

  async operatorAction(
    awb: string,
    type: 'SCHEDULE_REATTEMPT' | 'UPDATE_ADDRESS' | 'SET_PREPAID' | 'CONFIRM_RTO',
    payload: Record<string, unknown>,
    operator: string,
  ) {
    return json(await opsFetch(`/api/ops/shipments/${encodeURIComponent(awb)}/actions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ type, payload, operator }),
    }));
  },

  async syncNdr(progress: (count: number) => void): Promise<{ processed: number }> {
    type Scan = { id?: string; state?: string; processed?: number; scanned?: number };
    let scan = await json<Scan>(await opsFetch('/api/ops/sync?background=1', { method: 'POST' }));
    const id = scan.id;
    while (scan.state === 'running') {
      progress(scan.scanned ?? 0);
      await new Promise(resolve => setTimeout(resolve, 3000));
      scan = await json<Scan>(await opsFetch('/api/ops/sync'));
      if (scan.id !== id) throw new Error('Scan interrupted. Check Shipments and retry.');
    }
    if (typeof scan.processed !== 'number') throw new Error('Could not finish the courier scan. Retry Sync NDRs.');
    return { processed: scan.processed };
  },

  async brands(): Promise<BrandDto[]> {
    return json(await opsFetch('/api/ops/brands'));
  },

  async updateBrand(id: string, config: Partial<BrandDto>) {
    return json(
      await opsFetch(`/api/ops/brands/${id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(config),
      }),
    );
  },
};
