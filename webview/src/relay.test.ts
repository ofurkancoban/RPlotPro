import * as assert from 'assert';
import { RelaySocket } from './relay';

function make() {
    const sent: any[] = [];
    const events: any[] = [];
    const s = new RelaySocket(1234, (m) => sent.push(m));
    s.onopen = () => events.push('open');
    s.onclose = () => events.push('close');
    s.onmessage = (e) => events.push(e.data);
    return { s, sent, events, id: sent[0].id as string };
}

suite('RelaySocket', () => {
    test('requests the port and opens when the host confirms', () => {
        const { s, sent, events, id } = make();
        assert.strictEqual(sent[0].command, 'relay_open');
        assert.strictEqual(sent[0].port, 1234);
        s.send('too early');
        assert.strictEqual(sent.length, 1);
        RelaySocket.dispatch({ id, event: 'open' });
        s.send('hello');
        assert.deepStrictEqual(sent[1], { command: 'relay_send', id, data: 'hello' });
        assert.deepStrictEqual(events, ['open']);
    });

    test('delivers text as string and binary as ArrayBuffer', () => {
        const { events, id } = make();
        RelaySocket.dispatch({ id, event: 'message', data: '{"a":1}' });
        const bytes = Buffer.from([0, 255, 128, 10]);
        RelaySocket.dispatch({ id, event: 'message', binary: true, data: bytes.toString('base64') });
        assert.strictEqual(events[0], '{"a":1}');
        assert.ok(events[1] instanceof ArrayBuffer);
        assert.deepStrictEqual(Buffer.from(events[1]), bytes);
    });

    test('closes once and ignores later events', () => {
        const { s, events, id } = make();
        RelaySocket.dispatch({ id, event: 'close' });
        RelaySocket.dispatch({ id, event: 'close' });
        RelaySocket.dispatch({ id, event: 'message', data: 'late' });
        s.close();
        assert.deepStrictEqual(events, ['close']);
        assert.strictEqual(s.readyState, 3);
    });

    test('events only reach the socket they belong to', () => {
        const a = make();
        const b = make();
        RelaySocket.dispatch({ id: b.id, event: 'open' });
        assert.deepStrictEqual(a.events, []);
        assert.deepStrictEqual(b.events, ['open']);
    });
});
