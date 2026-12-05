import { Buffer } from 'node:buffer';
import { createHmac } from 'node:crypto';
const alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
function decode(value){let bits='';for(const char of value.replace(/=+$/,'').toUpperCase()){const index=alphabet.indexOf(char);if(index<0)throw new Error('Invalid test authenticator secret');bits+=index.toString(2).padStart(5,'0')}const bytes=[];for(let index=0;index+8<=bits.length;index+=8)bytes.push(Number.parseInt(bits.slice(index,index+8),2));return Buffer.from(bytes)}
export function totp(secret,offset=0){const step=Math.floor(Date.now()/30_000)+offset,counter=Buffer.alloc(8);counter.writeBigUInt64BE(BigInt(step));const hash=createHmac('sha1',decode(secret)).update(counter).digest(),position=hash[19]&15,value=(hash.readUInt32BE(position)&0x7fffffff)%1_000_000;return value.toString().padStart(6,'0')}
