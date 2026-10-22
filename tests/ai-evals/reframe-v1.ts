import{buildReframePlan,type FocusObservation,type ReframePlannerConfig}from'@clip/reframe-engine';
const config:ReframePlannerConfig={targetAspectNumerator:9,targetAspectDenominator:16,sampleIntervalMs:500,confidenceThreshold:.55,smoothingFactor:.35,deadZoneFraction:.2,maxNormalizedSpeedPerSecond:.8,holdDurationMs:1500,centerReturnFactor:.15,compressionThresholdPixels:12,maxKeyframeGapMs:2000,maxKeyframesPerMinute:120,analysisMaxDimension:640,maxFrames:241};
const candidate=(x:number,type:'FACE'|'PERSON'|'SUBJECT'='PERSON')=>[{normalizedX:x,normalizedY:.5,confidence:.9,type}];
const cases:Array<{name:string;width:number;height:number;durationMs:number;observations:FocusObservation[]}>=[
 {name:'stationary-center',width:1920,height:1080,durationMs:1000,observations:[{timestampMs:0,candidates:candidate(.5)},{timestampMs:500,candidates:candidate(.5)}]},
 {name:'moving-left-right',width:1920,height:1080,durationMs:1500,observations:[{timestampMs:0,candidates:candidate(.2)},{timestampMs:500,candidates:candidate(.4)},{timestampMs:1000,candidates:candidate(.8)}]},
 {name:'left-edge',width:1920,height:1080,durationMs:500,observations:[{timestampMs:0,candidates:candidate(0)}]},
 {name:'right-edge',width:1920,height:1080,durationMs:500,observations:[{timestampMs:0,candidates:candidate(1)}]},
 {name:'two-subjects',width:1920,height:1080,durationMs:1000,observations:[{timestampMs:0,candidates:candidate(.25)},{timestampMs:500,candidates:[...candidate(.24),...candidate(.76)]}]},
 {name:'temporary-loss',width:1920,height:1080,durationMs:1500,observations:[{timestampMs:0,candidates:candidate(.25)},{timestampMs:500,candidates:candidate(.25)},{timestampMs:1000,candidates:[]}]},
 {name:'no-subject',width:1920,height:1080,durationMs:1000,observations:[{timestampMs:0,candidates:[]},{timestampMs:500,candidates:[]}]},
 {name:'hard-cut',width:1920,height:1080,durationMs:1000,observations:[{timestampMs:0,candidates:candidate(.2)},{timestampMs:500,sceneCut:true,candidates:candidate(.8)}]},
 {name:'portrait',width:1080,height:1920,durationMs:500,observations:[{timestampMs:0,candidates:candidate(.5)}]},
 {name:'square',width:1080,height:1080,durationMs:500,observations:[{timestampMs:0,candidates:candidate(.5)}]}
];
const results=cases.map(test=>{const plan=buildReframePlan(test.observations,test.width,test.height,test.durationMs,config),edgeSafe=plan.every(k=>k.cropX>=0&&k.cropY>=0&&k.cropX+k.cropWidth<=test.width&&k.cropY+k.cropHeight<=test.height),maxStep=Math.max(0,...plan.slice(1).map((k,i)=>Math.hypot(k.cropX-plan[i]!.cropX,k.cropY-plan[i]!.cropY)));return{name:test.name,keyframes:plan.length,edgeSafe,maxStep,centerFallback:plan.some(k=>k.strategy==='CENTER_FALLBACK'),sceneReset:plan.some(k=>k.strategy==='SCENE_RESET')};});
console.log(JSON.stringify({evaluation:'local-reframe-development-v1',cases:results,edgeSafetyRate:results.filter(r=>r.edgeSafe).length/results.length},null,2));
