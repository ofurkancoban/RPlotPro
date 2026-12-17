// Webview side of the socket relay: a minimal WebSocket look-alike whose frames
// travel through the extension host instead of the network. Used when the host
// browser engine refuses a direct ws:// connection (WebKit blocks loopback sockets
// from an https page as mixed content). Counterpart: src/relay.ts.

export interface RelayMessage {
    id: string;
    event: 'open' | 'message' | 'close';
    data?: string;
    binary?: boolean;
}

const live = new Map<string, RelaySocket>();
const session = Math.random().toString(36).slice(2);
let seq = 0;

export function base64ToArrayBuffer(b64: string): ArrayBuffer {
    const raw = atob(b64);
    const bytes = new Uint8Array(raw.length);
    for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes.buffer as ArrayBuffer;
}

export class RelaySocket {
    /** Same values as WebSocket.readyState. */
    readyState = 0;
    binaryType = 'arraybuffer';
    _intentionalClose?: boolean;
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: ((e?: unknown) => void) | null = null;
    onmessage: ((e: { data: string | ArrayBuffer }) => void) | null = null;
    private readonly id = `${session}-${++seq}`;

    constructor(port: number, private readonly post: (msg: unknown) => void) {
        live.set(this.id, this);
        post({ command: 'relay_open', id: this.id, port });
    }

    send(data: string): void {
        if (this.readyState === 1) this.post({ command: 'relay_send', id: this.id, data });
    }

    close(): void {
        if (this.readyState === 3) return;
        this.post({ command: 'relay_close', id: this.id });
        this.finish();
    }

    private finish(): void {
        this.readyState = 3;
        live.delete(this.id);
        this.onclose?.();
    }

    /** Route a relay_event message from the extension to its socket. */
    static dispatch(msg: RelayMessage): void {
        const socket = live.get(msg.id);
        if (!socket) return;
        if (msg.event === 'open') {
            socket.readyState = 1;
            socket.onopen?.();
        } else if (msg.event === 'message') {
            const data = msg.data ?? '';
            socket.onmessage?.({ data: msg.binary ? base64ToArrayBuffer(data) : data });
        } else {
            socket.finish();
        }
    }
}
