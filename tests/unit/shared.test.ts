import { describe, expect, it } from 'vitest';
import { assertTransition, canOperateJob, canTransition, createProjectSchema, processSynthetic, projectWorkflowFingerprint, PROJECT_WORKFLOW_VERSION, startProjectWorkflowSchema, syntheticInputSchema } from '@clip/shared';

describe('job state machine', () => {
  it('allows defined transitions and rejects arbitrary mutation', () => {
    expect(canTransition('QUEUED','RUNNING')).toBe(true);
    expect(canTransition('SUCCEEDED','RUNNING')).toBe(false);
    expect(() => assertTransition('SUCCEEDED','RUNNING')).toThrow('Cannot transition');
  });
});
describe('project workflow contracts',()=>{
  it('validates bounded project input and defaults the versioned enhanced workflow',()=>{expect(createProjectSchema.parse({title:'  Creator review  '})).toEqual({title:'Creator review'});expect(startProjectWorkflowSchema.parse({})).toEqual({targetOutputProfile:'ENHANCED',presentationProfile:'BOLD_HIGHLIGHT'});expect(PROJECT_WORKFLOW_VERSION).toBe('project-workflow-v1');});
  it('fingerprints every output-affecting workflow choice deterministically',()=>{const base={projectId:'p',sourceVideoAssetId:'a',targetOutputProfile:'ENHANCED' as const,presentationProfile:'CLEAN' as const};expect(projectWorkflowFingerprint(base)).toBe(projectWorkflowFingerprint(base));expect(projectWorkflowFingerprint(base)).not.toBe(projectWorkflowFingerprint({...base,presentationProfile:'BOLD_HIGHLIGHT'}));});
});
describe('authorization policy', () => {
  it('limits mutation roles', () => { expect(canOperateJob('EDITOR')).toBe(true); expect(canOperateJob('VIEWER')).toBe(false); });
});
describe('synthetic input', () => {
  it('validates bounds and processes deterministically', () => {
    const input = syntheticInputSchema.parse({ message:' Hello ', repeat:3 });
    expect(processSynthetic(input)).toEqual({ normalizedMessage:'hello', repeat:3, output:['hello','hello','hello'] });
    expect(processSynthetic(input)).toEqual(processSynthetic(input));
    expect(() => syntheticInputSchema.parse({ message:'x', repeat:101 })).toThrow();
  });
});
