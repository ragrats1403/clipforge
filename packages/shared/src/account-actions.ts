import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export type AccountActionPurposeValue='EMAIL_VERIFICATION'|'PASSWORD_RESET';
export interface AccountActionClaims { id:string; userId:string; purpose:AccountActionPurposeValue; expiresAt:string; }

function encodedClaims(claims:AccountActionClaims):string {
  return Buffer.from(JSON.stringify({id:claims.id,userId:claims.userId,purpose:claims.purpose,expiresAt:claims.expiresAt})).toString('base64url');
}
export function createAccountActionToken(claims:AccountActionClaims,key:string):string {
  const body=encodedClaims(claims),signature=createHmac('sha256',key).update(body).digest('base64url');
  return `${body}.${signature}`;
}
export function hashAccountActionToken(token:string):string { return createHash('sha256').update(token).digest('hex'); }
export function readAccountActionToken(token:string,key:string):AccountActionClaims {
  const [body,signature,...rest]=token.split('.');
  if(!body||!signature||rest.length)throw new Error('invalid token');
  const expected=createHmac('sha256',key).update(body).digest();
  let actual:Buffer;
  try{actual=Buffer.from(signature,'base64url');}catch{throw new Error('invalid token');}
  if(actual.length!==expected.length||!timingSafeEqual(actual,expected))throw new Error('invalid token');
  const value=JSON.parse(Buffer.from(body,'base64url').toString('utf8')) as Partial<AccountActionClaims>;
  if(typeof value.id!=='string'||typeof value.userId!=='string'||!['EMAIL_VERIFICATION','PASSWORD_RESET'].includes(value.purpose??'')||typeof value.expiresAt!=='string')throw new Error('invalid token');
  return value as AccountActionClaims;
}
export function accountActionUrl(baseUrl:string,purpose:AccountActionPurposeValue,token:string):string {
  const route=purpose==='EMAIL_VERIFICATION'?'/verify-email':'/reset-password';
  const url=new URL(route,baseUrl);url.searchParams.set('token',token);return url.toString();
}
export function accountEmail(purpose:AccountActionPurposeValue,url:string):{subject:string;text:string;html:string}{
  const verify=purpose==='EMAIL_VERIFICATION',subject=verify?'Verify your email':'Reset your password',action=verify?'Verify email':'Reset password';
  const safe=url.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
  return{subject,text:`${action}: ${url}\n\nIf you did not request this, you can ignore this email.`,html:`<p>${action}:</p><p><a href="${safe}">${action}</a></p><p>If you did not request this, you can ignore this email.</p>`};
}
