import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import type { AnalysisFrame, FocusCandidate, FocusObservation, VisualFocusProvider } from './index.js';
import { ReframeValidationError } from './index.js';

export const ULTRAFACE_MODEL_NAME = 'UltraFace-RFB-320';
export const ULTRAFACE_MODEL_VERSION = 'onnx-model-zoo-6fd293d';
export const ULTRAFACE_MODEL_SHA256 = '34cd7e60aeff28744c657de7a3dc64e872d506741de66987f3426f2b79f88017';
export const ULTRAFACE_PREPROCESSING_VERSION = 'ultraface-rgb-letterbox-nchw-v1';
export const ULTRAFACE_POSTPROCESSING_VERSION = 'ultraface-threshold-nms-v1';
export const REFRAME_EXTRACTION_VERSION = 'ffmpeg-batch-ppm-v1';
export const ONNX_RUNTIME_VERSION = '1.30.0';

export interface OnnxFaceProviderConfig {
  modelPath: string;
  modelSha256: string;
  confidenceThreshold: number;
  maxDetections: number;
  executionProvider: 'cpu' | 'dml';
  nmsIouThreshold?: number;
}
export interface Box { x1: number; y1: number; x2: number; y2: number; confidence: number; }

export function intersectionOverUnion(a: Box, b: Box): number {
  const width = Math.max(0, Math.min(a.x2,b.x2)-Math.max(a.x1,b.x1));
  const height = Math.max(0, Math.min(a.y2,b.y2)-Math.max(a.y1,b.y1));
  const intersection=width*height, union=(a.x2-a.x1)*(a.y2-a.y1)+(b.x2-b.x1)*(b.y2-b.y1)-intersection;
  return union>0?intersection/union:0;
}
export function nonMaximumSuppression(boxes: Box[], threshold: number, maximum: number): Box[] {
  const sorted=[...boxes].sort((a,b)=>b.confidence-a.confidence||a.x1-b.x1||a.y1-b.y1);
  const result:Box[]=[];
  for(const box of sorted){if(result.every(selected=>intersectionOverUnion(box,selected)<=threshold)){result.push(box);if(result.length===maximum)break;}}
  return result;
}
export function letterboxGeometry(sourceWidth:number,sourceHeight:number,targetWidth=320,targetHeight=240){
  const scale=Math.min(targetWidth/sourceWidth,targetHeight/sourceHeight);
  const contentWidth=Math.max(2,Math.floor(sourceWidth*scale/2)*2),contentHeight=Math.max(2,Math.floor(sourceHeight*scale/2)*2);
  return{contentWidth,contentHeight,padX:(targetWidth-contentWidth)/2,padY:(targetHeight-contentHeight)/2,targetWidth,targetHeight};
}
export function mapLetterboxedBox(box:Box,sourceWidth:number,sourceHeight:number):FocusCandidate|null{
  const g=letterboxGeometry(sourceWidth,sourceHeight),left=(box.x1*g.targetWidth-g.padX)/g.contentWidth,top=(box.y1*g.targetHeight-g.padY)/g.contentHeight,right=(box.x2*g.targetWidth-g.padX)/g.contentWidth,bottom=(box.y2*g.targetHeight-g.padY)/g.contentHeight;
  if(![left,top,right,bottom,box.confidence].every(Number.isFinite)||right<=left||bottom<=top||right<=0||bottom<=0||left>=1||top>=1)return null;
  const x1=Math.max(0,left),y1=Math.max(0,top),x2=Math.min(1,right),y2=Math.min(1,bottom);
  if(x2<=x1||y2<=y1)return null;
  return{normalizedX:(x1+x2)/2,normalizedY:(y1+y2)/2,confidence:box.confidence,type:'FACE',normalizedArea:(x2-x1)*(y2-y1)};
}
function parsePpm(buffer:Buffer):Uint8Array{
  let index=0;const token=()=>{while(index<buffer.length&&(buffer[index]===32||buffer[index]===10||buffer[index]===13||buffer[index]===9))index++;if(buffer[index]===35){while(index<buffer.length&&buffer[index]!==10)index++;return token();}const start=index;while(index<buffer.length&&![32,10,13,9].includes(buffer[index]!))index++;return buffer.subarray(start,index).toString('ascii');};
  if(token()!=='P6'||token()!=='320'||token()!=='240'||token()!=='255')throw new ReframeValidationError('VISUAL_FRAME_INVALID','Analysis frame is not a 320x240 binary PPM');
  while(index<buffer.length&&[32,10,13,9].includes(buffer[index]!))index++;
  const pixels=buffer.subarray(index);if(pixels.length!==320*240*3)throw new ReframeValidationError('VISUAL_FRAME_INVALID','Analysis frame pixel count is invalid');return pixels;
}

