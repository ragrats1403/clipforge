import {createRequire} from 'node:module';
import {resolve} from 'node:path';
import {execFileSync} from 'node:child_process';
import {Readable} from 'node:stream';
import {describe, expect, it} from 'vitest';

const storageRequire = createRequire(resolve('packages/storage/package.json'));
const {S3Client, ListObjectsV2Command} = storageRequire('@aws-sdk/client-s3') as {
  S3Client: new (config: object) => {send: (command: unknown) => Promise<{Contents?: {Key?: string; Size?: number}[]; IsTruncated?: boolean}>; destroy: () => void};
  ListObjectsV2Command: new (input: {Bucket: string}) => unknown;
};
const s3Require = createRequire(storageRequire.resolve('@aws-sdk/client-s3'));
const coreRequire = createRequire(s3Require.resolve('@aws-sdk/core'));
const xmlPath = coreRequire.resolve('@aws-sdk/xml-builder');
const {parseXML} = coreRequire('@aws-sdk/xml-builder') as {parseXML: (xml: string) => unknown};

describe('AWS runtime XML dependency security', () => {
  it('does not shadow builtin entities through regex metacharacters in a DOCTYPE entity', () => {
    expect(parseXML('<!DOCTYPE root [<!ENTITY l. "ENTITY_SHADOW">]><root><text>&lt;b&gt;</text></root>')).toEqual({root: {text: '<b>'}});
  });
  it('retains AWS numeric-entity overrides and escaped object keys', () => {
    expect(parseXML('<root><key>A&#xD;B&#10;C&amp;D</key></root>')).toEqual({root: {key: 'A\rB\nC&D'}});
  });
  it('rejects malformed XML before returning a provider result', () => {
    expect(() => parseXML('<root><child></root>')).toThrow(/closing tag/i);
  });
  it('rejects external entity declarations without reading a file or contacting a host', () => {
    expect(() => parseXML('<!DOCTYPE root [<!ENTITY x SYSTEM "file:///clipforge-nonexistent-fixture">]><root>&x;</root>')).toThrow(/External entities are not supported/);
  });
  it('does not pollute object prototypes through XML element names', () => {
    expect(() => parseXML('<root><safe>value</safe><__proto__><clipforgePolluted>yes</clipforgePolluted></__proto__></root>')).toThrow(/reserved JavaScript keyword.*prototype pollution/);
    expect(Object.prototype).not.toHaveProperty('clipforgePolluted');
  });
  it('rejects oversized entities within a bounded child process', () => {
    const code = `const {parseXML}=require(${JSON.stringify(xmlPath)});try{parseXML('<!DOCTYPE root [<!ENTITY x "'+'a'.repeat(10001)+'">]><root>&x;</root>');process.exitCode=2;}catch(error){if(!/exceeds maximum allowed size/.test(error.message))throw error;process.stdout.write('BOUNDED_REJECTION');}`;
    expect(execFileSync(process.execPath, ['--max-old-space-size=64', '-e', code], {timeout: 3000, maxBuffer: 4096, windowsHide: true}).toString()).toBe('BOUNDED_REJECTION');
  });
  it('preserves S3 command response decoding through the actual SDK parser', async () => {
    const body = '<ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/"><Name>fixture</Name><IsTruncated>false</IsTruncated><Contents><Key>a&amp;b.mp4</Key><Size>12</Size><LastModified>2026-01-01T00:00:00Z</LastModified></Contents></ListBucketResult>';
    const client = new S3Client({region: 'us-east-1', endpoint: 'http://fixture.invalid', forcePathStyle: true, credentials: {accessKeyId: 'disposable', secretAccessKey: 'disposable'}, requestHandler: {handle: async () => ({response: {statusCode: 200, headers: {'content-type': 'application/xml'}, body: Readable.from([body])}})}});
    try {
      const result = await client.send(new ListObjectsV2Command({Bucket: 'fixture'}));
      expect(result.Contents?.[0]).toMatchObject({Key: 'a&b.mp4', Size: 12});
      expect(result.IsTruncated).toBe(false);
    } finally {client.destroy();}
  });
});
