import http, { Server } from 'http';
import { AddressInfo } from 'net';
import { promisify } from 'util';
import {
    BackbeatRoutesClient,
    CloudserverBackbeatRoutesServiceException,
    GetNotificationDestinationRecordCommand,
} from '../src/index';

type CannedResponse = {
    status: number;
    headers: http.OutgoingHttpHeaders;
    body: string;
};

type RecordedRequest = {
    method: string;
    url: string;
    headers: http.IncomingHttpHeaders;
};

async function expectError(request: Promise<unknown>): Promise<any> {
    try {
        await request;
    } catch (err) {
        return err;
    }
    throw new Error('Expected the request to fail');
}

const sigV4ForS3 = new RegExp(
    '^AWS4-HMAC-SHA256 Credential=a/\\d{8}/us-east-1/s3/aws4_request, ' +
        'SignedHeaders=[^,]+, Signature=[0-9a-f]{64}$',
);

const accountId = '123456789012';

// A record as the server stores it, with the secrets of both Auth blocks.
const record = {
    modelVersion: 1,
    Name: 'dest-a',
    AccountId: accountId,
    Arn: `arn:scality:bucketnotif::${accountId}:dest-a`,
    Type: 'kafka',
    Connection: {
        Brokers: ['kafka.example.com:9092', '[2001:db8::1]:9092'],
        Topic: 'events',
        RequiredAcks: -1,
        CompressionType: 'none',
    },
    Auth: {
        Type: 'sasl_ssl',
        Sasl: { Mechanism: 'SCRAM-SHA-512', Username: 'sasl-user', Password: 'sasl-password' },
        Tls: { CaCertificate: 'ca-pem', ClientKey: 'key-pem', ClientKeyPassword: 'key-secret' },
    },
    CreatedAt: '2026-11-05T10:00:00.000Z',
    UpdatedAt: '2026-11-05T11:30:00.000Z',
};

function json(status: number, body: unknown): CannedResponse {
    return {
        status,
        headers: { 'Content-Type': 'application/json', 'x-amz-request-id': 'req-1' },
        body: typeof body === 'string' ? body : JSON.stringify(body),
    };
}

describe('GetNotificationDestinationRecord', () => {
    let server: Server;
    let client: BackbeatRoutesClient;
    let requests: RecordedRequest[];
    let response: CannedResponse;
    let logged: string[];

    beforeEach(async () => {
        requests = [];
        logged = [];
        response = json(200, { record });
        server = http.createServer((req, res) => {
            requests.push({ method: req.method, url: req.url, headers: req.headers });
            req.resume();
            req.on('end', () => {
                res.writeHead(response.status, response.headers);
                res.end(response.body);
            });
        });
        await promisify<number, string>(server.listen).call(server, 0, '127.0.0.1');
        const { port } = server.address() as AddressInfo;
        const log = (...args: unknown[]) => {
            logged.push(JSON.stringify(args));
        };
        client = new BackbeatRoutesClient({
            endpoint: `http://127.0.0.1:${port}`,
            credentials: { accessKeyId: 'a', secretAccessKey: 'b' },
            region: 'us-east-1',
            maxAttempts: 1,
            logger: { trace: log, debug: log, info: log, warn: log, error: log },
        });
    });

    afterEach(async () => {
        try {
            client?.destroy();
        } catch (err) {
            process.stderr.write(`client cleanup failed: ${err}\n`);
        }
        try {
            if (server?.listening) {
                await promisify(server.close).call(server);
            }
        } catch (err) {
            process.stderr.write(`server cleanup failed: ${err}\n`);
        }
    });

    const getRecord = (name = 'dest-a') =>
        client.send(new GetNotificationDestinationRecordCommand({ AccountId: accountId, Name: name }));

    it('sends one signed GET to the internal route', async () => {
        await client.send(
            new GetNotificationDestinationRecordCommand({
                AccountId: accountId,
                Name: 'dest-a',
                RequestUids: 'uid-1',
            }),
        );

        expect(requests).toHaveLength(1);
        const [request] = requests;
        expect(request.method).toBe('GET');
        const { pathname, searchParams } = new URL(request.url, 'http://localhost');
        expect(pathname).toBe('/_/bnaas/destination');
        expect(searchParams.get('accountId')).toBe(accountId);
        expect(searchParams.get('name')).toBe('dest-a');
        expect([...searchParams.keys()]).toHaveLength(2);
        expect(request.headers.authorization).toMatch(sigV4ForS3);
        expect(request.headers['x-scal-request-uids']).toBe('uid-1');
    });

    it('encodes the name one time', async () => {
        await getRecord('a+b c@d=e,f');

        expect(requests[0].url).toContain('name=a%2Bb%20c%40d%3De%2Cf');
    });

    it('returns the record as the server stores it', async () => {
        const res = await getRecord();

        expect(res.$metadata.httpStatusCode).toBe(200);
        expect(res.record).toEqual(record);
    });

    it('keeps the record out of the client logs', async () => {
        await getRecord();

        const log = logged.join('\n');
        expect(log).toContain('GetNotificationDestinationRecordCommand');
        expect(log).not.toContain('sasl-user');
        expect(log).not.toContain('sasl-password');
        expect(log).not.toContain('key-pem');
        expect(log).not.toContain('key-secret');
    });

    it.each([
        ['InvalidArgument', 400, 'client'],
        ['InvalidDestination', 400, 'client'],
        ['AccessDenied', 403, 'client'],
        ['NoSuchDestination', 404, 'client'],
        ['InternalError', 500, 'server'],
        ['ServiceUnavailable', 503, 'server'],
    ])('names a JSON %s (%i) error after its code', async (code, status, fault) => {
        response = json(status, { code, message: `message of ${code}`, resource: null, requestId: 'req-1' });
        const err = await expectError(getRecord());

        expect(err).toBeInstanceOf(CloudserverBackbeatRoutesServiceException);
        expect(err.name).toBe(code);
        expect(err.message).toBe(`message of ${code}`);
        expect(err.$fault).toBe(fault);
        expect(err.$metadata.httpStatusCode).toBe(status);
    });

    it('names the XML error of a server without the route after its code', async () => {
        response = {
            status: 400,
            headers: { 'Content-Type': 'application/xml' },
            body:
                '<?xml version="1.0" encoding="UTF-8"?><Error><Code>InvalidURI</Code>' +
                "<Message>Couldn't parse the specified URI.</Message></Error>",
        };
        const err = await expectError(getRecord());

        expect(err).toBeInstanceOf(CloudserverBackbeatRoutesServiceException);
        expect(err.name).toBe('InvalidURI');
        expect(err.$metadata.httpStatusCode).toBe(400);
    });

    it('fails when the client cannot read the answer', async () => {
        response = json(200, '{"record":{"Name":');
        const err = await expectError(getRecord());

        expect(err).toBeInstanceOf(SyntaxError);
        expect(err.$metadata.httpStatusCode).toBe(200);
    });
});