export class LocalOnnxFaceProvider implements VisualFocusProvider {
  readonly providerType='LOCAL_ONNX_FACE';readonly model=ULTRAFACE_MODEL_NAME;readonly version=`ultraface-provider-v1`;
  readonly metadata;
  private sessionPromise?:Promise<import('onnxruntime-node').InferenceSession>;
  constructor(private readonly config:OnnxFaceProviderConfig){
    if(config.modelSha256.toLowerCase()!==ULTRAFACE_MODEL_SHA256)throw new ReframeValidationError('VISUAL_MODEL_CHECKSUM_INVALID','Configured face model SHA-256 is not the approved artifact');
    this.metadata={modelSha256:config.modelSha256.toLowerCase(),runtime:`onnxruntime-node-${ONNX_RUNTIME_VERSION}`,preprocessingVersion:ULTRAFACE_PREPROCESSING_VERSION,postprocessingVersion:ULTRAFACE_POSTPROCESSING_VERSION,extractionVersion:REFRAME_EXTRACTION_VERSION,confidenceThreshold:config.confidenceThreshold,maxDetections:config.maxDetections,executionProvider:config.executionProvider==='dml'?'DML_WITH_CPU_FALLBACK':'CPU'};
  }
  private session(){return this.sessionPromise??=(async()=>{const bytes=await readFile(this.config.modelPath).catch(()=>{throw new ReframeValidationError('VISUAL_MODEL_NOT_FOUND','Configured local face model is unavailable');});const digest=createHash('sha256').update(bytes).digest('hex');if(digest!==this.config.modelSha256.toLowerCase())throw new ReframeValidationError('VISUAL_MODEL_CHECKSUM_INVALID','Local face model checksum does not match configuration');const ort=await import('onnxruntime-node');try{return await ort.InferenceSession.create(bytes,{executionProviders:this.config.executionProvider==='dml'?['dml','cpu']:['cpu'],logSeverityLevel:3,graphOptimizationLevel:'all'});}catch{throw new ReframeValidationError('VISUAL_PROVIDER_INITIALIZATION_FAILED','Local face detector could not initialize');}})();}
  async analyze(frames:AnalysisFrame[],signal?:AbortSignal):Promise<FocusObservation[]>{
    const session=await this.session(),ort=await import('onnxruntime-node'),observations:FocusObservation[]=[];
    for(const frame of frames){if(signal?.aborted)throw new ReframeValidationError('REFRAME_CANCELLED','Reframe analysis was cancelled');const pixels=parsePpm(await readFile(frame.path)),input=new Float32Array(3*240*320);for(let i=0;i<320*240;i++){input[i]=(pixels[i*3]!-127)/128;input[320*240+i]=(pixels[i*3+1]!-127)/128;input[2*320*240+i]=(pixels[i*3+2]!-127)/128;}let output:Record<string,import('onnxruntime-node').Tensor>;try{output=await session.run({input:new ort.Tensor('float32',input,[1,3,240,320])});}catch{throw new ReframeValidationError('VISUAL_PROVIDER_INFERENCE_FAILED','Local face detector inference failed');}const scores=output.scores?.data,boxes=output.boxes?.data;if(!(scores instanceof Float32Array)||!(boxes instanceof Float32Array))throw new ReframeValidationError('VISUAL_PROVIDER_RESPONSE_INVALID','Local face detector returned invalid tensors');const raw:Box[]=[];for(let i=0;i<scores.length/2;i++){const confidence=scores[i*2+1]!,x1=boxes[i*4]!,y1=boxes[i*4+1]!,x2=boxes[i*4+2]!,y2=boxes[i*4+3]!;if(confidence>=this.config.confidenceThreshold&&[confidence,x1,y1,x2,y2].every(Number.isFinite)&&confidence<=1&&x2>x1&&y2>y1&&x1>=-0.02&&y1>=-0.02&&x2<=1.02&&y2<=1.02)raw.push({confidence,x1,y1,x2,y2});}const candidates=nonMaximumSuppression(raw,this.config.nmsIouThreshold??0.3,this.config.maxDetections).map(box=>mapLetterboxedBox(box,frame.width,frame.height)).filter((value):value is FocusCandidate=>value!==null);observations.push({timestampMs:frame.timestampMs,candidates});}
    return observations;
  }
}
