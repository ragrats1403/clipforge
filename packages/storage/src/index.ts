import { createReadStream, createWriteStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { CreateBucketCommand, DeleteObjectCommand, GetObjectCommand, HeadBucketCommand, HeadObjectCommand, ListObjectsV2Command, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

export interface StoredObject { key: string; contentType: string; sizeBytes: number; }
export interface ListedObject { key: string; sizeBytes: number; lastModified: Date; }
export interface ObjectStorageProvider {
  ensureBucket(): Promise<void>;
  putObject(key: string, body: Uint8Array, contentType: string): Promise<StoredObject>;
  putFile(key: string, filePath: string, contentType: string): Promise<StoredObject>;
  downloadToFile(key: string, filePath: string): Promise<void>;
  getObjectMetadata(key: string): Promise<StoredObject>;
  deleteObject(key: string): Promise<void>;
  createSignedDownloadUrl(key: string, filename: string, ttlSeconds: number): Promise<string>;
  createSignedUploadUrl(key: string, contentType: string, ttlSeconds: number): Promise<string>;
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
  async putFile(key: string, filePath: string, contentType: string): Promise<StoredObject> {
    const details = await stat(filePath);
    await this.client.send(new PutObjectCommand({ Bucket: this.options.bucket, Key: key, Body: createReadStream(filePath), ContentType: contentType, ContentLength: details.size }));
    return { key, contentType, sizeBytes: details.size };
  }
  async downloadToFile(key: string, filePath: string): Promise<void> {
    const result = await this.client.send(new GetObjectCommand({ Bucket: this.options.bucket, Key: key }));
    if (!result.Body) throw new Error('Object response did not contain a body');
    await pipeline(result.Body as Readable, createWriteStream(filePath, { flags: 'w' }));
  }
  async getObjectMetadata(key: string): Promise<StoredObject> {
    const result = await this.client.send(new HeadObjectCommand({ Bucket: this.options.bucket, Key: key }));
    return { key, contentType: result.ContentType ?? 'application/octet-stream', sizeBytes: result.ContentLength ?? 0 };
  }
  async deleteObject(key: string): Promise<void> { await this.client.send(new DeleteObjectCommand({ Bucket: this.options.bucket, Key: key })); }
  async createSignedDownloadUrl(key: string, filename: string, ttlSeconds: number): Promise<string> {
    return getSignedUrl(this.signingClient, new GetObjectCommand({ Bucket: this.options.bucket, Key: key, ResponseContentDisposition: `attachment; filename="${filename.replaceAll('"','')}"` }), { expiresIn: ttlSeconds });
  }
  async createSignedUploadUrl(key: string, contentType: string, ttlSeconds: number): Promise<string> {
    return getSignedUrl(this.signingClient, new PutObjectCommand({ Bucket: this.options.bucket, Key: key, ContentType: contentType }), { expiresIn: ttlSeconds });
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
