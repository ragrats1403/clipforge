import { createReadStream, createWriteStream } from 'node:fs';
import { createHash } from 'node:crypto';
import { Transform } from 'node:stream';
import { stat, rm } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { CopyObjectCommand, CreateBucketCommand, DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export interface StoredObject { key: string; contentType: string; sizeBytes: number; etag?: string; }
export interface ReadIntegrity { sizeBytes: number; etag?: string; sha256?: string; signal?: AbortSignal; }
export class StorageIntegrityError extends Error { readonly code='SOURCE_OBJECT_CHANGED'; constructor(){super('Source bytes do not match finalized identity');} }
export interface ListedObject { key: string; sizeBytes: number; lastModified: Date; }
export interface ObjectStorageProvider {
  ensureBucket(): Promise<void>;
  putObject(key: string, body: Uint8Array, contentType: string): Promise<StoredObject>;
  putFile(key: string, filePath: string, contentType: string, signal?: AbortSignal): Promise<StoredObject>;
  downloadToFile(key: string, filePath: string, integrity?: ReadIntegrity): Promise<void>;
  freezeUpload?(key: string, destination: string, expected: StoredObject): Promise<StoredObject>;
  getObjectMetadata(key: string): Promise<StoredObject>;
  deleteObject(key: string, signal?: AbortSignal): Promise<void>;
  createSignedDownloadUrl(key: string, filename: string, ttlSeconds: number): Promise<string>;
  createSignedUploadUrl(key: string, contentType: string, ttlSeconds: number, sha256?: string): Promise<string>;
  healthCheck(): Promise<void>;
  listObjects(prefix: string, maximum: number): Promise<ListedObject[]>;
}

export interface S3StorageOptions { endpoint: string; publicEndpoint?: string; region: string; bucket: string; accessKeyId: string; secretAccessKey: string; forcePathStyle: boolean; }
export class S3ObjectStorage implements ObjectStorageProvider {
  readonly provider = 's3-compatible';
  private readonly client: S3Client;
  private readonly signingClient: S3Client;
  constructor(private readonly options: S3StorageOptions) {
    this.client = new S3Client({ endpoint: options.endpoint, region: options.region, forcePathStyle: options.forcePathStyle, credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey } });
    this.signingClient = options.publicEndpoint ? new S3Client({ endpoint: options.publicEndpoint, region: options.region, forcePathStyle: options.forcePathStyle, credentials: { accessKeyId: options.accessKeyId, secretAccessKey: options.secretAccessKey } }) : this.client;
  }
  async ensureBucket(): Promise<void> {
    try { await this.client.send(new HeadBucketCommand({ Bucket: this.options.bucket })); }
    catch { await this.client.send(new CreateBucketCommand({ Bucket: this.options.bucket })); }
  }
  async putObject(key: string, body: Uint8Array, contentType: string): Promise<StoredObject> {
    await this.client.send(new PutObjectCommand({ Bucket: this.options.bucket, Key: key, Body: body, ContentType: contentType }));
    return { key, contentType, sizeBytes: body.byteLength };
  }
  async putFile(key: string, filePath: string, contentType: string, signal?: AbortSignal): Promise<StoredObject> {
    const details = await stat(filePath);
    await this.client.send(new PutObjectCommand({ Bucket: this.options.bucket, Key: key, Body: createReadStream(filePath), ContentType: contentType, ContentLength: details.size }), signal ? { abortSignal: signal } : {});
    return { key, contentType, sizeBytes: details.size };
  }
  async freezeUpload(key: string, destination: string, expected: StoredObject): Promise<StoredObject> {
    if (key === destination || !expected.etag || expected.key !== key || expected.sizeBytes > 5_368_709_120) throw new StorageIntegrityError();
    await this.client.send(new CopyObjectCommand({ Bucket:this.options.bucket, Key:destination,
      CopySource:[this.options.bucket,...key.split('/')].map(encodeURIComponent).join('/'), CopySourceIfMatch:expected.etag }));
    const frozen=await this.getObjectMetadata(destination);
    if(!frozen.etag || frozen.sizeBytes!==expected.sizeBytes || frozen.contentType!==expected.contentType) throw new StorageIntegrityError();
    return frozen;
  }
  async downloadToFile(key: string, filePath: string, integrity?: ReadIntegrity): Promise<void> {
    let result;
    try{result=await this.client.send(new GetObjectCommand({ Bucket:this.options.bucket, Key:key, ...(integrity?.etag?{IfMatch:integrity.etag}:{}) }), integrity?.signal?{abortSignal:integrity.signal}:{});}
    catch(error){const status=(error as {$metadata?:{httpStatusCode?:number}}).$metadata?.httpStatusCode;if(integrity&&(status===412||status===404))throw new StorageIntegrityError();throw error;}
    if (!result.Body) throw new Error('Object response did not contain a body');
    const body=result.Body as Readable;
    if(integrity && (result.ContentLength!==integrity.sizeBytes || integrity.etag && result.ETag!==integrity.etag)) {body.destroy();throw new StorageIntegrityError();}
    let size=0;const hash=createHash('sha256');
    const meter=new Transform({transform(chunk:Buffer,_encoding,done){size+=chunk.length;hash.update(chunk);if(integrity&&size>integrity.sizeBytes)done(new StorageIntegrityError());else done(null,chunk);}});
    try {
      await pipeline(body,meter,createWriteStream(filePath,{flags:'w'}),integrity?.signal?{signal:integrity.signal}:{});
      const sha256=hash.digest('hex');
      if(integrity&&(size!==integrity.sizeBytes||integrity.sha256&&sha256!==integrity.sha256))throw new StorageIntegrityError();
    } catch(error){await rm(filePath,{force:true});throw error;}
  }
  async getObjectMetadata(key: string): Promise<StoredObject> {
    const result = await this.client.send(new HeadObjectCommand({ Bucket: this.options.bucket, Key: key }));
    return { key, contentType: result.ContentType ?? 'application/octet-stream', sizeBytes: result.ContentLength ?? 0, ...(result.ETag?{etag:result.ETag}:{}) };
  }
  async deleteObject(key: string, signal?: AbortSignal): Promise<void> { await this.client.send(new DeleteObjectCommand({ Bucket: this.options.bucket, Key: key }), signal ? { abortSignal: signal } : {}); }
  async createSignedDownloadUrl(key: string, filename: string, ttlSeconds: number): Promise<string> {
    return getSignedUrl(this.signingClient, new GetObjectCommand({ Bucket: this.options.bucket, Key: key, ResponseContentDisposition: `attachment; filename="${filename.replaceAll('"','')}"` }), { expiresIn: ttlSeconds });
  }
  async createSignedUploadUrl(key: string, contentType: string, ttlSeconds: number, sha256?: string): Promise<string> {
    if(sha256&&!/^[a-f0-9]{64}$/.test(sha256))throw new StorageIntegrityError();
    return getSignedUrl(this.signingClient, new PutObjectCommand({ Bucket: this.options.bucket, Key: key, ContentType: contentType, ...(sha256?{ChecksumSHA256:Buffer.from(sha256,'hex').toString('base64')}:{}) }), { expiresIn: ttlSeconds, ...(sha256?{unhoistableHeaders:new Set(['x-amz-checksum-sha256'])}:{}) });
  }
  async healthCheck(): Promise<void> { await this.client.send(new HeadBucketCommand({ Bucket: this.options.bucket })); }
  async listObjects(prefix: string, maximum: number): Promise<ListedObject[]> {
    const objects: ListedObject[]=[];let continuationToken: string|undefined;
    do { const page=await this.client.send(new ListObjectsV2Command({Bucket:this.options.bucket,Prefix:prefix,ContinuationToken:continuationToken,MaxKeys:Math.min(1000,maximum-objects.length)}));
      for(const item of page.Contents??[]){if(item.Key&&item.LastModified)objects.push({key:item.Key,sizeBytes:item.Size??0,lastModified:item.LastModified});if(objects.length>=maximum)return objects;}
      continuationToken=page.IsTruncated?page.NextContinuationToken:undefined;
    } while(continuationToken&&objects.length<maximum);
    return objects;
  }
}
