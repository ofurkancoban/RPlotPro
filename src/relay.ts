// Extension-host side of the webview <-> plot server socket relay.
//
// The webview normally dials the plot server itself. Editors that host webviews in
// WebKit (e.g. RSCode) serve the page from an https origin, and WebKit, unlike
// Chromium, treats ws://127.0.0.1 from there as blocked mixed content. The webview
// then asks the extension host, which has no such restriction, to hold the socket
// and pass frames through postMessage. Counterpart: webview/src/relay.ts.

/** Frames sent to the webview. Binary payloads travel as base64 because not every
 *  editor's postMessage carries ArrayBuffers intact. */
export interface RelayEvent {
    command: 'relay_event';
    id: string;
    event: 'open' | 'message' | 'close';
    data?: string;
    binary?: boolean;
}

export class SocketRelay {
    private sockets = new Map<string, any>();

    constructor(
        private readonly post: (msg: RelayEvent) => void,
        /** Only ports of known plot servers may be dialled on the webview's behalf. */
        private readonly isAllowedPort: (port: number) => boolean,
        private readonly log: (msg: string) => void = () => { },
        // Global in Node 22+ and Bun. Absent on older hosts, where the relay simply
        // reports the socket as closed and the webview keeps its normal retry path.
        private readonly WebSocketCtor: any = (globalThis as any).WebSocket
    ) { }

    /** Returns true if the message was a relay request. */
    handle(message: any): boolean {
        switch (message?.command) {
            case 'relay_open':
                this.open(String(message.id), Number(message.port));
                return true;
            case 'relay_send': {
                const socket = this.sockets.get(String(message.id));
                if (socket && socket.readyState === 1) socket.send(String(message.data));
                return true;
            }
            case 'relay_close':
                this.close(String(message.id));
                return true;
        }
        return false;
    }

    /** Drop every socket, e.g. when the webview reloads or is disposed. */
    closeAll(): void {
        for (const id of Array.from(this.sockets.keys())) this.close(id);
    }

    private open(id: string, port: number): void {
        if (!this.WebSocketCtor || !this.isAllowedPort(port)) {
            this.log(`[relay] Cannot open port ${port}: ${this.WebSocketCtor ? 'not a known plot server' : 'no WebSocket support in this host'}`);
            this.post({ command: 'relay_event', id, event: 'close' });
            return;
        }
        let socket: any;
        try {
            socket = new this.WebSocketCtor(`ws://127.0.0.1:${port}`);
        } catch (e: any) {
            this.log(`[relay] Port ${port} failed: ${e?.message ?? e}`);
            this.post({ command: 'relay_event', id, event: 'close' });
            return;
        }
        socket.binaryType = 'arraybuffer';
        this.sockets.set(id, socket);
        socket.onopen = () => {
            this.log(`[relay] Connected to port ${port}`);
            this.post({ command: 'relay_event', id, event: 'open' });
        };
        socket.onmessage = (e: any) => {
            const binary = typeof e.data !== 'string';
            const data = binary ? Buffer.from(e.data).toString('base64') : e.data;
            this.post({ command: 'relay_event', id, event: 'message', data, binary });
        };
        // Some implementations report a refused connection through error alone, so
        // both events end the socket; only the first one is forwarded.
        socket.onclose = socket.onerror = () => {
            if (!this.sockets.delete(id)) return;
            this.post({ command: 'relay_event', id, event: 'close' });
        };
    }

    private close(id: string): void {
        const socket = this.sockets.get(id);
        if (!socket) return;
        this.sockets.delete(id);
        socket.onopen = socket.onmessage = socket.onclose = socket.onerror = null;
        try { socket.close(); } catch (_) { /* already gone */ }
    }
}
